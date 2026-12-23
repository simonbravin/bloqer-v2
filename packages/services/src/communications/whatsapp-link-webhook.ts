import { getWhatsAppLinkEnv, getWhatsAppLinkSecret } from "@bloqer/config";
import { whatsappInboundRepository as inbound, whatsappRepository as repo, type Prisma, type WhatsAppDb } from "@bloqer/database";
import type { WhatsAppInboundMessageData } from "./whatsapp-inbound-message";
import { isWhatsAppInboundOptOut, matchesWhatsAppInboundSender, whatsAppInboundDeliveryCutoff } from "./whatsapp-inbound-policy";
import { advanceProof, closeLinks, concealed, equalDigest, fingerprint, requestAudit, type LinkConnection } from "./whatsapp-link-policy";
import type { WhatsAppStatusEvent } from "./whatsapp-webhook";

/** Called only from the authenticated webhook under the destination company lock.
 * A commercial delivery can never satisfy an enrollment request. */
export async function processLinkReceipt(db: WhatsAppDb, scope: LinkConnection, event: WhatsAppStatusEvent) {
  const privateReceipt = event.callbackToken?.startsWith("link:");
  const callbackToken = privateReceipt ? event.callbackToken!.slice(5) : null;
  const rows = await db.whatsAppLinkRequest.findMany({ where: { ...scope, OR: [
    { providerMessageId: event.messageId }, ...(callbackToken ? [{ callbackToken }] : []),
  ] } });
  if (!rows.length) return privateReceipt ? "duplicate" : null;
  const env = getWhatsAppLinkEnv();
  const row = rows[0]!;
  if (!env || rows.length !== 1 || !["VERIFYING", "PENDING_APPROVAL"].includes(row.status)) return "duplicate";
  if (event.callbackToken && row.callbackToken !== callbackToken) return "duplicate";
  if (row.providerMessageId && row.providerMessageId !== event.messageId) return "duplicate";
  if (event.timestamp < Math.floor(row.createdAt.getTime() / 1000) || event.timestamp > Math.floor(Date.now() / 1000) + 60) return "duplicate";
  const current = await repo.activeConnection(scope, db);
  if (current?.id !== scope.connectionId) return "duplicate";
  const senderDigest = event.recipientBusinessScopedUserId ? fingerprint(env, scope, "sender", event.recipientBusinessScopedUserId) : null;
  const conflict = Boolean(
    (event.recipientPhoneNumber && !equalDigest(row.phoneDigest, fingerprint(env, scope, "phone", event.recipientPhoneNumber))) ||
    (senderDigest && row.senderDigest && row.senderDigest !== senderDigest)
  );
  if (conflict || event.status === "failed") {
    const updated = await db.whatsAppLinkRequest.update({ where: { id: row.id },
      data: { status: "FAILED", ...concealed, updatedBy: null } });
    await requestAudit(db, updated, null, "failed");
    return "stored";
  }
  if (row.deliveredAt) return "duplicate";
  if (!senderDigest || !event.recipientPhoneNumber) return "stored";
  if (event.status === "sent") {
    // Bind the first signed identifiers without treating dispatch as proof of delivery.
    if (!row.senderDigest) await advanceProof(db, row, { providerMessageId: event.messageId, senderDigest }, null);
    return "stored";
  }
  if (event.status !== "delivered" && event.status !== "read") return "stored";
  await advanceProof(db, row, { providerMessageId: event.messageId, senderDigest, deliveredAt: new Date(event.timestamp * 1000) }, null);
  return "stored";
}

/** Internal only. The webhook authenticates the envelope and resolves the
 * company before this call. An identity is not a grant to perform an operation. */
export async function linkedWhatsAppMember(db: WhatsAppDb, scope: LinkConnection, message: WhatsAppInboundMessageData) {
  const env = getWhatsAppLinkEnv();
  if (!env || !message.senderBusinessScopedUserId || message.forwarded || message.messageType === "system") return null;
  const connection = await repo.activeConnection(scope, db);
  if (!connection || connection.id !== scope.connectionId || connection.wabaId !== message.wabaId ||
      connection.phoneNumberId !== message.phoneNumberId || !await repo.company(scope, db)) return null;
  const senderDigest = fingerprint(env, scope, "sender", message.senderBusinessScopedUserId);
  const link = await db.whatsAppUserLink.findFirst({ where: {
    ...scope, senderDigest, revokedAt: null, request: { status: "APPROVED", senderDigest },
  }, select: { id: true, userId: true, phoneDigest: true, createdAt: true } });
  if (!link || message.timestamp < Math.floor(link.createdAt.getTime() / 1000) ||
      (message.senderPhoneNumber && !equalDigest(link.phoneDigest, fingerprint(env, scope, "phone", message.senderPhoneNumber)))) return null;
  const member = await repo.membership(link.userId, scope.tenantId, db);
  if (!member?.roles.length || (member.companyId && member.companyId !== scope.companyId)) return null;
  return { linkId: link.id, userId: member.userId, tenantId: scope.tenantId, companyId: scope.companyId };
}

/** No assistant content is enabled here. Protect private messages before B4 persistence.
 * Never resolve a user from a name, phone in text, quoted text or contact card. */
export async function privateWhatsAppMessage(db: WhatsAppDb, scope: LinkConnection, message: WhatsAppInboundMessageData) {
  if (isWhatsAppInboundOptOut(message.messageType, message.textBody)) return false;
  const env = getWhatsAppLinkSecret();
  if (message.inReplyToMessageId && await db.whatsAppLinkRequest.findFirst({
    where: { ...scope, providerMessageId: message.inReplyToMessageId }, select: { id: true },
  })) return true;
  if (message.previousSenderId) {
    if (!env) {
      // A change without a usable key cannot be resolved. Never learn a replacement identity.
      const active = await db.whatsAppUserLink.count({ where: { ...scope, revokedAt: null } });
      if (active) throw new Error("WhatsApp identity verification unavailable");
      return true;
    }
    const senderDigest = fingerprint(env, scope, "sender", message.previousSenderId);
    const cutoff = whatsAppInboundDeliveryCutoff(new Date(message.timestamp * 1000));
    const previous = await db.whatsAppUserLink.findFirst({
      where: { ...scope, senderDigest, revokedAt: null, createdAt: { lt: cutoff } }, select: { userId: true } });
    if (previous) await closeLinks(db, { ...scope, userId: previous.userId }, null, "IDENTITY_CHANGED");
    const pending = await db.whatsAppLinkRequest.findMany({ where: { ...scope, senderDigest,
      status: { in: ["VERIFYING", "PENDING_APPROVAL"] }, createdAt: { lt: cutoff } } });
    for (const item of pending) {
      const cancelled = await db.whatsAppLinkRequest.update({ where: { id: item.id },
        data: { status: "CANCELLED", ...concealed, updatedBy: null } });
      await requestAudit(db, cancelled, null, "cancelled");
    }
    return true;
  }
  const hasEnrollment = await db.whatsAppLinkRequest.findFirst({ where: scope, select: { id: true } });
  if (!hasEnrollment) return false;
  const possibleCode = message.textBody && /(?:^|\D)\d{6}(?:\D|$)/.test(message.textBody);
  if (possibleCode) {
    if (!env || !message.senderPhoneNumber) return true;
    if (await db.whatsAppLinkRequest.findFirst({ where: { ...scope, phoneDigest: fingerprint(env, scope, "phone", message.senderPhoneNumber) },
      select: { id: true } })) return true;
  }
  if (env && !await linkedWhatsAppMember(db, scope, message)) {
    const identifiers: Prisma.WhatsAppLinkRequestWhereInput[] = [];
    if (message.senderPhoneNumber) identifiers.push({ phoneDigest: fingerprint(env, scope, "phone", message.senderPhoneNumber) });
    if (message.senderBusinessScopedUserId) identifiers.push({ senderDigest: fingerprint(env, scope, "sender", message.senderBusinessScopedUserId) });
    const participant = identifiers.length && await db.whatsAppLinkRequest.findFirst({
      where: { ...scope, AND: [{ OR: identifiers }, { OR: [{ status: "APPROVED" }, { verifiedAt: { not: null } },
        { expiresAt: { gt: new Date() } }] }] }, select: { id: true } });
    if (!participant) return false;
    if (possibleCode) return true;
  }
  if (!message.forwarded && message.inReplyToMessageId) {
    const order = await inbound.quotedDelivery(message.inReplyToMessageId, scope, scope.connectionId,
      whatsAppInboundDeliveryCutoff(new Date(message.timestamp * 1000)), db);
    if (order && matchesWhatsAppInboundSender(message, order.recipient)) return false;
  }
  return true;
}
