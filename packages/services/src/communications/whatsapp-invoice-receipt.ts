import { getWhatsAppLinkEnv, isWhatsAppInvoiceIntakeEnabled } from "@bloqer/config";
import { prisma, whatsappRepository as repo, type WhatsAppDb, type WhatsAppInvoiceReceipt } from "@bloqer/database";
import { deleteObject, putObject } from "@bloqer/storage";
import { receiptDestinations } from "../ap/whatsapp-invoice-access";
import { log } from "../audit/audit.service";
import { decryptWhatsAppCredential } from "./whatsapp-credentials";
import type { WhatsAppInboundMessageData } from "./whatsapp-inbound-message";
import { downloadInvoiceMedia } from "./whatsapp-invoice-media";
import { canRemoveStaged, receiptStorageKey, stagingInclude } from "./whatsapp-invoice-staging";
import type { LinkConnection } from "./whatsapp-link-policy";
import { linkedWhatsAppMember } from "./whatsapp-link-webhook";

/** Inside B4's company lock, after private traffic classification. No network I/O here. */
export async function reserveInvoiceReceipt(db: WhatsAppDb, scope: LinkConnection, message: WhatsAppInboundMessageData,
  existing: WhatsAppInvoiceReceipt | null) {
  if (!message.media || message.inReplyToMessageId || message.forwarded || !isWhatsAppInvoiceIntakeEnabled() ||
      message.timestamp > Math.floor(Date.now() / 1000) + 60) return null;
  const holder = await linkedWhatsAppMember(db, scope, message);
  if (!holder) return null;
  const where = { ...scope, providerMessageId: message.messageId };
  if (existing && (existing.linkId !== holder.linkId || existing.userId !== holder.userId ||
      existing.payloadHash !== message.payloadHash || existing.storedAt || existing.discardedAt)) return null;
  if (!await receiptDestinations(db, { ...scope, ...holder })) return null;
  return existing ?? db.whatsAppInvoiceReceipt.create({ data: { ...where, ...holder, ...message.media,
    occurredAt: new Date(message.timestamp * 1000), payloadHash: message.payloadHash, createdBy: holder.userId } });
}

/** Under the company lock, settle only an unaccepted reservation. A lost PUT
 * response can leave private bytes behind even when storedAt is still null. */
export async function discardUnstoredReceipt(db: WhatsAppDb, row: WhatsAppInvoiceReceipt) {
  await db.whatsAppInvoiceReceipt.update({ where: { id: row.id, tenantId: row.tenantId, companyId: row.companyId,
    linkId: row.linkId, storedAt: null, discardedAt: null, intakeId: null }, data: { discardedAt: new Date() } });
  await log({ tenantId: row.tenantId, companyId: row.companyId, actorUserId: null,
    action: "whatsapp.invoice_discarded", entityType: "WhatsAppInvoiceReceipt", entityId: row.id, after: { stored: false } }, db);
}

export async function receiveInvoiceReceipt(row: WhatsAppInvoiceReceipt) {
  const env = getWhatsAppLinkEnv();
  const connection = await repo.activeConnection(row);
  if (!env || connection?.id !== row.connectionId || !isWhatsAppInvoiceIntakeEnabled()) return;
  const downloaded = await downloadInvoiceMedia(row, { accessToken: decryptWhatsAppCredential(connection, env.keyRing),
    graphVersion: env.graphVersion, phoneNumberId: connection.phoneNumberId });
  // The link, role or membership can change during the provider request.
  const bytes = downloaded && await receiptDestinations(prisma, row) ? downloaded : null;
  const key = receiptStorageKey(row);
  // Concurrent retries can write only identical verified bytes to this private key.
  if (bytes) await putObject(key, bytes, row.mimeType);
  const remove = await repo.transaction(async db => {
    await repo.lockCompany(row, db);
    const current = await db.whatsAppInvoiceReceipt.findFirst({ where: { id: row.id, tenantId: row.tenantId,
      companyId: row.companyId, connectionId: row.connectionId, userId: row.userId, linkId: row.linkId,
      providerMessageId: row.providerMessageId, payloadHash: row.payloadHash }, include: stagingInclude });
    if (!current) return false;
    if (current.discardedAt || current.storedAt) return canRemoveStaged(current);
    if (!bytes || !await receiptDestinations(db, current)) {
      await discardUnstoredReceipt(db, current);
      return true;
    }
    await db.whatsAppInvoiceReceipt.update({ where: { id: row.id }, data: { storedAt: new Date(), sizeBytes: bytes.length } });
    await log({ tenantId: row.tenantId, companyId: row.companyId, actorUserId: null,
      action: "whatsapp.invoice_received", entityType: "WhatsAppInvoiceReceipt", entityId: row.id, after: { stored: true } }, db);
    return false;
  });
  if (remove) await deleteObject(key);
}
