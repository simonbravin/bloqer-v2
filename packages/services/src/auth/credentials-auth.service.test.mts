import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, it, type TestContext } from "node:test";
import { compare } from "bcryptjs";
import type { Prisma, UserStatus } from "@bloqer/database";

const require = createRequire(import.meta.url);
const { prisma } = require("@bloqer/database") as typeof import("@bloqer/database");
const { registerVerifiedGoogleUser } = require("./registration.service") as typeof import("./registration.service");
const {
  authenticateWithPassword,
  getUserAuthGate,
  registerWithEmailPassword,
  resendVerificationEmail,
  requestPasswordReset,
  resetPasswordWithToken,
  takeoverUnverifiedCredentialsStub,
  verifyEmailWithToken,
} = require("./credentials-auth.service") as typeof import("./credentials-auth.service");
const { AUTH_TOKEN_PURPOSE, authTokenIdentifier, hashAuthToken } =
  require("./credentials-token") as typeof import("./credentials-token");

type TestUser = {
  id: string;
  email: string;
  emailVerified: Date | null;
  status: UserStatus;
  passwordHash: string | null;
  passwordUpdatedAt: Date | null;
  accounts: Array<{ provider: string }>;
};
type TestToken = { identifier: string; token: string; expires: Date };
const email = "person@example.com";
const rawToken = "a".repeat(43);
const password = "newPassword123";
const restore: Array<() => void> = [];

function stub<T, K extends keyof T>(target: T, key: K, implementation: unknown) {
  const original = target[key];
  target[key] = implementation as T[K];
  restore.push(() => { target[key] = original; });
}

describe("credentials service token and account lifecycle", { concurrency: false }, () => {
  let user: TestUser;
  let tokens: TestToken[];
  let mutateAfterRead: (() => void) | null;
  let failUserUpdate: boolean;
  let userWrites: number;
  let tokenCreates: number;
  let lockAcquisitions: number;
  let lockTail: Promise<void>;

  function tokenMatches(row: TestToken, where: Prisma.VerificationTokenWhereInput): boolean {
    if (typeof where.identifier === "string" && row.identifier !== where.identifier) return false;
    if (typeof where.identifier === "object") {
      if (typeof where.identifier.startsWith === "string" && !row.identifier.startsWith(where.identifier.startsWith)) return false;
      if (Array.isArray(where.identifier.in) && !where.identifier.in.includes(row.identifier)) return false;
    }
    if (typeof where.token === "string" && row.token !== where.token) return false;
    if (where.expires && typeof where.expires === "object" && !(where.expires instanceof Date)) {
      const expires = where.expires.gt;
      if ((typeof expires === "string" || expires instanceof Date) && row.expires <= new Date(expires)) return false;
    }
    return true;
  }

  beforeEach(() => {
    user = {
      id: "user", email, status: "INVITED", emailVerified: null,
      passwordHash: "previous-hash", passwordUpdatedAt: null, accounts: [],
    };
    tokens = [];
    mutateAfterRead = null;
    failUserUpdate = false;
    userWrites = 0;
    tokenCreates = 0;
    lockAcquisitions = 0;
    lockTail = Promise.resolve();

    // No test can send email, even if the invoking environment is configured.
    const previousEmailKey = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = "";
    restore.push(() => {
      if (previousEmailKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = previousEmailKey;
    });

    const readUser = async () => {
      const snapshot = { ...user, accounts: [...user.accounts] };
      mutateAfterRead?.();
      mutateAfterRead = null;
      return snapshot;
    };
    stub(prisma.user, "findUnique", readUser);
    stub(prisma.user, "findFirst", readUser);
    stub(prisma.user, "update", async () => { throw new Error("Unguarded account write"); });
    stub(prisma.user, "updateMany", async (args: Prisma.UserUpdateManyArgs) => {
      if (failUserUpdate) throw new Error("User write failed");
      const where = args.where ?? {};
      const statusFilter = where.status;
      if (typeof statusFilter === "string" && statusFilter !== user.status) return { count: 0 };
      if (typeof statusFilter === "object" && Array.isArray(statusFilter.in) && !statusFilter.in.includes(user.status)) {
        return { count: 0 };
      }
      if ("emailVerified" in where && where.emailVerified === null && user.emailVerified !== null) {
        return { count: 0 };
      }
      if (where.accounts?.none && user.accounts.some((account) => account.provider !== "credentials")) {
        return { count: 0 };
      }
      Object.assign(user, args.data);
      userWrites++;
      return { count: 1 };
    });
    stub(prisma.verificationToken, "findFirst", async (args: Prisma.VerificationTokenFindFirstArgs) => {
      return tokens.find((row) => tokenMatches(row, args.where ?? {})) ?? null;
    });
    stub(prisma.verificationToken, "deleteMany", async (args: Prisma.VerificationTokenDeleteManyArgs) => {
      const before = tokens.length;
      tokens = tokens.filter((row) => !tokenMatches(row, args.where ?? {}));
      return { count: before - tokens.length };
    });
    stub(prisma.verificationToken, "create", async (args: Prisma.VerificationTokenCreateArgs) => {
      const row = args.data as TestToken;
      tokens.push(row);
      tokenCreates++;
      return row;
    });
    stub(prisma, "$transaction", async (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
      const originalUser = structuredClone(user);
      const originalTokens = structuredClone(tokens);
      let release: (() => void) | undefined;
      const tx = {
        user: prisma.user,
        verificationToken: prisma.verificationToken,
        $executeRaw: async (query: Prisma.Sql) => {
          assert.match(query.sql, /pg_advisory_xact_lock/);
          const previous = lockTail;
          lockTail = new Promise<void>((resolve) => { release = resolve; });
          await previous;
          lockAcquisitions++;
          return 1;
        },
      } as unknown as Prisma.TransactionClient;
      try {
        return await run(tx);
      } catch (error) {
        user = originalUser;
        tokens = originalTokens;
        throw error;
      } finally {
        release?.();
      }
    });
  });

  afterEach(() => { restore.splice(0).reverse().forEach((reset) => reset()); });

  function registrationFixture(t: TestContext, rejectRecipient?: string) {
    const env = {
      AUTH_URL: "https://portal.example.org", RESEND_API_KEY: "fixture-only",
      RESEND_FROM_EMAIL: "test@example.org", PLATFORM_SUPERADMIN_EMAILS: " ADMIN@example.org ",
    };
    for (const [key, value] of Object.entries(env)) {
      const old = process.env[key];
      process.env[key] = value;
      restore.push(() => {
        if (old === undefined) delete process.env[key];
        else process.env[key] = old;
      });
    }
    const messages: { to: string; subject: string; text: string; html: string; key: string | null }[] = [];
    t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
      const message = { ...JSON.parse(String(init.body)), key: new Headers(init.headers).get("idempotency-key") };
      messages.push(message);
      if (message.to === rejectRecipient) {
        return Response.json({ name: "validation_error", message: "test" }, { status: 422 });
      }
      return Response.json({ id: "simulated" });
    });
    let exists = false;
    stub(prisma.user, "findUnique", async ({ select }: Prisma.UserFindUniqueArgs) => {
      if (!exists) return null;
      return Object.fromEntries(Object.entries(user).filter(([key]) => select?.[key as keyof TestUser]));
    });
    stub(prisma.user, "create", async ({ data }: Prisma.UserCreateArgs) => {
      assert.equal(exists, false);
      exists = true;
      Object.assign(user, { passwordHash: null }, data);
      return { ...user, createdAt: new Date("2026-08-21T20:32:00Z") };
    });
    stub(prisma.user, "findMany", async ({ where }: Prisma.UserFindManyArgs) => {
      assert.deepEqual(where, {
        status: "ACTIVE", emailVerified: { not: null },
        OR: [
          { platformAdmin: { is: { active: true } } },
          { email: { in: ["admin@example.org"], mode: "insensitive" } },
        ],
      });
      return [{ id: "a", email: "admin@example.org" }, { id: "b", email: "second@example.org" }];
    });
    return messages;
  }

  it("sends separate signup notices once, keeps credentials private and requires proof before login", async t => {
    const messages = registrationFixture(t);
    const input = { email, password, confirmPassword: password, name: "Example <test>" };
    assert.equal((await registerWithEmailPassword(input)).ok, true);
    assert.equal(user.status, "INVITED");
    assert.equal(user.emailVerified, null);
    assert.equal(messages.length, 3);
    const verification = messages.find(m => m.to === email);
    assert.match(verification!.text, /verificar-email/);
    const notices = messages.filter(m => m.to !== email);
    assert.deepEqual(notices.map(m => m.to).sort(), ["admin@example.org", "second@example.org"]);
    assert.deepEqual(notices.map(m => m.key).sort(), ["registration/user/a", "registration/user/b"]);
    for (const notice of notices) {
      assert.equal(notice.subject, "Nuevo registro en Bloqer");
      assert.match(notice.text, /person@example.com/);
      assert.match(notice.html, /Example &lt;test&gt;/);
      assert.match(notice.text, /pendiente de confirmación/);
      assert.doesNotMatch(notice.text + notice.html, /newPassword123|verificar-email|token=|\$2[ab]\$/);
    }
    await registerWithEmailPassword(input);
    await resendVerificationEmail({ email });
    assert.equal(messages.filter(m => m.to !== email).length, 2);
    user.status = "ACTIVE";
    assert.equal((await getUserAuthGate(user.id))?.emailVerified, null);
    assert.deepEqual(await authenticateWithPassword({ email, password }), { ok: false, reason: "unverified" });
    const token = verification!.text.match(/token=([a-zA-Z0-9_-]+)/)?.[1];
    assert.ok(token);
    assert.equal((await verifyEmailWithToken({ token })).ok, true);
    assert.ok((await getUserAuthGate(user.id))?.emailVerified instanceof Date);
    assert.equal((await authenticateWithPassword({ email, password })).ok, true);
    assert.equal(messages.filter(m => m.to !== email).length, 2);
  });

  it("records the proof at Google signup and reports verified status without another confirmation link", async t => {
    const messages = registrationFixture(t);
    const emailVerified = new Date();
    const created = await registerVerifiedGoogleUser({ email, emailVerified, name: null, image: null });
    assert.equal(user.status, "ACTIVE");
    assert.equal(created.emailVerified, emailVerified);
    assert.equal(messages.length, 2);
    assert.ok(messages.every(m => m.to !== email && m.text.includes("Google confirmó el correo")));
    assert.ok(messages.every(m => m.text.includes("Sin informar") && !m.text.includes("token=")));
  });

  it("preserves verification delivery when the superadmin lookup fails", async t => {
    const messages = registrationFixture(t);
    const warning = t.mock.method(console, "warn", () => {});
    stub(prisma.user, "findMany", async () => { throw new Error("unavailable"); });
    const result = await registerWithEmailPassword({ email, password, confirmPassword: password, name: undefined });
    assert.ok(result.ok && result.dispatch.dispatched);
    assert.deepEqual(messages.map(m => m.to), [email]);
    assert.equal(warning.mock.callCount(), 1);
  });

  it("prioritizes the confirmation and isolates a delivery failure to one admin", async t => {
    const messages = registrationFixture(t, "admin@example.org");
    const warning = t.mock.method(console, "warn", () => {});
    const result = await registerWithEmailPassword({ email, password, confirmPassword: password, name: undefined });
    assert.ok(result.ok && result.dispatch.dispatched);
    assert.equal(messages[0]?.to, email);
    assert.deepEqual(messages.slice(1).map(m => m.to).sort(), ["admin@example.org", "second@example.org"]);
    assert.equal(warning.mock.callCount(), 1);
    assert.equal(user.emailVerified, null);
  });

  it("reports the new pending registration even if delivery to the customer fails", async t => {
    const messages = registrationFixture(t, email);
    const result = await registerWithEmailPassword({ email, password, confirmPassword: password, name: undefined });
    assert.ok(result.ok && !result.dispatch.dispatched);
    assert.equal(messages.filter(m => m.text.includes("pendiente de confirmación")).length, 2);
    assert.equal(user.status, "INVITED");
    assert.equal(user.emailVerified, null);
  });

  it("does not announce a second registration if another request won the insert", async t => {
    const messages = registrationFixture(t);
    stub(prisma.user, "create", async () => { throw Object.assign(new Error("duplicate"), { code: "P2002" }); });
    const result = await registerWithEmailPassword({ email, password, confirmPassword: password, name: undefined });
    assert.ok(result.ok);
    assert.deepEqual(messages, []);
  });

  function addToken(purpose: "email-verify" | "password-reset", raw = rawToken, expires?: Date) {
    tokens.push({
      identifier: authTokenIdentifier(purpose, email), token: hashAuthToken(raw),
      expires: expires ?? new Date(Date.now() + 60_000),
    });
  }

  it("verifies once and activates an invited account", async () => {
    addToken(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY);
    assert.deepEqual(await verifyEmailWithToken({ token: rawToken }), { ok: true });
    assert.equal(user.status, "ACTIVE");
    assert.ok(user.emailVerified);
    assert.equal(tokens.length, 0);
    assert.equal((await verifyEmailWithToken({ token: rawToken })).ok, false);
    assert.equal(userWrites, 1);
  });

  it("rejects expired tokens and tokens from another purpose", async () => {
    addToken(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY, rawToken, new Date(Date.now() - 1));
    assert.equal((await verifyEmailWithToken({ token: rawToken })).ok, false);
    tokens = [];
    addToken(AUTH_TOKEN_PURPOSE.PASSWORD_RESET);
    assert.equal((await verifyEmailWithToken({ token: rawToken })).ok, false);
    assert.equal(userWrites, 0);
  });

  for (const status of ["SUSPENDED", "INACTIVE"] as const) {
    it(`verification preserves an existing ${status} account`, async () => {
      addToken(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY);
      user.status = status;
      assert.equal((await verifyEmailWithToken({ token: rawToken })).ok, false);
      assert.equal(user.status, status);
      assert.equal(userWrites, 0);
    });
  }

  it("does not reactivate an account suspended after the verification read", async () => {
    addToken(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY);
    mutateAfterRead = () => { user.status = "SUSPENDED"; };
    assert.equal((await verifyEmailWithToken({ token: rawToken })).ok, false);
    assert.equal(user.status, "SUSPENDED");
    assert.equal(userWrites, 0);
    assert.equal(tokens.length, 0);
  });

  it("rolls token consumption back if verification cannot update the user", async () => {
    addToken(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY);
    failUserUpdate = true;
    await assert.rejects(() => verifyEmailWithToken({ token: rawToken }), /User write failed/);
    assert.equal(tokens.length, 1);
    assert.equal(user.status, "INVITED");
  });

  it("resets the password once, revokes prior links and sends a single security notice", async t => {
    const from = process.env.RESEND_FROM_EMAIL;
    process.env.RESEND_FROM_EMAIL = "test@example.org";
    process.env.RESEND_API_KEY = "fixture-only";
    t.after(() => {
      if (from === undefined) delete process.env.RESEND_FROM_EMAIL;
      else process.env.RESEND_FROM_EMAIL = from;
    });
    const notices: { to: string; subject: string; text: string }[] = [];
    t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
      notices.push(JSON.parse(String(init.body)));
      return Response.json({ id: "simulated" });
    });
    addToken(AUTH_TOKEN_PURPOSE.PASSWORD_RESET);
    addToken(AUTH_TOKEN_PURPOSE.PASSWORD_RESET, "b".repeat(43));
    addToken(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY, "c".repeat(43));
    tokens.push({ identifier: "email-change:user:pending", token: "pending", expires: new Date(Date.now() + 60_000) });
    assert.deepEqual(await resetPasswordWithToken({
      token: rawToken, password, confirmPassword: password,
    }), { ok: true });
    assert.equal(user.status, "ACTIVE");
    assert.ok(user.emailVerified);
    assert.ok(user.passwordUpdatedAt);
    assert.equal(await compare(password, user.passwordHash!), true);
    assert.equal(tokens.length, 0);
    assert.equal((await resetPasswordWithToken({
      token: rawToken, password, confirmPassword: password,
    })).ok, false);
    assert.equal(userWrites, 1);
    assert.equal(notices.length, 1);
    assert.equal(notices[0]?.to, email);
    assert.match(notices[0]!.subject, /cambió tu contraseña/);
    assert.ok(!notices[0]!.text.includes(password) && !notices[0]!.text.includes(rawToken));
  });

  it("does not reactivate an account suspended during reset", async () => {
    addToken(AUTH_TOKEN_PURPOSE.PASSWORD_RESET);
    mutateAfterRead = () => { user.status = "SUSPENDED"; };
    assert.equal((await resetPasswordWithToken({
      token: rawToken, password, confirmPassword: password,
    })).ok, false);
    assert.equal(user.status, "SUSPENDED");
    assert.equal(user.passwordHash, "previous-hash");
  });

  it("rolls reset token consumption back on a failed password write", async () => {
    addToken(AUTH_TOKEN_PURPOSE.PASSWORD_RESET);
    failUserUpdate = true;
    await assert.rejects(() => resetPasswordWithToken({
      token: rawToken, password, confirmPassword: password,
    }), /User write failed/);
    assert.equal(tokens.length, 1);
    assert.equal(user.passwordHash, "previous-hash");
  });

  it("allows only one concurrent verification of the same token", async () => {
    addToken(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY);
    const results = await Promise.all([
      verifyEmailWithToken({ token: rawToken }), verifyEmailWithToken({ token: rawToken }),
    ]);
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.equal(userWrites, 1);
  });

  it("serializes reset issuance so concurrent requests respect the cooldown", async () => {
    const results = await Promise.all([requestPasswordReset({ email }), requestPasswordReset({ email })]);
    assert.equal(results.every((result) => result.ok), true);
    assert.equal(lockAcquisitions, 2);
    assert.equal(tokenCreates, 1);
    assert.equal(tokens.length, 1);
    assert.equal(tokens[0]?.identifier, authTokenIdentifier(AUTH_TOKEN_PURPOSE.PASSWORD_RESET, email));
    assert.notEqual(tokens[0]?.token, rawToken);
  });

  it("clears an attacker-chosen stub password atomically after Google proof", async () => {
    addToken(AUTH_TOKEN_PURPOSE.EMAIL_VERIFY);
    assert.deepEqual(await takeoverUnverifiedCredentialsStub({ email }), { userId: "user", tookOver: true });
    assert.equal(user.passwordHash, null);
    assert.equal(user.status, "ACTIVE");
    assert.ok(user.passwordUpdatedAt);
    assert.equal(tokens.length, 0);
  });

  it("does not take over a stub suspended after the Google lookup", async () => {
    mutateAfterRead = () => { user.status = "SUSPENDED"; };
    assert.deepEqual(await takeoverUnverifiedCredentialsStub({ email }), { userId: "user", tookOver: false });
    assert.equal(user.status, "SUSPENDED");
    assert.equal(user.passwordHash, "previous-hash");
  });

  it("does not clear a password reset after the Google lookup", async () => {
    mutateAfterRead = () => {
      user.status = "ACTIVE";
      user.emailVerified = new Date();
      user.passwordHash = "owner-new-hash";
    };
    assert.deepEqual(await takeoverUnverifiedCredentialsStub({ email }), { userId: "user", tookOver: false });
    assert.equal(user.passwordHash, "owner-new-hash");
  });
});
