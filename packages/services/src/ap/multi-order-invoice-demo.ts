import { addDecimal, calcDocumentHeaderTaxTotals, resolveDocumentLineAmounts, serializeMoney } from "@bloqer/utils";

const ZERO = BigInt(0);
const ONE_CENT = BigInt(1);
const CENTS_PER_PESO = BigInt(100);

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

// Stored document amounts are Decimal(18,4); operator allocations are exact cents.
function parseCents(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^\d{1,14}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole = "", fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(2, "0"));
}

function formatCents(value: bigint): string {
  const magnitude = value < ZERO ? -value : value;
  return `${value < ZERO ? "-" : ""}${magnitude / CENTS_PER_PESO}.${(magnitude % CENTS_PER_PESO).toString().padStart(2, "0")}`;
}

/** Optional suggestion. Equal remainders use the stable order ID, independent of display order. */
export function suggestPerceptionByNet(
  headerPerception: string,
  orders: ReadonlyArray<{ orderId: string; subtotal: string }>,
): OrderAllocation[] | null {
  const total = parseCents(headerPerception);
  if (total == null) throw new RangeError("La percepción debe ser un importe no negativo expresado en centavos.");
  const seen = new Set<string>();
  const shares = orders.map(({ orderId, subtotal }) => {
    if (!orderId.trim() || seen.has(orderId)) throw new RangeError("Cada orden debe tener una identificación única.");
    seen.add(orderId);
    const weight = parseCents(subtotal);
    if (weight == null) throw new RangeError("El neto de la orden debe ser un importe no negativo expresado en centavos.");
    return { orderId, weight, cents: ZERO, remainder: ZERO };
  });
  const net = shares.reduce((sum, share) => sum + share.weight, ZERO);
  if (total > ZERO && net === ZERO) return null;
  if (total > ZERO) {
    let residual = total;
    for (const share of shares) {
      const numerator = total * share.weight;
      share.cents = numerator / net;
      share.remainder = numerator % net;
      residual -= share.cents;
    }
    const priority = [...shares].sort((a, b) => {
      if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
      return a.orderId < b.orderId ? -1 : a.orderId > b.orderId ? 1 : 0;
    });
    for (const share of priority) {
      if (residual === ZERO) break;
      share.cents += ONE_CENT;
      residual -= ONE_CENT;
    }
  }
  return shares.map(({ orderId, cents }) => ({ orderId, perception: formatCents(cents) }));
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
