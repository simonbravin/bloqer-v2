import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import type { Prisma } from "@bloqer/database";

const require = createRequire(import.meta.url);
const { prisma } = require("@bloqer/database") as typeof import("@bloqer/database");
const { requestPlatformAccountAccess, confirmAccountEmailChange } =
  require("./platform-account.service") as typeof import("./platform-account.service");
const { listPlatformTenantUsers } = require("./platform-user.service") as typeof import("./platform-user.service");

type Row = { identifier: string; token: string; expires: Date };
function matches(row: Row, where: Prisma.VerificationTokenWhereInput) {
  const id = where.identifier;
  if (typeof id === "string" && id !== row.identifier) return false;
  if (typeof id === "object" && id.startsWith && !row.identifier.startsWith(String(id.startsWith))) return false;
  if (typeof id === "object" && Array.isArray(id.in) && !id.in.includes(row.identifier)) return false;
  if (where.token && where.token !== row.token) return false;
  const expires = where.expires;
  return !(expires && typeof expires === "object" && "gt" in expires && expires.gt instanceof Date && row.expires <= expires.gt);
}

function fixture(t: TestContext, delivery: "accepted" | "unconfirmed" | "rejected" = "accepted") {
  const env = {
    AUTH_URL: "https://portal.example.org", RESEND_API_KEY: "fixture-only",
    RESEND_FROM_EMAIL: "test@example.org", PLATFORM_SUPERADMIN_EMAILS: "admin@example.org",
  };
  for (const [key, value] of Object.entries(env)) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }
  const messages: { to: string; subject: string; text: string }[] = [];
  t.mock.method(globalThis, "fetch", async (url: unknown, init: RequestInit) => {
    assert.equal(String(url), "https://api.resend.com/emails");
    messages.push(JSON.parse(String(init.body)));
    if (delivery === "unconfirmed") return Response.json({});
    if (delivery === "rejected") return Response.json({ name: "validation_error", message: "test" }, { status: 422 });
    return Response.json({ id: "simulated" });
  });
  const proof = { verifiedLoginAt: Date.now(), loginInstance: randomUUID() };
  const admin = { actorUserId: randomUUID() };
  const target = {
    userId: randomUUID(), membershipId: randomUUID(), tenantId: randomUUID(),
    operation: "change", email: "old@example.org", newEmail: "next@example.org",
  };
  const holder = { ...proof, userId: target.userId, pwdAt: null };
  const user = {
    id: target.userId, status: "ACTIVE", email: target.email, emailVerified: new Date() as Date | null,
    passwordUpdatedAt: null as Date | null,
    platformAdmin: { active: false }, accounts: [] as { provider: string }[],
  };
  const state = { active: true, admin: true, taken: false, failAudit: false };
  const audits: Prisma.PlatformAuditLogCreateManyInput[] = [];
  let tokens: Row[] = [];
  const tx = {
    $executeRaw: async (sql: Prisma.Sql) => assert.match(sql.sql, /pg_advisory_xact_lock/),
    user: {
      findUnique: async ({ where }: Prisma.UserFindUniqueArgs) => where.id === admin.actorUserId && state.admin
        ? { email: "admin@example.org" } : where.email === user.email ? user : null,
      findFirst: async () => state.taken ? { id: "duplicate" } : null,
      updateMany: async ({ where, data }: Prisma.UserUpdateManyArgs) => {
        assert.equal(where?.id, user.id);
        assert.equal(where?.email, user.email);
        assert.equal(where?.status, "ACTIVE");
        assert.equal(where?.memberships?.some?.tenantId, target.tenantId);
        assert.deepEqual(Object.keys(data).sort(), ["email", "emailVerified", "passwordUpdatedAt"]);
        Object.assign(user, data);
        return { count: 1 };
      },
    },
    userMembership: {
      findFirst: async ({ where }: Prisma.UserMembershipFindFirstArgs) =>
        state.active && where?.id === target.membershipId && where.userId === user.id &&
        where.tenantId === target.tenantId && where.status === "ACTIVE" &&
        (where.tenant as Prisma.TenantWhereInput).status === "ACTIVE" &&
        (where.user as Prisma.UserWhereInput).email === user.email ? { user } : null,
    },
    verificationToken: {
      findFirst: async ({ where }: Prisma.VerificationTokenFindFirstArgs) =>
        tokens.find(row => matches(row, where!)) ?? null,
      create: async ({ data }: Prisma.VerificationTokenCreateArgs) => tokens.push(data as Row),
      deleteMany: async ({ where }: Prisma.VerificationTokenDeleteManyArgs) => {
        const before = tokens.length;
        tokens = tokens.filter(row => !matches(row, where!));
        return { count: before - tokens.length };
      },
    },
    platformAuditLog: {
      create: async ({ data }: Prisma.PlatformAuditLogCreateArgs) => {
        if (state.failAudit) throw new Error("audit unavailable");
        audits.push(data as Prisma.PlatformAuditLogCreateManyInput);
      },
    },
  };
  function replace<T, K extends keyof T>(obj: T, key: K, value: unknown) {
    const previous = obj[key];
    obj[key] = value as T[K];
    t.after(() => { obj[key] = previous; });
  }
  replace(prisma.user, "findUnique", tx.user.findUnique);
  replace(prisma.tenant, "findFirst", async () => ({ status: state.active ? "ACTIVE" : "SUSPENDED" }));
  replace(prisma.userMembership, "findMany", async () => [{
    user, id: target.membershipId, status: "ACTIVE", roles: ["OWNER", "ADMIN"],
  }]);
  replace(prisma.verificationToken, "deleteMany", tx.verificationToken.deleteMany);
  replace(prisma, "$transaction", async (run: (db: typeof tx) => Promise<unknown>) => {
    const original = structuredClone({ user, tokens });
    try { return await run(tx); }
    catch (error) { Object.assign(user, original.user); tokens = original.tokens; throw error; }
  });
  const request = () => requestPlatformAccountAccess(target, admin);
  const token = () => messages[0]!.text.match(/token=([\w-]{43})/)![1]!;
  const confirm = () => confirmAccountEmailChange({ token: token(), newEmail: target.newEmail }, holder);
  return { state, request, confirm, target, holder, admin, messages, user, audits, token, rows: () => tokens };
}

test("the admin requests without a second login while only the recently authenticated holder can confirm", async t => {
  const f = fixture(t);
  const response = await f.request();
  assert.equal(f.user.email, f.target.email);
  assert.equal(f.messages[0]?.to, f.target.newEmail);
  assert.match(f.messages[0]!.text, /confirmar-cambio-email/);
  const token = f.token();
  await assert.rejects(() => confirmAccountEmailChange({ token, newEmail: f.target.newEmail },
    { ...f.holder, verifiedLoginAt: 0 }), { code: "UNAUTHORIZED" });
  assert.equal(f.user.email, f.target.email);
  assert.equal(f.rows().length, 1);
  assert.ok(!JSON.stringify([response, f.rows(), f.audits]).includes(token));
  await assert.rejects(f.request, /90 segundos/);
  await assert.rejects(() => confirmAccountEmailChange({ token, newEmail: f.target.newEmail },
    { ...f.holder, userId: randomUUID() }));
  await assert.rejects(() => confirmAccountEmailChange({ token, newEmail: "other@example.org" }, f.holder));
  f.rows().push({ token: "old", expires: new Date(), identifier: "password-reset:" + f.target.email });
  await f.confirm();
  assert.equal(f.user.email, f.target.newEmail);
  assert.ok(f.user.passwordUpdatedAt);
  assert.equal(f.rows().length, 0);
  assert.deepEqual(f.messages.slice(1).map(m => m.to), [f.target.email, f.target.newEmail]);
  assert.ok(f.messages.slice(1).every(m => !m.text.includes("token=")));
  assert.equal(f.audits[1]?.action, "platform.user.email_changed");
  await assert.rejects(f.confirm);
});

test("requires current platform authority, the right membership and an eligible destination", async t => {
  const f = fixture(t);
  for (const target of [
    { ...f.target, tenantId: randomUUID() }, { ...f.target, membershipId: randomUUID() },
    { ...f.target, newEmail: "Admin@example.org" }, { ...f.target, newEmail: f.target.email },
  ]) await assert.rejects(() => requestPlatformAccountAccess(target, f.admin));
  await assert.rejects(() => requestPlatformAccountAccess(f.target, { actorUserId: randomUUID() }), { code: "FORBIDDEN" });
  f.user.platformAdmin.active = true;
  await assert.rejects(f.request);
  f.user.platformAdmin.active = false;
  f.user.accounts.push({ provider: "google" });
  await assert.rejects(f.request);
  assert.equal(f.messages.length, 0);
});

test("rechecks authority, eligibility, identity version and expiry before consuming", async t => {
  const f = fixture(t);
  await f.request();
  for (const patch of [{ admin: false }, { active: false }, { taken: true }, { failAudit: true }]) {
    const previous = { ...f.state };
    Object.assign(f.state, patch);
    await assert.rejects(f.confirm);
    Object.assign(f.state, previous);
    assert.equal(f.rows().length, 1);
    assert.equal(f.user.email, f.target.email);
  }
  f.user.passwordUpdatedAt = new Date();
  await assert.rejects(f.confirm);
  f.user.passwordUpdatedAt = null;
  f.rows()[0]!.expires = new Date(0);
  await assert.rejects(f.confirm);
  assert.equal(f.messages.length, 1);
});

test("a disabled provider leaves no usable change link", async t => {
  const f = fixture(t);
  process.env.RESEND_API_KEY = "";
  await assert.rejects(f.request, /configuración/);
  assert.equal(f.rows().length, 0);
  assert.equal(f.messages.length, 0);
});

test("missing provider acknowledgement preserves a potentially delivered link and its cooldown", async t => {
  const f = fixture(t, "unconfirmed");
  await assert.rejects(f.request, /buzón/);
  assert.equal(f.rows().length, 1);
  await assert.rejects(f.request, /90 segundos/);
  assert.equal(f.messages.length, 1);
  await f.confirm();
  assert.equal(f.user.email, f.target.newEmail);
});

test("a definitive rejection clears only the undelivered link for either operation", async t => {
  const f = fixture(t, "rejected");
  for (const operation of ["reset", "change"]) {
    await assert.rejects(() => requestPlatformAccountAccess({ ...f.target, operation }, f.admin), /rechazó/);
    assert.equal(f.rows().length, 0);
  }
});

test("platform reset issues and audits together, without duplicating requests during cooldown", async t => {
  const f = fixture(t);
  const reset = () => requestPlatformAccountAccess({ ...f.target, operation: "reset" }, f.admin);
  f.state.failAudit = true;
  await assert.rejects(reset, /audit unavailable/);
  assert.equal(f.rows().length, 0);
  assert.equal(f.messages.length, 0);
  f.state.failAudit = false;
  await reset();
  await assert.rejects(reset, /90 segundos/);
  assert.equal(f.audits.length, 1);
  assert.equal(f.messages.length, 1);
  assert.equal(f.rows().length, 1);
});

test("a reset always goes to the current address and never returns a bearer to the operator", async t => {
  const f = fixture(t);
  const result = await requestPlatformAccountAccess({ ...f.target, operation: "reset" }, f.admin);
  assert.equal(f.messages[0]?.to, f.target.email);
  assert.match(f.messages[0]!.text, /restablecer-contrasena/);
  assert.ok(!JSON.stringify([result, f.audits]).includes(f.token()));
  assert.equal(f.user.passwordUpdatedAt, null);
  assert.equal(f.audits[0]?.action, "platform.user.password_reset_requested");
});
test("the list reflects account eligibility without exposing provider details or changing roles", async t => {
  const f = fixture(t);
  const read = async () => (await listPlatformTenantUsers(f.target.tenantId, f.admin))[0]!;
  const row = await read();
  assert.deepEqual(row.roles, ["OWNER", "ADMIN"]);
  assert.deepEqual(row.access, { unavailable: null, canChangeEmail: true });
  f.user.accounts.push({ provider: "google" });
  const google = await read();
  assert.deepEqual(google.access, { unavailable: null, canChangeEmail: false });
  assert.ok(!JSON.stringify(google).includes("google"));
  await requestPlatformAccountAccess({ ...f.target, operation: "reset" }, f.admin);
  assert.equal(f.messages.length, 1);
  f.user.platformAdmin.active = true;
  assert.match((await read()).access.unavailable!, /superadministración/);
  f.user.platformAdmin.active = false;
  f.user.emailVerified = null;
  assert.match((await read()).access.unavailable!, /verificar/);
  f.state.active = false;
  assert.match((await read()).access.unavailable!, /inactiva/);
  assert.equal(f.messages.length, 1);
});
