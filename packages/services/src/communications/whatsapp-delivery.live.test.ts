import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { prisma } from "@bloqer/database";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import type { ServiceContext } from "../types";
import { configureWhatsAppConnection, disableWhatsAppConnection, getWhatsAppAdministration, getWhatsAppCompanySelection, optOutWhatsAppRecipient, recordWhatsAppConsent } from "./whatsapp-admin.service";
import { beginWhatsAppDispatch, claimWhatsAppDelivery, completeWhatsAppDispatch, getWhatsAppSourceFingerprint, prepareWhatsAppDelivery, recoverWhatsAppAttempts, retryRejectedWhatsAppDelivery } from "./whatsapp-delivery.service";
import { ingestWhatsAppWebhook, reconcileWhatsAppEvents } from "./whatsapp-status.service";

describe("D-151 durable WhatsApp on disposable SQL (no external network)", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  const tenantId = randomUUID(), foreignTenantId = randomUUID(), companyId = randomUUID(), otherCompanyId = randomUUID(), foreignCompanyId = randomUUID();
  const actorUserId = randomUUID(), supplierId = randomUUID(), projectId = randomUUID();
  const ctx: ServiceContext = { tenantId, companyId, actorUserId, roles: ["OWNER"] };
  const env = { BLOQER_WHATSAPP_ENABLED: "true", WHATSAPP_GRAPH_VERSION: "v26.0", WHATSAPP_CREDENTIAL_KEY_VERSION: "ci", WHATSAPP_CREDENTIAL_KEYS: JSON.stringify({ ci: randomBytes(32).toString("hex") }), WHATSAPP_APP_SECRET: randomBytes(32).toString("hex"), WHATSAPP_VERIFY_TOKEN: randomBytes(32).toString("hex") };
  const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  let verified = false, sequence = 0;
  const tenants = { in: [tenantId, foreignTenantId] };
  before(async () => {
    await assertAuditDatabaseIdentity(prisma); verified = true;
    Object.assign(process.env, env);
    await prisma.tenant.createMany({ data: [tenantId, foreignTenantId].map(id => ({ id, name: "WhatsApp synthetic", slug: `wa-${id}`, projectAccessMode: "MEMBERSHIP_SCOPED" as const })) });
    await prisma.company.createMany({ data: [{ id: companyId, tenantId, name: "Company A" }, { id: otherCompanyId, tenantId, name: "Company B" }, { id: foreignCompanyId, tenantId: foreignTenantId, name: "Foreign" }] });
    await prisma.user.create({ data: { id: actorUserId, email: `${actorUserId}@example.invalid`, status: "ACTIVE" } });
    await prisma.userMembership.createMany({ data: [{ tenantId, userId: actorUserId, roles: ["OWNER"] }, { tenantId: foreignTenantId, userId: actorUserId, roles: ["OWNER"] }] });
    await prisma.contact.create({ data: { id: supplierId, tenantId, legalName: "Synthetic supplier" } });
    await prisma.contactRole.create({ data: { tenantId, contactId: supplierId, role: "SUPPLIER" } });
    await prisma.project.create({ data: { id: projectId, tenantId, companyId: null, clientContactId: supplierId, code: randomUUID(), name: "Shared project", status: "ACTIVE", country: "AR" } });
  });
  after(async () => {
    for (const [k, v] of Object.entries(previous)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    if (!verified) return;
    try {
      await prisma.$transaction(async db => {
        await db.whatsAppDeliveryEvent.deleteMany({ where: { tenantId: tenants } });
        await db.whatsAppDeliveryAttempt.deleteMany({ where: { tenantId: tenants } });
        await db.whatsAppDelivery.deleteMany({ where: { tenantId: tenants } });
        await db.whatsAppRecipient.deleteMany({ where: { tenantId: tenants } });
        await db.whatsAppConnection.deleteMany({ where: { tenantId: tenants } });
        await db.documentAttachment.deleteMany({ where: { tenantId: tenants } });
        await db.notification.deleteMany({ where: { tenantId: tenants } });
        await db.purchaseOrder.deleteMany({ where: { tenantId: tenants } });
        await db.auditLog.deleteMany({ where: { tenantId: tenants } });
        await db.projectMembership.deleteMany({ where: { tenantId: tenants } });
        await db.project.deleteMany({ where: { tenantId: tenants } });
        await db.contactRole.deleteMany({ where: { tenantId: tenants } });
        await db.contact.deleteMany({ where: { tenantId: tenants } });
        await db.userMembership.deleteMany({ where: { tenantId: tenants } });
        await db.tenantModuleSetting.deleteMany({ where: { tenantId: tenants } });
        await db.company.deleteMany({ where: { tenantId: tenants } });
        await db.tenant.deleteMany({ where: { id: tenants } });
        await db.user.delete({ where: { id: actorUserId } });
      }, { timeout: 30_000 });
    } finally { await prisma.$disconnect(); }
  });
  async function connect(context = ctx) {
    const active = await prisma.whatsAppConnection.findFirst({ where: { tenantId: context.tenantId, companyId: context.companyId!, status: "ACTIVE" } });
    if (active) return active;
    const phoneNumberId = `99${String(++sequence).padStart(10, "0")}`, wabaId = `88${String(sequence).padStart(10, "0")}`;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => { assert.ok(url.startsWith(`https://graph.facebook.com/v26.0/${wabaId}/phone_numbers?`)); return Response.json({ data: [{ id: phoneNumberId, display_phone_number: "+54 9 1112345678", status: "CONNECTED" }] }); }) as typeof fetch;
    try {
      const result = await configureWhatsAppConnection({ phoneNumberId, wabaId, accessToken: "synthetic-not-real-token" }, context);
      return prisma.whatsAppConnection.findUniqueOrThrow({ where: { id: result.id } });
    } finally { globalThis.fetch = originalFetch; }
  }
  async function fixture(context = ctx) {
    const connection = await connect(context);
    const recipient = await recordWhatsAppConsent({ connectionId: connection.id, contactId: supplierId, recipientUserId: null, phoneNumber: "5491112345678", consentEvidence: "Synthetic consent for disposable CI" }, context);
    const order = await prisma.purchaseOrder.create({ data: { tenantId, companyId: context.companyId!, projectId, supplierContactId: supplierId, number: ++sequence, issueDate: new Date("2026-11-01"), status: "APPROVED" } });
    const document = await prisma.documentAttachment.create({ data: { tenantId, companyId: context.companyId!, projectId, originalFileName: "OC.pdf", fileName: "OC.pdf", mimeType: "application/pdf", sizeBytes: 100, storageProvider: "R2", storageKey: `${tenantId}/${projectId}/${randomUUID()}/oc.pdf`, linkedEntityType: "PURCHASE_ORDER", linkedEntityId: order.id, contentSha256: "a".repeat(64), uploadedBy: actorUserId } });
    const source = { purchaseOrderId: order.id, notificationId: null, documentId: document.id, documentSha256: document.contentSha256 };
    const sourceHash = await getWhatsAppSourceFingerprint(source, recipient.id, context);
    const input = { ...source, requestKey: randomUUID(), recipientId: recipient.id, templateName: "synthetic_order", templateLanguage: "es_AR", snapshot: { version: 1 as const, to: "5491112345678", sourceHash, bodyParameters: ["OC"], filename: "OC.pdf" } };
    const delivery = await prepareWhatsAppDelivery(input, context);
    return { connection, recipient, order, document, input, delivery, context };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  async function start(f: Fixture) {
    const lease = await claimWhatsAppDelivery(f.delivery.id, f.context); assert.ok(lease);
    assert.ok(await beginWhatsAppDispatch(f.delivery.id, lease, f.context, "12345")); return lease;
  }
  async function callback(f: Fixture, token: string | null, messageId: string, status = "sent", overrides: Record<string, unknown> = {}) {
    const body = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: f.connection.wabaId, changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: f.connection.phoneNumberId }, statuses: [{ id: messageId, status, timestamp: "1790000000", recipient_id: "5491112345678", ...(token ? { biz_opaque_callback_data: token } : {}), ...overrides }] } }] }] }));
    return ingestWhatsAppWebhook(body, `sha256=${createHmac("sha256", env.WHATSAPP_APP_SECRET).update(body).digest("hex")}`);
  }
  it("stores encrypted credentials, scopes administration and never returns credentials", async () => {
    const c = await connect(); const other = await connect({ ...ctx, companyId: otherCompanyId });
    assert.ok(c.accessTokenCiphertext && !c.accessTokenCiphertext.includes("synthetic-not-real-token"));
    const view = await getWhatsAppAdministration(ctx);
    assert.ok(!JSON.stringify(view).includes("accessToken")); assert.ok(!view.connections.some(row => row.id === other.id));
    await assert.rejects(() => disableWhatsAppConnection(other.id, ctx));
    await assert.rejects(() => recordWhatsAppConsent({ connectionId: other.id, contactId: supplierId, recipientUserId: null, phoneNumber: "5491112345678", consentEvidence: "Synthetic permission" }, ctx));
    await prisma.userMembership.update({ where: { userId_tenantId: { userId: actorUserId, tenantId } }, data: { roles: ["VIEWER"] } });
    try { await assert.rejects(() => getWhatsAppAdministration(ctx)); }
    finally { await prisma.userMembership.update({ where: { userId_tenantId: { userId: actorUserId, tenantId } }, data: { roles: ["OWNER"] } }); }
  });
  it("identical concurrent requests persist one intention and one active attempt; changed payload conflicts", async () => {
    const f = await fixture();
    const replies = await Promise.all([prepareWhatsAppDelivery(f.input, ctx), prepareWhatsAppDelivery(f.input, ctx)]);
    assert.ok(replies.every(r => r.id === f.delivery.id && r.replay));
    assert.equal(await prisma.whatsAppDeliveryAttempt.count({ where: { deliveryId: f.delivery.id } }), 1);
    await assert.rejects(() => prepareWhatsAppDelivery({ ...f.input, snapshot: { ...f.input.snapshot, bodyParameters: ["Changed"] } }, ctx));
    await assert.rejects(() => claimWhatsAppDelivery(f.delivery.id, { ...ctx, companyId: otherCompanyId }));
    await assert.rejects(() => claimWhatsAppDelivery(f.delivery.id, { ...ctx, tenantId: foreignTenantId, companyId: foreignCompanyId }));
  });
  it("global administrators choose an active company while scoped, stale and foreign selections are denied", async () => {
    const globalCtx = { ...ctx, companyId: null };
    const selection = await getWhatsAppCompanySelection(globalCtx);
    assert.equal(selection.company, null); assert.equal(selection.companies.length, 2);
    assert.equal((await getWhatsAppCompanySelection(globalCtx, otherCompanyId)).company?.id, otherCompanyId);
    await assert.rejects(() => getWhatsAppCompanySelection(globalCtx, foreignCompanyId));
    await assert.rejects(() => getWhatsAppCompanySelection(ctx, otherCompanyId));
    const memberKey = { userId_tenantId: { userId: actorUserId, tenantId } };
    await prisma.userMembership.update({ where: memberKey, data: { companyId } });
    try {
      const scoped = await getWhatsAppCompanySelection(globalCtx);
      assert.equal(scoped.companies.length, 1); assert.equal(scoped.company?.id, companyId);
      await assert.rejects(() => getWhatsAppCompanySelection(globalCtx, otherCompanyId));
      await assert.rejects(() => getWhatsAppCompanySelection({ ...ctx, companyId: otherCompanyId }, otherCompanyId));
      await prisma.userMembership.update({ where: memberKey, data: { roles: ["VIEWER"] } });
      await assert.rejects(() => getWhatsAppCompanySelection(globalCtx));
    } finally { await prisma.userMembership.update({ where: memberKey, data: { companyId: null, roles: ["OWNER"] } }); }
    await prisma.company.update({ where: { id: otherCompanyId }, data: { status: "INACTIVE" } });
    try {
      assert.equal((await getWhatsAppCompanySelection(globalCtx)).company?.id, companyId);
      await assert.rejects(() => getWhatsAppCompanySelection(globalCtx, otherCompanyId));
    } finally { await prisma.company.update({ where: { id: otherCompanyId }, data: { status: "ACTIVE" } }); }
  });
  it("an active consent behind more than 100 renewals stays reachable and revocable", async () => {
    const f = await fixture(), now = new Date(Date.now() + 1000);
    await prisma.whatsAppRecipient.createMany({ data: Array.from({ length: 105 }, () => ({ tenantId, companyId, connectionId: f.connection.id, contactId: supplierId, phoneNumber: "5491112345678", consentGrantedAt: now, consentEvidence: "Synthetic historical renewal", optedOutAt: now, createdAt: now })) });
    const first = await getWhatsAppAdministration(ctx);
    assert.equal(first.recipients.length, 50); assert.ok(first.recipientHasMore);
    assert.ok(!first.recipients.some(r => r.id === f.recipient.id));
    let foundPage = 0;
    for (let page = 2; page <= Math.ceil(first.recipientTotal / 50); page++) {
      const batch = await getWhatsAppAdministration(ctx, 1, page);
      if (batch.recipients.some(r => r.id === f.recipient.id && !r.optedOut)) { foundPage = page; break; }
    }
    assert.ok(foundPage >= 3);
    await optOutWhatsAppRecipient(f.recipient.id, ctx);
    assert.ok((await getWhatsAppAdministration(ctx, 1, foundPage)).recipients.find(r => r.id === f.recipient.id)?.optedOut);
    assert.ok(!(await getWhatsAppAdministration({ ...ctx, companyId: otherCompanyId })).recipients.some(r => r.id === f.recipient.id));
  });
  it("two workers get one lease; stale lease cannot open the POST and expired PREPARED can recover", async () => {
    const f = await fixture();
    const leases = await Promise.all([claimWhatsAppDelivery(f.delivery.id, ctx), claimWhatsAppDelivery(f.delivery.id, ctx)]);
    const first = leases.find(Boolean)!; assert.equal(leases.filter(Boolean).length, 1);
    await prisma.whatsAppDeliveryAttempt.update({ where: { id: first.attemptId }, data: { leaseUntil: new Date(0) } });
    const next = await claimWhatsAppDelivery(f.delivery.id, ctx); assert.ok(next);
    assert.equal(await beginWhatsAppDispatch(f.delivery.id, first, ctx, "12345"), null);
    assert.ok(await beginWhatsAppDispatch(f.delivery.id, next, ctx, "12345"));
    assert.equal(await beginWhatsAppDispatch(f.delivery.id, next, ctx, "12345"), null);
  });
  it("crash after DISPATCHING becomes UNKNOWN and is never eligible for blind retry", async () => {
    const f = await fixture(), lease = await start(f);
    await prisma.whatsAppDeliveryAttempt.update({ where: { id: lease.attemptId }, data: { leaseUntil: new Date(0) } });
    const recovered = await recoverWhatsAppAttempts(ctx); assert.ok(recovered.uncertain >= 1);
    assert.equal((await prisma.whatsAppDeliveryAttempt.findUniqueOrThrow({ where: { id: lease.attemptId } })).status, "UNKNOWN");
    assert.equal(await claimWhatsAppDelivery(f.delivery.id, ctx), null);
    await assert.rejects(() => retryRejectedWhatsAppDelivery(f.delivery.id, lease.attemptId, ctx));
  });
  it("callback before HTTP completion wins; duplicate and out-of-order states preserve evidence", async () => {
    const f = await fixture(), lease = await start(f), messageId = `wamid.${randomUUID()}`;
    assert.equal((await callback(f, lease.callbackToken, messageId, "read")).ok, true);
    await completeWhatsAppDispatch(f.delivery.id, ctx as { tenantId: string; companyId: string }, lease, { kind: "unconfirmed", reason: "transport" });
    await callback(f, lease.callbackToken, messageId, "read"); await callback(f, lease.callbackToken, messageId, "sent");
    const row = await prisma.whatsAppDeliveryAttempt.findUniqueOrThrow({ where: { id: lease.attemptId }, include: { events: true } });
    assert.equal(row.status, "ACCEPTED"); assert.equal(row.providerMessageId, messageId); assert.equal(row.events.length, 2);
    const view = await getWhatsAppAdministration(ctx); const summary = view.history.find(d => d.id === f.delivery.id)!.attempts[0]!;
    assert.equal(summary.progress, "read"); assert.equal(summary.deliveredAt, null);
    assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: f.order.id } })).status, "APPROVED");
  });
  it("cross-company tokens, mismatched recipients and contradictory IDs stay unassigned", async () => {
    const a = await fixture(), la = await start(a); const b = await fixture({ ...ctx, companyId: otherCompanyId }), lb = await start(b);
    const messageId = `wamid.${randomUUID()}`;
    await callback(a, lb.callbackToken, messageId);
    await callback(a, la.callbackToken, `wamid.${randomUUID()}`, "sent", { recipient_id: "5491199999999" });
    assert.equal(await prisma.whatsAppDeliveryEvent.count({ where: { connectionId: a.connection.id, providerMessageId: messageId, attemptId: null } }), 1);
    await callback(b, lb.callbackToken, messageId);
    await callback(a, la.callbackToken, messageId);
    assert.equal((await prisma.whatsAppDeliveryAttempt.findUniqueOrThrow({ where: { id: la.attemptId } })).status, "DISPATCHING");
  });
  it("orphan callback is reconciled after acceptance persists without resending", async () => {
    const f = await fixture(), lease = await start(f), messageId = `wamid.${randomUUID()}`;
    await callback(f, null, messageId);
    await completeWhatsAppDispatch(f.delivery.id, { tenantId, companyId }, lease, { kind: "accepted", messageId });
    const result = await reconcileWhatsAppEvents(ctx); assert.ok(result.correlated >= 1);
    assert.equal(await prisma.whatsAppDeliveryEvent.count({ where: { providerMessageId: messageId, attemptId: lease.attemptId } }), 1);
  });
  it("bounded reconciliation advances beyond 100 permanently unmatched events across company history", async () => {
    const f = await fixture(), lease = await start(f), messageId = `wamid.${randomUUID()}`;
    await callback(f, null, messageId, "read");
    const valid = await prisma.whatsAppDeliveryEvent.findFirstOrThrow({ where: { connectionId: f.connection.id, providerMessageId: messageId } });
    const validId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    await prisma.whatsAppDeliveryEvent.update({ where: { id: valid.id }, data: { id: validId } });
    await prisma.whatsAppDeliveryEvent.createMany({ data: Array.from({ length: 101 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, tenantId, companyId, connectionId: f.connection.id, providerMessageId: `wamid.unmatched.${randomUUID()}`, providerStatus: "sent", occurredAt: new Date(0), recipientPhoneNumber: "5491112345678", eventHash: randomBytes(32).toString("hex"), errorCodes: [] })) });
    const other = await connect({ ...ctx, companyId: otherCompanyId });
    const foreignEvent = await prisma.whatsAppDeliveryEvent.create({ data: { tenantId, companyId: otherCompanyId, connectionId: other.id, providerMessageId: messageId, providerStatus: "read", occurredAt: new Date(0), eventHash: randomBytes(32).toString("hex"), errorCodes: [] } });
    await completeWhatsAppDispatch(f.delivery.id, { tenantId, companyId }, lease, { kind: "accepted", messageId });
    let batch = await reconcileWhatsAppEvents(ctx);
    assert.equal(batch.scanned, 100); assert.equal(batch.correlated, 0); assert.ok(batch.nextCursor);
    let visited = 1;
    while (batch.nextCursor && visited < 5) { batch = await reconcileWhatsAppEvents(ctx, batch.nextCursor); visited++; }
    assert.equal(batch.nextCursor, null); assert.ok(batch.correlated >= 1);
    assert.equal((await prisma.whatsAppDeliveryEvent.findUniqueOrThrow({ where: { id: validId } })).attemptId, lease.attemptId);
    assert.equal((await prisma.whatsAppDeliveryEvent.findUniqueOrThrow({ where: { id: foreignEvent.id } })).attemptId, null);
    assert.equal(await prisma.whatsAppDeliveryAttempt.count({ where: { deliveryId: f.delivery.id } }), 1);
    await assert.rejects(() => reconcileWhatsAppEvents(ctx, "invalid-cursor"));
  });
  it("a confirmed rejection allows only one manual next attempt, with a new callback token", async () => {
    const f = await fixture(), lease = await start(f);
    await completeWhatsAppDispatch(f.delivery.id, { tenantId, companyId }, lease, { kind: "rejected", httpStatus: 400, errorCode: 100 });
    const outcomes = await Promise.allSettled([retryRejectedWhatsAppDelivery(f.delivery.id, lease.attemptId, ctx), retryRejectedWhatsAppDelivery(f.delivery.id, lease.attemptId, ctx)]);
    assert.equal(outcomes.filter(o => o.status === "fulfilled").length, 1);
    const rows = await prisma.whatsAppDeliveryAttempt.findMany({ where: { deliveryId: f.delivery.id }, orderBy: { number: "asc" } });
    assert.equal(rows.length, 2); assert.notEqual(rows[1]!.callbackToken, lease.callbackToken);
  });
  it("opt-out and current role/project revocation are rechecked between claim and dispatch", async () => {
    const f = await fixture(), lease = await claimWhatsAppDelivery(f.delivery.id, ctx); assert.ok(lease);
    await optOutWhatsAppRecipient(f.recipient.id, ctx);
    assert.equal(await beginWhatsAppDispatch(f.delivery.id, lease, ctx, "12345"), null);
    assert.ok((await prisma.whatsAppDelivery.findUniqueOrThrow({ where: { id: f.delivery.id } })).cancelledAt);
    const g = await fixture(), second = await claimWhatsAppDelivery(g.delivery.id, ctx); assert.ok(second);
    await prisma.userMembership.update({ where: { userId_tenantId: { userId: actorUserId, tenantId } }, data: { roles: ["PROCUREMENT"] } });
    try { assert.equal(await beginWhatsAppDispatch(g.delivery.id, second, ctx, "12345"), null); }
    finally { await prisma.userMembership.update({ where: { userId_tenantId: { userId: actorUserId, tenantId } }, data: { roles: ["OWNER"] } }); }
    assert.equal(await prisma.whatsAppDeliveryAttempt.count({ where: { id: second.attemptId, status: "DISPATCHING" } }), 0);
  });
  it("disabled connections erase recoverable credentials and still accept historical callbacks", async () => {
    const f = await fixture(), lease = await start(f);
    await disableWhatsAppConnection(f.connection.id, ctx);
    const row = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { id: f.connection.id } });
    assert.equal(row.accessTokenCiphertext, null); assert.equal(row.credentialKeyVersion, null);
    await callback(f, lease.callbackToken, `wamid.${randomUUID()}`, "delivered");
    assert.equal((await prisma.whatsAppDeliveryAttempt.findUniqueOrThrow({ where: { id: lease.attemptId } })).status, "ACCEPTED");
    await assert.rejects(() => getWhatsAppSourceFingerprint(f.input, f.recipient.id, ctx));
  });
  it("approval notices revalidate their recipient and cancel if the order is resolved before dispatch", async () => {
    const f = await fixture();
    const recipient = await recordWhatsAppConsent({ connectionId: f.connection.id, contactId: null, recipientUserId: actorUserId, phoneNumber: "5491112345678", consentEvidence: "Synthetic internal opt-in" }, ctx);
    await prisma.purchaseOrder.update({ where: { id: f.order.id }, data: { status: "SUBMITTED" } });
    const notice = await prisma.notification.create({ data: { tenantId, companyId, projectId, recipientUserId: actorUserId, type: "PURCHASE_ORDER_PENDING_APPROVAL", title: "Synthetic approval", body: "Synthetic", linkedEntityType: "PURCHASE_ORDER", linkedEntityId: f.order.id, actionUrl: `/proyectos/${projectId}/ordenes-compra/${f.order.id}` } });
    const source = { purchaseOrderId: null, notificationId: notice.id, documentId: null, documentSha256: null };
    const sourceHash = await getWhatsAppSourceFingerprint(source, recipient.id, ctx);
    const delivery = await prepareWhatsAppDelivery({ ...source, recipientId: recipient.id, requestKey: randomUUID(), templateName: "synthetic_notice", templateLanguage: "es_AR", snapshot: { version: 1, to: "5491112345678", sourceHash, bodyParameters: ["OC"] } }, ctx);
    const lease = await claimWhatsAppDelivery(delivery.id, ctx); assert.ok(lease);
    await prisma.purchaseOrder.update({ where: { id: f.order.id }, data: { status: "APPROVED" } });
    assert.equal(await beginWhatsAppDispatch(delivery.id, lease, ctx), null);
    assert.ok((await prisma.whatsAppDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).cancelledAt);
  });
  it("SQL rejects cross-company parent links and duplicate active reservations", async () => {
    const f = await fixture();
    await assert.rejects(() => prisma.whatsAppRecipient.create({ data: { tenantId, companyId: otherCompanyId, connectionId: f.connection.id, contactId: supplierId, phoneNumber: "5491112345678", consentGrantedAt: new Date(), consentEvidence: "Synthetic" } }));
    await assert.rejects(() => prisma.whatsAppDeliveryAttempt.create({ data: { tenantId, companyId, deliveryId: f.delivery.id, number: 2, callbackToken: randomUUID() } }));
    await assert.rejects(() => prisma.whatsAppConnection.create({ data: { tenantId, companyId: foreignCompanyId, wabaId: "1234", phoneNumberId: "5678", displayPhoneNumber: "+541112345678", verifiedAt: new Date(), accessTokenCiphertext: "not-a-real-credential", credentialKeyVersion: "ci" } }));
  });
});
