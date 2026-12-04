import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma, type Prisma } from "@bloqer/database";
import { getPresignedPutUrl } from "@bloqer/storage";
import { DOCUMENT_INTAKE_MAX_BYTES, documentIntakeSourceSchema, resolveAllowedMimeType, type DocumentIntakeSource } from "@bloqer/validators";
import { assertDocumentStorageObject, confirmDocumentUpload } from "../documents/document.service";
import { assertUploadContentMatchesDeclaredMime } from "../documents/sniff-upload-content";
import { ServiceError } from "../types";
import { documentIntakeEmailContext, type DocumentIntakeEmailRoute } from "./document-intake-email-access";
import { prepareEmailIntakeRecord } from "./document-intake.service";

export { assertDocumentIntakeEmailRoute } from "./document-intake-email-access";

export class InvalidDocumentIntakeEmailOriginal extends ServiceError {
  constructor(message: string) { super("VALIDATION", message); }
}

export type DocumentIntakeEmailAttachment = {
  emailId: string;
  attachmentId: string;
  originalFileName: string;
  mimeType: DocumentIntakeSource["mimeType"];
  bytes: Uint8Array;
};
type FileMetadata = { originalFileName: string; mimeType: string; sizeBytes: number; sha256?: string };
export type DocumentIntakeEmailResult = {
  intakeId: string;
  documentId: string;
  disposition: "received" | "discarded" | "finalized";
};

const transactionOptions = { maxWait: 10_000, timeout: 30_000 };
const retryStorage = () => new Error("No se pudo completar la recepción del original. Reintentá la entrega.");
const conflict = () => new ServiceError("CONFLICT", "Esta entrega no coincide con el original registrado.");

function receiptKey(route: DocumentIntakeEmailRoute, emailId: string, attachmentId: string) {
  if (!z.guid().safeParse(emailId).success || !z.guid().safeParse(attachmentId).success) {
    throw new ServiceError("VALIDATION", "El identificador del correo o del adjunto no es válido.");
  }
  // Namespaced deterministic UUIDv8. The existing unique key is tenant scoped
  // and includes company, provider email and individual attachment identity.
  const uuid = createHash("sha256").update(JSON.stringify([
    "bloqer:resend:document-intake:v1", route.tenantId, route.companyId, emailId.toLowerCase(), attachmentId.toLowerCase(),
  ])).digest().subarray(0, 16);
  uuid[6] = ((uuid[6] ?? 0) & 0x0f) | 0x80;
  uuid[8] = ((uuid[8] ?? 0) & 0x3f) | 0x80;
  const hex = uuid.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

async function lockRoute(tx: Prisma.TransactionClient, route: DocumentIntakeEmailRoute) {
  await tx.$queryRaw`SELECT id FROM companies WHERE id = ${route.companyId} AND "tenantId" = ${route.tenantId} FOR NO KEY UPDATE`;
  return documentIntakeEmailContext(route, tx);
}

async function receiptState(route: DocumentIntakeEmailRoute, key: string, file?: FileMetadata) {
  return prisma.$transaction(async tx => {
    const ctx = await lockRoute(tx, route);
    const item = await tx.documentIntakeItem.findFirst({
      where: { tenantId: route.tenantId, companyId: route.companyId, projectId: null, idempotencyKey: key },
      select: { id: true, sourceDocumentId: true, declaredSourceSha256: true, discardedAt: true, finalizedAt: true, resultInvoiceId: true,
        sourceDocument: { select: { id: true, tenantId: true, companyId: true, projectId: true, linkedEntityId: true, linkedEntityType: true,
          storageKey: true, storageProvider: true, contentSha256: true, status: true, sizeBytes: true, mimeType: true, originalFileName: true } } },
    });
    if (!item) return null;
    const doc = item.sourceDocument;
    if (!doc || doc.id !== item.sourceDocumentId || doc.tenantId !== route.tenantId || doc.companyId !== route.companyId ||
        doc.projectId !== null || doc.storageProvider !== "R2" || !item.declaredSourceSha256 ||
        doc.linkedEntityType !== (item.finalizedAt ? "SUPPLIER_INVOICE" : "DOCUMENT_INTAKE_ITEM") ||
        doc.linkedEntityId !== (item.finalizedAt ? item.resultInvoiceId : item.id)) throw conflict();
    if (file && (doc.originalFileName !== file.originalFileName || doc.mimeType !== file.mimeType || doc.sizeBytes !== file.sizeBytes ||
        (file.sha256 !== undefined && file.sha256 !== item.declaredSourceSha256))) throw conflict();
    // A manually created intent must never be adopted as an email delivery, even if its UUID was supplied explicitly.
    const origin = await tx.auditLog.findFirst({ where: { tenantId: route.tenantId, companyId: route.companyId, entityType: "DocumentIntakeItem",
      entityId: item.id, action: "document_intake.created", after: { path: ["origin"], equals: "EMAIL" } }, select: { id: true } });
    if (!origin) throw conflict();
    let disposition: DocumentIntakeEmailResult["disposition"] | null = null;
    if (item.discardedAt) disposition = "discarded";
    else if (doc.status === "ACTIVE" || (item.finalizedAt && doc.status === "ARCHIVED")) {
      if (doc.contentSha256 !== item.declaredSourceSha256) throw conflict();
      disposition = item.finalizedAt ? "finalized" : "received";
    } else if (item.finalizedAt || doc.status !== "UPLOADING") throw conflict();
    assertDocumentStorageObject(doc);
    const result = disposition ? { intakeId: item.id, documentId: doc.id, disposition } : null;
    return { intakeId: item.id, doc, ctx, result };
  }, transactionOptions);
}

/** Provider attachment IDs refer to immutable originals. A partial upload always needs a retry. */
export async function getCompletedDocumentIntakeEmailAttachment(route: DocumentIntakeEmailRoute, emailId: string, attachmentId: string,
  metadata?: Pick<FileMetadata, "originalFileName" | "mimeType" | "sizeBytes">): Promise<DocumentIntakeEmailResult | null> {
  const state = await receiptState(route, receiptKey(route, emailId, attachmentId), metadata);
  return state?.result ?? null;
}

async function putIfMissing(storageKey: string, mimeType: string, bytes: Buffer) {
  const url = await getPresignedPutUrl(storageKey, mimeType, bytes.length);
  let response: Response;
  try {
    response = await fetch(url, { method: "PUT", redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { "Content-Type": mimeType, "Content-Length": String(bytes.length), "If-None-Match": "*" }, body: new Uint8Array(bytes) });
  } catch { throw retryStorage(); }
  // If another delivery won the conditional PUT, confirmation still checks the full stored SHA-256.
  if (!response.ok && response.status !== 412) throw retryStorage();
}

export async function receiveDocumentIntakeEmailAttachment(route: DocumentIntakeEmailRoute,
  attachment: DocumentIntakeEmailAttachment): Promise<DocumentIntakeEmailResult> {
  const ctx = await documentIntakeEmailContext(route);
  const key = receiptKey(route, attachment.emailId, attachment.attachmentId);
  if (!(attachment.bytes instanceof Uint8Array) || !attachment.bytes.length || attachment.bytes.length > DOCUMENT_INTAKE_MAX_BYTES ||
      typeof attachment.originalFileName !== "string" || !attachment.originalFileName.trim() || /[\\/\u0000-\u001f\u007f]/.test(attachment.originalFileName)) {
    throw new InvalidDocumentIntakeEmailOriginal("El nombre o el tamaño del archivo no es válido.");
  }
  const bytes = Buffer.from(attachment.bytes);
  const parsed = documentIntakeSourceSchema.safeParse({ originalFileName: attachment.originalFileName, mimeType: attachment.mimeType,
    sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  if (!parsed.success) throw new InvalidDocumentIntakeEmailOriginal("El archivo no tiene un formato admitido.");
  const source = parsed.data;
  if (resolveAllowedMimeType(source.originalFileName, source.mimeType) !== source.mimeType) {
    throw new InvalidDocumentIntakeEmailOriginal("El nombre del archivo no coincide con su formato.");
  }
  try { await assertUploadContentMatchesDeclaredMime(bytes, source.mimeType); }
  catch (error) {
    if (error instanceof ServiceError && error.code === "VALIDATION" ||
        error instanceof Error && (error.name === "EndOfStreamError" || error.message === "End-Of-Stream")) {
      throw new InvalidDocumentIntakeEmailOriginal("El contenido del archivo no coincide con su formato.");
    }
    throw error;
  }

  await prepareEmailIntakeRecord(key, source, ctx);
  const state = await receiptState(route, key, source);
  if (!state) throw conflict();
  if (state.result) return state.result;
  await putIfMissing(state.doc.storageKey, state.doc.mimeType, bytes);
  try {
    await confirmDocumentUpload(state.doc.id, state.ctx, async tx => {
      await lockRoute(tx, route);
      const open = await tx.documentIntakeItem.findFirst({ where: { id: state.intakeId, tenantId: route.tenantId, companyId: route.companyId,
        projectId: null, sourceDocumentId: state.doc.id, finalizedAt: null, discardedAt: null, declaredSourceSha256: source.sha256 }, select: { id: true } });
      if (!open) throw conflict();
    });
  } catch (error) {
    const latest = await receiptState(route, key, source);
    if (latest?.result) return latest.result;
    // The attachment has already passed local content validation. A failed read or
    // a rotated pending object must be retried by the provider with the same key.
    if (error instanceof ServiceError && error.code === "VALIDATION") throw retryStorage();
    throw error;
  }
  const completed = await receiptState(route, key, source);
  if (!completed?.result) throw retryStorage();
  return completed.result;
}
