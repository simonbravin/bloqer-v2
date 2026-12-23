import { z } from "zod";
import { DEFAULT_IIBB_PERCEPTION_RATE_PCT } from "@bloqer/domain";
import { idempotencyKeySchema } from "./idempotency";
import { costCategorySchema } from "./budget";
import {
  isPositiveRoundedQty,
  positiveQtyString,
  qtyString,
  nonNegativeRatePctString,
  unitPriceString,
  discountPctString,
  optionalFxRateString,
} from "./money";

/** Only the identity and revision actually displayed, never a replacement read on submit. */
export const procurementDocumentReviewSchema = z.object({
  id: z.string().guid(),
  projectId: z.string().guid(),
  companyId: z.string().guid(),
  expectedUpdatedAt: z.string().datetime({ precision: 3 }),
});

export type ProcurementDocumentReview = z.infer<typeof procurementDocumentReviewSchema>;

export function procurementDocumentReview(
  document: { id: string; projectId: string; companyId: string; updatedAt: Date },
): ProcurementDocumentReview {
  const { id, projectId, companyId, updatedAt } = document;
  return { id, projectId, companyId, expectedUpdatedAt: updatedAt.toISOString() };
}

export const purchaseOrderApprovalReviewSchema = procurementDocumentReviewSchema.extend({
  willAutoConfirm: z.boolean(),
});
export type PurchaseOrderApprovalReview = z.infer<typeof purchaseOrderApprovalReviewSchema>;

const purchaseOrderLineSchema = z.object({
  id: z.string().guid().optional(),
  wbsNodeId: z.string().guid({ message: "Cada línea debe imputar a un ítem EDT" }),
  productId: z.string().guid().optional().nullable(),
  /** Optional APU hint ([D-068]); does not change EDT imputation. */
  costAnalysisLineId: z.string().guid().optional().nullable(),
  /** Job-cost nature ([D-099]). Defaults to APU category or MATERIAL in the service. */
  costType: costCategorySchema.optional().nullable(),
  /** SC line link for award-sourced OCs ([BR-PUR-024]) — round-trip on edit. */
  purchaseRequestLineId: z.string().guid().optional().nullable(),
  description: z.string().trim().min(1, "Descripción requerida"),
  unit: z.string().default(""),
  quantity: positiveQtyString,
  unitPrice: unitPriceString,
  taxRate: nonNegativeRatePctString.prefault("21"),
  discountPct: discountPctString.optional().default("0.0000"),
  sortOrder: z.number().int().default(0),
  varianceJustification: z.string().max(2000).optional().nullable(),
});

export const createPurchaseOrderSchema = z.object({
  /** Required by the manual action. Existing internal callers can create independent orders. */
  idempotencyKey: idempotencyKeySchema.optional(),
  projectId: z.string().guid(),
  supplierContactId: z.string().guid(),
  issueDate: z.string().date("Ingresá una fecha de emisión válida"),
  expectedDeliveryDate: z.string().date("Ingresá una fecha de entrega válida").optional().nullable(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/, "Moneda inválida").default("ARS"),
  fxRate: optionalFxRateString,
  notes: z.string().optional().nullable(),
  internalNotes: z.string().optional().nullable(),
  emergencyReason: z.string().max(2000).optional().nullable(),
  /** Percepción IIBB % on net subtotal ([D-112]). Default 3%. */
  iibbPerceptionRate: nonNegativeRatePctString.optional().prefault(DEFAULT_IIBB_PERCEPTION_RATE_PCT),
  lines: z.array(purchaseOrderLineSchema).min(1, "Debe tener al menos una línea"),
});

export const updatePurchaseOrderSchema = z.object({
  supplierContactId: z.string().guid().optional(),
  issueDate: z.string().date("Ingresá una fecha de emisión válida").optional(),
  expectedDeliveryDate: z.string().date("Ingresá una fecha de entrega válida").optional().nullable(),
  fxRate: optionalFxRateString,
  notes: z.string().optional().nullable(),
  internalNotes: z.string().optional().nullable(),
  emergencyReason: z.string().max(2000).optional().nullable(),
  iibbPerceptionRate: nonNegativeRatePctString.optional(),
  lines: z.array(purchaseOrderLineSchema).min(1).optional(),
});

export const returnPurchaseOrderSchema = z.object({
  reason: z.string().trim().min(3, "Indicá el motivo de la devolución").max(2000),
});

const receiptLineSchema = z.object({
  purchaseOrderLineId: z.string().guid(),
  quantityReceived: qtyString.refine(
    isPositiveRoundedQty,
    "La cantidad recibida debe ser mayor a cero",
  ),
  notes: z.string().optional().nullable(),
});

export const createPurchaseReceiptSchema = z.object({
  purchaseOrderId: z.string().guid(),
  warehouseId: z.string().guid().optional().nullable(),
  receiptDate: z.string().date("Ingresá una fecha de recepción válida"),
  notes: z.string().optional().nullable(),
  lines: z.array(receiptLineSchema).min(1, "Debe incluir al menos una línea"),
  idempotencyKey: idempotencyKeySchema,
});

/** Edit DRAFT receipt header + lines (no idempotency key). */
export const updatePurchaseReceiptSchema = z.object({
  warehouseId: z.string().guid().optional().nullable(),
  receiptDate: z.string().date("Ingresá una fecha de recepción válida"),
  notes: z.string().optional().nullable(),
  lines: z.array(receiptLineSchema).min(1, "Debe incluir al menos una línea"),
});

export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;
export type UpdatePurchaseOrderInput = z.infer<typeof updatePurchaseOrderSchema>;
export type ReturnPurchaseOrderInput = z.infer<typeof returnPurchaseOrderSchema>;
export type CreatePurchaseReceiptInput = z.infer<typeof createPurchaseReceiptSchema>;
export type UpdatePurchaseReceiptInput = z.infer<typeof updatePurchaseReceiptSchema>;
