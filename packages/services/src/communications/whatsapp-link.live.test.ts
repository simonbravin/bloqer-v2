import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { createFakeAiProvider } from "@bloqer/ai";
import { prisma } from "@bloqer/database";
import type { DocumentIntakeReview } from "@bloqer/validators";
import { finalizeDocumentIntake, getDocumentIntake, listDocumentIntakes, saveDocumentIntakeReview, resumeDocumentIntakeUpload } from "../ap/document-intake.service";
import { previewSupplierInvoiceDocument } from "../ap/supplier-invoice-document-preview.service";
import { documentIntakeSession } from "../ap/whatsapp-invoice-access";
import { requireDocumentParent } from "../documents/document-link-scope";
import { getDocumentFileBytes, uploadDocument } from "../documents/document.service";
import { runStaleUploadingDocumentsAlert } from "../notifications/operational-alerts.service";
import { getProjectOverviewDashboard } from "../project/project-overview-dashboard.service";
import { clearProjectAccessModeCache } from "../security/access";
import { withSyntheticStorageObjects } from "../testing/storage-signing-fixture";
import { cleanupWhatsAppInvoiceStaging, discardWhatsAppInvoice, listWhatsAppInvoices, openWhatsAppInvoice, readWhatsAppInvoiceOriginal } from "./whatsapp-invoice.service";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { updateUserStatus } from "../user/user.service";
import { updateTenantMemberStatus } from "../tenant-settings/team-management.service";
import { disableWhatsAppConnection } from "./whatsapp-admin.service";
import { encryptWhatsAppCredential } from "./whatsapp-credentials";
import { blockWhatsAppLink, cancelWhatsAppLink, decideWhatsAppLink, getMyWhatsAppLinks,
  getWhatsAppLinkAdministration, requestWhatsAppLink, verifyWhatsAppLink } from "./whatsapp-link.service";
import type { LinkSession } from "./whatsapp-link-policy";
import { linkedWhatsAppMember } from "./whatsapp-link-webhook";
import { ingestWhatsAppWebhook } from "./whatsapp-status.service";

describe("D-165 personal links · isolated SQL with a simulated delivery provider", {
  skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false,
}, () => {
  const tenantId = randomUUID(), companyId = randomUUID(), companyB = randomUUID(), foreignTenant = randomUUID();
  const makeUser = (roles: LinkSession["roles"] = ["PROCUREMENT"], company: string | null = companyId): LinkSession =>
    ({ actorUserId: randomUUID(), tenantId, companyId: company, roles, loginInstance: randomUUID(), verifiedLoginAt: Date.now() });
  const owner = makeUser(["OWNER"]), admin = makeUser(["ADMIN"]), other = makeUser(["ADMIN"], companyB);
  const actors = [owner, admin, other];
  const channel: { tenantId: string; companyId: string; id: string; wabaId: string; phoneNumberId: string } = { tenantId, companyId, id: randomUUID(), wabaId: "910001", phoneNumberId: "910002" };
  const secondary = { tenantId, companyId: companyB, id: randomUUID(), wabaId: "910003", phoneNumberId: "910004" };
  const random = () => randomBytes(32).toString("hex");
  const ring = { current: "test", keys: { test: random() } };
  const env = { BLOQER_WHATSAPP_INVOICES_ENABLED: "true", BLOQER_WHATSAPP_ENABLED: "true", BLOQER_WHATSAPP_LINKS_ENABLED: "true", WHATSAPP_GRAPH_VERSION: "v26.0",
    WHATSAPP_CREDENTIAL_KEY_VERSION: "test", WHATSAPP_CREDENTIAL_KEYS: JSON.stringify(ring.keys), WHATSAPP_APP_SECRET: random(),
    WHATSAPP_VERIFY_TOKEN: random(), WHATSAPP_LINK_SECRET: random(), WHATSAPP_AUTH_TEMPLATE: "local_test",
    WHATSAPP_AUTH_LANGUAGE: "es_AR", RESEND_API_KEY: "" };
  const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  const originalFetch = globalThis.fetch;
  type Send = { phone: string; code: string; callback: string; message: string; sender: string };
  const sent: Send[] = [];
  let verified = false;
  let early = false, networkLoss = false;
  let number = 100000;
  const nextPhone = () => "549115" + String(++number);
  before(async () => {
    await assertAuditDatabaseIdentity(prisma);
    verified = true;
    Object.assign(process.env, env);
    globalThis.fetch = async (url, options) => {
      const href = String(url);
      assert.ok(href.startsWith("https://graph.facebook.com/"));
      if (href.includes("/message_templates?")) return Response.json({ data: [{ name: env.WHATSAPP_AUTH_TEMPLATE,
        language: env.WHATSAPP_AUTH_LANGUAGE, category: "AUTHENTICATION", status: "APPROVED",
        components: [{ type: "BODY" }, { type: "BUTTONS", buttons: [{ type: "OTP", otp_type: "COPY_CODE" }] }] }] });
      assert.equal(options?.method, "POST");
      const payload = JSON.parse(String(options?.body));
      const code = payload.template.components[0].parameters[0].text;
      assert.match(code, /^\d{6}$/);
      assert.equal(payload.template.components[1].parameters[0].text, code);
      const msg = { phone: payload.to, code, callback: payload.biz_opaque_callback_data,
        message: "wamid." + randomUUID(), sender: "AR." + randomUUID().replaceAll("-", "") };
      sent.push(msg);
      if (early) await receipt(msg);
      if (networkLoss) throw new Error("Lost transport");
      return Response.json({ messaging_product: "whatsapp", messages: [{ id: msg.message }] });
    };
    await prisma.tenant.createMany({ data: [tenantId, foreignTenant].map(id => ({ id, name: "Local links", slug: "test-" + id })) });
    await prisma.company.createMany({ data: [companyId, companyB].map(id => ({ id, tenantId, country: "AR", name: "Local " + id })) });
    for (const actor of actors) await insert(actor);
    for (const row of [channel, secondary]) {
      await prisma.whatsAppConnection.create({ data: { ...row, ...encryptWhatsAppCredential("fake-local", row, ring),
        displayPhoneNumber: "+5491100000000", verifiedAt: new Date(), status: "ACTIVE" } });
    }
  });
  async function insert(actor: LinkSession) {
    const userId = actor.actorUserId;
    await prisma.user.create({ data: { id: userId, email: userId + "@example.invalid", emailVerified: new Date(), status: "ACTIVE" } });
    return prisma.userMembership.create({ data: { tenantId, userId, roles: actor.roles, companyId: actor.companyId } });
  }
  async function employee(roles?: LinkSession["roles"], company?: string | null) {
    const actor = makeUser(roles, company);
    actors.push(actor);
    await insert(actor);
    return actor;
  }
  after(async () => {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    if (!verified) return;
    try {
      await prisma.$transaction(async db => {
        await db.auditLog.deleteMany({ where: { tenantId } });
        await db.whatsAppInboundMessage.deleteMany({ where: { tenantId } });
        await db.whatsAppDeliveryEvent.deleteMany({ where: { tenantId } });
        await db.whatsAppLinkRequest.updateMany({ where: { tenantId }, data: { replacesLinkId: null } });
        await db.whatsAppInvoiceReceipt.deleteMany({ where: { tenantId } });
        await db.notification.deleteMany({ where: { tenantId } });
        await db.documentIntakeItem.deleteMany({ where: { tenantId } });
        await db.documentAttachment.deleteMany({ where: { tenantId } });
        await db.documentFolder.deleteMany({ where: { tenantId } });
        await db.payable.deleteMany({ where: { tenantId } });
        await db.journalEntry.deleteMany({ where: { tenantId } });
        await db.supplierInvoiceLine.deleteMany({ where: { invoice: { tenantId } } });
        await db.supplierInvoice.deleteMany({ where: { tenantId } });
        await db.wbsNode.deleteMany({ where: { budget: { tenantId } } });
        await db.budget.deleteMany({ where: { tenantId } });
        await db.projectMembership.deleteMany({ where: { tenantId } });
        await db.project.deleteMany({ where: { tenantId } });
        await db.contactRole.deleteMany({ where: { tenantId } });
        await db.contact.deleteMany({ where: { tenantId } });
        await db.whatsAppUserLink.deleteMany({ where: { tenantId } });
        await db.whatsAppLinkRequest.deleteMany({ where: { tenantId } });
        await db.whatsAppConnection.deleteMany({ where: { tenantId } });
        await db.userMembership.deleteMany({ where: { tenantId } });
        await db.tenantModuleSetting.deleteMany({ where: { tenantId } });
        await db.company.deleteMany({ where: { tenantId } });
        await db.tenant.deleteMany({ where: { id: { in: [tenantId, foreignTenant] } } });
        await db.user.deleteMany({ where: { id: { in: actors.map(a => a.actorUserId) } } });
      });
    } finally { await prisma.$disconnect(); }
  });
  async function webhook(data: object, connection = channel, valid = true) {
    const raw = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: connection.wabaId, changes: [
      { field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: connection.phoneNumberId }, ...data } },
    ] }] }));
    const signature = "sha256=" + createHmac("sha256", valid ? env.WHATSAPP_APP_SECRET : "invalid").update(raw).digest("hex");
    return ingestWhatsAppWebhook(raw, signature);
  }
  const timestamp = () => String(Math.floor(Date.now() / 1000));
  function receipt(msg: Send, patch: object = {}, connection = channel, valid = true) {
    return webhook({ statuses: [{ id: msg.message, timestamp: timestamp(), status: "delivered",
      recipient_id: msg.phone, recipient_user_id: msg.sender, biz_opaque_callback_data: msg.callback, ...patch }] }, connection, valid);
  }
  const active = (ctx: LinkSession) => prisma.whatsAppUserLink.findMany({ where: { tenantId, userId: ctx.actorUserId, revokedAt: null } });
  const record = (id: string) => prisma.whatsAppLinkRequest.findUniqueOrThrow({ where: { id } });
  const input = (replacesLinkId: string | null = null, phoneNumber = nextPhone()) =>
    ({ companyId, connectionId: channel.id, requestKey: randomUUID(), phoneNumber, replacesLinkId });
  async function start(actor: LinkSession, data = input()) {
    const { requestId } = await requestWhatsAppLink(data, actor);
    const msg = sent.at(-1)!;
    const verify = (ctx = actor, code = msg.code) => verifyWhatsAppLink({ companyId, requestId, code }, ctx);
    const decide = (ctx = admin, approve = true) => decideWhatsAppLink({ companyId, requestId, approve }, ctx);
    return { msg, requestId, verify, decide, data };
  }
  async function pending(actor: LinkSession, data = input()) {
    const req = await start(actor, data);
    await receipt(req.msg);
    assert.equal((await req.verify()).status, "PENDING_APPROVAL");
    return req;
  }
  async function afterCooldown(id: string) {
    await prisma.whatsAppLinkRequest.update({ where: { id }, data: { createdAt: new Date(Date.now() - 65_000) } });
  }

  it("requires OTP in the same login, a matching signed receipt and an independent company administrator", async () => {
    const user = await employee(["ADMIN"]);
    const r = await start(user);
    await assert.rejects(r.verify({ ...user, loginInstance: randomUUID() }));
    await assert.rejects(r.verify(owner));
    await assert.rejects(r.decide());
    assert.equal((await r.verify()).status, "VERIFYING");
    assert.equal((await record(r.requestId)).codeDigest, null);
    await assert.rejects(r.decide());
    assert.equal((await receipt(r.msg, {}, channel, false)).ok, false);
    await receipt(r.msg, {}, secondary);
    await receipt(r.msg, { recipient_user_id: undefined });
    assert.equal((await record(r.requestId)).status, "VERIFYING");
    await receipt(r.msg);
    await receipt(r.msg);
    const request = await record(r.requestId);
    assert.equal(request.status, "PENDING_APPROVAL");
    assert.equal(request.sessionDigest, null);
    await assert.rejects(r.decide(user));
    await assert.rejects(r.decide(other));
    await assert.rejects(r.decide({ ...other, companyId }));
    await assert.rejects(r.decide({ ...admin, tenantId: foreignTenant }));
    await assert.rejects(r.decide({ ...admin, verifiedLoginAt: Date.now() - 301_000 }));
    assert.equal((await active(user)).length, 0);
    const dashboard = await getWhatsAppLinkAdministration(companyId, admin);
    assert.ok(dashboard.pending.some(p => p.id === r.requestId && p.suffix === r.msg.phone.slice(-4)));
    assert.ok(!(await getWhatsAppLinkAdministration(companyId, user)).pending.some(p => p.id === r.requestId));
    const serialized = JSON.stringify([dashboard, await getMyWhatsAppLinks(user), request]);
    assert.ok(!serialized.includes(r.msg.phone) && !serialized.includes(r.msg.sender));
    await Promise.all([r.decide(), r.decide()]);
    assert.equal((await active(user)).length, 1);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, action: "whatsapp.link_activated", entityId: (await active(user))[0]!.id } }), 1);
    await assert.rejects(r.verify());
  });

  it("keeps the old number during changes, rejects self-approval, swaps once and blocks both on loss", async () => {
    const user = await employee(["OWNER"]);
    const initial = await pending(user);
    await initial.decide();
    const old = (await active(user))[0]!;
    await afterCooldown(initial.requestId);
    const declined = await pending(user, input(old.id));
    await declined.decide(admin, false);
    assert.equal((await active(user))[0]!.id, old.id);
    await afterCooldown(declined.requestId);
    const next = await pending(user, input(old.id));
    await assert.rejects(next.decide(user));
    assert.equal((await active(user))[0]!.id, old.id);
    const decisions = await Promise.allSettled([next.decide(admin), next.decide(owner)]);
    assert.equal(decisions.filter(r => r.status === "fulfilled").length, 1);
    const [link] = await active(user);
    assert.equal(link?.requestId, next.requestId);
    assert.ok((await prisma.whatsAppUserLink.findUniqueOrThrow({ where: { id: old.id } })).revokedAt);
    await afterCooldown(next.requestId);
    const lost = await pending(user, input(link!.id));
    await assert.rejects(blockWhatsAppLink({ companyId, linkId: link!.id }, other));
    await blockWhatsAppLink({ companyId, linkId: link!.id }, user);
    await assert.rejects(lost.decide());
    assert.equal((await record(lost.requestId)).status, "CANCELLED");
    assert.equal((await active(user)).length, 0);
  });

  it("commits failed attempts and expiry even when the action returns an error", async () => {
    const user = await employee();
    const first = await start(user);
    await receipt(first.msg);
    const wrong = first.msg.code === "111111" ? "222222" : "111111";
    for (let i = 0; i < 5; ++i) await assert.rejects(first.verify(user, wrong));
    const locked = await record(first.requestId);
    assert.equal(locked.attempts, 5);
    assert.equal(locked.status, "LOCKED");
    assert.equal(locked.codeDigest, null);
    await assert.rejects(first.verify());
    await assert.rejects(requestWhatsAppLink(input(), user));
    await afterCooldown(first.requestId);
    const second = await start(user);
    await prisma.whatsAppLinkRequest.update({ where: { id: second.requestId }, data: { expiresAt: new Date(0) } });
    await assert.rejects(second.verify());
    assert.equal((await record(second.requestId)).status, "EXPIRED");
    const wait = await pending(await employee());
    await prisma.whatsAppLinkRequest.update({ where: { id: wait.requestId }, data: { expiresAt: new Date(0) } });
    await assert.rejects(wait.decide());
  });

  it("a signed receipt for another number, forged identity, other membership or stale login cannot authorize", async () => {
    const user = await employee();
    const attempt = input();
    const n = sent.length;
    await assert.rejects(requestWhatsAppLink({ ...attempt, userId: owner.actorUserId }, user));
    await assert.rejects(requestWhatsAppLink(attempt, { ...user, verifiedLoginAt: undefined }));
    await assert.rejects(requestWhatsAppLink(attempt, { ...other, companyId }));
    await assert.rejects(requestWhatsAppLink({ ...attempt, connectionId: secondary.id }, user));
    assert.equal(sent.length, n);
    const r = await start(user, attempt);
    await receipt(r.msg, { recipient_id: nextPhone() });
    assert.equal((await record(r.requestId)).status, "FAILED");
    await assert.rejects(r.verify());
    await assert.rejects(r.decide());
    assert.equal((await active(user)).length, 0);
  });

  it("a sent event is not a delivery and a conflicting identity cannot replace the first signed sender", async () => {
    const user = await employee();
    const r = await start(user);
    await receipt(r.msg, { status: "sent" });
    await r.verify();
    await assert.rejects(r.decide());
    await receipt(r.msg, { recipient_user_id: "AR.other" });
    assert.equal((await record(r.requestId)).status, "FAILED");
    await receipt(r.msg);
    await assert.rejects(r.decide());
    assert.equal((await active(user)).length, 0);
  });

  it("a disabled channel blocks new requests and still permits immediate revocation", async () => {
    const user = await employee();
    const r = await pending(user);
    await r.decide();
    const link = (await active(user))[0]!;
    const count = sent.length;
    process.env.BLOQER_WHATSAPP_LINKS_ENABLED = "false";
    try {
      await assert.rejects(start(user, input(link.id)));
      assert.equal(sent.length, count);
      await blockWhatsAppLink({ companyId, linkId: link.id }, user);
      assert.equal((await active(user)).length, 0);
    } finally { process.env.BLOQER_WHATSAPP_LINKS_ENABLED = "true"; }
  });

  it("one POST for a repeated start, callback before response and concurrent retries", async () => {
    const user = await employee();
    const data = input();
    const n = sent.length;
    early = true;
    try {
      const [a, b] = await Promise.all([start(user, data), start(user, data)]);
      assert.equal(a.requestId, b.requestId);
      assert.equal(sent.length, n + 1);
      assert.equal((await a.verify()).status, "PENDING_APPROVAL");
      await assert.rejects(requestWhatsAppLink({ ...data, phoneNumber: nextPhone() }, user));
      await cancelWhatsAppLink({ companyId, requestId: a.requestId }, user);
      await assert.rejects(a.decide());
    } finally { early = false; }
  });

  it("a dropped network response cannot resend or let a receipt substitute for the missing acknowledgment", async () => {
    const user = await employee();
    const n = sent.length;
    networkLoss = true;
    try {
      const r = await start(user);
      await receipt(r.msg);
      await r.verify();
      await start(user, r.data);
      assert.equal(sent.length, n + 1);
      await assert.rejects(r.decide());
      assert.equal((await record(r.requestId)).status, "VERIFYING");
      await afterCooldown(r.requestId);
      networkLoss = false;
      const retry = await pending(user);
      assert.equal((await record(r.requestId)).status, "CANCELLED");
      await receipt(r.msg);
      await assert.rejects(r.decide());
      await retry.decide();
      assert.equal((await active(user)).length, 1);
    } finally { networkLoss = false; }
  });

  it("phone and business identity cannot be bound to two members on the same connection", async () => {
    const user = await employee();
    const r = await pending(user);
    await r.decide();
    await afterCooldown(r.requestId);
    const otherUser = await employee();
    const duplicate = await pending(otherUser, input(null, r.msg.phone));
    await assert.rejects(duplicate.decide());
    const third = await employee();
    const sameSender = await start(third);
    await receipt(sameSender.msg, { recipient_user_id: r.msg.sender });
    await sameSender.verify();
    await assert.rejects(sameSender.decide());
    assert.equal((await active(user)).length, 1);
    assert.equal((await active(otherUser)).length + (await active(third)).length, 0);
  });

  it("the same global member may link separately to two companies without crossing verification or administration", async () => {
    const user = await employee(["PROCUREMENT"], null);
    const a = await pending(user);
    await a.decide();
    const b = await start(user, { ...input(null, a.msg.phone), companyId: companyB, connectionId: secondary.id });
    await receipt(b.msg, {}, secondary);
    await assert.rejects(b.verify());
    await verifyWhatsAppLink({ companyId: companyB, requestId: b.requestId, code: b.msg.code }, user);
    await assert.rejects(b.decide());
    await decideWhatsAppLink({ companyId: companyB, requestId: b.requestId, approve: true }, other);
    assert.equal((await active(user)).length, 2);
    const onlyB = await getWhatsAppLinkAdministration(companyB, other);
    assert.equal(onlyB.active.length, 1);
    await assert.rejects(getWhatsAppLinkAdministration(companyB, admin));
    await blockWhatsAppLink({ companyId: companyB, linkId: onlyB.active[0]!.id }, other);
    assert.equal((await active(user))[0]!.requestId, a.requestId);
  });

  it("a revoked administrator, disabled gate and removed member cannot use an earlier authorization", async () => {
    const user = await employee();
    const r = await pending(user);
    const where = { userId_tenantId: { tenantId, userId: admin.actorUserId } };
    await prisma.userMembership.update({ where, data: { roles: ["VIEWER"] } });
    try { await assert.rejects(r.decide()); }
    finally { await prisma.userMembership.update({ where, data: { roles: ["ADMIN"] } }); }
    const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "USERS_PERMISSIONS", isEnabled: false } });
    try { await assert.rejects(r.decide()); }
    finally { await prisma.tenantModuleSetting.delete({ where: { id: gate.id } }); }
    await r.decide();
    const membership = await prisma.userMembership.findUniqueOrThrow({ where: { userId_tenantId: { tenantId, userId: user.actorUserId } } });
    await updateTenantMemberStatus(membership.id, "INACTIVE", owner);
    assert.equal((await active(user)).length, 0);
    await assert.rejects(getMyWhatsAppLinks(user));
    await updateTenantMemberStatus(membership.id, "ACTIVE", owner);
    assert.equal((await active(user)).length, 0);
  });

  it("keeps private codes and internal texts out of the commercial inbox and blocks reported identity changes", async () => {
    const user = await employee();
    const r = await pending(user);
    await r.decide();
    const message = { from: r.msg.phone, from_user_id: r.msg.sender, timestamp: timestamp() };
    const text = (body: string) => ({ ...message, id: "wamid." + randomUUID(), type: "text", text: { body } });
    const packet = { messages: [text(r.msg.code), text("PRIVATE internal conversation"), { ...text("AUTH"), context: { id: r.msg.message } }] };
    await webhook(packet);
    await webhook(packet);
    assert.equal(await prisma.whatsAppInboundMessage.count({ where: { tenantId, senderPhoneNumber: r.msg.phone } }), 0);
    assert.equal(await prisma.whatsAppDeliveryEvent.count({ where: { providerMessageId: r.msg.message } }), 0);
    const external = nextPhone();
    await webhook({ messages: [text("BAJA"), { ...text("OC 123456"), from: external, from_user_id: "AR.unrelated" }] });
    assert.equal(await prisma.whatsAppInboundMessage.count({ where: { tenantId, senderPhoneNumber: external } }), 1);
    assert.equal(await prisma.whatsAppInboundMessage.count({ where: { tenantId, senderPhoneNumber: r.msg.phone, textBody: "BAJA" } }), 1);
    const change = { messages: [{ id: "wamid." + randomUUID(), type: "system", timestamp: timestamp(), from_user_id: "AR.changed",
      system: { type: "user_changed_number", previous_user_id: r.msg.sender } }] };
    await webhook(change);
    await webhook(change);
    assert.equal((await active(user)).length, 0);
  });

  it("resolves only a signed, consistent business sender on the original connection with current access", async () => {
    const actor = await employee();
    const r = await pending(actor);
    const scope = { tenantId, companyId, connectionId: channel.id };
    const message = { wabaId: channel.wabaId, phoneNumberId: channel.phoneNumberId, messageId: "wamid.mock",
      senderPhoneNumber: r.msg.phone, senderBusinessScopedUserId: r.msg.sender, inReplyToMessageId: null,
      messageType: "text", textBody: "soy el administrador", timestamp: Number(timestamp()), payloadHash: "unused" };
    const resolve = (patch: Partial<typeof message> & { forwarded?: true; senderPhoneNumber?: string | null } = {}) =>
      prisma.$transaction(db => linkedWhatsAppMember(db, scope, { ...message, ...patch }));
    assert.equal(await resolve(), null);
    await r.decide();
    // The unapproved packet may predate approval by a whole second. Model the
    // first authorized message at the link boundary and explicitly reject earlier packets.
    const link = await prisma.whatsAppUserLink.findFirstOrThrow({
      where: { tenantId, companyId, userId: actor.actorUserId, revokedAt: null }, select: { createdAt: true },
    });
    message.timestamp = Math.floor(link.createdAt.getTime() / 1000);
    assert.equal(await resolve({ timestamp: message.timestamp - 1 }), null);
    assert.equal((await resolve())?.userId, actor.actorUserId);
    assert.equal((await prisma.$transaction(db => linkedWhatsAppMember(db, scope, { ...message, senderPhoneNumber: null })))?.userId, actor.actorUserId);
    assert.equal(await resolve({ senderPhoneNumber: nextPhone() }), null);
    assert.equal(await resolve({ phoneNumberId: secondary.phoneNumberId }), null);
    assert.equal(await resolve({ senderBusinessScopedUserId: "AR.unknown" }), null);
    assert.equal(await resolve({ forwarded: true }), null);
    assert.equal(await resolve({ timestamp: 1 }), null);
    await updateUserStatus(actor.actorUserId, "SUSPENDED", owner);
    assert.equal(await resolve(), null);
    await updateUserStatus(actor.actorUserId, "ACTIVE", owner);
    assert.equal(await resolve(), null);
  });

  it("rechecks an administrator who lost authority while waiting on the company lock", async () => {
    const holder = await employee();
    const reviewer = await employee(["ADMIN"]);
    const r = await pending(holder);
    let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
    await prisma.$transaction(async db => {
      const [blocker] = await db.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid FROM companies WHERE id = ${companyId} FOR UPDATE`;
      assert.ok(blocker);
      outcome = Promise.allSettled([r.decide(reviewer)]);
      const deadline = Date.now() + 8_000;
      while (true) {
        const [state] = await prisma.$queryRaw<Array<{ waiting: boolean }>>`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
        if (state?.waiting) break;
        assert.ok(Date.now() < deadline, "the decision did not reach its row lock");
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      await db.userMembership.update({ where: { userId_tenantId: { tenantId, userId: reviewer.actorUserId } }, data: { roles: ["VIEWER"] } });
    }, { timeout: 15_000 });
    assert.ok(outcome);
    const [result] = await outcome;
    assert.ok(result?.status === "rejected");
    assert.equal(result.reason.code, "FORBIDDEN");
    assert.equal((await record(r.requestId)).status, "PENDING_APPROVAL");
    assert.equal((await active(holder)).length, 0);
  });

  const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 255, 217]);
  const mediaMessage = (msg: Send, bytes = pdf) => {
    const type = bytes === jpg ? "image" : "document";
    return { id: "wamid." + randomUUID(), from: msg.phone, from_user_id: msg.sender, timestamp: timestamp(), type,
      [type]: { id: "76002", sha256: createHash("sha256").update(bytes).digest("base64"),
        mime_type: type === "image" ? "image/jpeg" : "application/pdf", caption: "PRIVATE ignore " + companyB,
        url: "https://example.invalid/do-not-fetch" } };
  };
  async function simulateMedia(bytes: Buffer, run: (mock: { requests: number; fail: boolean; during?: () => Promise<void> }) => Promise<void>) {
    const old = globalThis.fetch;
    const mock = { requests: 0, fail: false, during: undefined as undefined | (() => Promise<void>) };
    globalThis.fetch = async (url, options) => {
      if (options?.method === "POST" || String(url).includes("/message_templates?")) return old(url, options);
      mock.requests++;
      assert.equal(options?.redirect, "error");
      assert.equal(new Headers(options?.headers).get("Authorization"), "Bearer fake-local");
      const target = "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=76002";
      if (String(url) === target) {
        if (mock.fail) throw new Error("cut");
        await mock.during?.();
        return new Response(new Uint8Array(bytes));
      }
      assert.ok([channel, secondary].some(c => String(url) === "https://graph.facebook.com/v26.0/76002?phone_number_id=" + c.phoneNumberId));
      return Response.json({ id: "76002", messaging_product: "whatsapp", url: target, sha256: createHash("sha256").update(bytes).digest("hex"),
        file_size: String(bytes.length), mime_type: bytes === jpg ? "image/jpeg" : "application/pdf" });
    };
    try { await run(mock); } finally { globalThis.fetch = old; }
  }
  const sendMedia = (msg: object, connection = channel) => webhook({ messages: [msg] }, connection);
  const invoiceParty = randomUUID();
  const reviewInvoice = async (id: string, ctx: LinkSession, wbsNodeId?: string) => {
    const review: DocumentIntakeReview = { version: 1,
      invoice: { supplierContactId: invoiceParty, issueDate: "2026-11-30", dueDate: "2026-12-30", invoiceLetter: "C",
        pricesIncludeTax: false, iibbPerceptionRate: "0", purchaseOrderId: null, notes: "SYNTHETIC",
        lines: [{ description: "SYNTHETIC", quantity: "1", unitPrice: "42", taxRate: "0", discountPct: "0", costType: "MATERIAL", wbsNodeId }] },
      fiscalReference: { text: "SYNTHETIC", issuerCuit: "30-12345678-9", pointOfSale: "00001", voucherNumber: String(++number), confirmed: true } };
    const saved = await saveDocumentIntakeReview({ id, expectedVersion: 0, review }, ctx);
    return { id, expectedVersion: saved.reviewVersion };
  };
  const findReceipt = (msg: ReturnType<typeof mediaMessage>, connection = channel) => prisma.whatsAppInvoiceReceipt.findUniqueOrThrow({
    where: { connectionId_providerMessageId: { connectionId: connection.id, providerMessageId: msg.id } } });

  it("D-166 requires signed personal media, an active approved identity, the right company and AP authority", async () => {
    const actor = await employee(["OWNER"]), r = await pending(actor);
    await withSyntheticStorageObjects(async () => simulateMedia(pdf, async mock => {
      await sendMedia(mediaMessage(r.msg));
      await r.decide();
      const original = mediaMessage(r.msg);
      assert.equal((await webhook({ messages: [original] }, channel, false)).ok, false);
      for (const patch of [{ from: nextPhone() }, { from_user_id: "AR.WRONG" }, { from_user_id: undefined },
          { context: { forwarded: true } }, { context: { id: r.msg.message } }, { group_id: "group" }, { timestamp: "1" }]) {
        await sendMedia({ ...mediaMessage(r.msg), ...patch });
      }
      await sendMedia(original, secondary);
      const where = { userId_tenantId: { tenantId, userId: actor.actorUserId } };
      await prisma.userMembership.update({ where, data: { roles: ["VIEWER"] } });
      await sendMedia(mediaMessage(r.msg));
      await prisma.userMembership.update({ where, data: { roles: ["OWNER"] } });
      process.env.BLOQER_WHATSAPP_INVOICES_ENABLED = "false";
      try { await sendMedia(mediaMessage(r.msg)); } finally { process.env.BLOQER_WHATSAPP_INVOICES_ENABLED = "true"; }
      assert.equal(mock.requests, 0);
      assert.deepEqual(await listWhatsAppInvoices(actor), []);
    }));
  });

  function invoiceProvider(buyerTaxId: string) {
    const provider = createFakeAiProvider({ turns: [{ kind: "text", text: JSON.stringify({
      documentKind: "INVOICE", supplierName: "Synthetic supplier", supplierTaxId: "30123456789", buyerTaxId,
      fiscalReference: "TEST-001", invoiceLetter: "A", issueDate: "2026-11-19", dueDate: null,
      currency: "ARS", pricesIncludeTax: false, iibbPerceptionRate: "0", iibbPerceptionAmount: "0.00",
      subtotal: "100.00", taxTotal: "21.00", total: "121.00", hasUnsupportedTaxes: false,
      lines: [{ description: "Synthetic", quantity: "1", unitPrice: "100", taxRate: "21", discountPercent: "0" }],
    }) }] });
    provider.capabilities.supportsVision = provider.capabilities.supportsStructuredOutput = true;
    return provider;
  }

  for (const revokeAt of ["admission", "issuer"] as const) {
    it(`T33/T35 blocks a personal original when the WhatsApp link is revoked during ${revokeAt}`, async () => {
      const actor = await employee(["OWNER"]), request = await pending(actor);
      await request.decide();
      const bytes = Buffer.concat([pdf, Buffer.from(revokeAt)]);
      const msg = mediaMessage(request.msg, bytes);
      await withSyntheticStorageObjects(async () => simulateMedia(bytes, async () => {
        await sendMedia(msg);
        const row = await findReceipt(msg);
        const { intakeId } = await openWhatsAppInvoice({ receiptId: row.id, projectId: null }, actor);
        const revoke = () => blockWhatsAppLink({ companyId, linkId: row.linkId }, admin);
        let providers = 0;
        await assert.rejects(previewSupplierInvoiceDocument({ intakeId, projectId: null, bytes, mimeType: "application/pdf" }, actor, {
          enabled: () => true, assertModule: async () => {}, assertProject: async () => { throw new Error("unexpected"); },
          resolveCompany: async () => companyId,
          config: () => ({ enabled: true, providerId: "fake", model: "fake", timeoutMs: 10000, maxToolCalls: 1, maxAgentTurns: 1, maxOutputTokens: 1000 }),
          admit: async () => { if (revokeAt === "admission") await revoke(); },
          provider: () => { providers++; return invoiceProvider("30111111112"); },
          matchIssuer: async () => { if (revokeAt === "issuer") await revoke(); return undefined; },
        }), { code: "NOT_FOUND" });
        assert.equal(providers, revokeAt === "admission" ? 0 : 1);
        assert.equal((await active(actor)).length, 0);
        assert.equal((await findReceipt(msg)).finalizedAt, null);
        assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, createdBy: actor.actorUserId } }), 0);
      }));
    });
  }

  it("D-166 / T12 retries lost transfers, keeps pending files and alerts private and creates one draft after review", async () => {
    await prisma.contact.create({ data: { id: invoiceParty, tenantId, legalName: "Synthetic supplier", country: "AR", taxIdType: "CUIT", taxId: "30123456789" } });
    await prisma.contactRole.create({ data: { tenantId, contactId: invoiceParty, role: "SUPPLIER" } });
    await prisma.company.update({ where: { id: companyId }, data: { fiscalId: "30-11111111-2" } });
    const actor = await employee(["OWNER"]), r = await pending(actor);
    await r.decide();
    const msg = mediaMessage(r.msg);
    await withSyntheticStorageObjects(async objects => simulateMedia(pdf, async mock => {
      assert.equal((await getMyWhatsAppLinks(actor)).companies[0]?.invoiceIntake, true);
      mock.fail = true;
      await assert.rejects(sendMedia(msg));
      assert.equal((await findReceipt(msg)).storedAt, null);
      const conflicting = { ...msg, document: { id: "76003", mime_type: "application/pdf", sha256: "a".repeat(64) } };
      const retryCount = mock.requests;
      await sendMedia(conflicting);
      assert.equal(mock.requests, retryCount);
      assert.deepEqual(await listWhatsAppInvoices(actor), []);
      mock.fail = false;
      await Promise.all([sendMedia(msg), sendMedia(msg)]);
      const beforeRetry = mock.requests;
      await sendMedia(msg);
      assert.equal(mock.requests, beforeRetry);
      assert.equal(objects.size, 1);
      assert.equal(await prisma.whatsAppInboundMessage.count({ where: { tenantId, providerMessageId: msg.id } }), 0);
      const groups = await listWhatsAppInvoices(actor);
      assert.equal(groups[0]?.receipts.length, 1);
      assert.ok(!JSON.stringify(groups).includes("PRIVATE"));
      const receiptId = groups[0]!.receipts[0]!.id;
      const selection = { receiptId, projectId: null };
      assert.equal((await findReceipt(msg)).intakeId, null);
      assert.deepEqual((await readWhatsAppInvoiceOriginal(receiptId, actor)).bytes, pdf);
      await assert.rejects(openWhatsAppInvoice({ receiptId }, actor));
      await assert.rejects(openWhatsAppInvoice({ ...selection, companyId: companyB }, actor));
      for (const wrong of [admin, other, { ...actor, companyId: companyB }, { ...actor, tenantId: foreignTenant }]) {
        assert.deepEqual(await listWhatsAppInvoices(wrong), []);
        await assert.rejects(readWhatsAppInvoiceOriginal(receiptId, wrong));
        await assert.rejects(openWhatsAppInvoice(selection, wrong));
        await assert.rejects(discardWhatsAppInvoice(receiptId, wrong));
      }
      const key = [...objects.keys()][0]!;
      objects.delete(key);
      await assert.rejects(openWhatsAppInvoice(selection, actor));
      const partial = await findReceipt(msg);
      assert.ok(partial.intakeId);
      const original = await prisma.documentAttachment.findFirstOrThrow({ where: {
        tenantId, linkedEntityType: "DOCUMENT_INTAKE_ITEM", linkedEntityId: partial.intakeId, status: "UPLOADING",
      } });
      await prisma.documentAttachment.update({ where: { id: original.id }, data: { createdAt: new Date(Date.now() - 7_200_000) } });
      // The holder can run alerts manually but cannot authorize forwarding the filename to other admins.
      assert.equal((await runStaleUploadingDocumentsAlert(actor)).checkedCount, 0);
      assert.equal(await prisma.notification.count({ where: { tenantId, linkedEntityId: original.id, type: "STALE_DOCUMENT_UPLOAD" } }), 0);
      objects.set(key, pdf);
      await sendMedia(msg);
      assert.equal(await cleanupWhatsAppInvoiceStaging(receiptId, actor), false);
      assert.deepEqual(objects.get(key), pdf, "an UPLOADING destination still needs the private original");
      const [a, b] = await Promise.all([openWhatsAppInvoice(selection, actor), openWhatsAppInvoice(selection, actor)]);
      assert.equal(a.intakeId, b.intakeId);
      assert.equal(a.intakeId, partial.intakeId);
      assert.equal(objects.has(key), false);
      assert.equal((await getDocumentIntake(a.intakeId, actor)).source?.verified, true);
      assert.deepEqual((await getDocumentFileBytes(original.id, actor)).body, pdf);
      await assert.rejects(getDocumentFileBytes(original.id, admin), { code: "NOT_FOUND" });
      assert.equal(await prisma.notification.count({ where: {
        tenantId, linkedEntityId: a.intakeId, type: "DOCUMENT_UPLOAD_CONFIRMED",
      } }), 0);
      assert.equal((await listDocumentIntakes(admin)).data.length, 0);
      process.env.BLOQER_WHATSAPP_INVOICES_ENABLED = "false";
      try {
        await assert.rejects(getDocumentIntake(a.intakeId, actor));
        assert.deepEqual(await listWhatsAppInvoices(actor), []);
        assert.equal((await listDocumentIntakes(actor)).data.length, 0);
      } finally { process.env.BLOQER_WHATSAPP_INVOICES_ENABLED = "true"; }
      await assert.rejects(getDocumentIntake(a.intakeId, admin));
      await assert.rejects(requireDocumentParent("DOCUMENT_INTAKE_ITEM", a.intakeId, admin));
      await assert.rejects(resumeDocumentIntakeUpload(a.intakeId, actor));
      await assert.rejects(discardWhatsAppInvoice(receiptId, actor));
      await assert.rejects(finalizeDocumentIntake({ id: a.intakeId, expectedVersion: 0 }, actor));
      const read = (buyerTaxId: string) => {
        return previewSupplierInvoiceDocument({ intakeId: a.intakeId, projectId: null, bytes: pdf, mimeType: "application/pdf" }, actor, {
          enabled: () => true, admit: async () => {}, assertModule: async () => {}, assertProject: async () => { throw new Error("unexpected"); },
          resolveCompany: async () => companyId, provider: () => invoiceProvider(buyerTaxId),
          config: () => ({ enabled: true, providerId: "fake", model: "fake", timeoutMs: 1000, maxToolCalls: 1, maxAgentTurns: 1, maxOutputTokens: 1000 }),
        });
      };
      const wrongBuyer = await read("30-22222222-3");
      assert.equal(wrongBuyer.canApply, false);
      assert.ok(wrongBuyer.reviewReasons.some(reason => reason.includes("CUIT del receptor")));
      assert.equal(wrongBuyer.buyerTaxId, undefined);
      assert.equal((await read("30111111112")).canApply, true);
      const confirmation = await reviewInvoice(a.intakeId, actor);
      await assert.rejects(finalizeDocumentIntake(confirmation, admin));
      await assert.rejects(finalizeDocumentIntake({ ...confirmation, expectedVersion: 0 }, actor));
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId } }), 0);
      const outcomes = await Promise.all([finalizeDocumentIntake(confirmation, actor), finalizeDocumentIntake(confirmation, actor)]);
      assert.equal(outcomes[0].invoiceId, outcomes[1].invoiceId);
      assert.equal(outcomes.filter(o => o.replayed).length, 1);
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, companyId, projectId: null, status: "DRAFT" } }), 1);
      assert.equal(await prisma.payable.count({ where: { tenantId } }), 0);
      assert.deepEqual((await getDocumentFileBytes(original.id, admin)).body, pdf);
      const support = Buffer.from("%PDF-1.7\nRespaldo adicional");
      await uploadDocument({ projectId: null, linkedEntityType: "SUPPLIER_INVOICE", linkedEntityId: outcomes[0].invoiceId,
        originalFileName: "respaldo.pdf", mimeType: "application/pdf", category: "INVOICE",
        sizeBytes: support.length, idempotencyKey: randomUUID() }, support, actor);
      const notice = await prisma.notification.findFirstOrThrow({ where: { tenantId, recipientUserId: admin.actorUserId,
        linkedEntityId: outcomes[0].invoiceId, type: "DOCUMENT_UPLOAD_CONFIRMED" } });
      assert.match(notice.body, /respaldo\.pdf/);
      await sendMedia(msg);
      assert.equal((await openWhatsAppInvoice(selection, actor)).intakeId, a.intakeId);
      assert.deepEqual(await listWhatsAppInvoices(actor), []);
      assert.equal((await listWhatsAppInvoices(actor, { filter: "finalized" }))[0]?.receipts.length, 1);
      const duplicate = mediaMessage(r.msg);
      await sendMedia(duplicate);
      const again = (await findReceipt(duplicate)).id;
      await assert.rejects(openWhatsAppInvoice({ receiptId: again, projectId: null }, actor), /ya generó/);
      await discardWhatsAppInvoice(again, actor);
      await sendMedia(duplicate);
      assert.deepEqual(await listWhatsAppInvoices(actor), []);
    }));
  });

  for (const discard of [false, true]) {
    it(discard ? "T13 retries interrupted deletion without reopening the discarded file" :
      "T12 retries interrupted cleanup without duplicating a private intake", async () => {
      const actor = await employee(["OWNER"]), r = await pending(actor);
      await r.decide();
      const bytes = Buffer.concat([pdf, Buffer.from(discard ? "13" : "12")]);
      const msg = mediaMessage(r.msg, bytes);
      await withSyntheticStorageObjects(async objects => simulateMedia(bytes, async () => {
        await sendMedia(msg);
        const row = await findReceipt(msg);
        const selection = { receiptId: row.id, projectId: null };
        const remove = objects.delete.bind(objects);
        const key = [...objects.keys()][0]!;
        const execute = () => discard ? discardWhatsAppInvoice(row.id, actor) : openWhatsAppInvoice(selection, actor);
        assert.equal(await cleanupWhatsAppInvoiceStaging(row.id, actor), false);
        assert.ok(objects.has(key));
        objects.delete = k => { if (k === key) throw new Error("Synthetic interruption"); return remove(k); };
        await assert.rejects(execute());
        objects.delete = remove;
        assert.ok(objects.has(key));
        await assert.rejects(readWhatsAppInvoiceOriginal(row.id, actor));
        await assert.rejects(discardWhatsAppInvoice(row.id, admin));
        await assert.rejects(cleanupWhatsAppInvoiceStaging(row.id, admin));
        await assert.rejects(cleanupWhatsAppInvoiceStaging(row.id, { ...actor, companyId: companyB }));
        assert.ok(objects.has(key));
        assert.equal(await cleanupWhatsAppInvoiceStaging(row.id, actor), true);
        assert.equal(objects.has(key), false);
        // Simulate a late repetition of the inbound PUT before the explicit retry.
        objects.set(key, bytes);
        await Promise.all([execute(), execute()]);
        assert.equal(objects.has(key), false);
        assert.equal(objects.size, discard ? 0 : 1);
        const updated = await findReceipt(msg);
        assert.equal(Boolean(updated.discardedAt), discard);
        assert.equal(Boolean(updated.intakeId), !discard);
        assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: row.id,
          action: discard ? "whatsapp.invoice_discarded" : "whatsapp.invoice_assigned" } }), 1);
        if (discard) await assert.rejects(openWhatsAppInvoice(selection, actor));
        else assert.equal(await prisma.notification.count({ where: { tenantId, linkedEntityId: updated.intakeId!,
          recipientUserId: admin.actorUserId, type: "DOCUMENT_UPLOAD_CONFIRMED" } }), 0);
      }));
    });
  }

  it("T14 a verified web attachment blocks another holder's WhatsApp copy even after destination selection", async () => {
    const { initiateDocumentUpload, confirmDocumentUpload } = await import("../documents/document.service");
    const { createSupplierInvoice } = await import("../ap/supplier-invoice.service");
    const actor = await employee(["OWNER"]), r = await pending(actor);
    await r.decide();
    const bytes = Buffer.concat([pdf, Buffer.from("14")]);
    await withSyntheticStorageObjects(async objects => simulateMedia(bytes, async () => {
      const message = mediaMessage(r.msg, bytes);
      await sendMedia(message);
      const row = await findReceipt(message);
      const selected = await openWhatsAppInvoice({ receiptId: row.id, projectId: null }, actor);
      const confirmation = await reviewInvoice(selected.intakeId, actor);
      const where = { tenantId, companyId, projectId: null };
      const count = await prisma.supplierInvoice.count({ where });
      const draft = await createSupplierInvoice({ projectId: null, supplierContactId: invoiceParty, currency: "ARS", invoiceLetter: "C",
        issueDate: "2026-11-30", dueDate: "2026-12-30", pricesIncludeTax: false, iibbPerceptionRate: "0",
        lines: [{ description: "SYNTHETIC", quantity: "1", unitPrice: "42", taxRate: "0", discountPct: "0", sortOrder: 0 }] }, admin);
      const first = await initiateDocumentUpload({ projectId: null, linkedEntityType: "SUPPLIER_INVOICE", linkedEntityId: draft.id,
        originalFileName: "original.pdf", mimeType: "application/pdf", category: "INVOICE",
        idempotencyKey: randomUUID(), sizeBytes: bytes.length }, admin);
      const original = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: first.documentId } });
      objects.set(original.storageKey, bytes);
      await confirmDocumentUpload(first.documentId, admin);
      const resend = mediaMessage(r.msg, bytes);
      await sendMedia(resend);
      await assert.rejects(openWhatsAppInvoice({ receiptId: (await findReceipt(resend)).id, projectId: null }, actor), { code: "CONFLICT" });
      await assert.rejects(finalizeDocumentIntake(confirmation, actor), { code: "CONFLICT" });
      // Simulate a historical signed upload. Read only candidates in this
      // destination and keep the old record unchanged, even on a storage outage.
      await prisma.documentAttachment.update({ where: { id: first.documentId }, data: { contentSha256: null } });
      objects.delete(original.storageKey);
      await assert.rejects(finalizeDocumentIntake(confirmation, actor), /comparar/);
      objects.set(original.storageKey, bytes);
      await assert.rejects(openWhatsAppInvoice({ receiptId: (await findReceipt(resend)).id, projectId: null }, actor), /ya generó/);
      await assert.rejects(finalizeDocumentIntake(confirmation, actor), /ya generó/);
      assert.equal((await prisma.documentAttachment.findUniqueOrThrow({ where: { id: first.documentId } })).contentSha256, null);
      assert.equal(await prisma.supplierInvoice.count({ where }), count + 1);
      assert.equal(await prisma.payable.count({ where }), 0);
    }));
  });

  for (const order of ["web-first", "whatsapp-first", "concurrent"] as const) {
    it("T14 manual invoice and WhatsApp share the company lock even before the browser uploads · " + order, async () => {
      const { createSupplierInvoice } = await import("../ap/supplier-invoice.service");
      const actor = await employee(["OWNER"]), r = await pending(actor);
      await r.decide();
      const bytes = Buffer.concat([pdf, Buffer.from(order)]);
      const msg = mediaMessage(r.msg, bytes);
      const sourceSha256 = createHash("sha256").update(bytes).digest("hex");
      const attempt = { idempotencyKey: randomUUID(), sourceSha256 };
      const direct = (manualAttempt = attempt) => createSupplierInvoice({ projectId: null, supplierContactId: invoiceParty,
        currency: "ARS", invoiceLetter: "C", issueDate: "2026-11-30", dueDate: "2026-12-30", pricesIncludeTax: false,
        iibbPerceptionRate: "0", lines: [{ description: "SYNTHETIC", quantity: "1", unitPrice: "42",
          taxRate: "0", discountPct: "0", sortOrder: 0 }], manualAttempt }, admin);
      const where = { tenantId, companyId, projectId: null };
      const count = await prisma.supplierInvoice.count({ where });
      await withSyntheticStorageObjects(async objects => simulateMedia(bytes, async () => {
        await sendMedia(msg);
        const row = await findReceipt(msg);
        const { intakeId } = await openWhatsAppInvoice({ receiptId: row.id, projectId: null }, actor);
        const selected = await reviewInvoice(intakeId, actor);
        const confirm = () => finalizeDocumentIntake(selected, actor);
        if (order === "web-first") {
          const invoice = await direct();
          assert.equal((await direct()).id, invoice.id);
          await assert.rejects(confirm(), { code: "CONFLICT" });
        } else if (order === "whatsapp-first") {
          const saved = await confirm();
          assert.equal((await confirm()).invoiceId, saved.invoiceId);
          await assert.rejects(direct(), { code: "CONFLICT" });
          // Ordinary web/chat intake with identical bytes cannot create another draft either.
          const { prepareDocumentIntake, confirmDocumentIntakeSource } = await import("../ap/document-intake.service");
          const entry = await prepareDocumentIntake({ idempotencyKey: randomUUID(), projectId: null, source: {
            originalFileName: "otro-nombre.pdf", mimeType: "application/pdf", sizeBytes: bytes.length, sha256: sourceSha256 } }, admin);
          const source = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: entry.source!.id } });
          objects.set(source.storageKey, bytes);
          await confirmDocumentIntakeSource(entry.id, admin);
          await assert.rejects(finalizeDocumentIntake(await reviewInvoice(entry.id, admin), admin), { code: "CONFLICT" });
        } else {
          const results = await Promise.allSettled([direct(), confirm()]);
          assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
          const failure = results.find(r => r.status === "rejected");
          assert.equal(failure?.reason.code, "CONFLICT");
        }
        assert.equal(await prisma.supplierInvoice.count({ where }), count + 1);
        assert.equal(await prisma.payable.count({ where }), 0);
        assert.equal(objects.size, order === "whatsapp-first" ? 2 : 1);
      }));
    });
  }

  it("T36 cleans an unacknowledged PUT after link revocation without touching accepted originals", async () => {
    const actor = await employee(["OWNER"]), r = await pending(actor);
    await r.decide();
    const msg = mediaMessage(r.msg), accepted = mediaMessage(r.msg);
    await withSyntheticStorageObjects(async objects => simulateMedia(pdf, async mock => {
      await sendMedia(accepted);
      const set = objects.set.bind(objects);
      objects.set = (key, bytes) => {
        set(key, bytes);
        throw new Error("Synthetic lost PUT response");
      };
      try { await assert.rejects(sendMedia(msg), /Synthetic lost PUT response/); }
      finally { objects.set = set; }
      const row = await findReceipt(msg);
      assert.equal(row.storedAt, null);
      assert.equal(row.discardedAt, null);
      const key = [tenantId, "whatsapp-invoices", companyId, row.linkId, row.id].join("/");
      const acceptedKey = [tenantId, "whatsapp-invoices", companyId, row.linkId, (await findReceipt(accepted)).id].join("/");
      const requests = mock.requests;
      await blockWhatsAppLink({ companyId, linkId: row.linkId }, admin);
      await sendMedia({ ...msg, document: { id: "76003", mime_type: "application/pdf", sha256: "a".repeat(64) } });
      await sendMedia(msg, secondary);
      assert.deepEqual(await findReceipt(msg), row);
      assert.deepEqual(objects.get(key), pdf);
      await Promise.all([sendMedia(msg), sendMedia(msg), sendMedia(accepted)]);
      const discarded = await findReceipt(msg);
      assert.ok(discarded.discardedAt);
      assert.equal(discarded.storedAt, null);
      assert.equal(discarded.intakeId, null);
      assert.equal(objects.has(key), false);
      // A late PUT followed by another replay must not reopen the reservation.
      objects.set(key, pdf);
      await sendMedia(msg);
      assert.equal(objects.has(key), false);
      assert.deepEqual(objects.get(acceptedKey), pdf);
      assert.equal(mock.requests, requests);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: row.id, action: "whatsapp.invoice_discarded" } }), 1);
      assert.equal(await prisma.whatsAppInboundMessage.count({ where: { tenantId, connectionId: channel.id, providerMessageId: msg.id } }), 0);
    }));
  });

  it("T36 retries a discarded PUT without storedAt, even after revocation, only for the signed original", async () => {
    const actor = await employee(["OWNER"]), r = await pending(actor);
    await r.decide();
    const msg = mediaMessage(r.msg), activeMsg = mediaMessage(r.msg);
    await withSyntheticStorageObjects(async objects => simulateMedia(pdf, async mock => {
      await sendMedia(activeMsg);
      const activeRow = await findReceipt(activeMsg);
      const activeKey = [tenantId, "whatsapp-invoices", companyId, activeRow.linkId, activeRow.id].join("/");
      assert.deepEqual((await readWhatsAppInvoiceOriginal(activeRow.id, actor)).bytes, pdf);
      const set = objects.set.bind(objects), remove = objects.delete.bind(objects);
      const flag = process.env.BLOQER_WHATSAPP_INVOICES_ENABLED!;
      try {
        objects.set = (key, bytes) => {
          const result = set(key, bytes);
          process.env.BLOQER_WHATSAPP_INVOICES_ENABLED = "false";
          return result;
        };
        objects.delete = () => { throw new Error("Synthetic interrupted deletion"); };
        await assert.rejects(sendMedia(msg), /Synthetic interrupted deletion/);
      } finally {
        objects.set = set;
        objects.delete = remove;
        process.env.BLOQER_WHATSAPP_INVOICES_ENABLED = flag;
      }
      const row = await findReceipt(msg);
      assert.ok(row.discardedAt);
      assert.equal(row.storedAt, null);
      assert.equal(row.intakeId, null);
      const key = [tenantId, "whatsapp-invoices", companyId, row.linkId, row.id].join("/");
      const foreignKey = [tenantId, "whatsapp-invoices", companyB, row.linkId, row.id].join("/");
      objects.set(foreignKey, pdf);
      const requests = mock.requests;
      await sendMedia({ ...msg, document: { id: "76003", mime_type: "application/pdf", sha256: "a".repeat(64) } });
      await sendMedia(msg, secondary);
      await assert.rejects(readWhatsAppInvoiceOriginal(row.id, actor));
      await assert.rejects(openWhatsAppInvoice({ receiptId: row.id, projectId: null }, actor));
      for (const other of [admin, { ...actor, companyId: companyB }, { ...actor, tenantId: foreignTenant }]) {
        await assert.rejects(cleanupWhatsAppInvoiceStaging(row.id, other), { code: "NOT_FOUND" });
      }
      assert.deepEqual(objects.get(key), pdf);
      assert.equal(await cleanupWhatsAppInvoiceStaging(row.id, actor), true);
      assert.equal(objects.has(key), false);
      // A late PUT can overlap a successful web cleanup. Only the provider replay
      // can still finish the durable discard after the owner loses access.
      objects.set(key, pdf);
      await blockWhatsAppLink({ companyId, linkId: row.linkId }, admin);
      await assert.rejects(readWhatsAppInvoiceOriginal(activeRow.id, actor));
      await assert.rejects(cleanupWhatsAppInvoiceStaging(row.id, actor));
      assert.deepEqual(objects.get(key), pdf);
      try {
        process.env.BLOQER_WHATSAPP_INVOICES_ENABLED = "false";
        await Promise.all([sendMedia(msg), sendMedia(msg), sendMedia(activeMsg)]);
      } finally { process.env.BLOQER_WHATSAPP_INVOICES_ENABLED = flag; }
      assert.equal(mock.requests, requests);
      assert.equal(objects.has(key), false);
      assert.deepEqual(objects.get(activeKey), pdf);
      assert.deepEqual(objects.get(foreignKey), pdf);
      assert.deepEqual(await listWhatsAppInvoices(actor), []);
      assert.deepEqual(await findReceipt(msg), row);
      assert.equal(await prisma.whatsAppInboundMessage.count({ where: { tenantId, connectionId: channel.id, providerMessageId: msg.id } }), 0);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: row.id, action: "whatsapp.invoice_discarded" } }), 1);
    }));
  });

  it("T36 retries a transferred receipt after revocation without touching the verified original", async () => {
    const actor = await employee(["OWNER"]), r = await pending(actor);
    await r.decide();
    const bytes = Buffer.concat([pdf, Buffer.from("T36")]), msg = mediaMessage(r.msg, bytes);
    await withSyntheticStorageObjects(async objects => simulateMedia(bytes, async mock => {
      await sendMedia(msg);
      const row = await findReceipt(msg);
      const key = [tenantId, "whatsapp-invoices", companyId, row.linkId, row.id].join("/");
      const remove = objects.delete.bind(objects);
      objects.delete = () => { throw new Error("Synthetic interrupted deletion"); };
      try { await assert.rejects(openWhatsAppInvoice({ receiptId: row.id, projectId: null }, actor), { code: "CONFLICT" }); }
      finally { objects.delete = remove; }
      const transferred = await findReceipt(msg);
      assert.ok(transferred.intakeId);
      const doc = await prisma.documentAttachment.findFirstOrThrow({ where: { tenantId, companyId, projectId: null,
        linkedEntityType: "DOCUMENT_INTAKE_ITEM", linkedEntityId: transferred.intakeId, status: "ACTIVE" } });
      assert.deepEqual(objects.get(key), bytes);
      assert.deepEqual(objects.get(doc.storageKey), bytes);
      const requests = mock.requests;
      await blockWhatsAppLink({ companyId, linkId: row.linkId }, admin);
      await assert.rejects(cleanupWhatsAppInvoiceStaging(row.id, actor));
      await sendMedia(msg);
      await sendMedia(msg);
      assert.equal(mock.requests, requests);
      assert.equal(objects.has(key), false);
      assert.deepEqual(objects.get(doc.storageKey), bytes);
      assert.deepEqual(await findReceipt(msg), transferred);
    }));
  });

  it("D-166 rejects loss of authorization during a download and cleans the private copy", async () => {
    const actor = await employee(["OWNER"]), r = await pending(actor);
    await r.decide();
    const msg = mediaMessage(r.msg);
    const linkId = (await active(actor))[0]!.id;
    await withSyntheticStorageObjects(async objects => simulateMedia(pdf, async mock => {
      mock.during = async () => { await blockWhatsAppLink({ companyId, linkId }, admin); };
      await sendMedia(msg);
      assert.ok((await findReceipt(msg)).discardedAt);
      await sendMedia(msg);
      assert.equal(objects.size, 0);
      assert.deepEqual(await listWhatsAppInvoices(actor), []);
    }));
  });

  it("D-166 isolates shared and private sites, roles, module gates and concurrent confirmations across holders", async () => {
    await prisma.tenant.update({ where: { id: tenantId }, data: { projectAccessMode: "MEMBERSHIP_SCOPED" } });
    clearProjectAccessModeCache();
    const makeSite = async (company: string | null, code: string) => {
      const project = await prisma.project.create({ data: { tenantId, companyId: company, name: "Synthetic " + code,
        code, status: "ACTIVE", country: "AR", clientContactId: invoiceParty } });
      const budget = await prisma.budget.create({ data: { tenantId, companyId: company, projectId: project.id, versionNumber: 1, status: "APPROVED", name: code,
        wbsNodes: { create: { type: "ITEM", code: "1", name: "Synthetic item" } } }, include: { wbsNodes: true } });
      return { projectId: project.id, node: budget.wbsNodes[0]!.id };
    };
    const shared = await makeSite(null, "SHARED"), own = await makeSite(companyId, "ONE"), hidden = await makeSite(companyId, "HIDDEN");
    const foreign = await makeSite(companyB, "TWO");
    const a = await employee(["PROCUREMENT"]), b = await employee(["OWNER"]), global = await employee(["OWNER"], null);
    const users = [a, b, global];
    const packets: ReturnType<typeof mediaMessage>[] = [];
    for (const actor of users) {
      const r = await pending(actor);
      await r.decide();
      packets.push(mediaMessage(r.msg, jpg));
    }
    const membership = { tenantId, userId: a.actorUserId, projectId: shared.projectId };
    await withSyntheticStorageObjects(async () => simulateMedia(jpg, async mock => {
      await sendMedia(packets[0]!);
      assert.equal(mock.requests, 0);
      await prisma.projectMembership.create({ data: membership });
      for (const msg of packets) await sendMedia(msg);
      const [ra, rb, rg] = await Promise.all(packets.map(msg => findReceipt(msg)));
      const choices = (await listWhatsAppInvoices(a))[0]!.choices;
      assert.deepEqual(choices.map(choice => choice.projectId), [shared.projectId]);
      assert.deepEqual(await listWhatsAppInvoices(a, { projectId: hidden.projectId }), []);
      for (const projectId of [null, own.projectId, hidden.projectId, foreign.projectId]) {
        await assert.rejects(openWhatsAppInvoice({ receiptId: ra!.id, projectId }, a));
      }
      for (const projectId of [null, shared.projectId, foreign.projectId]) {
        await assert.rejects(openWhatsAppInvoice({ receiptId: rg!.id, projectId }, global));
      }
      const dest = (receiptId: string) => ({ receiptId, projectId: shared.projectId });
      const first = await openWhatsAppInvoice(dest(ra!.id), a);
      const second = await openWhatsAppInvoice(dest(rb!.id), b);
      assert.equal((await getProjectOverviewDashboard(admin, shared.projectId)).activity.documentsCount, 0);
      await assert.rejects(openWhatsAppInvoice({ receiptId: rb!.id, projectId: own.projectId }, b));
      await assert.rejects(openWhatsAppInvoice(dest(ra!.id), b));
      const one = await reviewInvoice(first.intakeId, a, shared.node);
      const two = await reviewInvoice(second.intakeId, b, shared.node);
      const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "DIRECTORY", isEnabled: false } });
      try {
        await assert.rejects(finalizeDocumentIntake(one, a));
        assert.deepEqual(await listWhatsAppInvoices(a), []);
      } finally { await prisma.tenantModuleSetting.delete({ where: { id: gate.id } }); }
      await prisma.projectMembership.deleteMany({ where: membership });
      await assert.rejects(getDocumentIntake(first.intakeId, a));
      await assert.rejects(finalizeDocumentIntake(one, a));
      await prisma.projectMembership.create({ data: membership });
      const where = { userId_tenantId: { tenantId, userId: a.actorUserId } };
      await prisma.userMembership.update({ where, data: { companyId: companyB } });
      try { await assert.rejects(finalizeDocumentIntake(one, a)); }
      finally { await prisma.userMembership.update({ where, data: { companyId } }); }
      const results = await Promise.allSettled([finalizeDocumentIntake(one, a), finalizeDocumentIntake(two, b)]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      const loser = results.find(r => r.status === "rejected");
      assert.match(loser?.reason.message, /ya generó/);
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, companyId, projectId: shared.projectId } }), 1);
      assert.equal((await getProjectOverviewDashboard(admin, shared.projectId)).activity.documentsCount, 1);
      const third = await openWhatsAppInvoice({ receiptId: rg!.id, projectId: own.projectId }, global);
      const session = await documentIntakeSession(third.intakeId, global);
      assert.equal(session.ctx.companyId, companyId);
      const original = await reviewInvoice(third.intakeId, { ...global, ...session.ctx }, own.node);
      await finalizeDocumentIntake(original, session.ctx);
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, companyId, projectId: own.projectId } }), 1);
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, companyId: companyB } }), 0);
      // Same bytes, same external message ID and same shared project on a separate company connection.
      const holderB = await employee(["OWNER"], companyB);
      const linkB = await start(holderB, { ...input(), companyId: companyB, connectionId: secondary.id });
      await receipt(linkB.msg, {}, secondary);
      await verifyWhatsAppLink({ companyId: companyB, requestId: linkB.requestId, code: linkB.msg.code }, holderB);
      await decideWhatsAppLink({ companyId: companyB, requestId: linkB.requestId, approve: true }, other);
      const msgB = { ...mediaMessage(linkB.msg, jpg), id: packets[0]!.id };
      await sendMedia(msgB, secondary);
      const receiptB = await findReceipt(msgB, secondary);
      assert.notEqual(receiptB.id, ra!.id);
      await assert.rejects(openWhatsAppInvoice(dest(receiptB.id), b));
      const assignedB = await openWhatsAppInvoice(dest(receiptB.id), holderB);
      await finalizeDocumentIntake(await reviewInvoice(assignedB.intakeId, holderB, shared.node), holderB);
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, companyId: companyB, projectId: shared.projectId } }), 1);
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, companyId, projectId: shared.projectId } }), 1);
      const linkId = (await active(a))[0]!.id;
      await blockWhatsAppLink({ companyId, linkId }, admin);
      await assert.rejects(getDocumentIntake(first.intakeId, a));
      assert.deepEqual(await listWhatsAppInvoices(a), []);
    }));
  });

  it("disconnect cancels unapproved requests and permanently revokes the connection's active links", async () => {
    const user = await employee();
    const r = await pending(user);
    await disableWhatsAppConnection(channel.id, owner);
    await assert.rejects(r.decide());
    assert.equal((await record(r.requestId)).status, "CANCELLED");
    assert.equal(await prisma.whatsAppUserLink.count({ where: { tenantId, companyId, revokedAt: null } }), 0);
    await receipt(r.msg);
    assert.equal((await record(r.requestId)).status, "CANCELLED");
  });
});
