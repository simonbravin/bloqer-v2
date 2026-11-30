import { randomUUID } from "node:crypto";
import { getWhatsAppEnv } from "@bloqer/config";
import { whatsappRepository as repo, type WhatsAppDb, type WhatsAppScope, type WhatsAppDelivery } from "@bloqer/database";
import { z } from "zod";
import { log } from "../audit/audit.service";
import { ServiceError, type ServiceContext } from "../types";
import { assertWhatsAppActor, assertWhatsAppProject, whatsappScope } from "./whatsapp-access";
import { buildWhatsAppTemplatePayload, type WhatsAppSendResult } from "./whatsapp-cloud-api";
import { whatsappPayloadHash } from "./whatsapp-delivery-policy";
import { assertWhatsAppApprovalSource } from "./whatsapp-approval-source";

const legacySnapshotSchema = z.object({ version: z.literal(1), to: z.string().regex(/^[1-9]\d{6,14}$/), sourceHash: z.string().regex(/^[a-f0-9]{64}$/), bodyParameters: z.array(z.string()).max(20), filename: z.string().optional(), urlButton: z.object({ index: z.number().int(), value: z.string() }).optional() }).strict();
export const whatsappSnapshotSchema = z.discriminatedUnion("version", [legacySnapshotSchema, legacySnapshotSchema.extend({
  version: z.literal(2), commercialHash: z.string().regex(/^[a-f0-9]{64}$/), generatedAt: z.string().datetime(),
  template: z.object({ id: z.string(), name: z.string(), language: z.string(), body: z.string().max(4096), footer: z.string().max(1024).nullable(), parameterCount: z.number().int().min(0).max(20) }).strict(),
}).strict(), legacySnapshotSchema.omit({ filename: true }).extend({
  version: z.literal(3), actionUrl: z.string().url(),
  urlButton: z.object({ index: z.literal(0), value: z.string() }).strict(),
  template: z.object({ id: z.string(), name: z.string(), language: z.string(), body: z.string().max(4096), footer: z.string().max(1024).nullable(), parameterCount: z.number().int().min(0).max(20), button: z.object({ text: z.string().max(256), url: z.string() }).strict() }).strict(),
}).strict()]);
const snapshotSchema = whatsappSnapshotSchema;
export type WhatsAppDeliverySnapshot = z.infer<typeof snapshotSchema>;
type SourceInput = { purchaseOrderId: string | null; notificationId: string | null; documentId: string | null; documentSha256: string | null };
type PrepareInput = SourceInput & { requestKey: string; recipientId: string; templateName: string; templateLanguage: string; snapshot: WhatsAppDeliverySnapshot };
function available() { if (!getWhatsAppEnv()?.enabled) throw new ServiceError("CONFLICT", "El canal WhatsApp está deshabilitado."); }
const allowed = ["APPROVED", "CONFIRMED", "PARTIALLY_RECEIVED", "RECEIVED"];
function stale(): never { throw new ServiceError("CONFLICT", "La operación o el consentimiento cambiaron. Prepará una nueva entrega."); }
const fingerprint = (value: unknown) => whatsappPayloadHash(value);

/** Server-only source check. The B2/B3 producer must still verify the approved template and exact commercial PDF before dispatch. */
async function validateSource(source: SourceInput, recipientId: string, ctx: ServiceContext, scope: WhatsAppScope, db: WhatsAppDb) {
  if (Boolean(source.purchaseOrderId) === Boolean(source.notificationId)) stale();
  const recipient = await repo.recipient(recipientId, scope, db);
  if (!recipient || recipient.optedOutAt || recipient.consentGrantedAt > new Date()) stale();
  const connection = await repo.connection(recipient.connectionId, scope, db);
  if (connection?.status !== "ACTIVE") stale();
  if (source.purchaseOrderId) {
    const order = await repo.order(source.purchaseOrderId, scope, db);
    if (!order || !allowed.includes(order.status) || order.supplierContactId !== recipient.contactId) stale();
    await assertWhatsAppProject(ctx, scope, order.projectId, db);
    if (!await repo.supplier(order.supplierContactId, scope.tenantId, db)) stale();
    if (!source.documentId || !source.documentSha256) stale();
    const document = await repo.document(source.documentId, scope, db);
    if (!document || document.status !== "ACTIVE" || document.storageProvider !== "R2" || document.mimeType !== "application/pdf"
      || document.projectId !== order.projectId || document.linkedEntityType !== "PURCHASE_ORDER" || document.linkedEntityId !== order.id || document.contentSha256 !== source.documentSha256) stale();
    return { recipient, connection, projectId: order.projectId, sourceHash: fingerprint(order) };
  }
  if (source.documentId || source.documentSha256 || !recipient.recipientUserId) stale();
  const approval = await assertWhatsAppApprovalSource(source.notificationId!, recipient.recipientUserId, ctx, scope, db);
  return { recipient, connection, projectId: approval.projectId, sourceHash: approval.sourceHash };
}

/** Internal boundary for authorized product producers; never accepts an untrusted PDF or snapshot from HTTP. */
export async function prepareWhatsAppDelivery(input: PrepareInput, ctx: ServiceContext) {
  available();
  const parsed = snapshotSchema.safeParse(input.snapshot);
  if (!z.string().uuid().safeParse(input.requestKey).success || !parsed.success || !buildWhatsAppTemplatePayload({ to: parsed.data.to, templateName: input.templateName, language: input.templateLanguage, bodyParameters: parsed.data.bodyParameters, urlButton: parsed.data.urlButton, callbackToken: input.requestKey, ...(parsed.data.version !== 3 && parsed.data.filename ? { document: { mediaId: "1", filename: parsed.data.filename } } : {}) })) throw new ServiceError("VALIDATION", "Entrega inválida.");
  const scope = await whatsappScope(ctx), snapshot = parsed.data;
  const payloadHash = fingerprint({ recipientId: input.recipientId, purchaseOrderId: input.purchaseOrderId, notificationId: input.notificationId, documentId: input.documentId, documentSha256: input.documentSha256, templateName: input.templateName, templateLanguage: input.templateLanguage, snapshot });
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db);
    const existing = await repo.deliveryByKey(input.requestKey, scope, db);
    if (existing) {
      if (existing.payloadHash !== payloadHash) throw new ServiceError("CONFLICT", "Esta clave ya corresponde a otra entrega.");
      // Revalidate access even for replay; no fresh consent is needed merely to identify the existing intent.
      if (existing.projectId) await assertWhatsAppProject(ctx, scope, existing.projectId, db);
      return { id: existing.id, replay: true };
    }
    const source = await validateSource(input, input.recipientId, ctx, scope, db);
    if (source.sourceHash !== snapshot.sourceHash || source.recipient.phoneNumber !== snapshot.to || Boolean(input.purchaseOrderId) !== Boolean(snapshot.version !== 3 && snapshot.filename)) stale();
    if (input.notificationId) {
      const previous = await repo.notificationDelivery(input.notificationId, scope, db);
      if (previous) return { id: previous.id, replay: true };
    }
    const delivery = await repo.createDelivery({ ...scope, connectionId: source.connection.id, recipientId: source.recipient.id, projectId: source.projectId, purchaseOrderId: input.purchaseOrderId, notificationId: input.notificationId, documentId: input.documentId, documentSha256: input.documentSha256, requestKey: input.requestKey, payloadHash, templateName: input.templateName, templateLanguage: input.templateLanguage, templateParameters: snapshot, createdBy: ctx.actorUserId }, db);
    await repo.createAttempt({ ...scope, deliveryId: delivery.id, number: 1, callbackToken: randomUUID(), createdBy: ctx.actorUserId }, db);
    await log({ ...scope, projectId: source.projectId, actorUserId: ctx.actorUserId, action: "whatsapp.delivery_prepared", entityType: "WhatsAppDelivery", entityId: delivery.id }, db);
    return { id: delivery.id, replay: false };
  });
}

export async function getWhatsAppSourceFingerprint(source: SourceInput, recipientId: string, ctx: ServiceContext) {
  available(); const scope = await whatsappScope(ctx);
  return repo.transaction(async db => { await assertWhatsAppActor(ctx, scope, db); return (await validateSource(source, recipientId, ctx, scope, db)).sourceHash; });
}

async function checkDelivery(row: WhatsAppDelivery, ctx: ServiceContext, scope: WhatsAppScope, db: WhatsAppDb) {
  if (row.cancelledAt) stale();
  const snapshot = snapshotSchema.parse(row.templateParameters);
  const source = await validateSource(row, row.recipientId, ctx, scope, db);
  if (source.sourceHash !== snapshot.sourceHash || source.recipient.phoneNumber !== snapshot.to || source.connection.id !== row.connectionId) stale();
  return snapshot;
}

/** Explicit B3 dispatch can suppress obsolete pending notices; reads never mutate history. */
export async function cancelStaleWhatsAppApproval(id: string, ctx: ServiceContext) {
  const scope = await whatsappScope(ctx);
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db);
    const row = await repo.delivery(id, scope, db);
    if (!row || !row.notificationId || !row.projectId) throw new ServiceError("NOT_FOUND", "Aviso no encontrado.");
    await assertWhatsAppProject(ctx, scope, row.projectId, db);
    if (row.cancelledAt) return true;
    if (!row.attempts[0] || !["PREPARED", "REJECTED"].includes(row.attempts[0].status)) return false;
    try { await checkDelivery(row, ctx, scope, db); return false; }
    catch (error) {
      if (!(error instanceof ServiceError) || !["CONFLICT", "FORBIDDEN", "NOT_FOUND"].includes(error.code)) throw error;
      await repo.updateDelivery(row.id, scope, { cancelledAt: new Date(), updatedBy: ctx.actorUserId }, db);
      await log({ ...scope, projectId: row.projectId, actorUserId: ctx.actorUserId, action: "whatsapp.delivery_cancelled", entityType: "WhatsAppDelivery", entityId: row.id }, db);
      return true;
    }
  });
}

/** A PREPARED lease can be recovered. It is never proof that a message was sent. */
export async function claimWhatsAppDelivery(id: string, ctx: ServiceContext) {
  available(); const scope = await whatsappScope(ctx);
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db);
    const row = await repo.delivery(id, scope, db); if (!row) throw new ServiceError("NOT_FOUND", "Entrega no encontrada.");
    await checkDelivery(row, ctx, scope, db);
    const attempt = row.attempts[0]; if (!attempt || attempt.status !== "PREPARED") return null;
    const leaseToken = randomUUID();
    if (!(await repo.claim(attempt.id, scope, leaseToken, new Date(), db)).count) return null;
    return { attemptId: attempt.id, leaseToken, callbackToken: attempt.callbackToken };
  });
}

/** Call only AFTER PDF/media/template preflight; commit DISPATCHING BEFORE opening the one message POST. */
export async function beginWhatsAppDispatch(id: string, lease: { attemptId: string; leaseToken: string }, ctx: ServiceContext, mediaId: string | null = null) {
  available(); const scope = await whatsappScope(ctx);
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db);
    const row = await repo.delivery(id, scope, db); if (!row) throw new ServiceError("NOT_FOUND", "Entrega no encontrada.");
    const attempt = row.attempts[0], now = new Date();
    if (!attempt || attempt.id !== lease.attemptId || attempt.status !== "PREPARED" || attempt.leaseToken !== lease.leaseToken || !attempt.leaseUntil || attempt.leaseUntil <= now) return null;
    let snapshot: WhatsAppDeliverySnapshot;
    try { snapshot = await checkDelivery(row, ctx, scope, db); }
    catch (error) {
      if (!(error instanceof ServiceError) || !["CONFLICT", "FORBIDDEN", "NOT_FOUND"].includes(error.code)) throw error;
      await repo.updateDelivery(row.id, scope, { cancelledAt: now, updatedBy: ctx.actorUserId }, db);
      await log({ ...scope, projectId: row.projectId, actorUserId: ctx.actorUserId, action: "whatsapp.delivery_cancelled", entityType: "WhatsAppDelivery", entityId: row.id }, db);
      return null;
    }
    if (row.documentId && (!mediaId || !/^\d{1,40}$/.test(mediaId))) throw new ServiceError("VALIDATION", "Falta preparar el PDF para este intento.");
    await repo.updateAttempt(attempt.id, scope, { status: "DISPATCHING", dispatchStartedAt: now, leaseUntil: new Date(now.getTime() + 120_000), mediaId }, db);
    await log({ ...scope, projectId: row.projectId, actorUserId: ctx.actorUserId, action: "whatsapp.attempt_dispatched", entityType: "WhatsAppDeliveryAttempt", entityId: attempt.id }, db);
    return { snapshot, templateName: row.templateName, templateLanguage: row.templateLanguage, callbackToken: attempt.callbackToken, connectionId: row.connectionId };
  });
}

/** Completion remains writable after a permission/consent change: it records an already-issued side effect, using the opaque lease. */
export async function completeWhatsAppDispatch(id: string, scope: WhatsAppScope, lease: { attemptId: string; leaseToken: string }, result: WhatsAppSendResult) {
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db);
    const row = await repo.delivery(id, scope, db), attempt = row?.attempts.find(a => a.id === lease.attemptId);
    if (!row || !attempt || attempt.leaseToken !== lease.leaseToken || !["DISPATCHING", "UNKNOWN", "ACCEPTED"].includes(attempt.status)) return false;
    // A callback may have won the race. Never downgrade confirmed provider acceptance.
    if (attempt.status === "ACCEPTED") return result.kind !== "accepted" || result.messageId === attempt.providerMessageId;
    if (result.kind === "accepted") {
      const bound = await repo.attemptByMessage(result.messageId, db);
      if (bound && bound.id !== attempt.id) return false;
    }
    await repo.updateAttempt(attempt.id, scope, { status: result.kind === "accepted" ? "ACCEPTED" : result.kind === "rejected" ? "REJECTED" : "UNKNOWN", providerMessageId: result.kind === "accepted" ? result.messageId : null, completedAt: new Date(), errorCode: result.kind === "rejected" ? String(result.errorCode) : result.kind === "accepted" ? null : result.reason }, db);
    await log({ ...scope, projectId: row.projectId, actorUserId: null, action: "whatsapp.attempt_completed", entityType: "WhatsAppDeliveryAttempt", entityId: attempt.id, after: { result: result.kind } }, db);
    return true;
  });
}

export async function retryRejectedWhatsAppDelivery(id: string, expectedAttemptId: string, ctx: ServiceContext) {
  available(); const scope = await whatsappScope(ctx);
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db);
    const row = await repo.delivery(id, scope, db); if (!row) throw new ServiceError("NOT_FOUND", "Entrega no encontrada.");
    await checkDelivery(row, ctx, scope, db);
    const previous = row.attempts[0];
    if (!previous || previous.status !== "REJECTED" || previous.id !== expectedAttemptId) throw new ServiceError("CONFLICT", "Solo se puede reintentar un rechazo confirmado y vigente.");
    const attempt = await repo.createAttempt({ ...scope, deliveryId: id, number: previous.number + 1, callbackToken: randomUUID(), createdBy: ctx.actorUserId }, db);
    await log({ ...scope, projectId: row.projectId, actorUserId: ctx.actorUserId, action: "whatsapp.delivery_prepared", entityType: "WhatsAppDeliveryAttempt", entityId: attempt.id }, db);
    return { id: attempt.id };
  });
}

export async function recoverWhatsAppAttempts(ctx: ServiceContext) {
  const scope = await whatsappScope(ctx);
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db, true);
    const expired = await repo.expired(scope, new Date(), db);
    for (const attempt of expired) {
      await repo.updateAttempt(attempt.id, scope, { status: "UNKNOWN", errorCode: "lease_expired", completedAt: new Date() }, db);
      await log({ ...scope, actorUserId: ctx.actorUserId, action: "whatsapp.attempt_recovered", entityType: "WhatsAppDeliveryAttempt", entityId: attempt.id }, db);
    }
    return { uncertain: expired.length };
  });
}
