import { createHash } from "node:crypto";
import { getWhatsAppEnv, isStorageConfigured } from "@bloqer/config";
import { whatsappRepository as repo } from "@bloqer/database";
import { z } from "zod";
import { getDocumentFileBytes, uploadDocument } from "../documents/document.service";
import { buildPurchaseOrderDocument, type PurchaseOrderDocument } from "../procurement/purchase-order-document.service";
import { ServiceError, type ServiceContext } from "../types";
import { assertWhatsAppProject } from "./whatsapp-access";
import { sendWhatsAppTemplate } from "./whatsapp-cloud-api";
import { decryptWhatsAppCredential } from "./whatsapp-credentials";
import { beginWhatsAppDispatch, claimWhatsAppDelivery, completeWhatsAppDispatch, getWhatsAppSourceFingerprint, prepareWhatsAppDelivery, retryRejectedWhatsAppDelivery, whatsappSnapshotSchema } from "./whatsapp-delivery.service";
import { summarizeWhatsAppEvents, whatsappPayloadHash } from "./whatsapp-delivery-policy";
import { fetchWhatsAppDocumentTemplate, renderWhatsAppTemplateText, uploadWhatsAppPdf } from "./whatsapp-purchase-order-api";

const allowed = ["APPROVED", "CONFIRMED", "PARTIALLY_RECEIVED", "RECEIVED"];
const templateInput = z.object({ name: z.string().regex(/^[a-z0-9_]{1,512}$/), language: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/) }).strict();
const prepareInput = templateInput.extend({ requestKey: z.string().uuid(), recipientId: z.string().uuid(), bodyParameters: z.array(z.string().min(1).max(4096)).max(20), templateHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export type PreparePurchaseOrderWhatsAppInput = z.infer<typeof prepareInput>;
export type PurchaseOrderWhatsAppRenderer = (document: PurchaseOrderDocument, projectId: string, ctx: ServiceContext, generatedAt: string) => Promise<{ buffer: Buffer; filename: string }>;
/** Trusted server dependencies only. HTTP callers cannot supply bytes, source hashes, transport or credentials. */
type Dependencies = {
  savePdf: typeof uploadDocument;
  readPdf: typeof getDocumentFileBytes;
  template: typeof fetchWhatsAppDocumentTemplate;
  media: typeof uploadWhatsAppPdf;
  send: typeof sendWhatsAppTemplate;
};
const defaults: Dependencies = { savePdf: uploadDocument, readPdf: getDocumentFileBytes, template: fetchWhatsAppDocumentTemplate, media: uploadWhatsAppPdf, send: sendWhatsAppTemplate };
const changed = () => new ServiceError("CONFLICT", "La OC, la plantilla o el consentimiento cambiaron. Revisá los datos y prepará una nueva entrega.");

export async function whatsappContextForOrder(purchaseOrderId: string, projectId: string, ctx: ServiceContext) {
  const identity = await repo.orderIdentity(purchaseOrderId, ctx.tenantId);
  if (!identity || identity.projectId !== projectId) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada en esta obra.");
  const scope = { tenantId: ctx.tenantId, companyId: identity.companyId };
  const current = await repo.transaction(db => assertWhatsAppProject(ctx, scope, projectId, db));
  const order = await repo.order(purchaseOrderId, scope);
  if (!order) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada.");
  return { scope, current, order };
}

async function readySource(purchaseOrderId: string, projectId: string, ctx: ServiceContext) {
  const data = await whatsappContextForOrder(purchaseOrderId, projectId, ctx), env = getWhatsAppEnv();
  if (!env?.enabled) throw new ServiceError("CONFLICT", "El canal WhatsApp está deshabilitado.");
  if (!allowed.includes(data.order.status)) throw new ServiceError("CONFLICT", "El envío oficial requiere una OC aprobada, confirmada o recibida.");
  const connection = await repo.activeConnection(data.scope);
  if (!connection) throw new ServiceError("CONFLICT", "Falta conectar el número de WhatsApp de esta empresa.");
  const recipient = await repo.supplierRecipient(data.order.supplierContactId, connection.id, data.scope);
  if (!recipient) throw new ServiceError("CONFLICT", "Falta registrar el consentimiento de WhatsApp del proveedor en Configuración.");
  let accessToken: string;
  try { accessToken = decryptWhatsAppCredential(connection, env.keyRing); }
  catch { throw new ServiceError("CONFLICT", "La conexión de WhatsApp necesita revisión del administrador."); }
  return { ...data, recipient, connection, cloud: { graphVersion: env.graphVersion, wabaId: connection.wabaId, phoneNumberId: connection.phoneNumberId, accessToken } };
}

export function whatsappAttemptView(attempt: NonNullable<Awaited<ReturnType<typeof repo.delivery>>>["attempts"][number]) {
  return { id: attempt.id, number: attempt.number, status: attempt.status, errorCode: attempt.errorCode,
    createdAt: attempt.createdAt.toISOString(), ...summarizeWhatsAppEvents(attempt.events),
    busy: attempt.status === "PREPARED" && Boolean(attempt.leaseUntil && attempt.leaseUntil > new Date()) };
}

export async function getPurchaseOrderWhatsApp(purchaseOrderId: string, projectId: string, ctx: ServiceContext, page = 1) {
  const { scope, order } = await whatsappContextForOrder(purchaseOrderId, projectId, ctx);
  const currentPage = Number.isSafeInteger(page) && page > 0 ? Math.min(page, 10_000) : 1;
  const [connection, rows] = await Promise.all([repo.activeConnection(scope), repo.orderHistory(purchaseOrderId, scope, (currentPage - 1) * 20)]);
  const recipient = connection ? await repo.supplierRecipient(order.supplierContactId, connection.id, scope) : null;
  const unavailable = !getWhatsAppEnv()?.enabled ? "El canal oficial está deshabilitado. Podés seguir usando PDF para proveedor."
    : !allowed.includes(order.status) ? "El envío oficial requiere una OC aprobada, confirmada o recibida."
    : !connection ? "Falta conectar el número de WhatsApp de esta empresa en Configuración."
    : !recipient ? "Falta registrar el consentimiento de WhatsApp del proveedor en Configuración."
    : !isStorageConfigured() ? "El almacenamiento de documentos no está disponible." : null;
  return { code: `OC-${String(order.number).padStart(3, "0")}`, companyId: scope.companyId, unavailable, recipient: recipient ? { id: recipient.id, phoneNumber: recipient.phoneNumber } : null,
    page: currentPage, hasMore: rows.length > 20, history: rows.slice(0, 20).map(row => ({ id: row.id, createdAt: row.createdAt.toISOString(),
      phoneNumber: row.recipient.phoneNumber, templateName: row.templateName, cancelled: Boolean(row.cancelledAt), attempts: row.attempts.map(whatsappAttemptView) })) };
}

export async function inspectPurchaseOrderWhatsAppTemplate(purchaseOrderId: string, projectId: string, input: z.infer<typeof templateInput>, ctx: ServiceContext) {
  const parsed = templateInput.safeParse(input); if (!parsed.success) throw new ServiceError("VALIDATION", "Indicá el nombre y el idioma exactos de la plantilla.");
  const source = await readySource(purchaseOrderId, projectId, ctx);
  const template = await fetchWhatsAppDocumentTemplate(parsed.data.name, parsed.data.language, source.cloud);
  if (!template) throw new ServiceError("CONFLICT", "No se pudo verificar una plantilla aprobada compatible. Usá encabezado Documento, cuerpo con variables numeradas y pie opcional, sin botones.");
  return { template, templateHash: whatsappPayloadHash(template) };
}

/** Stable UUID namespace for the existing Documentos idempotency boundary. Hash/bytes still verified by uploadDocument. */
function documentKey(requestKey: string, sourceHash: string, commercialHash: string) {
  const h = createHash("sha256").update(JSON.stringify(["whatsapp-oc-pdf-v2", requestKey, sourceHash, commercialHash])).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function preparePurchaseOrderWhatsApp(purchaseOrderId: string, projectId: string, input: PreparePurchaseOrderWhatsAppInput, ctx: ServiceContext, renderPdf: PurchaseOrderWhatsAppRenderer, dependencies: Dependencies = defaults) {
  const parsed = prepareInput.safeParse(input); if (!parsed.success) throw new ServiceError("VALIDATION", "Revisá la plantilla, el destinatario y las variables.");
  const selection = parsed.data;
  const { scope, current } = await whatsappContextForOrder(purchaseOrderId, projectId, ctx);
  const existing = await repo.deliveryByKey(selection.requestKey, scope);
  if (existing) {
    const snap = whatsappSnapshotSchema.parse(existing.templateParameters);
    if (existing.purchaseOrderId !== purchaseOrderId || existing.recipientId !== selection.recipientId || existing.templateName !== selection.name || existing.templateLanguage !== selection.language
      || snap.version !== 2 || whatsappPayloadHash(snap.template) !== selection.templateHash || JSON.stringify(snap.bodyParameters) !== JSON.stringify(selection.bodyParameters)) throw changed();
    return { id: existing.id };
  }
  const source = await readySource(purchaseOrderId, projectId, ctx);
  if (source.recipient.id !== selection.recipientId) throw changed();
  const template = await dependencies.template(selection.name, selection.language, source.cloud);
  if (!template || whatsappPayloadHash(template) !== selection.templateHash || renderWhatsAppTemplateText(template, selection.bodyParameters) === null) throw changed();
  const sourceHash = whatsappPayloadHash(source.order);
  const { document } = await buildPurchaseOrderDocument(purchaseOrderId, projectId, current);
  const commercialHash = whatsappPayloadHash(document), generatedAt = source.order.updatedAt.toISOString();
  const rendered = await renderPdf(document, projectId, current, generatedAt);
  const filename = `${rendered.filename.replace(/\.pdf$/, "").slice(0, 124)}.pdf`;
  if (/[\\/\u0000-\u001f\u007f]/.test(filename)) throw new ServiceError("VALIDATION", "Nombre de PDF inválido.");
  const saved = await dependencies.savePdf({ projectId, originalFileName: filename, mimeType: "application/pdf", sizeBytes: rendered.buffer.length,
    category: "OTHER", linkedEntityType: "PURCHASE_ORDER", linkedEntityId: purchaseOrderId, idempotencyKey: documentKey(selection.requestKey, sourceHash, commercialHash) }, rendered.buffer, current);
  // Both the operational row and public party details may have changed while rendering/uploading.
  const after = await buildPurchaseOrderDocument(purchaseOrderId, projectId, current);
  if (whatsappPayloadHash(after.document) !== commercialHash) throw changed();
  return prepareWhatsAppDelivery({ purchaseOrderId, notificationId: null, documentId: saved.documentId,
    documentSha256: createHash("sha256").update(rendered.buffer).digest("hex"), requestKey: selection.requestKey, recipientId: selection.recipientId,
    templateName: selection.name, templateLanguage: selection.language,
    snapshot: { version: 2, to: source.recipient.phoneNumber, sourceHash, commercialHash, generatedAt, template, bodyParameters: selection.bodyParameters, filename } }, current);
}

export async function getPurchaseOrderWhatsAppReview(purchaseOrderId: string, projectId: string, deliveryId: string, ctx: ServiceContext) {
  const { scope } = await whatsappContextForOrder(purchaseOrderId, projectId, ctx);
  const row = await repo.delivery(deliveryId, scope);
  if (!row || row.purchaseOrderId !== purchaseOrderId || row.projectId !== projectId) throw new ServiceError("NOT_FOUND", "Entrega no encontrada.");
  const snapshot = whatsappSnapshotSchema.parse(row.templateParameters);
  return { id: row.id, documentId: row.documentId, filename: snapshot.version !== 3 ? snapshot.filename ?? "OC.pdf" : "OC.pdf", phoneNumber: snapshot.to,
    templateName: row.templateName, language: row.templateLanguage, cancelled: Boolean(row.cancelledAt),
    body: snapshot.version === 2 ? renderWhatsAppTemplateText(snapshot.template, snapshot.bodyParameters) : null,
    footer: snapshot.version === 2 ? snapshot.template.footer : null, attempts: row.attempts.map(whatsappAttemptView) };
}

export async function sendPurchaseOrderWhatsApp(purchaseOrderId: string, projectId: string, deliveryId: string, expectedAttemptId: string, ctx: ServiceContext, dependencies: Dependencies = defaults) {
  const source = await readySource(purchaseOrderId, projectId, ctx);
  const row = await repo.delivery(deliveryId, source.scope);
  if (!row || row.purchaseOrderId !== purchaseOrderId || row.projectId !== projectId) throw new ServiceError("NOT_FOUND", "Entrega no encontrada.");
  const previous = row.attempts[0], snapshot = whatsappSnapshotSchema.parse(row.templateParameters);
  if (snapshot.version !== 2 || !row.documentId || !snapshot.filename || !previous || previous.id !== expectedAttemptId) throw changed();
  if (row.recipientId !== source.recipient.id || row.connectionId !== source.connection.id || row.cancelledAt) throw changed();
  // A stale browser submission never retries an uncertain/accepted attempt.
  if (previous.status === "REJECTED") await retryRejectedWhatsAppDelivery(row.id, previous.id, source.current);
  else if (previous.status !== "PREPARED") return getPurchaseOrderWhatsAppReview(purchaseOrderId, projectId, row.id, source.current);
  const lease = await claimWhatsAppDelivery(row.id, source.current);
  if (!lease) throw new ServiceError("CONFLICT", "Ya hay una preparación en curso. Actualizá el seguimiento antes de continuar.");
  try {
    const template = await dependencies.template(row.templateName, row.templateLanguage, source.cloud);
    if (!template || whatsappPayloadHash(template) !== whatsappPayloadHash(snapshot.template)) throw changed();
    const file = await dependencies.readPdf(row.documentId, source.current);
    if (file.mimeType !== "application/pdf" || createHash("sha256").update(file.body).digest("hex") !== row.documentSha256) throw changed();
    // Template/storage I/O may take time. Revalidate before exposing any PDF bytes to Meta, then again before the message POST.
    const beforeMedia = await buildPurchaseOrderDocument(purchaseOrderId, projectId, source.current);
    if (whatsappPayloadHash(beforeMedia.document) !== snapshot.commercialHash
      || await getWhatsAppSourceFingerprint(row, row.recipientId, source.current) !== snapshot.sourceHash) throw changed();
    const mediaId = await dependencies.media(file.body, snapshot.filename, source.cloud);
    if (!mediaId) throw new ServiceError("CONFLICT", "No se pudo preparar el PDF en WhatsApp. El mensaje no se inició; podés volver a confirmar esta entrega.");
    const commercial = await buildPurchaseOrderDocument(purchaseOrderId, projectId, source.current);
    if (whatsappPayloadHash(commercial.document) !== snapshot.commercialHash) throw changed();
    const dispatch = await beginWhatsAppDispatch(row.id, lease, source.current, mediaId);
    if (!dispatch) throw changed();
    const result = await dependencies.send({ to: snapshot.to, templateName: dispatch.templateName, language: dispatch.templateLanguage,
      bodyParameters: snapshot.bodyParameters, document: { mediaId, filename: snapshot.filename }, callbackToken: dispatch.callbackToken }, source.cloud);
    await completeWhatsAppDispatch(row.id, source.scope, lease, result);
  } finally {
    // CAS only releases PREPARED. DISPATCHING/UNKNOWN must never become sendable after an exception.
    await repo.releaseClaim(lease.attemptId, source.scope, lease.leaseToken);
  }
  return getPurchaseOrderWhatsAppReview(purchaseOrderId, projectId, row.id, source.current);
}
