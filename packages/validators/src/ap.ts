import { z } from "zod";
import { DEFAULT_IIBB_PERCEPTION_RATE_PCT } from "@bloqer/domain";
import {
  fxRateString,
  moneyAmountString,
  optionalFxRateString,
  optionalMoneyAmountString,
  positiveMoneyAmountString,
  positiveQtyString,
  qtyString,
  ratePctString,
  nonNegativeRatePctString,
  discountPctString,
  unitPriceString,
} from "./money";
import { treasurySettlementFieldsSchema } from "./treasury-settlement";
import { invoiceLetterSchema } from "./contact";
import { documentIntakeSourceSchema, intakeFiscalReferenceSchema } from "./document-intake";
import { idempotencyKeySchema } from "./idempotency";

const receivedQuantity = z.string().trim()
  .regex(/^\d{1,14}(?:\.\d{1,4})?$/, "Ingresá una cantidad positiva con hasta cuatro decimales.")
  .pipe(positiveQtyString);
const exactNonNegativeAmount = z.string().trim()
  .regex(/^\d{1,14}(?:\.\d{1,2})?$/, "Ingresá un importe no negativo con hasta dos decimales.")
  .pipe(moneyAmountString);

export const reviewedOrderRateSchema = z.string().trim()
  .regex(/^\d{1,4}(?:\.\d{1,4})?$/, "Revisá la alícuota. Ingresá hasta cuatro decimales.")
  .pipe(nonNegativeRatePctString);

/** A reviewed document line must distinguish an explicit zero from an empty or rounded input. */
export const reviewedOrderLineAmountsSchema = z.object({
  quantity: receivedQuantity,
  unitPrice: z.string().trim().regex(/^\d{1,14}(?:\.\d{1,4})?$/, "Completá el precio con hasta cuatro decimales.").pipe(unitPriceString),
  taxRate: reviewedOrderRateSchema,
  discountPct: reviewedOrderRateSchema.pipe(discountPctString),
});

/** Q-062: operator enters exact recovered perception and the original invoiced quantity to credit. */
export const consolidatedCreditLineSchema = z.object({
  sourceInvoiceLineId: z.string().guid(),
  quantity: receivedQuantity,
  perception: exactNonNegativeAmount,
  idempotencyKey: idempotencyKeySchema,
  expectedVersion: z.string().datetime().nullable(),
}).strict();
export type ConsolidatedCreditLineInput = z.infer<typeof consolidatedCreditLineSchema>;

/** A net unit price adjustment on the units already billed on a single fiscal line. */
export const consolidatedPriceDebitSchema = consolidatedCreditLineSchema.pick({
  sourceInvoiceLineId: true, idempotencyKey: true, expectedVersion: true,
}).extend({
  unitPriceDifference: z.string().trim()
    .regex(/^\d{1,14}(?:\.\d{1,4})?$/, "Ingresá una diferencia unitaria positiva con hasta cuatro decimales.")
    .pipe(unitPriceString).refine(value => !/^0(?:\.0+)?$/.test(value), "La diferencia de precio debe ser mayor a cero."),
}).strict();
export type ConsolidatedPriceDebitInput = z.infer<typeof consolidatedPriceDebitSchema>;

const supplierInvoiceLineSchema = z.object({
  id: z.string().guid().optional(),
  description: z.string().min(1, "Descripción requerida"),
  quantity:    qtyString,
  unitPrice:   unitPriceString,
  taxRate:     nonNegativeRatePctString.optional().default("0.0000"),
  discountPct: discountPctString.optional().default("0.0000"),
  sortOrder:   z.number().int().min(0).optional().default(0),
  /** Required when invoice has projectId ([D-055]). */
  wbsNodeId:   z.string().guid().optional().nullable(),
  /** Optional link to PO line when invoice is tied to an OC ([D-066]). */
  purchaseOrderLineId: z.string().guid().optional().nullable(),
  /** Optional APU hint ([D-110] / D-068); does not change EDT imputation. */
  costAnalysisLineId: z.string().guid().optional().nullable(),
  /** Job-cost nature ([D-099]). Required for project invoices without PO line inherit; default MATERIAL. */
  costType: z
    .enum(["MATERIAL", "LABOR", "EQUIPMENT", "SUBCONTRACT", "OTHER"])
    .optional()
    .nullable(),
});

const calendarDate = z.string().date("Ingresá una fecha válida");

export const prepareSupplierInvoiceReplacementSchema = z.object({
  expectedVersion: z.string().datetime(),
  reason: z.string().trim().min(1, "Indicá el motivo de la corrección.").max(1000),
  evidence: z.string().trim().min(1, "Identificá el original que respalda la corrección.").max(500),
  existingDraftNumber: z.number().int().min(1).max(2147483647).optional(),
  expectedDraftVersion: z.string().datetime().optional(),
}).strict().refine(data => Boolean(data.existingDraftNumber) === Boolean(data.expectedDraftVersion),
  { message: "Revisá la versión actual del borrador de reemplazo antes de confirmarlo." });
export type PrepareSupplierInvoiceReplacementInput = z.infer<typeof prepareSupplierInvoiceReplacementSchema>;

/** projectId null/omit = company-level AP (Phase 16B). Project routes must still pass projectId from URL. */
export const createSupplierInvoiceSchema = z.object({
  projectId:         z.string().guid().optional().nullable(),
  supplierContactId: z.string().guid(),
  issueDate:         calendarDate,
  dueDate:           calendarDate,
  currency:          z.string().length(3).default("ARS"),
  fxRate:            optionalFxRateString,
  /** Letra A/B/C/E del comprobante recibido ([D-084]). */
  invoiceLetter:     invoiceLetterSchema.optional().nullable(),
  /** When true, line unit prices are gross (IVA incluido) — [D-086]. */
  pricesIncludeTax:  z.boolean().optional(),
  /** Percepción IIBB % on net subtotal ([D-112]). Default 3%. */
  iibbPerceptionRate: nonNegativeRatePctString.optional().prefault(DEFAULT_IIBB_PERCEPTION_RATE_PCT),
  notes:             z.string().optional().nullable(),
  internalNotes:     z.string().optional().nullable(),
  purchaseOrderId:   z.string().guid().optional().nullable(),
  lines:             z.array(supplierInvoiceLineSchema).min(1, "Debe tener al menos una línea"),
});

/** Only the human draft action uses this UUID as the invoice ID. Paid and
 * consolidated operations keep their own idempotency contracts. */
export const manualSupplierInvoiceAttemptSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  sourceSha256: documentIntakeSourceSchema.shape.sha256.nullable(),
}).strict();
export type ManualSupplierInvoiceAttempt = z.infer<typeof manualSupplierInvoiceAttemptSchema>;
export const createManualSupplierInvoiceSchema = createSupplierInvoiceSchema.extend({
  manualAttempt: manualSupplierInvoiceAttemptSchema,
});
export type CreateManualSupplierInvoiceInput = z.infer<typeof createManualSupplierInvoiceSchema>;

export const recoverSupplierInvoiceAttemptSchema = manualSupplierInvoiceAttemptSchema.extend({
  kind: z.enum(["MANUAL", "ORDERS", "PAID", "ORDERS_PAID"]),
  paymentKey: idempotencyKeySchema.optional(),
}).refine(data => (data.kind === "PAID" || data.kind === "ORDERS_PAID") === Boolean(data.paymentKey),
  { message: "Revisá el tipo de operación y la referencia del pago." });
export type RecoverSupplierInvoiceAttempt = z.infer<typeof recoverSupplierInvoiceAttemptSchema>;

const orderPerception = z.object({
  purchaseOrderId: z.string().guid(),
  perceptionAmount: exactNonNegativeAmount,
}).strict();

export const invoiceOrderSharesSchema = z.array(orderPerception).min(2, "Elegí al menos dos órdenes de compra.")
  .refine(rows => new Set(rows.map(row => row.purchaseOrderId)).size === rows.length, "Cada OC debe aparecer una sola vez.");

export const createPaymentFieldsSchema = z
  .object({
    payableId:      z.string().guid(),
    // Snapshot shown for an existing debt. Never used as the amount to debit.
    reviewedBalance: z.string({ error: "Volvé a revisar el saldo de la cuenta por pagar." }).trim()
      .regex(/^\d{1,14}(?:\.\d{1,2})?$/, "Revisá el saldo de la cuenta por pagar.")
      .pipe(positiveMoneyAmountString),
    accountId:      z.string().guid(),
    paymentDate:    calendarDate,
    fxRate:         optionalFxRateString,
    amount:         optionalMoneyAmountString,
    /** Server applies stored balanceDue — [D-053]. */
    payFullBalance: z.boolean().optional(),
    notes:          z.string().optional().nullable(),
    idempotencyKey: idempotencyKeySchema,
  })
  .merge(treasurySettlementFieldsSchema);

export const createProjectOrderInvoiceSchema = createSupplierInvoiceSchema.pick({
  supplierContactId: true, issueDate: true, dueDate: true, invoiceLetter: true, iibbPerceptionRate: true, notes: true,
}).extend({
  idempotencyKey: idempotencyKeySchema,
  iibbPerceptionRate: reviewedOrderRateSchema,
  reviewedTotal: exactNonNegativeAmount,
  payNow: createPaymentFieldsSchema.omit({ payableId: true, reviewedBalance: true, fxRate: true, amount: true })
    .extend({ payFullBalance: z.literal(true) }).strict().optional(),
  allocations: invoiceOrderSharesSchema,
  lines: z.array(z.object({
    purchaseOrderId: z.string().guid(),
    purchaseOrderLineId: z.string().guid(),
    quantity: receivedQuantity,
  }).strict()).min(2, "Elegí renglones recibidos de al menos dos OC.")
    .refine(lines => new Set(lines.map(line => line.purchaseOrderLineId)).size === lines.length, "Un renglón de OC está repetido."),
}).strict();
export type CreateProjectOrderInvoiceInput = z.infer<typeof createProjectOrderInvoiceSchema>;

export const updateInvoiceOrderSharesSchema = z.object({
  expectedVersion: z.string().datetime(), allocations: invoiceOrderSharesSchema,
}).strict();
export type UpdateInvoiceOrderSharesInput = z.infer<typeof updateInvoiceOrderSharesSchema>;

export const updateSupplierInvoiceSchema = z.object({
  fiscalReference: intakeFiscalReferenceSchema.optional(),
  supplierContactId: z.string().guid().optional(),
  issueDate:         calendarDate.optional(),
  dueDate:           calendarDate.optional(),
  fxRate:            optionalFxRateString,
  invoiceLetter:     invoiceLetterSchema.optional().nullable(),
  pricesIncludeTax:  z.boolean().optional(),
  iibbPerceptionRate: nonNegativeRatePctString.optional(),
  notes:             z.string().optional().nullable(),
  internalNotes:     z.string().optional().nullable(),
  purchaseOrderId:   z.string().guid().optional().nullable(),
  lines:             z.array(supplierInvoiceLineSchema).min(1).optional(),
});

export const createPaymentSchema = createPaymentFieldsSchema.superRefine((val, ctx) => {
  if (val.payFullBalance && val.amount != null && val.amount !== val.reviewedBalance) {
    ctx.addIssue({ code: "custom", path: ["amount"], message: "El monto no coincide con el saldo total revisado." });
  }
  if (!val.payFullBalance && val.amount == null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Monto inválido",
      path: ["amount"],
    });
  }
  if (val.amount != null && (val.amount.startsWith("-") || /^-?0+(\.0+)?$/.test(val.amount))) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "El monto debe ser mayor a 0",
      path: ["amount"],
    });
  }
});

export const payNowSchema = z
  .object({
    accountId:      z.string().guid(),
    paymentDate:    calendarDate,
    fxRate:         optionalFxRateString,
    amount:         optionalMoneyAmountString,
    /** When true or amount omitted, server pays stored invoice total ([D-053]). */
    payFullBalance: z.boolean().optional(),
    notes:          z.string().optional().nullable(),
    idempotencyKey: idempotencyKeySchema,
  })
  .merge(treasurySettlementFieldsSchema)
  .superRefine((val, ctx) => {
    if (!val.payFullBalance && val.amount == null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Monto inválido",
        path: ["amount"],
      });
    }
    if (val.amount != null && (val.amount.startsWith("-") || /^-?0+(\.0+)?$/.test(val.amount))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "El monto debe ser mayor a 0",
        path: ["amount"],
      });
    }
  });

/** Corporate or project AP composite flow ([D-052]). ISSUED + Payable — not DRAFT create. */
export const registerApExpenseSchema = createSupplierInvoiceSchema.extend({
  idempotencyKey: idempotencyKeySchema,
  payNow: payNowSchema.optional(),
});

export type CreateSupplierInvoiceInput = z.infer<typeof createSupplierInvoiceSchema>;
export type UpdateSupplierInvoiceInput = z.infer<typeof updateSupplierInvoiceSchema>;
export type CreatePaymentInput         = z.infer<typeof createPaymentSchema>;
export type RegisterApExpenseInput     = z.infer<typeof registerApExpenseSchema>;

/** Same canonical line/date validation for notes created directly by a service consumer. */
export const createSupplierFiscalNoteSchema = z.object({
  parentSupplierInvoiceId: z.string().guid(),
  idempotencyKey: idempotencyKeySchema.optional(),
  issueDate: calendarDate.optional(),
  dueDate: calendarDate.optional(),
  notes: z.string().optional().nullable(),
  lines: z.array(supplierInvoiceLineSchema).min(1).optional(),
});

/** The reference invoice fixes the effective company even in a consolidated session. */
export const supplierFiscalNoteAttemptSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  actorUserId: z.string().min(1),
  tenantId: z.string().min(1),
  activeCompanyId: z.string().min(1).nullable(),
  companyId: z.string().min(1),
  projectId: z.string().min(1).nullable(),
  parentSupplierInvoiceId: z.string().min(1),
  kind: z.enum(["CREDIT_NOTE", "DEBIT_NOTE"]),
}).strict();
export type SupplierFiscalNoteAttempt = z.infer<typeof supplierFiscalNoteAttemptSchema>;

export const createSupplierInvoiceFromPurchaseOrderSchema = z.object({
  projectId:          z.string().guid(),
  purchaseOrderId:    z.string().guid(),
  purchaseReceiptId:  z.string().guid().optional().nullable(),
  basis:              z.enum(["received", "remaining"]).optional().default("received"),
});

export type CreateSupplierInvoiceFromPurchaseOrderInput = z.infer<
  typeof createSupplierInvoiceFromPurchaseOrderSchema
>;

// Re-export money helpers used by AP forms/tests
export {
  moneyAmountString,
  positiveMoneyAmountString,
  fxRateString,
  qtyString,
  ratePctString,
  unitPriceString,
};
