import { z } from "zod";

const amountStr = z
  .string()
  .regex(/^\d+(\.\d+)?$/, "Monto inválido")
  .default("0");
const isoDate = z.string().date("Fecha inválida");

export const accountTypeSchema = z.enum([
  "ASSET",
  "LIABILITY",
  "EQUITY",
  "INCOME",
  "EXPENSE",
]);

export const journalEntryStatusSchema = z.enum(["DRAFT", "POSTED", "CANCELLED"]);

export const journalEntrySourceTypeSchema = z.enum([
  "MANUAL",
  "SALES_INVOICE",
  "SALES_CREDIT_NOTE",
  "SALES_DEBIT_NOTE",
  "COLLECTION",
  "SUPPLIER_INVOICE",
  "SUPPLIER_CREDIT_NOTE",
  "SUPPLIER_DEBIT_NOTE",
  "PAYMENT",
  "SUPPLIER_ADVANCE_APPLICATION",
  "INTERNAL_TRANSFER",
  "STOCK_MOVEMENT",
  "ADJUSTMENT",
  "TREASURY_INFLOW",
  "TREASURY_OUTFLOW",
]);

export const accountingMappingEventTypeSchema = z.enum([
  "COLLECTION_CONFIRMED",
  "PAYMENT_CONFIRMED",
  "SUPPLIER_ADVANCE_DISBURSED",
  "SUPPLIER_ADVANCE_REFUNDED",
  "SUPPLIER_ADVANCE_APPLIED",
  "TREASURY_INFLOW",
  "TREASURY_OUTFLOW",
  "TREASURY_TRANSFER",
  "STOCK_CONSUMPTION",
  "MANUAL_CAPITAL_CONTRIBUTION",
  "MANUAL_OWNER_LOAN",
  "SALES_INVOICE_ISSUED",
  "SALES_CREDIT_NOTE_ISSUED",
  "SALES_DEBIT_NOTE_ISSUED",
  "SUPPLIER_INVOICE_ISSUED",
  "SUPPLIER_CREDIT_NOTE_ISSUED",
  "SUPPLIER_DEBIT_NOTE_ISSUED",
]);

export const journalLineInputSchema = z.object({
  accountId:   z.string().guid(),
  projectId:   z.string().guid().optional().nullable(),
  description: z.string().max(512).optional().nullable(),
  debit:       amountStr,
  credit:      amountStr,
  currency:    z.string().trim().min(1).max(8).toUpperCase().default("ARS"),
});

export const createAccountingAccountSchema = z.object({
  companyId:   z.string().guid().optional().nullable(),
  code:        z.string().trim().min(1).max(64),
  name:        z.string().trim().min(1).max(256),
  type:        accountTypeSchema,
  parentId:    z.string().guid().optional().nullable(),
  description: z.string().max(1024).optional().nullable(),
});

export const updateAccountingAccountSchema = z.object({
  name:        z.string().trim().min(1).max(256).optional(),
  type:        accountTypeSchema.optional(),
  parentId:    z.string().guid().optional().nullable(),
  description: z.string().max(1024).optional().nullable(),
  isActive:    z.boolean().optional(),
});

export const createJournalEntrySchema = z.object({
  companyId:   z.string().guid().optional().nullable(),
  projectId:     z.string().guid().optional().nullable(),
  entryDate:     isoDate,
  description:   z.string().trim().min(1).max(1024),
  reference:     z.string().max(256).optional().nullable(),
  lines:         z.array(journalLineInputSchema).min(2),
  sourceType:    journalEntrySourceTypeSchema.optional(),
  sourceId:      z.string().max(128).optional().nullable(),
});

export const updateJournalEntrySchema = z.object({
  companyId:   z.string().guid().optional().nullable(),
  projectId:   z.string().guid().optional().nullable(),
  entryDate:   isoDate.optional(),
  description: z.string().trim().min(1).max(1024).optional(),
  reference:   z.string().max(256).optional().nullable(),
  lines:       z.array(journalLineInputSchema).min(2).optional(),
});

export const listJournalEntriesSchema = z.object({
  companyId: z.string().guid().optional().nullable(),
  status:    journalEntryStatusSchema.optional(),
  fromDate:  isoDate.optional(),
  toDate:    isoDate.optional(),
  page:      z.coerce.number().int().min(1).optional().default(1),
  pageSize:  z.coerce.number().int().min(1).max(100).optional().default(20),
});

export const listAccountLedgerSchema = z.object({
  companyId: z.string().guid().optional().nullable(),
  accountId: z.string().guid(),
  dateFrom:  isoDate.optional(),
  dateTo:    isoDate.optional(),
  limit:     z.coerce.number().int().min(1).max(5000).optional().default(200),
});

export const postJournalEntrySchema = z.object({
  id: z.string().guid(),
});

export const cancelJournalEntrySchema = z.object({
  id: z.string().guid(),
});

export const reverseJournalEntrySchema = z.object({
  id: z.string().guid(),
  entryDate: isoDate.optional(),
});

export const trialBalanceSchema = z.object({
  companyId: z.string().guid().optional().nullable(),
  dateFrom:  isoDate.optional(),
  dateTo:    isoDate.optional(),
  /** @deprecated use dateFrom */
  fromDate:  isoDate.optional(),
  /** @deprecated use dateTo */
  toDate:    isoDate.optional(),
});

export const accountingReportRangeSchema = z.object({
  companyId: z.string().guid().optional().nullable(),
  dateFrom:  isoDate.optional(),
  dateTo:    isoDate.optional(),
});

export const accountingAsOfSchema = z.object({
  companyId: z.string().guid().optional().nullable(),
  asOfDate:  isoDate.optional(),
});

export const accountingLedgerReportSchema = accountingReportRangeSchema.extend({
  accountId: z.string().guid(),
  limit:     z.coerce.number().int().min(1).max(5000).optional(),
});

export const applyArgentineCoaTemplateSchema = z.object({
  companyId: z.string().guid().optional().nullable(),
});

export type CreateAccountingAccountInput = z.infer<typeof createAccountingAccountSchema>;
export type UpdateAccountingAccountInput = z.infer<typeof updateAccountingAccountSchema>;
export type CreateJournalEntryInput = z.infer<typeof createJournalEntrySchema>;
export type UpdateJournalEntryInput = z.infer<typeof updateJournalEntrySchema>;
export type ListJournalEntriesInput = z.infer<typeof listJournalEntriesSchema>;
export type ListAccountLedgerInput = z.infer<typeof listAccountLedgerSchema>;
export type JournalLineInput = z.infer<typeof journalLineInputSchema>;
export type JournalEntrySourceTypeInput = z.infer<typeof journalEntrySourceTypeSchema>;
export type AccountingMappingEventTypeInput = z.infer<typeof accountingMappingEventTypeSchema>;
export type ReverseJournalEntryInput = z.infer<typeof reverseJournalEntrySchema>;
export type TrialBalanceInput = z.infer<typeof trialBalanceSchema>;
export type AccountingReportRangeInput = z.infer<typeof accountingReportRangeSchema>;
export type AccountingAsOfInput = z.infer<typeof accountingAsOfSchema>;
export type AccountingLedgerReportInput = z.infer<typeof accountingLedgerReportSchema>;
export type ApplyArgentineCoaTemplateInput = z.infer<typeof applyArgentineCoaTemplateSchema>;
