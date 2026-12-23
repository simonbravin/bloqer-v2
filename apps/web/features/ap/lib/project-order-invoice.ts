import { addDecimal, calcDocumentHeaderTaxTotals, compareDecimal, formatMoneyCents, parseMoneyCents, resolveDocumentLineAmounts } from "@bloqer/utils";
import { reviewedOrderLineAmountsSchema, reviewedOrderRateSchema } from "@bloqer/validators";
import type { PurchaseOrderInvoiceDraftPreview } from "@bloqer/services";

export type ReceivedInvoiceLine = PurchaseOrderInvoiceDraftPreview["lines"][number] & {
  purchaseOrderLineId: string;
  purchaseOrderId: string;
  code: string;
  available: string;
};

export type SelectedInvoiceOrder = {
  id: string;
  code: string;
  supplierContactId: string;
  preview?: PurchaseOrderInvoiceDraftPreview;
  error?: string;
};

/** Missing means the received quantity. Null explicitly excludes the line. */
export type SelectedQuantities = Record<string, string | null>;

export function orderCombinationIssue(preview: PurchaseOrderInvoiceDraftPreview) {
  if (preview.summary.unlinkedInvoiceCount) return "Hay facturas sin vínculo por línea. Revisá esta OC antes de combinarla.";
  if (!preview.lines.length) return "No hay renglones recibidos pendientes para combinar.";
  if (preview.lines.some(line => !line.purchaseOrderLineId || !line.wbsNodeId)) return "Revisá los vínculos y partidas de esta orden.";
  return null;
}

/** Mirror the server's receipt coverage check only for a single order already shared by an active invoice. */
export function remainingOrderIssue(
  preview: PurchaseOrderInvoiceDraftPreview | undefined,
  lines: ReadonlyArray<{ purchaseOrderLineId?: string | null; wbsNodeId?: string | null; quantity: string }>,
) {
  if (!preview?.summary.hasConsolidatedInvoice) return null;
  if (preview.summary.unlinkedInvoiceCount) return "Revisá las facturas previas sin vínculo antes de facturar el saldo de esta OC.";
  if (!preview.lines.length) return "Esta OC ya participa en una factura de varias órdenes y no quedan cantidades disponibles.";
  const guidance = "Esta OC ya participa en una factura de varias órdenes. Usá «Traer líneas pendientes» y conservá la partida EDT de cada renglón.";
  if (!lines.length) return guidance;
  const pending = new Map(preview.lines.map(line => [line.purchaseOrderLineId, line]));
  const requested = new Map<string, string>();
  for (const line of lines) {
    const id = line.purchaseOrderLineId;
    const source = id && pending.get(id);
    if (!id || !source || !source.wbsNodeId || line.wbsNodeId !== source.wbsNodeId) return guidance;
    const quantity = reviewedOrderLineAmountsSchema.shape.quantity.safeParse(line.quantity);
    if (!quantity.success) return `Ingresá una cantidad positiva de «${source.description}» con hasta cuatro decimales.`;
    const total = addDecimal(requested.get(id) ?? "0", quantity.data);
    if (compareDecimal(total, source.quantity) > 0) {
      return `La cantidad de «${source.description}» supera el saldo disponible de ${source.quantity.replace(".", ",")}. Ajustala antes de guardar.`;
    }
    requested.set(id, total);
  }
  return null;
}

export function receivedOrderLines(orders: SelectedInvoiceOrder[]): ReceivedInvoiceLine[] {
  return orders.flatMap(({ id, code, preview }) => {
    if (!preview || orderCombinationIssue(preview)) return [];
    return preview.lines.flatMap(line => line.purchaseOrderLineId ? [{
      ...line, purchaseOrderId: id, purchaseOrderLineId: line.purchaseOrderLineId, code, available: line.quantity,
    }] : []);
  });
}

export function selectedOrderLines(candidates: ReceivedInvoiceLine[], quantities: SelectedQuantities) {
  return candidates.flatMap(line => {
    const quantity = quantities[line.purchaseOrderLineId];
    return quantity === null ? [] : [{ ...line, quantity: quantity ?? line.available }];
  });
}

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
