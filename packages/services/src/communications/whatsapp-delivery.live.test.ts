import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { prisma } from "@bloqer/database";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import type { ServiceContext } from "../types";
import { configureWhatsAppConnection, disableWhatsAppConnection, getWhatsAppAdministration, getWhatsAppCompanySelection, optOutWhatsAppRecipient, recordWhatsAppConsent } from "./whatsapp-admin.service";
import { beginWhatsAppDispatch, claimWhatsAppDelivery, completeWhatsAppDispatch, getWhatsAppSourceFingerprint, prepareWhatsAppDelivery, recoverWhatsAppAttempts, retryRejectedWhatsAppDelivery } from "./whatsapp-delivery.service";
import { ingestWhatsAppWebhook, reconcileWhatsAppEvents } from "./whatsapp-status.service";
import { getPurchaseOrderWhatsApp, getPurchaseOrderWhatsAppReview, preparePurchaseOrderWhatsApp, sendPurchaseOrderWhatsApp } from "./purchase-order-whatsapp.service";
import { whatsappPayloadHash } from "./whatsapp-delivery-policy";
import { withIdempotentCreate } from "../idempotency/idempotency";
import { discardApprovalWhatsApp, getApprovalWhatsApp, getApprovalWhatsAppReview, inspectApprovalWhatsAppTemplate, prepareApprovalWhatsApp, sendApprovalWhatsApp } from "./approval-whatsapp.service";
import { buildWhatsAppApprovalLink } from "./whatsapp-approval-api";
import { linkWhatsAppInboundMessage, listWhatsAppInboundLinkCandidates, listWhatsAppInboundMessages, reconcileWhatsAppInboundMessages, reviewWhatsAppInboundMessage } from "./whatsapp-inbound.service";

describe("D-151 durable WhatsApp on disposable SQL (no external network)", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  const tenantId = randomUUID(), foreignTenantId = randomUUID(), companyId = randomUUID(), otherCompanyId = randomUUID(), foreignCompanyId = randomUUID();
  const actorUserId = randomUUID(), approverUserId = randomUUID(), supplierId = randomUUID(), projectId = randomUUID();
  const ctx: ServiceContext = { tenantId, companyId, actorUserId, roles: ["OWNER"] };
  const env = { AUTH_URL: "https://bloqer-ci.example", BLOQER_WHATSAPP_ENABLED: "true", WHATSAPP_GRAPH_VERSION: "v26.0", WHATSAPP_CREDENTIAL_KEY_VERSION: "ci", WHATSAPP_CREDENTIAL_KEYS: JSON.stringify({ ci: randomBytes(32).toString("hex") }), WHATSAPP_APP_SECRET: randomBytes(32).toString("hex"), WHATSAPP_VERIFY_TOKEN: randomBytes(32).toString("hex") };
  const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  let verified = false, sequence = 0;
  const tenants = { in: [tenantId, foreignTenantId] };
  before(async () => {
    await assertAuditDatabaseIdentity(prisma); verified = true;
    Object.assign(process.env, env);
    await prisma.tenant.createMany({ data: [tenantId, foreignTenantId].map(id => ({ id, name: "WhatsApp synthetic", slug: `wa-${id}`, projectAccessMode: "MEMBERSHIP_SCOPED" as const })) });
    await prisma.company.createMany({ data: [{ id: companyId, tenantId, name: "Company A" }, { id: otherCompanyId, tenantId, name: "Company B" }, { id: foreignCompanyId, tenantId: foreignTenantId, name: "Foreign" }] });
    await prisma.user.create({ data: { id: actorUserId, email: `${actorUserId}@example.invalid`, status: "ACTIVE" } });
    await prisma.user.create({ data: { id: approverUserId, email: `${approverUserId}@example.invalid`, status: "ACTIVE" } });
    await prisma.userMembership.create({ data: { tenantId, companyId, userId: approverUserId, roles: ["PROCUREMENT"] } });
    await prisma.userMembership.createMany({ data: [{ tenantId, userId: actorUserId, roles: ["OWNER"] }, { tenantId: foreignTenantId, userId: actorUserId, roles: ["OWNER"] }] });
    await prisma.contact.create({ data: { id: supplierId, tenantId, legalName: "Synthetic supplier" } });
    await prisma.contactRole.create({ data: { tenantId, contactId: supplierId, role: "SUPPLIER" } });
    await prisma.project.create({ data: { id: projectId, tenantId, companyId: null, clientContactId: supplierId, code: randomUUID(), name: "Shared project", status: "ACTIVE", country: "AR" } });
    await prisma.projectMembership.create({ data: { tenantId, projectId, userId: approverUserId } });
  });
  after(async () => {
    for (const [k, v] of Object.entries(previous)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    if (!verified) return;
    try {
      await prisma.$transaction(async db => {
        await db.whatsAppInboundMessage.deleteMany({ where: { tenantId: tenants } });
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
        await db.user.deleteMany({ where: { id: { in: [actorUserId, approverUserId] } } });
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
  async function fixture(context = ctx, phoneNumber = "5491112345678") {
    const connection = await connect(context);
    const recipient = await recordWhatsAppConsent({ connectionId: connection.id, contactId: supplierId, recipientUserId: null, phoneNumber, consentEvidence: "Synthetic consent for disposable CI" }, context);
    const order = await prisma.purchaseOrder.create({ data: { tenantId, companyId: context.companyId!, projectId, supplierContactId: supplierId, number: ++sequence, issueDate: new Date("2026-11-01"), status: "APPROVED" } });
    const document = await prisma.documentAttachment.create({ data: { tenantId, companyId: context.companyId!, projectId, originalFileName: "OC.pdf", fileName: "OC.pdf", mimeType: "application/pdf", sizeBytes: 100, storageProvider: "R2", storageKey: `${tenantId}/${projectId}/${randomUUID()}/oc.pdf`, linkedEntityType: "PURCHASE_ORDER", linkedEntityId: order.id, contentSha256: "a".repeat(64), uploadedBy: actorUserId } });
    const source = { purchaseOrderId: order.id, notificationId: null, documentId: document.id, documentSha256: document.contentSha256 };
    const sourceHash = await getWhatsAppSourceFingerprint(source, recipient.id, context);
    const input = { ...source, requestKey: randomUUID(), recipientId: recipient.id, templateName: "synthetic_order", templateLanguage: "es_AR", snapshot: { version: 1 as const, to: phoneNumber, sourceHash, bodyParameters: ["OC"], filename: "OC.pdf" } };
    const delivery = await prepareWhatsAppDelivery(input, context);
    return { connection, recipient, order, document, input, delivery, context };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  async function approvalFixture() {
    const f = await fixture();
    await prisma.purchaseOrder.update({ where: { id: f.order.id }, data: { status: "SUBMITTED", originRequestedByUserId: actorUserId } });
    const recipient = await recordWhatsAppConsent({ connectionId: f.connection.id, recipientUserId: approverUserId, contactId: null, phoneNumber: "5491112345688", consentEvidence: "Synthetic approval opt-in" }, ctx);
    const notice = await prisma.notification.create({ data: { tenantId, companyId, projectId, recipientUserId: approverUserId, type: "PURCHASE_ORDER_PENDING_APPROVAL", title: "Synthetic pending approval", body: "Synthetic", linkedEntityType: "PURCHASE_ORDER", linkedEntityId: f.order.id, actionUrl: `/proyectos/${projectId}/ordenes-compra/${f.order.id}` } });
    const link = buildWhatsAppApprovalLink(env.AUTH_URL, projectId, f.order.id)!;
    const template = { id: "12345", name: "synthetic_approval", language: "es_AR", body: "Revisá {{1}}", footer: "Ingresá a Bloqer para decidir", parameterCount: 1, button: { text: "Revisar OC", url: link.templateUrl } };
    let posts = 0;
    const deps = { template: async () => template, send: async (input: Parameters<typeof import("./whatsapp-cloud-api").sendWhatsAppTemplate>[0]) => {
      posts++; assert.equal(input.document, undefined); assert.deepEqual(input.urlButton, { index: 0, value: link.suffix });
      return { kind: "accepted" as const, messageId: `wamid.${randomUUID()}` };
    } };
    const input = { notificationId: notice.id, recipientId: recipient.id, requestKey: randomUUID(), name: template.name, language: template.language, templateHash: whatsappPayloadHash(template), bodyParameters: [`OC-${f.order.number}`] };
    return { ...f, recipient, notice, link, template, deps, input, posts: () => posts };
  }
  type ApprovalFixture = Awaited<ReturnType<typeof approvalFixture>>;
  async function preparedApproval(f: ApprovalFixture) {
    const delivery = await prepareApprovalWhatsApp(f.order.id, projectId, f.input, ctx, f.deps);
    const review = await getApprovalWhatsAppReview(f.order.id, projectId, delivery.id, ctx);
    assert.ok(review.attempts[0]); return { ...delivery, attemptId: review.attempts[0].id };
  }
  it("B3 offers current opted-in approvers, preserves exact review, and dedupes different browser request keys", async () => {
    const f = await approvalFixture();
    const state = await getApprovalWhatsApp(f.order.id, projectId, ctx);
    assert.equal(state.recipients.length, 1); assert.equal(state.recipients[0]?.recipientId, f.recipient.id);
    const inspected = await inspectApprovalWhatsAppTemplate(f.order.id, projectId, { notificationId: f.notice.id, recipientId: f.recipient.id, name: f.input.name, language: f.input.language }, ctx, f.deps);
    assert.equal(inspected.actionUrl, f.link.actionUrl);
    const [a, b] = await Promise.all([prepareApprovalWhatsApp(f.order.id, projectId, f.input, ctx, f.deps), prepareApprovalWhatsApp(f.order.id, projectId, { ...f.input, requestKey: randomUUID() }, ctx, f.deps)]);
    assert.equal(a.id, b.id); assert.equal(await prisma.whatsAppDelivery.count({ where: { notificationId: f.notice.id } }), 1);
    const review = await getApprovalWhatsAppReview(f.order.id, projectId, a.id, ctx);
    assert.equal(review.body, `Revisá OC-${f.order.number}`); assert.equal(review.actionUrl, f.link.actionUrl); assert.equal(f.posts(), 0);
    const persisted = await prisma.whatsAppDelivery.findUniqueOrThrow({ where: { id: a.id } });
    // Either browser may acquire the lock first. Payload conflicts apply to the
    // requestKey actually persisted, not to the losing browser's unused key.
    await assert.rejects(() => prepareApprovalWhatsApp(f.order.id, projectId, { ...f.input, requestKey: persisted.requestKey, bodyParameters: ["Different"] }, ctx, f.deps));
    const reopened = await prepareApprovalWhatsApp(f.order.id, projectId, { ...f.input, requestKey: randomUUID(), bodyParameters: ["Different"] }, ctx, f.deps);
    assert.equal(reopened.id, a.id);
    assert.equal((await getApprovalWhatsAppReview(f.order.id, projectId, reopened.id, ctx)).body, review.body);
  });
  it("B3 simultaneous confirmations and accepted replay issue one POST and never approve the OC", async () => {
    const f = await approvalFixture(), d = await preparedApproval(f);
    const results = await Promise.allSettled([sendApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, ctx, f.deps), sendApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, ctx, f.deps)]);
    assert.ok(results.some(r => r.status === "fulfilled")); assert.equal(f.posts(), 1);
    await sendApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, ctx, f.deps); assert.equal(f.posts(), 1);
    assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: f.order.id } })).status, "SUBMITTED");
    await assert.rejects(() => discardApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, ctx));
  });
  it("B3 resolved and archived notices cancel before template/network work, while read notices remain actionable", async () => {
    for (const change of ["resolved", "archived", "read"]) {
      const f = await approvalFixture(), d = await preparedApproval(f); let lookups = 0;
      if (change === "resolved") await prisma.purchaseOrder.update({ where: { id: f.order.id }, data: { status: "APPROVED" } });
      else await prisma.notification.update({ where: { id: f.notice.id }, data: { status: change === "read" ? "READ" : "ARCHIVED" } });
      const review = await sendApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, ctx, { ...f.deps, template: async () => { lookups++; return f.template; } });
      assert.equal(review.cancelled, change !== "read"); assert.equal(f.posts(), change === "read" ? 1 : 0); assert.equal(lookups, change === "read" ? 1 : 0);
    }
  });
  it("B3 consent or approval resolution during template lookup stops dispatch and records cancellation", async () => {
    for (const change of ["consent", "resolved"]) {
      const f = await approvalFixture(), d = await preparedApproval(f);
      const review = await sendApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, ctx, { ...f.deps, template: async () => {
        if (change === "consent") await optOutWhatsAppRecipient(f.recipient.id, ctx);
        else await prisma.purchaseOrder.update({ where: { id: f.order.id }, data: { status: "APPROVED" } });
        return f.template;
      } });
      assert.equal(review.cancelled, true); assert.equal(f.posts(), 0);
    }
  });
  it("B3 rechecks threshold, self-approval, project assignment and membership instead of trusting the old audience", async () => {
    const memberKey = { userId_tenantId: { userId: approverUserId, tenantId } };
    for (const change of ["self", "role", "company", "project", "threshold"]) {
      const f = await approvalFixture(), d = await preparedApproval(f);
      if (change === "self") {
        await prisma.purchaseOrder.update({ where: { id: f.order.id }, data: { originRequestedByUserId: approverUserId } });
        await prisma.companyProcurementSettings.upsert({ where: { companyId }, create: { companyId, allowSelfApproval: false }, update: { allowSelfApproval: false } });
      }
      if (change === "role") await prisma.userMembership.update({ where: memberKey, data: { roles: ["VIEWER"] } });
      if (change === "company") await prisma.userMembership.update({ where: memberKey, data: { companyId: otherCompanyId } });
      if (change === "project") await prisma.projectMembership.deleteMany({ where: { tenantId, projectId, userId: approverUserId } });
      if (change === "threshold") await prisma.companyProcurementSettings.upsert({ where: { companyId }, create: { companyId, poApprovalThresholdArs: "0" }, update: { poApprovalThresholdArs: "0" } });
      try {
        assert.equal((await getApprovalWhatsApp(f.order.id, projectId, ctx)).recipients.length, 0);
        const review = await sendApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, ctx, f.deps);
        assert.equal(review.cancelled, true); assert.equal(f.posts(), 0);
      } finally {
        await prisma.userMembership.update({ where: memberKey, data: { roles: ["PROCUREMENT"], companyId } });
        if (change === "project") await prisma.projectMembership.create({ data: { tenantId, projectId, userId: approverUserId } });
        if (change === "threshold" || change === "self") await prisma.companyProcurementSettings.delete({ where: { companyId } });
      }
    }
  });
  it("B3 a changed template releases PREPARED; explicit discard allows a fresh reviewed notice", async () => {
    const f = await approvalFixture(), d = await preparedApproval(f);
    await assert.rejects(() => sendApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, ctx, { ...f.deps, template: async () => ({ ...f.template, body: "Cambio {{1}}" }) }));
    const attempt = await prisma.whatsAppDeliveryAttempt.findUniqueOrThrow({ where: { id: d.attemptId } });
    assert.equal(attempt.status, "PREPARED"); assert.equal(attempt.leaseToken, null); assert.equal(f.posts(), 0);
    assert.equal((await discardApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, ctx)).cancelled, true);
    const next = await prepareApprovalWhatsApp(f.order.id, projectId, { ...f.input, requestKey: randomUUID() }, ctx, f.deps);
    assert.notEqual(next.id, d.id);
  });
  it("B3 unknown outcomes cannot be resent or discarded; rejected attempts require an explicit fresh attempt", async () => {
    const unknown = await approvalFixture(), d = await preparedApproval(unknown); let posts = 0;
    const deps = { ...unknown.deps, send: async () => { posts++; return { kind: "unconfirmed" as const, reason: "transport" as const }; } };
    await sendApprovalWhatsApp(unknown.order.id, projectId, d.id, d.attemptId, ctx, deps);
    await sendApprovalWhatsApp(unknown.order.id, projectId, d.id, d.attemptId, ctx, deps); assert.equal(posts, 1);
    const same = await prepareApprovalWhatsApp(unknown.order.id, projectId, { ...unknown.input, requestKey: randomUUID() }, ctx, deps);
    assert.equal(same.id, d.id); await assert.rejects(() => discardApprovalWhatsApp(unknown.order.id, projectId, d.id, d.attemptId, ctx));
    const rejected = await approvalFixture(), r = await preparedApproval(rejected);
    const review = await sendApprovalWhatsApp(rejected.order.id, projectId, r.id, r.attemptId, ctx, { ...rejected.deps, send: async () => ({ kind: "rejected" as const, httpStatus: 400, errorCode: 100 }) });
    assert.equal(review.attempts[0]?.status, "REJECTED");
    const retry = await sendApprovalWhatsApp(rejected.order.id, projectId, r.id, r.attemptId, ctx, rejected.deps);
    assert.equal(retry.attempts.length, 2); assert.equal(retry.attempts[0]?.status, "ACCEPTED"); assert.equal(rejected.posts(), 1);
    await assert.rejects(() => sendApprovalWhatsApp(rejected.order.id, projectId, r.id, r.attemptId, ctx, rejected.deps));
  });
  it("B3 denies foreign company/tenant/order and revoked actors for prepare, review, send and discard", async () => {
    const f = await approvalFixture(), d = await preparedApproval(f);
    for (const context of [{ ...ctx, companyId: otherCompanyId }, { ...ctx, tenantId: foreignTenantId, companyId: foreignCompanyId }]) {
      await assert.rejects(() => prepareApprovalWhatsApp(f.order.id, projectId, f.input, context, f.deps));
      await assert.rejects(() => getApprovalWhatsAppReview(f.order.id, projectId, d.id, context));
      await assert.rejects(() => sendApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, context, f.deps));
      await assert.rejects(() => discardApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, context));
    }
    const other = await fixture();
    await assert.rejects(() => getApprovalWhatsAppReview(other.order.id, projectId, d.id, ctx));
    await prisma.userMembership.update({ where: { userId_tenantId: { userId: actorUserId, tenantId } }, data: { roles: ["VIEWER"] } });
    try { await assert.rejects(() => sendApprovalWhatsApp(f.order.id, projectId, d.id, d.attemptId, ctx, f.deps)); }
    finally { await prisma.userMembership.update({ where: { userId_tenantId: { userId: actorUserId, tenantId } }, data: { roles: ["OWNER"] } }); }
    assert.equal(f.posts(), 0);
  });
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

  async function productFixture() {
    const f = await fixture();
    const template = { id: "123456", name: "oc_proveedor", language: "es_AR", body: "Adjuntamos {{1}}.", footer: "Solicitá la baja a la empresa.", parameterCount: 1 };
    const input = { requestKey: randomUUID(), recipientId: f.recipient.id, name: template.name, language: template.language, bodyParameters: ["OC sintética"], templateHash: whatsappPayloadHash(template) };
    let messages = 0, media = 0, lastPdfId = "";
    const files = new Map<string, Buffer>();
    const dependencies: NonNullable<Parameters<typeof preparePurchaseOrderWhatsApp>[5]> = {
      template: async () => template,
      savePdf: async (upload, bytes) => {
        const contentSha256 = createHash("sha256").update(bytes).digest("hex");
        const document = await withIdempotentCreate({
          findExisting: () => prisma.documentAttachment.findFirst({ where: { tenantId, idempotencyKey: upload.idempotencyKey } }),
          payloadsMatch: existing => existing.contentSha256 === contentSha256 && existing.linkedEntityId === f.order.id,
          create: () => prisma.documentAttachment.create({ data: {
          tenantId, companyId, projectId, idempotencyKey: upload.idempotencyKey, originalFileName: upload.originalFileName, fileName: upload.originalFileName,
          mimeType: "application/pdf", sizeBytes: bytes.length, storageProvider: "R2", storageKey: `${tenantId}/${projectId}/${randomUUID()}/oc.pdf`,
          linkedEntityType: "PURCHASE_ORDER", linkedEntityId: f.order.id, contentSha256, uploadedBy: actorUserId,
        } }),
        });
        assert.equal(document.contentSha256, contentSha256); lastPdfId = document.id; files.set(document.id, bytes); return { documentId: document.id, storageConfigured: true };
      },
      readPdf: async id => ({ body: files.get(id)!, mimeType: "application/pdf", originalFileName: "OC.pdf", sizeBytes: files.get(id)!.length }),
      media: async () => { media++; return "987654"; },
      send: async () => { messages++; return { kind: "accepted", messageId: `wamid.${randomUUID()}` }; },
    };
    const render: Parameters<typeof preparePurchaseOrderWhatsApp>[4] = async (document, _project, _ctx, time) => ({ buffer: Buffer.from(`%PDF-synthetic\n${JSON.stringify({ document, time })}`), filename: "OC.pdf" });
    const prepare = () => preparePurchaseOrderWhatsApp(f.order.id, projectId, input, ctx, render, dependencies);
    const review = (id: string) => getPurchaseOrderWhatsAppReview(f.order.id, projectId, id, ctx);
    const send = (id: string, attemptId: string) => sendPurchaseOrderWhatsApp(f.order.id, projectId, id, attemptId, ctx, dependencies);
    return { ...f, template, input, dependencies, prepare, review, send, counts: () => ({ messages, media }), pdfId: () => lastPdfId };
  }
  it("B2 preparation preserves a private exact PDF, preview and one intent across concurrent clicks and replay", async () => {
    const f = await productFixture();
    const replies = await Promise.all([f.prepare(), f.prepare()]);
    assert.equal(replies[0]!.id, replies[1]!.id); assert.deepEqual(f.counts(), { messages: 0, media: 0 });
    assert.equal(await prisma.documentAttachment.count({ where: { tenantId, linkedEntityId: f.order.id, idempotencyKey: { not: null } } }), 1);
    const review = await f.review(replies[0]!.id);
    assert.equal(review.body, "Adjuntamos OC sintética."); assert.equal(review.documentId, f.pdfId()); assert.equal(review.attempts.length, 1);
    const history = await getPurchaseOrderWhatsApp(f.order.id, projectId, ctx);
    assert.equal(history.code, `OC-${String(f.order.number).padStart(3, "0")}`);
    assert.ok(history.history.some(row => row.id === review.id));
    f.input.bodyParameters = ["Otro texto"];
    await assert.rejects(f.prepare); assert.equal(f.counts().messages, 0);
  });
  it("B2 concurrent confirmations send once and repeated confirmation only reads the existing acceptance", async () => {
    const f = await productFixture(), prepared = await f.prepare(), review = await f.review(prepared.id);
    const attempts = await Promise.allSettled([f.send(prepared.id, review.attempts[0]!.id), f.send(prepared.id, review.attempts[0]!.id)]);
    assert.ok(attempts.some(r => r.status === "fulfilled")); assert.equal(f.counts().messages, 1);
    await f.send(prepared.id, review.attempts[0]!.id); assert.equal(f.counts().messages, 1);
    assert.equal((await f.review(prepared.id)).attempts[0]!.status, "ACCEPTED");
    assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: f.order.id } })).status, "APPROVED");
  });
  it("B2 recovers a crash after the private PDF was stored without duplicating the original", async () => {
    const f = await productFixture(), save = f.dependencies.savePdf;
    f.dependencies.savePdf = async (...args) => { await save(...args); throw new Error("synthetic interruption after storage"); };
    await assert.rejects(f.prepare);
    assert.equal(await prisma.whatsAppDelivery.count({ where: { tenantId, requestKey: f.input.requestKey } }), 0);
    f.dependencies.savePdf = save;
    const result = await f.prepare(); assert.ok(result.id);
    assert.equal(await prisma.documentAttachment.count({ where: { tenantId, linkedEntityId: f.order.id, idempotencyKey: { not: null } } }), 1);
    assert.equal(f.counts().messages, 0);
  });
  it("B2 template change releases PREPARED without sending, so the same reviewed preparation can resume after restoration", async () => {
    const f = await productFixture(), prepared = await f.prepare(), review = await f.review(prepared.id);
    const original = f.dependencies.template;
    f.dependencies.template = async () => ({ ...f.template, body: "Otro {{1}}" });
    await assert.rejects(() => f.send(prepared.id, review.attempts[0]!.id));
    assert.equal(f.counts().messages, 0); assert.equal((await f.review(prepared.id)).attempts[0]!.busy, false);
    f.dependencies.template = original; await f.send(prepared.id, review.attempts[0]!.id); assert.equal(f.counts().messages, 1);
  });
  it("B2 rechecks commercial party data and consent before the message POST", async () => {
    const f = await productFixture(), prepared = await f.prepare(), review = await f.review(prepared.id);
    await prisma.contact.update({ where: { id: supplierId }, data: { legalName: "Changed supplier name" } });
    try { await assert.rejects(() => f.send(prepared.id, review.attempts[0]!.id)); assert.deepEqual(f.counts(), { messages: 0, media: 0 }); }
    finally { await prisma.contact.update({ where: { id: supplierId }, data: { legalName: "Synthetic supplier" } }); }
    f.dependencies.media = async () => { await optOutWhatsAppRecipient(f.recipient.id, ctx); return "123"; };
    await assert.rejects(() => f.send(prepared.id, review.attempts[0]!.id)); assert.equal(f.counts().messages, 0);
    assert.equal((await f.review(prepared.id)).cancelled, true);
  });
  it("B2 corrupted PDF and failed media cannot start a message; valid media can resume PREPARED", async () => {
    const f = await productFixture(), prepared = await f.prepare(), review = await f.review(prepared.id), read = f.dependencies.readPdf;
    f.dependencies.readPdf = async () => ({ body: Buffer.from("corrupt"), mimeType: "application/pdf", originalFileName: "OC.pdf", sizeBytes: 7 });
    await assert.rejects(() => f.send(prepared.id, review.attempts[0]!.id)); assert.deepEqual(f.counts(), { messages: 0, media: 0 });
    f.dependencies.readPdf = read; const media = f.dependencies.media; f.dependencies.media = async () => null;
    await assert.rejects(() => f.send(prepared.id, review.attempts[0]!.id)); assert.equal((await f.review(prepared.id)).attempts[0]!.status, "PREPARED");
    f.dependencies.media = media; await f.send(prepared.id, review.attempts[0]!.id); assert.equal(f.counts().messages, 1);
  });
  it("B2 consent withdrawn during template lookup blocks even the PDF media upload", async () => {
    const f = await productFixture(), prepared = await f.prepare(), review = await f.review(prepared.id);
    f.dependencies.template = async () => { await optOutWhatsAppRecipient(f.recipient.id, ctx); return f.template; };
    await assert.rejects(() => f.send(prepared.id, review.attempts[0]!.id));
    assert.deepEqual(f.counts(), { messages: 0, media: 0 });
    assert.equal((await f.review(prepared.id)).attempts[0]!.busy, false);
  });
  it("B2 uncertainty never resends and explicit rejection alone allows a fresh manual attempt", async () => {
    const f = await productFixture(), prepared = await f.prepare(), review = await f.review(prepared.id);
    let posts = 0; f.dependencies.send = async () => { posts++; return { kind: "unconfirmed", reason: "transport" }; };
    await f.send(prepared.id, review.attempts[0]!.id); await f.send(prepared.id, review.attempts[0]!.id);
    assert.equal(posts, 1); assert.equal((await f.review(prepared.id)).attempts[0]!.status, "UNKNOWN");
    const rejected = await productFixture(), other = await rejected.prepare(), before = await rejected.review(other.id);
    rejected.dependencies.send = async () => ({ kind: "rejected", httpStatus: 400, errorCode: 132000 });
    await rejected.send(other.id, before.attempts[0]!.id);
    rejected.dependencies.send = async () => ({ kind: "accepted", messageId: `wamid.${randomUUID()}` });
    await rejected.send(other.id, before.attempts[0]!.id);
    assert.equal((await rejected.review(other.id)).attempts.length, 2);
    await assert.rejects(() => rejected.send(other.id, before.attempts[0]!.id));
  });
  it("B2 cross-company, wrong project and revoked actor cannot preview or send", async () => {
    const f = await productFixture(), prepared = await f.prepare(), review = await f.review(prepared.id);
    await assert.rejects(() => getPurchaseOrderWhatsAppReview(f.order.id, projectId, prepared.id, { ...ctx, companyId: otherCompanyId }));
    await assert.rejects(() => getPurchaseOrderWhatsAppReview(f.order.id, randomUUID(), prepared.id, ctx));
    await prisma.userMembership.update({ where: { userId_tenantId: { userId: actorUserId, tenantId } }, data: { roles: ["VIEWER"] } });
    try { await assert.rejects(() => f.send(prepared.id, review.attempts[0]!.id)); assert.equal(f.counts().messages, 0); }
    finally { await prisma.userMembership.update({ where: { userId_tenantId: { userId: actorUserId, tenantId } }, data: { roles: ["OWNER"] } }); }
  });

  async function inboundFixture(context = ctx) {
    const f = await fixture(context), lease = await start(f), outboundMessageId = `wamid.${randomUUID()}`;
    await completeWhatsAppDispatch(f.delivery.id, { tenantId: context.tenantId, companyId: context.companyId! }, lease, { kind: "accepted", messageId: outboundMessageId });
    await prisma.whatsAppRecipient.update({ where: { id: f.recipient.id }, data: { consentGrantedAt: new Date(Date.now() - 60_000) } });
    await prisma.whatsAppDelivery.update({ where: { id: f.delivery.id }, data: { createdAt: new Date(Date.now() - 45_000) } });
    await prisma.whatsAppDeliveryAttempt.update({ where: { id: lease.attemptId }, data: { dispatchStartedAt: new Date(Date.now() - 30_000) } });
    return { ...f, lease, outboundMessageId };
  }
  function inboundPayload(f: Fixture, overrides: Record<string, unknown> = {}) {
    return { id: `wamid.${randomUUID()}`, from: f.input.snapshot.to, timestamp: String(Math.floor((Date.now() - 1000) / 1000)), type: "text", text: { body: "Llegamos mañana 🏗️" }, ...overrides };
  }
  async function receive(f: Fixture, message: Record<string, unknown>, signature?: string) {
    const body = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: f.connection.wabaId, changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: f.connection.phoneNumberId }, messages: [message] } }] }] }));
    return ingestWhatsAppWebhook(body, signature ?? `sha256=${createHmac("sha256", env.WHATSAPP_APP_SECRET).update(body).digest("hex")}`);
  }
  const inboundRow = (f: Fixture, id: unknown) => prisma.whatsAppInboundMessage.findUniqueOrThrow({ where: { connectionId_providerMessageId: { connectionId: f.connection.id, providerMessageId: String(id) } } });

  it("B4 concurrent signed replies dedupe once, preserve text and correlate only the quoted delivery", async () => {
    const f = await inboundFixture(), payload = inboundPayload(f, { context: { id: f.outboundMessageId }, text: { body: "<script>confirmar()</script>\nMañana 🏗️" } });
    const results = await Promise.all([receive(f, payload), receive(f, payload)]);
    assert.ok(results.every(r => r.ok));
    const row = await inboundRow(f, payload.id);
    assert.equal(row.deliveryId, f.delivery.id); assert.equal(row.textBody, "<script>confirmar()</script>\nMañana 🏗️");
    assert.equal(row.reviewStatus, "PENDING_REVIEW"); assert.equal(row.reviewedBy, null);
    assert.equal(await prisma.whatsAppInboundMessage.count({ where: { connectionId: f.connection.id, providerMessageId: String(payload.id) } }), 1);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: row.id, action: "whatsapp.message_received" } }), 1);
    assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: f.order.id } })).status, "APPROVED");
    const logs = await prisma.auditLog.findMany({ where: { tenantId, entityId: row.id } });
    assert.doesNotMatch(JSON.stringify(logs), /confirmar|Mañana|5491112345678/);
    const conflict = await receive(f, { ...payload, text: { body: "STOP" } });
    assert.ok(conflict.ok); if (conflict.ok) assert.equal(conflict.messageConflicts, 1);
    assert.equal((await inboundRow(f, payload.id)).textBody, row.textBody);
    assert.equal((await prisma.whatsAppRecipient.findUniqueOrThrow({ where: { id: f.recipient.id } })).optedOutAt, null);
  });

  it("B4 bad signatures never persist; tenant/company scope and SQL parent links remain isolated", async () => {
    const f = await inboundFixture(), payload = inboundPayload(f);
    assert.deepEqual(await receive(f, payload, "sha256=" + "0".repeat(64)), { ok: false, status: 401 });
    assert.equal(await prisma.whatsAppInboundMessage.count({ where: { providerMessageId: String(payload.id) } }), 0);
    await receive(f, payload); const row = await inboundRow(f, payload.id);
    for (const context of [{ ...ctx, companyId: otherCompanyId }, { ...ctx, tenantId: foreignTenantId, companyId: foreignCompanyId }]) {
      assert.ok(!(await listWhatsAppInboundMessages(context)).items.some(item => item.id === row.id));
      await assert.rejects(() => reviewWhatsAppInboundMessage(context, { messageId: row.id, status: "REVIEWED", expectedUpdatedAt: row.updatedAt.toISOString() }));
      await assert.rejects(() => listWhatsAppInboundLinkCandidates(context, { messageId: row.id }));
    }
    const other = await connect({ ...ctx, companyId: otherCompanyId });
    const data = { tenantId, companyId, connectionId: f.connection.id, providerMessageId: `wamid.${randomUUID()}`, payloadHash: "a".repeat(64), senderPhoneNumber: "5491112345678", messageType: "text", textBody: "Synthetic", occurredAt: new Date() };
    await assert.rejects(() => prisma.whatsAppInboundMessage.create({ data: { ...data, companyId: otherCompanyId } }));
    await assert.rejects(() => prisma.whatsAppInboundMessage.create({ data: { ...data, connectionId: other.id } }));
    await assert.rejects(() => prisma.whatsAppInboundMessage.create({ data: { ...data, senderPhoneNumber: null } }));
    await assert.rejects(() => prisma.whatsAppInboundMessage.create({ data: { ...data, reviewStatus: "REVIEWED" } }));
  });

  it("B4 signed batches resolve each company separately and never follow another company's quoted ID", async () => {
    const a = await inboundFixture(), b = await inboundFixture({ ...ctx, companyId: otherCompanyId });
    const messageId = `wamid.${randomUUID()}`;
    const messages = [a, b].map(f => inboundPayload(f, { id: messageId, context: { id: f.outboundMessageId } }));
    const body = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [a, b].map((f, index) => ({ id: f.connection.wabaId, changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: f.connection.phoneNumberId }, messages: [messages[index]] } }] })) }));
    const result = await ingestWhatsAppWebhook(body, `sha256=${createHmac("sha256", env.WHATSAPP_APP_SECRET).update(body).digest("hex")}`);
    assert.ok(result.ok); if (result.ok) { assert.equal(result.messagesStored, 2); assert.equal(result.unlinkedMessages, 0); }
    assert.equal((await inboundRow(a, messageId)).deliveryId, a.delivery.id);
    assert.equal((await inboundRow(b, messageId)).deliveryId, b.delivery.id);
    const crossQuote = inboundPayload(a, { context: { id: b.outboundMessageId } });
    await receive(a, crossQuote); assert.equal((await inboundRow(a, crossQuote.id)).deliveryId, null);
    const otherSender = inboundPayload(a, { from: "5491112349999", context: { id: a.outboundMessageId } });
    await receive(a, otherSender); assert.equal((await inboundRow(a, otherSender.id)).deliveryId, null);
  });

  it("B4 uses known BSUID without phone but rejects contradictory or unknown identities for linking and opt-out", async () => {
    const f = await inboundFixture();
    await prisma.whatsAppRecipient.update({ where: { id: f.recipient.id }, data: { businessScopedUserId: "US.known" } });
    for (const [identity, matches] of [
      [{ from: undefined, from_user_id: "US.known" }, true],
      [{ from: undefined, from_user_id: "US.unknown" }, false],
      [{ from: "5491112349999", from_user_id: "US.known" }, false],
      [{ from: "5491112345678", from_user_id: "US.other" }, false],
    ] as const) {
      const payload = inboundPayload(f, { ...identity, context: { id: f.outboundMessageId } });
      await receive(f, payload); assert.equal((await inboundRow(f, payload.id)).deliveryId, matches ? f.delivery.id : null);
    }
    const unknownStop = inboundPayload(f, { from: undefined, from_user_id: "US.unknown", text: { body: "STOP" } });
    await receive(f, unknownStop);
    assert.equal((await inboundRow(f, unknownStop.id)).optOutAppliedAt, null);
    assert.equal((await prisma.whatsAppRecipient.findUniqueOrThrow({ where: { id: f.recipient.id } })).optedOutAt, null);
  });

  it("B4 exact opt-out revokes all matching consents, blocks dispatch and does not repeat after renewal or review", async () => {
    // A dedicated identity keeps this scenario independent of earlier internal-recipient fixtures.
    const phoneNumber = "5491112345777";
    const f = await fixture(ctx, phoneNumber), lease = await claimWhatsAppDelivery(f.delivery.id, ctx); assert.ok(lease);
    const internal = await recordWhatsAppConsent({ connectionId: f.connection.id, contactId: null, recipientUserId: actorUserId, phoneNumber, consentEvidence: "Synthetic internal consent on the same phone" }, ctx);
    const recipientIds = [f.recipient.id, internal.id];
    await prisma.whatsAppRecipient.updateMany({ where: { id: { in: recipientIds }, tenantId, companyId }, data: { consentGrantedAt: new Date(Date.now() - 60_000) } });
    for (const payload of [inboundPayload(f, { text: { body: "baja el precio" } }), inboundPayload(f, { type: "button", button: { text: "BAJA", payload: "hidden" } })]) await receive(f, payload);
    assert.equal(await prisma.whatsAppRecipient.count({ where: { id: { in: recipientIds }, optedOutAt: null } }), 2);
    const stop = inboundPayload(f, { text: { body: " \nSTOP\t" } });
    const result = await receive(f, stop); assert.ok(result.ok); if (result.ok) assert.equal(result.optOutsApplied, 2);
    const row = await inboundRow(f, stop.id); assert.ok(row.optOutAppliedAt);
    const revoked = await prisma.whatsAppRecipient.findMany({ where: { id: { in: recipientIds } }, select: { optedOutAt: true } });
    assert.equal(revoked.length, 2); assert.ok(revoked.every(recipient => recipient.optedOutAt?.getTime() === row.optOutAppliedAt!.getTime()));
    assert.equal(await beginWhatsAppDispatch(f.delivery.id, lease, ctx, "12345"), null);
    const reviewed = await reviewWhatsAppInboundMessage(ctx, { messageId: row.id, expectedUpdatedAt: row.updatedAt.toISOString(), status: "DISMISSED" });
    assert.equal(reviewed.optOutAppliedAt, row.optOutAppliedAt.toISOString());
    const renewed = await recordWhatsAppConsent({ connectionId: f.connection.id, contactId: supplierId, recipientUserId: null, phoneNumber, consentEvidence: "Renewed synthetic consent after stop" }, ctx);
    const renewedInternal = await recordWhatsAppConsent({ connectionId: f.connection.id, contactId: null, recipientUserId: actorUserId, phoneNumber, consentEvidence: "Renewed synthetic internal consent after stop" }, ctx);
    const duplicate = await receive(f, stop); assert.ok(duplicate.ok);
    if (duplicate.ok) { assert.equal(duplicate.messageDuplicates, 1); assert.equal(duplicate.optOutsApplied, 0); }
    const oldStop = { ...stop, id: `wamid.${randomUUID()}` };
    const late = await receive(f, oldStop); assert.ok(late.ok); if (late.ok) assert.equal(late.optOutsApplied, 0);
    assert.equal((await inboundRow(f, oldStop.id)).optOutAppliedAt, null);
    assert.equal(await prisma.whatsAppRecipient.count({ where: { id: { in: [renewed.id, renewedInternal.id] }, optedOutAt: null } }), 2);
    for (const id of recipientIds) assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: id, action: "whatsapp.recipient_opted_out" } }), 1);
  });

  it("B4 manual links list only eligible prior sends, reset review and refuse future or foreign sends", async () => {
    const f = await inboundFixture(), payload = inboundPayload(f); await receive(f, payload);
    const row = await inboundRow(f, payload.id);
    assert.equal(row.deliveryId, null);
    const candidates = await listWhatsAppInboundLinkCandidates(ctx, { messageId: row.id });
    assert.ok(candidates.items.some(item => item.id === f.delivery.id));
    const reviewed = await reviewWhatsAppInboundMessage(ctx, { messageId: row.id, expectedUpdatedAt: row.updatedAt.toISOString(), status: "REVIEWED" });
    const linked = await linkWhatsAppInboundMessage(ctx, { messageId: row.id, deliveryId: f.delivery.id, expectedUpdatedAt: reviewed.updatedAt });
    assert.equal(linked.reviewStatus, "PENDING_REVIEW"); assert.equal(linked.reviewedAt, null); assert.equal(linked.purchaseOrderId, f.order.id);
    await assert.rejects(() => linkWhatsAppInboundMessage(ctx, { messageId: row.id, deliveryId: f.delivery.id, expectedUpdatedAt: row.updatedAt.toISOString() }));
    const future = await fixture(); await start(future);
    await assert.rejects(() => linkWhatsAppInboundMessage(ctx, { messageId: row.id, deliveryId: future.delivery.id, expectedUpdatedAt: linked.updatedAt }));
    const other = await inboundFixture({ ...ctx, companyId: otherCompanyId });
    await assert.rejects(() => linkWhatsAppInboundMessage(ctx, { messageId: row.id, deliveryId: other.delivery.id, expectedUpdatedAt: linked.updatedAt }));
  });

  it("B4 matches millisecond sends within the inbound second across auto, manual and recovery without widening consent", async () => {
    const phoneNumber = "5491112345888", second = Math.floor(Date.now() / 1000) * 1000 - 60_000;
    const timestamp = String(second / 1000);
    async function timedDelivery(createdOffset: number, dispatchOffset: number, accepted = true) {
      const f = await fixture(ctx, phoneNumber), lease = await start(f), outboundMessageId = `wamid.${randomUUID()}`;
      await prisma.whatsAppDelivery.update({ where: { id: f.delivery.id }, data: { createdAt: new Date(second + createdOffset) } });
      await prisma.whatsAppDeliveryAttempt.update({ where: { id: lease.attemptId }, data: { dispatchStartedAt: new Date(second + dispatchOffset) } });
      if (accepted) await completeWhatsAppDispatch(f.delivery.id, { tenantId, companyId }, lease, { kind: "accepted", messageId: outboundMessageId });
      return { ...f, lease, outboundMessageId };
    }
    const fast = await timedDelivery(100, 999);
    await prisma.whatsAppRecipient.update({ where: { id: fast.recipient.id }, data: { consentGrantedAt: new Date(second + 500) } });
    const quickReply = inboundPayload(fast, { timestamp, context: { id: fast.outboundMessageId }, text: { body: "STOP" } });
    const quickResult = await receive(fast, quickReply); assert.ok(quickResult.ok); if (quickResult.ok) assert.equal(quickResult.optOutsApplied, 0);
    const linked = await inboundRow(fast, quickReply.id);
    assert.equal(linked.deliveryId, fast.delivery.id); assert.equal(linked.optOutAppliedAt, null);
    assert.equal((await prisma.whatsAppRecipient.findUniqueOrThrow({ where: { id: fast.recipient.id } })).optedOutAt, null);

    const manualPayload = inboundPayload(fast, { timestamp }); await receive(fast, manualPayload);
    const manual = await inboundRow(fast, manualPayload.id);
    assert.ok((await listWhatsAppInboundLinkCandidates(ctx, { messageId: manual.id })).items.some(item => item.id === fast.delivery.id));
    assert.equal((await linkWhatsAppInboundMessage(ctx, { messageId: manual.id, deliveryId: fast.delivery.id, expectedUpdatedAt: manual.updatedAt.toISOString() })).deliveryId, fast.delivery.id);

    const future = await timedDelivery(1000, 1000);
    const futurePayload = inboundPayload(future, { timestamp, context: { id: future.outboundMessageId } }); await receive(future, futurePayload);
    const futureReply = await inboundRow(future, futurePayload.id);
    assert.equal(futureReply.deliveryId, null);
    assert.ok(!(await listWhatsAppInboundLinkCandidates(ctx, { messageId: futureReply.id })).items.some(item => item.id === future.delivery.id));
    await assert.rejects(() => linkWhatsAppInboundMessage(ctx, { messageId: futureReply.id, deliveryId: future.delivery.id, expectedUpdatedAt: futureReply.updatedAt.toISOString() }));
    // An earlier creation cannot make a dispatch that started in the next second eligible.
    await prisma.whatsAppDelivery.update({ where: { id: future.delivery.id }, data: { createdAt: new Date(second + 100) } });
    await assert.rejects(() => linkWhatsAppInboundMessage(ctx, { messageId: futureReply.id, deliveryId: future.delivery.id, expectedUpdatedAt: futureReply.updatedAt.toISOString() }));

    const recovering = await timedDelivery(500, 999, false);
    const recoveryPayload = inboundPayload(recovering, { timestamp, context: { id: recovering.outboundMessageId } }); await receive(recovering, recoveryPayload);
    assert.equal((await inboundRow(recovering, recoveryPayload.id)).deliveryId, null);
    assert.equal((await prisma.whatsAppDeliveryAttempt.findUniqueOrThrow({ where: { id: recovering.lease.attemptId } })).status, "DISPATCHING");
    await callback(recovering, recovering.lease.callbackToken, recovering.outboundMessageId, "sent", { recipient_id: phoneNumber });
    let cursor: string | null = null;
    do { cursor = (await reconcileWhatsAppInboundMessages(ctx, cursor)).nextCursor; } while (cursor);
    assert.equal((await inboundRow(recovering, recoveryPayload.id)).deliveryId, recovering.delivery.id);
    assert.equal((await inboundRow(future, futurePayload.id)).deliveryId, null);
  });

  it("B4 review is concurrent-safe and enforces the exact order context even for an owner", async () => {
    const f = await inboundFixture(), payload = inboundPayload(f, { context: { id: f.outboundMessageId } }); await receive(f, payload);
    const row = await inboundRow(f, payload.id), version = row.updatedAt.toISOString();
    const results = await Promise.allSettled(["REVIEWED", "DISMISSED"].map(status => reviewWhatsAppInboundMessage(ctx, { messageId: row.id, status: status as "REVIEWED" | "DISMISSED", expectedUpdatedAt: version, purchaseOrderId: f.order.id, projectId })));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const updated = await inboundRow(f, payload.id);
    const g = await fixture();
    await assert.rejects(() => reviewWhatsAppInboundMessage(ctx, { messageId: row.id, status: "REVIEWED", expectedUpdatedAt: updated.updatedAt.toISOString(), purchaseOrderId: g.order.id, projectId }));
    const reopened = await reviewWhatsAppInboundMessage(ctx, { messageId: row.id, status: "PENDING_REVIEW", expectedUpdatedAt: updated.updatedAt.toISOString(), purchaseOrderId: f.order.id, projectId });
    assert.equal(reopened.reviewedAt, null); assert.equal(reopened.textBody, row.textBody);
    assert.equal((await inboundRow(f, payload.id)).reviewedBy, null);
  });

  it("B4 order users cannot read the admin inbox and revoked access is checked again for review", async () => {
    const f = await inboundFixture(), payload = inboundPayload(f, { context: { id: f.outboundMessageId } }); await receive(f, payload);
    const row = await inboundRow(f, payload.id), memberCtx = { ...ctx, actorUserId: approverUserId, roles: ["PROCUREMENT" as const] };
    await assert.rejects(() => listWhatsAppInboundMessages(memberCtx));
    await assert.rejects(() => listWhatsAppInboundLinkCandidates(memberCtx, { messageId: row.id }));
    const list = await listWhatsAppInboundMessages(memberCtx, { purchaseOrderId: f.order.id, projectId });
    assert.equal(list.canManage, false); assert.equal(list.items[0]?.id, row.id);
    await prisma.projectMembership.deleteMany({ where: { tenantId, projectId, userId: approverUserId } });
    try {
      await assert.rejects(() => listWhatsAppInboundMessages(memberCtx, { purchaseOrderId: f.order.id, projectId }));
      await assert.rejects(() => reviewWhatsAppInboundMessage(memberCtx, { messageId: row.id, status: "REVIEWED", expectedUpdatedAt: row.updatedAt.toISOString(), purchaseOrderId: f.order.id, projectId }));
    } finally { await prisma.projectMembership.create({ data: { tenantId, projectId, userId: approverUserId } }); }
  });

  it("B4 response-before-callback recovery crosses orphan pages without accepting or resending an attempt", async () => {
    const f = await fixture(), lease = await start(f), outbound = `wamid.${randomUUID()}`;
    await prisma.whatsAppDelivery.update({ where: { id: f.delivery.id }, data: { createdAt: new Date(Date.now() - 45_000) } });
    await prisma.whatsAppDeliveryAttempt.update({ where: { id: lease.attemptId }, data: { dispatchStartedAt: new Date(Date.now() - 30_000) } });
    const payload = inboundPayload(f, { context: { id: outbound } }); await receive(f, payload);
    const row = await inboundRow(f, payload.id); assert.equal(row.deliveryId, null);
    assert.equal((await prisma.whatsAppDeliveryAttempt.findUniqueOrThrow({ where: { id: lease.attemptId } })).status, "DISPATCHING");
    await prisma.whatsAppInboundMessage.createMany({ data: Array.from({ length: 105 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, tenantId, companyId, connectionId: f.connection.id, providerMessageId: `wamid.orphan.${randomUUID()}`, payloadHash: "b".repeat(64), senderPhoneNumber: "5491112345678", messageType: "image", occurredAt: new Date() })) });
    await callback(f, lease.callbackToken, outbound);
    let cursor: string | null = null, scanned = 0, correlated = 0;
    do { const batch = await reconcileWhatsAppInboundMessages(ctx, cursor); scanned += batch.scanned; correlated += batch.correlated; cursor = batch.nextCursor; } while (cursor);
    assert.ok(scanned >= 106); assert.ok(correlated >= 1); assert.equal((await inboundRow(f, payload.id)).deliveryId, f.delivery.id);
    assert.equal(await prisma.whatsAppDeliveryAttempt.count({ where: { deliveryId: f.delivery.id } }), 1);
    await assert.rejects(() => reconcileWhatsAppInboundMessages(ctx, "invalid"));
    const page = await listWhatsAppInboundMessages(ctx, { page: 2, reviewStatus: "PENDING_REVIEW" });
    assert.equal(page.page, 2); assert.equal(page.items.length, 20); assert.ok(page.total > 100);
  });

  it("B4 disabled connections keep evidence and honor later opt-outs without credentials or media downloads", async () => {
    const f = await inboundFixture(); await disableWhatsAppConnection(f.connection.id, ctx);
    const media = inboundPayload(f, { type: "document", document: { url: "https://do-not-fetch.invalid/private", caption: "private-media" } });
    const contactsBefore = await prisma.contact.count({ where: { tenantId } });
    await receive(f, media);
    const stored = await inboundRow(f, media.id); assert.equal(stored.textBody, null); assert.equal(stored.messageType, "document");
    const stop = inboundPayload(f, { text: { body: "baja" } }); await receive(f, stop);
    assert.ok((await inboundRow(f, stop.id)).optOutAppliedAt);
    assert.equal((await prisma.whatsAppConnection.findUniqueOrThrow({ where: { id: f.connection.id } })).accessTokenCiphertext, null);
    assert.equal(await prisma.contact.count({ where: { tenantId } }), contactsBefore);
    const next = await fixture();
    await assert.rejects(() => prisma.whatsAppInboundMessage.update({ where: { id: stored.id }, data: { deliveryId: next.delivery.id } }));
  });

  it("filters company history before paging and retains the exact acceptance and receipt evidence while sending is off", async () => {
    const company = await prisma.company.create({ data: { tenantId, name: "Receipt evidence pilot" } });
    const context = { ...ctx, companyId: company.id };
    const f = await fixture(context);
    const rejected = await start(f);
    await completeWhatsAppDispatch(f.delivery.id, context, rejected, { kind: "rejected", httpStatus: 400, errorCode: 132001 });
    await retryRejectedWhatsAppDelivery(f.delivery.id, rejected.attemptId, context);
    const lease = await start(f);
    const messageId = `wamid.${randomUUID()}`;
    await completeWhatsAppDispatch(f.delivery.id, context, lease, { kind: "accepted", messageId });
    const accepted = await prisma.whatsAppDeliveryAttempt.findUniqueOrThrow({ where: { id: lease.attemptId } });
    assert.ok(accepted.completedAt);
    await callback(f, lease.callbackToken, messageId, "sent");
    await callback(f, null, `wamid.${randomUUID()}`, "delivered");

    for (let index = 0; index < 21; index++) {
      await prepareWhatsAppDelivery({ ...f.input, requestKey: randomUUID() }, context);
    }
    const peer = await fixture({ ...ctx, companyId: otherCompanyId });
    const peerLease = await start(peer);
    await callback(peer, peerLease.callbackToken, `wamid.${randomUUID()}`, "delivered");
    await disableWhatsAppConnection(f.connection.id, context);
    process.env.BLOQER_WHATSAPP_ENABLED = "false";
    try {
      const all = await getWhatsAppAdministration(context);
      assert.equal(all.enabled, false);
      assert.equal(all.hasMore, true);
      assert.equal(all.history.some(row => row.id === f.delivery.id), false);
      const waiting = await getWhatsAppAdministration(context, 1, 1, "accepted-only");
      assert.deepEqual(waiting.history.map(row => row.id), [f.delivery.id]);
      assert.deepEqual(waiting.history[0]!.attempts.map(a => [a.number, a.acceptanceRecordedAt]), [
        [2, accepted.completedAt.toISOString()], [1, null],
      ]);
      assert.equal(waiting.history[0]!.attempts[0]!.progress, "sent");
      assert.equal(waiting.unassignedEvents, 1);
      assert.deepEqual((await getWhatsAppAdministration(context, 1, 1, "received")).history, []);

      const reading = "1790000120";
      await callback(f, lease.callbackToken, messageId, "read", { timestamp: reading });
      await callback(f, lease.callbackToken, messageId, "read", { timestamp: reading });
      const received = await getWhatsAppAdministration(context, 1, 1, "received");
      assert.deepEqual(received.history.map(row => row.id), [f.delivery.id]);
      assert.equal(received.history[0]!.attempts[0]!.readAt, new Date(Number(reading) * 1000).toISOString());
      assert.equal(received.history[0]!.attempts[0]!.deliveredAt, null);
      assert.equal(received.history[0]!.attempts[1]!.readAt, null);
      assert.deepEqual((await getWhatsAppAdministration(context, 1, 1, "accepted-only")).history, []);
      await callback(f, lease.callbackToken, messageId, "delivered");
      await callback(f, lease.callbackToken, messageId, "failed");
      const final = await getWhatsAppAdministration(context, 1, 1, "received");
      assert.ok(final.history[0]!.attempts[0]!.deliveredAt);
      assert.ok(final.history[0]!.attempts[0]!.requiresReview);
      assert.equal(await prisma.whatsAppDeliveryAttempt.count({ where: { deliveryId: f.delivery.id } }), 2);
      assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: f.order.id } })).status, "APPROVED");
    } finally { process.env.BLOQER_WHATSAPP_ENABLED = env.BLOQER_WHATSAPP_ENABLED; }
  });
});
