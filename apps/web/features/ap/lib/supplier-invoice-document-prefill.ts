import type { InvoiceReadPreview as SupplierInvoiceDocumentPreview } from "@bloqer/services";
import type { SupplierOption } from "../components/supplier-invoice-form";
import { americasCurrencyCodeSchema, type DocumentIntakeFiscalReview } from "@bloqer/validators";

/** Presentation mapping only; extraction validation and all money rules live in services. */
export function mapSupplierInvoiceDocumentPrefill(preview: SupplierInvoiceDocumentPreview, intake = false) {
  if (!preview.canApply || !preview.documentKind || preview.documentKind === "OTHER" || !americasCurrencyCodeSchema.safeParse(preview.currency).success) return null;
  if (!intake && (preview.documentKind !== "INVOICE" || preview.currency !== "ARS")) return null;
  if (preview.blockingReasons.length || !preview.lines.length) return null;
  return {
    issueDate: preview.issueDate ?? "",
    dueDate: preview.dueDate ?? "",
    invoiceLetter: preview.invoiceLetter,
    pricesIncludeTax: preview.pricesIncludeTax,
    iibbPerceptionRate: preview.iibbPerceptionRate ?? "",
    lines: preview.lines.map((line) => ({
      description: line.description ?? "", quantity: line.quantity ?? "", unitPrice: line.unitPrice ?? "",
      taxRate: line.taxRate ?? "", discountPct: line.discountPercent ?? "",
      wbsNodeId: null, purchaseOrderLineId: null, costAnalysisLineId: null, costType: null,
    })),
  };
}

/** Never elevate a suggestion to an automatic selection by filtering out a stale option. */
export function invoiceSupplierChoice(preview: SupplierInvoiceDocumentPreview, options: SupplierOption[], previous = "") {
  const match = preview.canApply && !preview.blockingReasons.length && preview.documentKind === "INVOICE"
    ? preview.supplierMatch : undefined;
  const candidates = (match?.candidates ?? []).flatMap(candidate => {
    const option = options.find(item => item.id === candidate.id && item.supplierNames);
    return option ? [{ ...candidate, label: option.label }] : [];
  });
  const first = candidates[0];
  const automatic = match?.decision === "select" && match.candidates.length === 1 && first &&
    first.basis !== "similar" && (!previous || previous === first.id) ? first : undefined;
  return { candidates, automatic, conflict: match?.decision === "conflict" };
}

/** Shared by the chat and the full intake review. Never infer a purchase order or a WBS item. */
export function invoiceIntakePrefill(preview: SupplierInvoiceDocumentPreview, options: SupplierOption[], previous = ""): DocumentIntakeFiscalReview | null {
  const values = mapSupplierInvoiceDocumentPrefill(preview, true);
  const currency = americasCurrencyCodeSchema.safeParse(preview.currency);
  if (!values || values.pricesIncludeTax == null || !currency.success || !preview.documentKind || preview.documentKind === "OTHER") return null;
  const { automatic } = invoiceSupplierChoice(preview, options, previous);
  const reference = preview.fiscalReference?.trim() ?? "";
  const parts = /^(\d{1,5})\s*-\s*(\d{1,8})$/.exec(reference);
  return {
    version: 3, currency: currency.data, documentKind: preview.documentKind, parentInvoiceId: null,
    fxRate: currency.data === "ARS" ? "1" : "",
    invoice: { ...values, pricesIncludeTax: values.pricesIncludeTax, notes: "", supplierContactId: automatic?.id ?? "", purchaseOrderId: null },
    fiscalReference: { text: reference.slice(0, 160), issuerCuit: preview.supplierTaxId?.slice(0, 32) ?? "",
      pointOfSale: parts?.[1] ?? "", voucherNumber: parts?.[2] ?? "", confirmed: false },
  };
}
