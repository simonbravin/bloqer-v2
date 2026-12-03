import { z } from "zod";
import { moneyAmountString, optionalFxRateString, positiveMoneyAmountString } from "./money";
import { americasCurrencyCodeSchema } from "./tenant-settings";
import { collectNowSchema } from "./sales-invoice";
import { idempotencyKeySchema } from "./idempotency";

export const registerArAdvanceSchema = z.object({
  projectId: z.string().guid(),
  clientContactId: z.string().guid(),
  issueDate: z.string().date("Fecha inválida"),
  dueDate: z.string().date("Fecha inválida").optional(),
  fxRate: optionalFxRateString,
  currency: z.string().length(3).default("ARS"),
  amount: moneyAmountString,
  notes: z.string().optional().nullable(),
  /** Register-level key for the ISSUED invoice + Receivable composite. Nested collectNow has its own key. */
  idempotencyKey: idempotencyKeySchema,
  collectNow: collectNowSchema,
});

export type RegisterArAdvanceInput = z.infer<typeof registerArAdvanceSchema>;

/** A supplier advance belongs to a specific purchase and its treasury account. */
export const registerSupplierAdvanceSchema = z.object({
  projectId: z.string().guid(),
  purchaseOrderId: z.string().guid(),
  supplierContactId: z.string().guid(),
  paymentDate: z.string().date(),
  accountId: z.string().guid(),
  currency: americasCurrencyCodeSchema,
  fxRate: optionalFxRateString,
  amount: positiveMoneyAmountString,
  notes: z.string().trim().max(2000).optional().nullable(),
  idempotencyKey: idempotencyKeySchema,
}).strict();

export type RegisterSupplierAdvanceInput = z.infer<typeof registerSupplierAdvanceSchema>;

export const refundSupplierAdvanceSchema = z.object({
  refundDate: z.string().date(), amount: positiveMoneyAmountString, fxRate: optionalFxRateString,
  reference: z.string().trim().min(1, "Ingresá la referencia de la devolución.").max(160),
  idempotencyKey: idempotencyKeySchema,
}).strict();
export type RefundSupplierAdvanceInput = z.infer<typeof refundSupplierAdvanceSchema>;
