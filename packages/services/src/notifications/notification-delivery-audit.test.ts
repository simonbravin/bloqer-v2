import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { prisma } from "@bloqer/database";
import { listEmailDeliveryLogs } from "../email-delivery/email-delivery-log.service";
import { clearProjectAccessModeCache } from "../security/access";
import type { ServiceContext } from "../types";
import { runNotificationDigestForTenant } from "./notification-digest.service";
import { sendNotificationEmail, sendNotificationEmailAsSystem } from "./notification-email.service";
import { createOperationalNotificationOnce } from "./notification.service";
import { runOperationalAlert } from "./operational-alerts-runner.service";

const ctx: ServiceContext = {
  tenantId: "tenant", companyId: "company", actorUserId: "admin", roles: ["ADMIN"],
};

function stub(t: TestContext, delegate: object, method: string, replacement: unknown) {
  const target = delegate as Record<string, unknown>;
  const original = target[method];
  target[method] = replacement;
  t.after(() => { target[method] = original; });
}

for (const outcome of ["accepted", "unconfirmed", "rejected"] as const) {
test(`digest validates access and records ${outcome} without an unsafe retry`, async (t) => {
  clearProjectAccessModeCache();
  t.after(clearProjectAccessModeCache);
  stub(t, prisma.tenant, "findFirst", async () => ({ id: "tenant", name: "Fixture", timezone: "America/Argentina/Buenos_Aires" }));
  stub(t, prisma.tenant, "findUnique", async () => ({ projectAccessMode: "MEMBERSHIP_SCOPED" }));
  stub(t, prisma.tenantNotificationEmailPolicy, "upsert", async () => ({
    tenantId: "tenant", leadershipDailyFlowEmailCc: false, digestEnabledDefault: true, digestHourLocal: 7,
  }));
  const user = { email: "admin@example.test", name: "Synthetic Admin" };
  stub(t, prisma.userMembership, "findMany", async ({ where }: { where: Record<string, unknown> }) => {
    assert.deepEqual(where.user, { status: "ACTIVE" });
    assert.deepEqual(where.OR, [{ companyId: null }, { company: { tenantId: "tenant", status: "ACTIVE" } }]);
    return [{ userId: "admin", companyId: null, roles: ["ADMIN"], user }];
  });
  stub(t, prisma.userMembership, "findFirst", async () => ({ companyId: null, roles: ["ADMIN"], user }));
  stub(t, prisma.company, "findMany", async () => [{ id: "company" }]);
  stub(t, prisma.userNotificationEmailPreference, "findUnique", async () => null);
  stub(t, prisma.tenantModuleSetting, "findMany", async () =>
    ["PROCUREMENT", "PURCHASE_REQUESTS", "PURCHASE_ORDERS", "JOBSITE_LOG", "CERTIFICATIONS", "SUBCONTRACTS"].map(
      (moduleKey) => ({ moduleKey, isEnabled: false }),
    ));
  stub(t, prisma.project, "findMany", async ({ where }: { where: unknown }) => {
    assert.deepEqual(where, { tenantId: "tenant", OR: [{ companyId: "company" }, { companyId: null }] });
    return [{ id: "allowed-project" }];
  });
  stub(t, prisma.notification, "count", async ({ where }: { where: Record<string, unknown> }) => {
    assert.deepEqual(where.AND, [
      { OR: [{ companyId: "company" }, { companyId: null }] },
      { OR: [{ projectId: null }, { projectId: { in: ["allowed-project"] } }] },
    ]);
    assert.equal(where.recipientUserId, "admin");
    assert.ok(where.type);
    return 2;
  });
  stub(t, prisma.emailDeliveryLog, "findMany", async () => []);
  stub(t, prisma, "$transaction", async (run: (db: typeof prisma) => Promise<unknown>) => run(prisma));
  stub(t, prisma, "$executeRaw", async () => 1);
  stub(t, prisma.emailDeliveryLog, "create", async ({ data }: { data: Record<string, unknown> }) => {
    assert.equal(data.companyId, "company");
    assert.equal(data.idempotencyKey, "notification-digest:tenant:admin:2026-11-05");
    return { id: "digest-log" };
  });
  stub(t, prisma.emailDeliveryLog, "findFirst", async () => ({ id: "digest-log", status: "PENDING" }));
  stub(t, prisma.emailDeliveryLog, "update", async () => ({ id: "digest-log" }));
  const writes: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = [];
  stub(t, prisma.emailDeliveryLog, "updateMany", async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => { writes.push(args); return { count: 1 }; });
  let posts = 0;
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    assert.equal(new Headers(init?.headers).get("idempotency-key"), "notification-digest:tenant:admin:2026-11-05");
    posts++;
    if (outcome === "unconfirmed") throw new Error("synthetic connection lost");
    if (outcome === "rejected") return Response.json({ name: "validation_error", message: "Synthetic rejection" }, { status: 422 });
    return Response.json({ id: "simulated-confirmation" });
  });
  const oldKey = process.env.RESEND_API_KEY;
  const oldFrom = process.env.RESEND_FROM_EMAIL;
  process.env.RESEND_API_KEY = "fixture-only";
  process.env.RESEND_FROM_EMAIL = "fixture@example.test";
  t.after(() => {
    if (oldKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = oldKey;
    if (oldFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = oldFrom;
  });
  const result = await runNotificationDigestForTenant("tenant", new Date("2026-11-05T10:05:00.000Z"));
  assert.deepEqual(result, { tenantId: "tenant", ok: outcome === "accepted", sent: outcome === "accepted" ? 1 : 0, skipped: 0, errors: outcome === "accepted" ? 0 : 1 });
  assert.equal(posts, 1);
  if (outcome !== "accepted") {
    const last = writes.at(-1)!;
    assert.deepEqual(last.where, { id: "digest-log", tenantId: "tenant", status: "PENDING", providerMessageId: null });
    if (outcome === "unconfirmed") {
      assert.equal(last.data.status, undefined);
      assert.equal(last.data.errorMessage, "delivery_unconfirmed");
      stub(t, prisma.emailDeliveryLog, "findMany", async ({ where }: { where: Record<string, unknown> }) => where.idempotencyKey ? [{ id: "digest-log", status: "PENDING", providerMessageId: null, errorMessage: "delivery_unconfirmed", skippedReason: null }] : []);
      const retry = await runNotificationDigestForTenant("tenant", new Date("2026-11-05T12:05:00Z"), { forceHourMatch: true });
      assert.equal(retry.skipped, 1);
      assert.equal(posts, 1);
    } else {
      assert.equal(last.data.status, "FAILED");
      assert.match(String(last.data.errorMessage), /^provider_rejected: /);
    }
  }
});

}

test("T32 payment email contains the reviewed commercial detail only, and respects subsequent revocation", async t => {
  const recipient = { companyId: "company", roles: ["PROCUREMENT"], user: { email: "buyer@example.test" } };
  const body = "Pago de 40,00 ARS a Ferretería\nFP-00001 · Total del comprobante 100,00 ARS\nÍtems facturados\n• Cal · Cant. 2 · 100,00 ARS";
  const notice = {
    id: "payment", tenantId: "tenant", companyId: "company", projectId: null, recipientUserId: "buyer",
    title: "Pago confirmado · FP-00001", type: "PAYMENT_CONFIRMED", status: "UNREAD", body,
    linkedEntityType: "SUPPLIER_INVOICE", linkedEntityId: "invoice", actionUrl: "/finanzas/facturas-proveedor/invoice",
  };
  let invoiceReads = 0;
  let revokeDuringSend = false;
  let channel = "IN_APP_AND_EMAIL";
  let switchDuringSend = false;
  stub(t, prisma.notification, "findFirst", async () => notice);
  stub(t, prisma.tenant, "findFirst", async () => ({ name: "Organización" }));
  stub(t, prisma.company, "findFirst", async () => ({
    name: "Empresa", procurementSettings: { apPaymentNotificationChannel: channel },
  }));
  stub(t, prisma.supplierInvoice, "findFirst", async () => { invoiceReads++; return null; });
  stub(t, prisma.userMembership, "findFirst", async () => ({ ...recipient, roles: [...recipient.roles] }));
  stub(t, prisma.tenantModuleSetting, "findMany", async () => []);
  stub(t, prisma.tenantNotificationEmailPolicy, "upsert", async () => ({ tenantId: "tenant", leadershipDailyFlowEmailCc: false }));
  stub(t, prisma.userNotificationEmailPreference, "findUnique", async () => ({ emailEnabled: true }));
  stub(t, prisma.emailDeliveryLog, "create", async () => {
    if (revokeDuringSend) recipient.roles = ["PROJECT_VIEWER"];
    if (switchDuringSend) channel = "IN_APP";
    return { id: "log" };
  });
  stub(t, prisma.emailDeliveryLog, "findFirst", async () => ({ id: "log", status: "PENDING" }));
  stub(t, prisma.emailDeliveryLog, "update", async () => ({ id: "log" }));
  const delivered: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    delivered.push(String(init?.body));
    return Response.json({ id: "simulated-confirmation" });
  });
  for (const [key, value] of Object.entries({ RESEND_API_KEY: "fixture-only", RESEND_FROM_EMAIL: "fixture@example.test", APP_URL: "https://example.test" })) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const dispatch = () => sendNotificationEmailAsSystem(notice.id, ctx);
  await dispatch();
  assert.equal(delivered.length, 1);
  assert.match(delivered[0]!, /Pago de 40,00 ARS a Ferretería/);
  assert.match(delivered[0]!, /Cal · Cant\. 2 · 100,00 ARS/);
  assert.doesNotMatch(delivered[0]!, /Saldo|facturas-proveedor|Ver factura/);
  notice.body = "Se confirmó el pago de 40.00 ARS de FP-00001 desde Banco privado.";
  await dispatch();
  assert.equal(delivered.length, 2);
  assert.doesNotMatch(delivered[1]!, /Banco privado|facturas-proveedor/);
  switchDuringSend = true;
  await dispatch();
  await dispatch();
  assert.equal(delivered.length, 2, "D-070 applies to pending sends and retries");
  switchDuringSend = false;
  channel = "IN_APP_AND_EMAIL";
  revokeDuringSend = true;
  await dispatch();
  await dispatch();
  assert.equal(delivered.length, 2);
  assert.equal(invoiceReads, 0);
});

test("T43 a former payer cannot receive a pending payable by email after moving to procurement", async t => {
  stub(t, prisma.notification, "findFirst", async () => ({
    id: "pending", tenantId: "tenant", companyId: "company", recipientUserId: "buyer", projectId: "project",
    status: "UNREAD", type: "PAYABLE_READY_TO_PAY", title: "Listo para pagar",
  }));
  stub(t, prisma.userMembership, "findFirst", async () => ({
    companyId: "company", roles: ["PROCUREMENT"], user: { email: "buyer@example.test" },
  }));
  stub(t, prisma.tenantModuleSetting, "findMany", async () => []);
  stub(t, prisma.project, "findFirst", async () => assert.fail("check current payment role before resolving the source"));
  stub(t, prisma.emailDeliveryLog, "create", async () => ({ id: "log" }));
  const result = await sendNotificationEmailAsSystem("pending", ctx);
  assert.equal(result.skipped, "recipient_not_in_tenant");
});

test("an anchored admin cannot dispatch a foreign-company notification by id", async (t) => {
  stub(t, prisma.notification, "findFirst", async () => ({
    id: "notification", tenantId: "tenant", companyId: "other-company", recipientUserId: "recipient",
    status: "UNREAD", type: "PAYABLE_OVERDUE",
  }));
  stub(t, prisma.userMembership, "findFirst", async () => assert.fail("must authorize before resolving recipient"));
  await assert.rejects(sendNotificationEmail("notification", ctx), /No podés enviar/);
});

test("email history applies company scope even when filtering a non-scheduled delivery", async (t) => {
  stub(t, prisma.userMembership, "findMany", async () => [{ userId: "own-user" }]);
  stub(t, prisma.emailDeliveryLog, "findMany", async ({ where }: { where: Record<string, unknown> }) => {
    assert.deepEqual(where, {
      tenantId: "tenant",
      emailType: "NOTIFICATION",
      OR: [{ companyId: "company" }, { companyId: null, recipientUserId: { in: ["own-user"] } }],
    });
    return [];
  });
  assert.deepEqual(await listEmailDeliveryLogs({ emailType: "NOTIFICATION" }, ctx), []);
});

test("manual operational alerts cannot enumerate or mutate the finance source when the gate is disabled", async (t) => {
  stub(t, prisma.tenantModuleSetting, "findMany", async () => [{ moduleKey: "AP", isEnabled: false }]);
  stub(t, prisma.payable, "findMany", async () => assert.fail("AP must remain untouched"));
  const result = await runOperationalAlert("overduePayables", ctx);
  assert.deepEqual(result, { alertType: "overduePayables", checkedCount: 0, createdCount: 0, skippedCount: 0, errors: [] });
});

test("operational alert reserves the rolling dedupe key and checks history in the same transaction", async (t) => {
  const order: string[] = [];
  const db = {
    $executeRaw: async ({ sql, values }: { sql: string; values: unknown[] }) => {
      assert.match(sql, /pg_advisory_xact_lock/);
      assert.match(String(values[1]), /"recipientUserId":"recipient"/);
      order.push("lock");
    },
    notification: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.tenantId, "tenant");
        assert.equal(where.linkedEntityId, "invoice");
        assert.deepEqual(where.status, { not: "ARCHIVED" });
        order.push("query");
        return { id: "existing" };
      },
      create: async () => assert.fail("duplicate must not insert"),
    },
  };
  stub(t, prisma, "$transaction", async (run: (tx: typeof db) => Promise<unknown>) => run(db));
  assert.equal(await createOperationalNotificationOnce({
    tenantId: "tenant", recipientUserId: "recipient", linkedEntityId: "invoice",
    linkedEntityType: "SUPPLIER_INVOICE", type: "PAYABLE_OVERDUE", title: "Fixture", body: "Fixture",
  }), null);
  assert.deepEqual(order, ["lock", "query"]);
});
