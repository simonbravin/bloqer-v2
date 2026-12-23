import { z } from "zod";
import { whatsappInboundRepository as inbound, whatsappRepository as repo, type Prisma, type WhatsAppDb, type WhatsAppScope, type WhatsAppInboundMessage, type WhatsAppInboundRow, type WhatsAppInboundDelivery, type WhatsAppInboundReview, type WhatsAppInboundOrder } from "@bloqer/database";
import { deleteObject } from "@bloqer/storage";
import { log } from "../audit/audit.service";
import { ServiceError, type ServiceContext } from "../types";
import { assertWhatsAppActor, assertWhatsAppProject, whatsappScope } from "./whatsapp-access";
import { discardUnstoredReceipt, receiveInvoiceReceipt, reserveInvoiceReceipt } from "./whatsapp-invoice-receipt";
import { canRemoveStaged, receiptStorageKey, stagingInclude } from "./whatsapp-invoice-staging";
import { privateWhatsAppMessage } from "./whatsapp-link-webhook";
import type { WhatsAppInboundMessageData } from "./whatsapp-inbound-message";
import { isWhatsAppInboundOptOut, matchesWhatsAppInboundSender, nextWhatsAppInboundVersion, whatsAppInboundDeliveryCutoff, type WhatsAppInboundSender } from "./whatsapp-inbound-policy";

export type WhatsAppInboundMessageDto = {
  id: string; connectionId: string; providerMessageId: string;
  senderPhoneNumber: string | null; senderBusinessScopedUserId: string | null;
  messageType: string; textBody: string | null; occurredAt: string; receivedAt: string; updatedAt: string;
  reviewStatus: WhatsAppInboundReview; reviewedAt: string | null; optOutAppliedAt: string | null;
  deliveryId: string | null; purchaseOrderId: string | null; projectId: string | null; orderNumber: number | null;
};
export type WhatsAppInboundListInput = { page?: number; reviewStatus?: WhatsAppInboundReview; purchaseOrderId?: string; projectId?: string };
export type WhatsAppInboundReviewInput = { messageId: string; status: WhatsAppInboundReview; expectedUpdatedAt: string; purchaseOrderId?: string; projectId?: string };
export type WhatsAppInboundLinkInput = { messageId: string; deliveryId: string; expectedUpdatedAt: string };

const statuses = ["PENDING_REVIEW", "REVIEWED", "DISMISSED"] as const;
const orderFields = { purchaseOrderId: z.string().uuid().optional(), projectId: z.string().uuid().optional() };
const pairedOrder = (v: { purchaseOrderId?: string; projectId?: string }) => Boolean(v.purchaseOrderId) === Boolean(v.projectId);
const listSchema = z.object({ ...orderFields, page: z.number().int().min(1).max(10000).optional(), reviewStatus: z.enum(statuses).optional() }).strict().refine(pairedOrder);
const reviewSchema = z.object({ ...orderFields, messageId: z.string().uuid(), status: z.enum(statuses), expectedUpdatedAt: z.string().datetime() }).strict().refine(pairedOrder);
const linkSchema = z.object({ messageId: z.string().uuid(), deliveryId: z.string().uuid(), expectedUpdatedAt: z.string().datetime() }).strict();
const candidateSchema = z.object({ messageId: z.string().uuid(), page: z.number().int().min(1).max(10000).optional() }).strict();
const stale = () => new ServiceError("CONFLICT", "La respuesta cambió. Actualizá la página y revisá de nuevo.");

function senderWhere(sender: WhatsAppInboundSender): Prisma.WhatsAppRecipientWhereInput {
  if (sender.senderPhoneNumber) return {
    phoneNumber: sender.senderPhoneNumber,
    ...(sender.senderBusinessScopedUserId ? { OR: [{ businessScopedUserId: null }, { businessScopedUserId: sender.senderBusinessScopedUserId }] } : {}),
  };
  // A missing identity cannot widen a query, even if invoked with an invalid internal row.
  return sender.senderBusinessScopedUserId ? { businessScopedUserId: sender.senderBusinessScopedUserId } : { id: { in: [] } };
}
function sourceOrderId(delivery: WhatsAppInboundDelivery, scope: WhatsAppScope): string | null {
  if (delivery.tenantId !== scope.tenantId || delivery.companyId !== scope.companyId || !delivery.projectId) return null;
  if (delivery.purchaseOrderId) return delivery.purchaseOrderId;
  const notice = delivery.notification;
  return notice?.tenantId === scope.tenantId && (notice.companyId === null || notice.companyId === scope.companyId)
    && notice.projectId === delivery.projectId && notice.linkedEntityType === "PURCHASE_ORDER" ? notice.linkedEntityId : null;
}
async function sourceOrder(delivery: WhatsAppInboundDelivery, scope: WhatsAppScope, db: WhatsAppDb) {
  const id = sourceOrderId(delivery, scope);
  if (!id) return null;
  const order = (await inbound.orders([id], scope, db))[0];
  return order?.projectId === delivery.projectId ? order : null;
}
async function viewRows(rows: WhatsAppInboundRow[], scope: WhatsAppScope, db: WhatsAppDb): Promise<WhatsAppInboundMessageDto[]> {
  const ids = rows.flatMap(row => row.delivery ? [sourceOrderId(row.delivery, scope)].filter((id): id is string => Boolean(id)) : []);
  const orders = new Map((await inbound.orders([...new Set(ids)], scope, db)).map(order => [order.id, order]));
  return rows.map(row => {
    const orderId = row.delivery ? sourceOrderId(row.delivery, scope) : null;
    const candidate = orderId ? orders.get(orderId) : null;
    const order = candidate?.projectId === row.delivery?.projectId ? candidate : null;
    return { id: row.id, connectionId: row.connectionId, providerMessageId: row.providerMessageId,
      senderPhoneNumber: row.senderPhoneNumber, senderBusinessScopedUserId: row.senderBusinessScopedUserId,
      messageType: row.messageType, textBody: row.textBody, occurredAt: row.occurredAt.toISOString(), receivedAt: row.receivedAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
      reviewStatus: row.reviewStatus, reviewedAt: row.reviewedAt?.toISOString() ?? null, optOutAppliedAt: row.optOutAppliedAt?.toISOString() ?? null,
      deliveryId: row.deliveryId, purchaseOrderId: order?.id ?? null, projectId: order?.projectId ?? null, orderNumber: order?.number ?? null };
  });
}
async function scopeFor(ctx: ServiceContext, order?: WhatsAppInboundOrder): Promise<WhatsAppScope> {
  if (!order) return whatsappScope(ctx);
  const identity = await repo.orderIdentity(order.purchaseOrderId, ctx.tenantId);
  if (!identity || identity.projectId !== order.projectId) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada en esta obra.");
  return { tenantId: ctx.tenantId, companyId: identity.companyId };
}
async function assertOrder(ctx: ServiceContext, scope: WhatsAppScope, order: WhatsAppInboundOrder, db: WhatsAppDb) {
  const current = await assertWhatsAppProject(ctx, scope, order.projectId, db);
  const row = (await inbound.orders([order.purchaseOrderId], scope, db))[0];
  if (!row || row.projectId !== order.projectId) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada en esta obra.");
  return current;
}
function orderInput(input: { purchaseOrderId?: string; projectId?: string }): WhatsAppInboundOrder | undefined {
  return input.purchaseOrderId && input.projectId ? { purchaseOrderId: input.purchaseOrderId, projectId: input.projectId } : undefined;
}
async function linkedOrderMatches(row: WhatsAppInboundRow, scope: WhatsAppScope, order: WhatsAppInboundOrder, db: WhatsAppDb) {
  const source = row.delivery && await sourceOrder(row.delivery, scope, db);
  return source?.id === order.purchaseOrderId && source.projectId === order.projectId;
}

export async function listWhatsAppInboundMessages(ctx: ServiceContext, input: WhatsAppInboundListInput = {}) {
  const parsed = listSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("VALIDATION", "Revisá los filtros de respuestas.");
  const order = orderInput(parsed.data), scope = await scopeFor(ctx, order);
  return repo.transaction(async db => {
    const current = order ? await assertOrder(ctx, scope, order, db) : await assertWhatsAppActor(ctx, scope, db, true);
    const total = await inbound.count(scope, parsed.data.reviewStatus, order, db);
    const page = Math.min(parsed.data.page ?? 1, Math.max(1, Math.ceil(total / 20)));
    const rows = await inbound.list(scope, (page - 1) * 20, parsed.data.reviewStatus, order, db);
    return { items: await viewRows(rows.slice(0, 20), scope, db), total, page, pageSize: 20, hasMore: rows.length > 20, canManage: current.roles.some(role => role === "OWNER" || role === "ADMIN") };
  });
}

export async function reviewWhatsAppInboundMessage(ctx: ServiceContext, input: WhatsAppInboundReviewInput) {
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("VALIDATION", "Revisá la respuesta y su estado.");
  const order = orderInput(parsed.data), scope = await scopeFor(ctx, order);
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db);
    if (order) await assertOrder(ctx, scope, order, db); else await assertWhatsAppActor(ctx, scope, db, true);
    const row = await inbound.message(parsed.data.messageId, scope, db);
    if (!row || (order && !await linkedOrderMatches(row, scope, order, db))) throw new ServiceError("NOT_FOUND", "Respuesta no encontrada en este ámbito.");
    const expected = new Date(parsed.data.expectedUpdatedAt);
    if (row.updatedAt.getTime() !== expected.getTime()) throw stale();
    if (row.reviewStatus !== parsed.data.status) {
      const changed = await inbound.review(row.id, scope, expected, parsed.data.status, ctx.actorUserId, nextWhatsAppInboundVersion(row.updatedAt), db);
      if (changed.count !== 1) throw stale();
      await log({ ...scope, actorUserId: ctx.actorUserId, action: "whatsapp.message_reviewed", entityType: "WhatsAppInboundMessage", entityId: row.id,
        before: { reviewStatus: row.reviewStatus }, after: { reviewStatus: parsed.data.status } }, db);
    }
    return (await viewRows([(await inbound.message(row.id, scope, db))!], scope, db))[0]!;
  });
}

export async function listWhatsAppInboundLinkCandidates(ctx: ServiceContext, input: { messageId: string; page?: number }) {
  const parsed = candidateSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("VALIDATION", "Revisá la respuesta y la página de envíos.");
  const scope = await whatsappScope(ctx);
  return repo.transaction(async db => {
    await assertWhatsAppActor(ctx, scope, db, true);
    const row = await inbound.message(parsed.data.messageId, scope, db);
    if (!row) throw new ServiceError("NOT_FOUND", "Respuesta no encontrada.");
    const page = parsed.data.page ?? 1;
    const deliveries = await inbound.candidates(scope, row.connectionId, whatsAppInboundDeliveryCutoff(row.occurredAt), senderWhere(row), (page - 1) * 20, db);
    const items = [];
    for (const delivery of deliveries.slice(0, 20)) {
      if (!matchesWhatsAppInboundSender(row, delivery.recipient)) continue;
      const order = await sourceOrder(delivery, scope, db);
      if (order) items.push({ id: delivery.id, purchaseOrderId: order.id, projectId: order.projectId, orderNumber: order.number, createdAt: delivery.createdAt.toISOString() });
    }
    return { items, page, hasMore: deliveries.length > 20 };
  });
}

export async function linkWhatsAppInboundMessage(ctx: ServiceContext, input: WhatsAppInboundLinkInput) {
  const parsed = linkSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("VALIDATION", "Elegí una respuesta y un envío válidos.");
  const scope = await whatsappScope(ctx);
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db, true);
    const row = await inbound.message(parsed.data.messageId, scope, db);
    if (!row) throw new ServiceError("NOT_FOUND", "Respuesta no encontrada.");
    const expected = new Date(parsed.data.expectedUpdatedAt);
    if (row.updatedAt.getTime() !== expected.getTime()) throw stale();
    const delivery = await inbound.delivery(parsed.data.deliveryId, scope, row.connectionId, whatsAppInboundDeliveryCutoff(row.occurredAt), db);
    if (!delivery || !matchesWhatsAppInboundSender(row, delivery.recipient) || !await sourceOrder(delivery, scope, db)) {
      throw new ServiceError("VALIDATION", "El envío debe ser anterior a la respuesta y corresponder al mismo destinatario, conexión y empresa.");
    }
    if (row.deliveryId !== delivery.id) {
      const changed = await inbound.link(row.id, scope, expected, delivery.id, ctx.actorUserId, nextWhatsAppInboundVersion(row.updatedAt), db);
      if (changed.count !== 1) throw stale();
      await log({ ...scope, actorUserId: ctx.actorUserId, action: "whatsapp.message_linked", entityType: "WhatsAppInboundMessage", entityId: row.id,
        before: { deliveryId: row.deliveryId, reviewStatus: row.reviewStatus }, after: { deliveryId: delivery.id, reviewStatus: "PENDING_REVIEW" } }, db);
    }
    return (await viewRows([(await inbound.message(row.id, scope, db))!], scope, db))[0]!;
  });
}

async function correlate(row: WhatsAppInboundMessage, scope: WhatsAppScope, db: WhatsAppDb, actorUserId: string | null) {
  if (row.deliveryId || !row.inReplyToMessageId) return false;
  const delivery = await inbound.quotedDelivery(row.inReplyToMessageId, scope, row.connectionId, whatsAppInboundDeliveryCutoff(row.occurredAt), db);
  if (!delivery || !matchesWhatsAppInboundSender(row, delivery.recipient) || !await sourceOrder(delivery, scope, db)) return false;
  const changed = await inbound.link(row.id, scope, row.updatedAt, delivery.id, actorUserId, nextWhatsAppInboundVersion(row.updatedAt), db);
  if (changed.count !== 1) return false;
  await log({ ...scope, actorUserId, action: "whatsapp.message_linked", entityType: "WhatsAppInboundMessage", entityId: row.id,
    before: { deliveryId: null, reviewStatus: row.reviewStatus }, after: { deliveryId: delivery.id, reviewStatus: "PENDING_REVIEW" } }, db);
  return true;
}

/** Internal: only the verified webhook parser supplies this normalized provider data. Private downloads happen after commit. */
export async function storeWhatsAppInboundMessage(message: WhatsAppInboundMessageData) {
  const connection = await repo.connectionByNumber(message.wabaId, message.phoneNumberId);
  if (!connection) return { kind: "unknown_connection" as const };
  const scope = { tenantId: connection.tenantId, companyId: connection.companyId };
  const result = await repo.transaction(async db => {
    await repo.lockCompany(scope, db);
    const existing = await inbound.existing(connection.id, message.messageId, db);
    if (existing) return { kind: existing.payloadHash === message.payloadHash ? "duplicate" as const : "conflict" as const };
    const target = { ...scope, connectionId: connection.id };
    const reserved = message.media ? await db.whatsAppInvoiceReceipt.findFirst({
      where: { ...target, providerMessageId: message.messageId },
      include: { ...stagingInclude, link: { select: { revokedAt: true } } },
    }) : null;
    // The signed replay can finish a committed deletion even after revocation.
    // Never reassign, download or expose the original to the current sender.
    if (reserved && reserved.payloadHash !== message.payloadHash) return { kind: "private" as const };
    if (reserved && (reserved.discardedAt || reserved.storedAt)) {
      return canRemoveStaged(reserved)
        ? { kind: "cleanupInvoice" as const, key: receiptStorageKey(reserved) } : { kind: "private" as const };
    }
    if (reserved?.link.revokedAt) {
      await discardUnstoredReceipt(db, reserved);
      return { kind: "cleanupInvoice" as const, key: receiptStorageKey(reserved) };
    }
    if (await privateWhatsAppMessage(db, target, message)) {
      const receipt = await reserveInvoiceReceipt(db, target, message, reserved);
      return receipt ? { kind: "receiveInvoice" as const, receipt } : { kind: "private" as const };
    }
    // A replay, including one after revocation, cannot move a private receipt to the supplier inbox.
    if (reserved) return { kind: "private" as const };
    const row = await inbound.create({ ...scope, connectionId: connection.id, providerMessageId: message.messageId, payloadHash: message.payloadHash,
      senderPhoneNumber: message.senderPhoneNumber, senderBusinessScopedUserId: message.senderBusinessScopedUserId,
      inReplyToMessageId: message.inReplyToMessageId, messageType: message.messageType, textBody: message.textBody, occurredAt: new Date(message.timestamp * 1000) }, db);
    let optedOut = 0;
    if (isWhatsAppInboundOptOut(row.messageType, row.textBody)) {
      const recipients = await inbound.optedInRecipients(scope, row.connectionId, row.occurredAt, senderWhere(row), db);
      const now = new Date();
      for (const recipient of recipients) {
        if (!matchesWhatsAppInboundSender(row, recipient)) continue;
        const result = await repo.updateRecipients({ id: recipient.id, connectionId: row.connectionId, optedOutAt: null, consentGrantedAt: { lte: row.occurredAt } }, scope, { optedOutAt: now, updatedBy: null }, db);
        if (result.count) {
          optedOut += result.count;
          await log({ ...scope, actorUserId: null, action: "whatsapp.recipient_opted_out", entityType: "WhatsAppRecipient", entityId: recipient.id, after: { inboundMessageId: row.id } }, db);
        }
      }
      if (optedOut) await inbound.recordOptOut(row.id, scope, now, db);
    }
    // Reload because recording a low-latency opt-out also advances updatedAt.
    const current = optedOut ? (await inbound.message(row.id, scope, db))! : row;
    const correlated = await correlate(current, scope, db, null);
    await log({ ...scope, actorUserId: null, action: "whatsapp.message_received", entityType: "WhatsAppInboundMessage", entityId: row.id,
      after: { messageType: row.messageType, correlated, optOutApplied: optedOut > 0 } }, db);
    return { kind: "stored" as const, correlated, optedOut };
  });
  if (result.kind === "cleanupInvoice") await deleteObject(result.key);
  else if (result.kind === "receiveInvoice") await receiveInvoiceReceipt(result.receipt);
  else return result;
  return { kind: "private" as const };
}

export async function reconcileWhatsAppInboundMessages(ctx: ServiceContext, afterId: string | null = null) {
  if (afterId !== null && !z.string().uuid().safeParse(afterId).success) throw new ServiceError("VALIDATION", "Reiniciá la vinculación de respuestas pendientes.");
  const scope = await whatsappScope(ctx);
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db, true);
    const rows = await inbound.orphans(scope, afterId, db), batch = rows.slice(0, 100);
    let correlated = 0;
    for (const row of batch) if (await correlate(row, scope, db, ctx.actorUserId)) correlated++;
    return { scanned: batch.length, correlated, nextCursor: rows.length > 100 ? batch[batch.length - 1]!.id : null, remaining: await inbound.orphanCount(scope, db) };
  });
}
