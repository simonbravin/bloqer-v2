import { getPublicAppBaseUrl, getWhatsAppEnv } from "@bloqer/config";
import { whatsappRepository as repo } from "@bloqer/database";
import { z } from "zod";
import { log } from "../audit/audit.service";
import { ServiceError, type ServiceContext } from "../types";
import { whatsappAttemptView, whatsappContextForOrder } from "./purchase-order-whatsapp.service";
import { assertWhatsAppProject } from "./whatsapp-access";
import { buildWhatsAppApprovalLink, fetchWhatsAppApprovalTemplate } from "./whatsapp-approval-api";
import { assertWhatsAppApprovalSource } from "./whatsapp-approval-source";
import { sendWhatsAppTemplate } from "./whatsapp-cloud-api";
import { decryptWhatsAppCredential } from "./whatsapp-credentials";
import { beginWhatsAppDispatch, cancelStaleWhatsAppApproval, claimWhatsAppDelivery, completeWhatsAppDispatch, prepareWhatsAppDelivery, retryRejectedWhatsAppDelivery, whatsappSnapshotSchema } from "./whatsapp-delivery.service";
import { whatsappPayloadHash } from "./whatsapp-delivery-policy";
import { renderWhatsAppTemplateText } from "./whatsapp-purchase-order-api";

const selectionSchema = z.object({ notificationId: z.string().uuid(), recipientId: z.string().uuid(), name: z.string().regex(/^[a-z0-9_]{1,512}$/), language: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/) }).strict();
const prepareSchema = selectionSchema.extend({ requestKey: z.string().uuid(), templateHash: z.string().regex(/^[a-f0-9]{64}$/), bodyParameters: z.array(z.string().min(1).max(4096)).max(20) }).strict();
export type InspectApprovalWhatsAppInput = z.infer<typeof selectionSchema>;
export type PrepareApprovalWhatsAppInput = z.infer<typeof prepareSchema>;
type Dependencies = { template: typeof fetchWhatsAppApprovalTemplate; send: typeof sendWhatsAppTemplate };
const defaults: Dependencies = { template: fetchWhatsAppApprovalTemplate, send: sendWhatsAppTemplate };
const changed = () => new ServiceError("CONFLICT", "La aprobación, el destinatario o la plantilla cambiaron. Actualizá el seguimiento y revisá el aviso.");
const pageNumber = (value: number) => Number.isSafeInteger(value) && value > 0 ? Math.min(value, 10_000) : 1;

async function readySource(orderId: string, projectId: string, selection: Pick<InspectApprovalWhatsAppInput, "notificationId" | "recipientId">, ctx: ServiceContext) {
  const data = await whatsappContextForOrder(orderId, projectId, ctx), env = getWhatsAppEnv();
  if (!env?.enabled) throw new ServiceError("CONFLICT", "El canal WhatsApp está deshabilitado.");
  const link = buildWhatsAppApprovalLink(getPublicAppBaseUrl(), projectId, orderId);
  if (!link) throw new ServiceError("CONFLICT", "Falta configurar el origen HTTPS de la plataforma.");
  const connection = await repo.activeConnection(data.scope), recipient = await repo.recipient(selection.recipientId, data.scope);
  if (!connection || !recipient?.recipientUserId || recipient.connectionId !== connection.id || recipient.optedOutAt || recipient.consentGrantedAt > new Date()) throw changed();
  const approval = await repo.transaction(db => assertWhatsAppApprovalSource(selection.notificationId, recipient.recipientUserId!, data.current, data.scope, db));
  if (approval.order.id !== orderId || approval.projectId !== projectId) throw changed();
  let accessToken: string;
  try { accessToken = decryptWhatsAppCredential(connection, env.keyRing); }
  catch { throw new ServiceError("CONFLICT", "La conexión de WhatsApp necesita revisión del administrador."); }
  return { ...data, approval, recipient, connection, link, cloud: { graphVersion: env.graphVersion, phoneNumberId: connection.phoneNumberId, wabaId: connection.wabaId, accessToken } };
}

export async function getApprovalWhatsApp(orderId: string, projectId: string, ctx: ServiceContext, page = 1, recipientPage = 1) {
  const { scope, current, order } = await whatsappContextForOrder(orderId, projectId, ctx);
  const currentPage = pageNumber(page), currentRecipientPage = pageNumber(recipientPage);
  const link = buildWhatsAppApprovalLink(getPublicAppBaseUrl(), projectId, orderId);
  const [connection, rows] = await Promise.all([repo.activeConnection(scope), repo.approvalHistory(orderId, scope, (currentPage - 1) * 20)]);
  const unavailable = !getWhatsAppEnv()?.enabled ? "El canal oficial está deshabilitado. Las notificaciones de la app y el email siguen funcionando."
    : order.status !== "SUBMITTED" ? "Esta OC no está pendiente de aprobación. Podés consultar los avisos anteriores."
    : !connection ? "Falta conectar el número de WhatsApp de esta empresa en Configuración."
    : !link ? "Falta configurar el origen HTTPS de la plataforma." : null;
  const notices = !unavailable ? await repo.approvalNotices(orderId, scope, (currentRecipientPage - 1) * 20) : [];
  const recipients: { notificationId: string; recipientId: string; name: string; phoneNumber: string }[] = [];
  if (connection) for (const notice of notices.slice(0, 20)) {
    if (!notice.recipientUserId) continue;
    const recipient = await repo.userRecipient(notice.recipientUserId, connection.id, scope);
    if (!recipient) continue;
    try {
      await repo.transaction(db => assertWhatsAppApprovalSource(notice.id, notice.recipientUserId!, current, scope, db));
      recipients.push({ notificationId: notice.id, recipientId: recipient.id, name: notice.recipient?.name || notice.recipient?.email || "Aprobador", phoneNumber: recipient.phoneNumber });
    } catch (error) { if (!(error instanceof ServiceError) || !["CONFLICT", "FORBIDDEN", "NOT_FOUND"].includes(error.code)) throw error; }
  }
  return { code: `OC-${String(order.number).padStart(3, "0")}`, companyId: scope.companyId, unavailable, templateUrl: link?.templateUrl ?? null,
    recipients, recipientPage: currentRecipientPage, recipientHasMore: notices.length > 20,
    page: currentPage, hasMore: rows.length > 20, history: rows.slice(0, 20).map(row => ({ id: row.id, createdAt: row.createdAt.toISOString(), phoneNumber: row.recipient.phoneNumber,
      recipientName: row.recipient.recipientUser?.name || row.recipient.recipientUser?.email || "Aprobador", templateName: row.templateName, cancelled: Boolean(row.cancelledAt), attempts: row.attempts.map(whatsappAttemptView) })) };
}

export async function inspectApprovalWhatsAppTemplate(orderId: string, projectId: string, input: InspectApprovalWhatsAppInput, ctx: ServiceContext, dependencies: Dependencies = defaults) {
  const parsed = selectionSchema.safeParse(input); if (!parsed.success) throw new ServiceError("VALIDATION", "Revisá el aprobador, el nombre y el idioma de plantilla.");
  const source = await readySource(orderId, projectId, parsed.data, ctx);
  const template = await dependencies.template(parsed.data.name, parsed.data.language, source.link.templateUrl, source.cloud);
  if (!template) throw new ServiceError("CONFLICT", "No se pudo verificar una plantilla aprobada compatible: cuerpo, pie opcional y un botón URL al origen de Bloqer, sin encabezado.");
  return { template, templateHash: whatsappPayloadHash(template), actionUrl: source.link.actionUrl };
}

export async function prepareApprovalWhatsApp(orderId: string, projectId: string, input: PrepareApprovalWhatsAppInput, ctx: ServiceContext, dependencies: Dependencies = defaults) {
  const parsed = prepareSchema.safeParse(input); if (!parsed.success) throw new ServiceError("VALIDATION", "Revisá el aprobador, la plantilla y sus variables.");
  const selection = parsed.data, { scope } = await whatsappContextForOrder(orderId, projectId, ctx);
  const existing = await repo.deliveryByKey(selection.requestKey, scope);
  if (existing) {
    const snapshot = whatsappSnapshotSchema.parse(existing.templateParameters);
    const notice = existing.notificationId ? await repo.notification(existing.notificationId, scope) : null;
    if (notice?.linkedEntityId !== orderId || existing.projectId !== projectId || existing.notificationId !== selection.notificationId || existing.recipientId !== selection.recipientId
      || snapshot.version !== 3 || whatsappPayloadHash(snapshot.template) !== selection.templateHash || existing.templateName !== selection.name || existing.templateLanguage !== selection.language
      || JSON.stringify(snapshot.bodyParameters) !== JSON.stringify(selection.bodyParameters)) throw changed();
    return { id: existing.id };
  }
  const source = await readySource(orderId, projectId, selection, ctx);
  const template = await dependencies.template(selection.name, selection.language, source.link.templateUrl, source.cloud);
  if (!template || whatsappPayloadHash(template) !== selection.templateHash || renderWhatsAppTemplateText(template, selection.bodyParameters) === null) throw changed();
  return prepareWhatsAppDelivery({ purchaseOrderId: null, notificationId: selection.notificationId, documentId: null, documentSha256: null,
    requestKey: selection.requestKey, recipientId: source.recipient.id, templateName: selection.name, templateLanguage: selection.language,
    snapshot: { version: 3, to: source.recipient.phoneNumber, sourceHash: source.approval.sourceHash, bodyParameters: selection.bodyParameters,
      template, actionUrl: source.link.actionUrl, urlButton: { index: 0, value: source.link.suffix } } }, source.current);
}

async function deliveryForOrder(orderId: string, projectId: string, deliveryId: string, ctx: ServiceContext) {
  const data = await whatsappContextForOrder(orderId, projectId, ctx), row = await repo.delivery(deliveryId, data.scope);
  const notice = row?.notificationId ? await repo.notification(row.notificationId, data.scope) : null;
  if (!row || row.projectId !== projectId || notice?.linkedEntityType !== "PURCHASE_ORDER" || notice.linkedEntityId !== orderId || notice.projectId !== projectId) throw new ServiceError("NOT_FOUND", "Aviso no encontrado en esta OC.");
  return { ...data, row };
}

export async function getApprovalWhatsAppReview(orderId: string, projectId: string, deliveryId: string, ctx: ServiceContext) {
  const { row } = await deliveryForOrder(orderId, projectId, deliveryId, ctx), snapshot = whatsappSnapshotSchema.parse(row.templateParameters);
  return { id: row.id, phoneNumber: snapshot.to, templateName: row.templateName, language: row.templateLanguage, cancelled: Boolean(row.cancelledAt),
    body: snapshot.version === 3 ? renderWhatsAppTemplateText(snapshot.template, snapshot.bodyParameters) : null,
    footer: snapshot.version === 3 ? snapshot.template.footer : null, buttonText: snapshot.version === 3 ? snapshot.template.button.text : null,
    actionUrl: snapshot.version === 3 ? snapshot.actionUrl : null, attempts: row.attempts.map(whatsappAttemptView) };
}

export async function discardApprovalWhatsApp(orderId: string, projectId: string, deliveryId: string, expectedAttemptId: string, ctx: ServiceContext) {
  const { scope, current } = await deliveryForOrder(orderId, projectId, deliveryId, ctx);
  await repo.transaction(async db => {
    await repo.lockCompany(scope, db);
    await assertWhatsAppProject(ctx, scope, projectId, db);
    const row = await repo.delivery(deliveryId, scope, db), attempt = row?.attempts[0];
    if (!row || !attempt || attempt.id !== expectedAttemptId || !["PREPARED", "REJECTED"].includes(attempt.status)
      || (attempt.status === "PREPARED" && attempt.leaseUntil && attempt.leaseUntil > new Date())) throw new ServiceError("CONFLICT", "Solo se puede descartar un aviso sin enviar y sin preparación en curso.");
    await repo.updateDelivery(row.id, scope, { cancelledAt: new Date(), updatedBy: current.actorUserId }, db);
    await log({ ...scope, projectId, actorUserId: current.actorUserId, action: "whatsapp.delivery_cancelled", entityType: "WhatsAppDelivery", entityId: row.id }, db);
  });
  return getApprovalWhatsAppReview(orderId, projectId, deliveryId, current);
}

export async function sendApprovalWhatsApp(orderId: string, projectId: string, deliveryId: string, expectedAttemptId: string, ctx: ServiceContext, dependencies: Dependencies = defaults) {
  const { row, current } = await deliveryForOrder(orderId, projectId, deliveryId, ctx), snapshot = whatsappSnapshotSchema.parse(row.templateParameters), previous = row.attempts[0];
  if (snapshot.version !== 3 || !row.notificationId || !previous || previous.id !== expectedAttemptId) throw changed();
  if (!["PREPARED", "REJECTED"].includes(previous.status) || row.cancelledAt) return getApprovalWhatsAppReview(orderId, projectId, row.id, current);
  if (await cancelStaleWhatsAppApproval(row.id, current)) return getApprovalWhatsAppReview(orderId, projectId, row.id, current);
  const source = await readySource(orderId, projectId, { notificationId: row.notificationId, recipientId: row.recipientId }, current);
  if (source.connection.id !== row.connectionId || snapshot.actionUrl !== source.link.actionUrl || snapshot.urlButton.value !== source.link.suffix) throw changed();
  if (previous.status === "REJECTED") await retryRejectedWhatsAppDelivery(row.id, previous.id, current);
  const lease = await claimWhatsAppDelivery(row.id, current);
  if (!lease) throw new ServiceError("CONFLICT", "Ya hay un envío en preparación. Actualizá el seguimiento antes de continuar.");
  try {
    const template = await dependencies.template(row.templateName, row.templateLanguage, source.link.templateUrl, source.cloud);
    if (!template || whatsappPayloadHash(template) !== whatsappPayloadHash(snapshot.template)) throw changed();
    const dispatch = await beginWhatsAppDispatch(row.id, lease, current);
    if (!dispatch) return getApprovalWhatsAppReview(orderId, projectId, row.id, current);
    const result = await dependencies.send({ to: snapshot.to, templateName: dispatch.templateName, language: dispatch.templateLanguage,
      bodyParameters: snapshot.bodyParameters, urlButton: snapshot.urlButton, callbackToken: dispatch.callbackToken }, source.cloud);
    await completeWhatsAppDispatch(row.id, source.scope, lease, result);
  } finally { await repo.releaseClaim(lease.attemptId, source.scope, lease.leaseToken); }
  return getApprovalWhatsAppReview(orderId, projectId, row.id, current);
}
