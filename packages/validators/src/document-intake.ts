import { z } from "zod";
import { americasCurrencyCodeSchema } from "./tenant-settings";

export const DOCUMENT_INTAKE_MAX_BYTES = 3 * 1024 * 1024;
export const DOCUMENT_INTAKE_MAX_FILES = 20;
export const documentIntakeSourceSchema = z.object({
  originalFileName: z.string().min(1).max(500),
  mimeType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
  sizeBytes: z.number().int().positive().max(DOCUMENT_INTAKE_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export const prepareDocumentIntakeSchema = z.object({
  idempotencyKey: z.string().guid().toLowerCase(),
  batchKey: z.string().guid().toLowerCase().nullable().optional(),
  projectId: z.string().guid().nullable().optional(),
  source: documentIntakeSourceSchema.nullable().optional(),
}).strict();

const editableId = z.union([z.string().guid(), z.literal("")]).nullable().optional();
const decimalText = z.string().max(40).regex(/^(?:-?\d+(?:\.\d*)?)?$/);
const reviewLine = z.object({
  description: z.string().max(4000),
  quantity: decimalText,
  unitPrice: decimalText,
  taxRate: decimalText,
  discountPct: decimalText,
  wbsNodeId: editableId,
  purchaseOrderLineId: editableId,
  costAnalysisLineId: editableId,
  costType: z.enum(["MATERIAL", "LABOR", "EQUIPMENT", "SUBCONTRACT", "OTHER"]).nullable().optional(),
}).strict();

export const intakeFiscalReferenceSchema = z.object({
  text: z.string().max(160),
  issuerCuit: z.string().max(32),
  pointOfSale: z.string().max(16).regex(/^\d*$/),
  voucherNumber: z.string().max(32).regex(/^\d*$/),
  confirmed: z.boolean(),
}).strict();

// Count UTF-8 bytes without depending on browser or Node globals in this shared package.
function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const point = character.codePointAt(0)!;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes;
}

const reviewInvoice = z.object({
  supplierContactId: editableId,
  issueDate: z.string().max(10),
  dueDate: z.string().max(10),
  invoiceLetter: z.enum(["A", "B", "C", "E"]).nullable(),
  pricesIncludeTax: z.boolean(),
  iibbPerceptionRate: decimalText,
  purchaseOrderId: editableId,
  notes: z.string().max(16000),
  lines: z.array(reviewLine).max(300),
}).strict();

const orderReviewLine = reviewLine.extend({ purchaseOrderId: editableId });
export type DocumentIntakeLine = z.infer<typeof orderReviewLine>;
const allocations = z.array(z.object({
  purchaseOrderId: z.string().guid(), perceptionAmount: decimalText,
}).strict()).max(300);
const reviewWithOrders = z.object({
  version: z.literal(2),
  invoice: reviewInvoice.extend({ lines: z.array(orderReviewLine).max(300) }),
  fiscalReference: intakeFiscalReferenceSchema,
  orderAllocations: allocations,
}).strict();
const fiscalReview = z.object({
  version: z.literal(3),
  documentKind: z.enum(["INVOICE", "CREDIT_NOTE", "DEBIT_NOTE"]),
  currency: americasCurrencyCodeSchema,
  fxRate: decimalText,
  parentInvoiceId: editableId,
  consolidatedNote: z.object({
    sourceInvoiceLineId: editableId, quantity: decimalText, unitPriceDifference: decimalText, perception: decimalText,
  }).strict().optional(),
  invoice: reviewWithOrders.shape.invoice,
  orderAllocations: allocations.optional(),
  fiscalReference: intakeFiscalReferenceSchema,
}).strict();
export type DocumentIntakeFiscalReview = z.infer<typeof fiscalReview>;
export type DocumentIntakeOrderReview = z.infer<typeof reviewWithOrders> | (DocumentIntakeFiscalReview & { orderAllocations: z.infer<typeof allocations> });

/** Incomplete work can be saved. Version 1 retains its original strict contract. */
export const documentIntakeReviewSchema = z.discriminatedUnion("version", [
  z.object({ version: z.literal(1), invoice: reviewInvoice, fiscalReference: intakeFiscalReferenceSchema }).strict(),
  reviewWithOrders, fiscalReview,
]).refine(value => utf8ByteLength(JSON.stringify(value)) <= 256 * 1024,
  "La revisión supera el tamaño permitido");

export const documentIntakeVersionSchema = z.object({
  id: z.string().guid(), expectedVersion: z.number().int().min(0),
}).strict();
export const intakeParentSearchSchema = z.object({
  supplierContactId: z.string().guid(), currency: americasCurrencyCodeSchema, search: z.string().trim().max(40),
  page: z.number().int().min(1).max(5000),
}).strict();
export type IntakeParentSearch = z.infer<typeof intakeParentSearchSchema>;
export const saveDocumentIntakeReviewSchema = documentIntakeVersionSchema.extend({ review: documentIntakeReviewSchema }).strict();
export type DocumentIntakeSource = z.infer<typeof documentIntakeSourceSchema>;
export type PrepareDocumentIntakeInput = z.infer<typeof prepareDocumentIntakeSchema>;
export type DocumentIntakeReview = z.infer<typeof documentIntakeReviewSchema>;
export function intakeHasOrderAllocations(review: DocumentIntakeReview): review is DocumentIntakeOrderReview {
  return review.version === 2 || (review.version === 3 && review.orderAllocations !== undefined);
}
export function intakeCurrency(review: DocumentIntakeReview) { return review.version === 3 ? review.currency : "ARS"; }
export function intakeDocumentKind(review: DocumentIntakeReview) { return review.version === 3 ? review.documentKind : "INVOICE"; }
export type IntakeFiscalReference = z.infer<typeof intakeFiscalReferenceSchema>;
