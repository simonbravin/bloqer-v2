import { addDecimal, calcDocumentHeaderTaxTotals, compareDecimal, formatMoneyCents, parseMoneyCents, resolveDocumentLineAmounts } from "@bloqer/utils";
import { reviewedOrderLineAmountsSchema, reviewedOrderRateSchema } from "@bloqer/validators";
import type { PurchaseOrderInvoiceDraftPreview } from "@bloqer/services";

export type ReceivedInvoiceLine = PurchaseOrderInvoiceDraftPreview["lines"][number] & {
  purchaseOrderLineId: string;
  purchaseOrderId: string;
  code: string;
  available: string;
};

export type InvoiceOrigin = { purchaseOrderId: string; code: string; subtotal: string };

type OrderAmountLine = Pick<ReceivedInvoiceLine, "purchaseOrderId" | "code" | "quantity" | "unitPrice" | "taxRate" | "discountPct"> & { available?: string };

export function reviewReceivedLines(lines: OrderAmountLine[], perceptionRate: string, zeroIva: boolean, pricesIncludeTax = false) {
  const origins = new Map<string, InvoiceOrigin>();
  let subtotal = "0.00";
  let taxAmount = "0.00";
  for (const line of lines) {
    const parsed = reviewedOrderLineAmountsSchema.safeParse({ ...line, taxRate: zeroIva ? "0" : line.taxRate });
    if (!parsed.success || (line.available !== undefined && compareDecimal(parsed.data.quantity, line.available) > 0)) return null;
    const money = resolveDocumentLineAmounts({ ...parsed.data, taxRatePercent: parsed.data.taxRate, pricesIncludeTax });
    subtotal = addDecimal(subtotal, money.lineSubtotal);
    taxAmount = addDecimal(taxAmount, money.lineTax);
    const origin = origins.get(line.purchaseOrderId);
    origins.set(line.purchaseOrderId, { purchaseOrderId: line.purchaseOrderId, code: line.code,
      subtotal: addDecimal(origin?.subtotal ?? "0", money.lineSubtotal) });
  }
  if (!reviewedOrderRateSchema.safeParse(perceptionRate).success) return null;
  const totals = calcDocumentHeaderTaxTotals({ subtotal, taxAmount, iibbPerceptionRatePercent: perceptionRate });
  if (Object.values(totals).some(amount => parseMoneyCents(amount) === null)) return null;
  return { origins: [...origins.values()], ...totals };
}

export function reviewOrderShares(origins: InvoiceOrigin[], values: Record<string, string>, header: string) {
  const expected = parseMoneyCents(header);
  if (origins.length < 2 || expected === null) return null;
  const allocations = [];
  let assigned = BigInt(0);
  for (const { purchaseOrderId } of origins) {
    const cents = parseMoneyCents((values[purchaseOrderId] ?? "").trim().replace(",", "."));
    if (cents === null) return null;
    assigned += cents;
    allocations.push({ purchaseOrderId, perceptionAmount: formatMoneyCents(cents) });
  }
  return { allocations, difference: formatMoneyCents(expected - assigned), matches: expected === assigned };
}
