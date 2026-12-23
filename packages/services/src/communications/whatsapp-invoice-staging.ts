import type { Prisma, WhatsAppInvoiceReceipt } from "@bloqer/database";

export const stagingInclude = { intake: { select: {
  id: true, tenantId: true, companyId: true, projectId: true, createdBy: true, declaredSourceSha256: true,
  sourceDocumentId: true, resultInvoiceId: true,
  sourceDocument: { select: {
    id: true, tenantId: true, companyId: true, projectId: true, uploadedBy: true, status: true, contentSha256: true,
    storageProvider: true, storageKey: true, linkedEntityType: true, linkedEntityId: true, sizeBytes: true, mimeType: true,
  } },
} } } as const;

type StagedReceipt = Prisma.WhatsAppInvoiceReceiptGetPayload<{ include: typeof stagingInclude }>;

export function receiptStorageKey(row: Pick<WhatsAppInvoiceReceipt, "tenantId" | "companyId" | "linkId" | "id">) {
  return [row.tenantId, "whatsapp-invoices", row.companyId, row.linkId, row.id].join("/");
}

/** D-166. Only a committed discard or a verified, separate D-154 original
 * makes the private copy expendable. An interrupted PUT may lack storedAt. */
export function canRemoveStaged(row: StagedReceipt): boolean {
  const item = row.intake;
  if (row.discardedAt) return !row.intakeId && !item && !row.projectId && !row.finalizedAt;
  const doc = item?.sourceDocument;
  if (!row.storedAt || !item || !doc) return false;
  return item.id === row.intakeId && item.tenantId === row.tenantId && item.companyId === row.companyId &&
    item.projectId === row.projectId && item.createdBy === row.userId && item.declaredSourceSha256 === row.sha256 &&
    doc.id === item.sourceDocumentId && doc.tenantId === row.tenantId && doc.companyId === row.companyId &&
    doc.projectId === row.projectId && doc.uploadedBy === row.userId && doc.contentSha256 === row.sha256 &&
    doc.sizeBytes === row.sizeBytes && doc.mimeType === row.mimeType && (doc.status === "ACTIVE" || doc.status === "ARCHIVED") &&
    doc.linkedEntityType === (item.resultInvoiceId ? "SUPPLIER_INVOICE" : "DOCUMENT_INTAKE_ITEM") &&
    doc.linkedEntityId === (item.resultInvoiceId ?? item.id) && doc.storageProvider === "R2" &&
    doc.storageKey.startsWith([row.tenantId, row.projectId ?? "global", doc.id, ""].join("/")) &&
    doc.storageKey !== receiptStorageKey(row);
}
