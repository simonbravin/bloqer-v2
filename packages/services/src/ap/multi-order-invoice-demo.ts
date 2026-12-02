import { addDecimal, calcDocumentHeaderTaxTotals, resolveDocumentLineAmounts, serializeMoney, parseMoneyCents as parseCents, formatMoneyCents as formatCents, suggestPerceptionByNet } from "@bloqer/utils";
export { suggestPerceptionByNet } from "@bloqer/utils";

const ZERO = BigInt(0);

type OrderAllocation = { orderId: string; perception: string };
export type MultiOrderInvoiceDemoInput = { allocations: OrderAllocation[] };
export interface MultiOrderInvoiceDemoPreview {
  invoice: { subtotal: string; tax: string; perception: string; total: string; payment: string; balance: string };
  orders: Array<{
    orderId: string; code: string; orderedQuantity: string; receivedQuantity: string; invoicedQuantity: string;
    unitPrice: string; taxRate: string; subtotal: string; tax: string; goodsTotal: string;
    suggestedPerception: string; perception: string; allocatedTotal: string | null;
  }>;
  perceptionDifference: string | null;
  valid: boolean;
  errors: string[];
}


const demoOrders = [
  { orderId: "oc-demo-a", code: "OC-DEMO-A", orderedQuantity: "5", receivedQuantity: "3", invoicedQuantity: "3", unitPrice: "33.39", taxRate: "21" },
  { orderId: "oc-demo-b", code: "OC-DEMO-B", orderedQuantity: "4", receivedQuantity: "1", invoicedQuantity: "1", unitPrice: "200.17", taxRate: "10.5" },
];

/** Self-contained demo: line tax, header perception, payment and payable balance are each calculated once. */
export function previewMultiOrderInvoiceDemo(input?: MultiOrderInvoiceDemoInput): MultiOrderInvoiceDemoPreview {
  const lines = demoOrders.map(order => {
    const line = resolveDocumentLineAmounts({ quantity: order.invoicedQuantity, unitPrice: order.unitPrice, taxRatePercent: order.taxRate });
    return { ...order, subtotal: line.lineSubtotal, tax: line.lineTax, goodsTotal: line.lineTotal };
  });
  const header = calcDocumentHeaderTaxTotals({
    subtotal: lines.reduce((sum, line) => addDecimal(sum, line.subtotal), "0"),
    taxAmount: lines.reduce((sum, line) => addDecimal(sum, line.tax), "0"),
    iibbPerceptionRatePercent: "3",
  });
  const payment = "150.00";
  const invoice = {
    subtotal: header.subtotal, tax: header.taxAmount, perception: header.iibbPerceptionAmount, total: header.totalAmount,
    payment, balance: serializeMoney(addDecimal(header.totalAmount, `-${payment}`)),
  };
  const suggestions = suggestPerceptionByNet(invoice.perception, lines)!;
  const suggestedById = new Map(suggestions.map(row => [row.orderId, row.perception]));
  const entries = input === undefined ? suggestions : input?.allocations;
  const errors = new Set<string>();
  const entered = new Map<string, bigint | null>();
  let assignedCents = ZERO;
  if (!Array.isArray(entries) || entries.length !== lines.length) {
    errors.add("Ingresá un importe de percepción para cada OC.");
  } else {
    for (const row of entries) {
      if (!row || !suggestedById.has(row.orderId)) {
        errors.add("El reparto incluye una orden ajena a la simulación.");
        continue;
      }
      if (entered.has(row.orderId)) {
        errors.add("Cada OC debe aparecer una sola vez.");
        continue;
      }
      const cents = parseCents(row.perception);
      if (cents == null) errors.add("Ingresá importes no negativos con hasta dos decimales.");
      else assignedCents += cents;
      entered.set(row.orderId, cents);
    }
  }
  const orders = lines.map(line => {
    const cents = entered.get(line.orderId);
    const perception = cents == null ? "" : formatCents(cents);
    return {
      ...line, suggestedPerception: suggestedById.get(line.orderId)!, perception,
      allocatedTotal: cents == null ? null : serializeMoney(addDecimal(line.goodsTotal, perception)),
    };
  });
  let perceptionDifference: string | null = null;
  if (errors.size === 0) {
    const difference = parseCents(invoice.perception)! - assignedCents;
    perceptionDifference = formatCents(difference);
    if (difference !== ZERO) errors.add("La suma por OC debe coincidir con la percepción de la factura.");
  }
  return { invoice, orders, perceptionDifference, valid: errors.size === 0, errors: [...errors] };
}
