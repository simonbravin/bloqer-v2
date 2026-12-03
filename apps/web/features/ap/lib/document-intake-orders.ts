import { intakeHasOrderAllocations, type DocumentIntakeLine, type DocumentIntakeOrderReview, type DocumentIntakeReview } from "@bloqer/validators";
import { reviewOrderShares, reviewReceivedLines } from "./project-order-invoice";

export function withoutIntakeOrder(line: DocumentIntakeLine) {
  const result = { ...line, purchaseOrderLineId: null,
    ...(line.purchaseOrderLineId ? { costAnalysisLineId: null } : {}) };
  delete result.purchaseOrderId;
  return result;
}

export function withIntakeOrderLines(review: DocumentIntakeReview, lines: DocumentIntakeLine[]): DocumentIntakeOrderReview {
  const previous = new Map(intakeHasOrderAllocations(review) ? review.orderAllocations.map(row => [row.purchaseOrderId, row.perceptionAmount]) : []);
  const ids = new Set(lines.flatMap(row => row.purchaseOrderId && row.purchaseOrderLineId ? [row.purchaseOrderId] : []));
  return {
    ...(review.version === 3 ? review : { version: 2 as const, fiscalReference: review.fiscalReference }), invoice: { ...review.invoice, purchaseOrderId: null, lines },
    orderAllocations: [...ids].map(purchaseOrderId => ({ purchaseOrderId, perceptionAmount: previous.get(purchaseOrderId) ?? "" })),
  };
}

export function getIntakeOrderReview(review: DocumentIntakeOrderReview, codes: Record<string, string>) {
  const { invoice, orderAllocations } = review;
  const complete = invoice.lines.length >= 2 && invoice.lines.every(line => line.purchaseOrderId && line.purchaseOrderLineId);
  const rows = invoice.lines.flatMap(line => line.purchaseOrderId && line.purchaseOrderLineId ? [{
    ...line, purchaseOrderId: line.purchaseOrderId, code: codes[line.purchaseOrderId] ?? "OC vinculada",
  }] : []);
  const totals = complete ? reviewReceivedLines(rows, invoice.iibbPerceptionRate,
    invoice.invoiceLetter === "C" || invoice.invoiceLetter === "E", invoice.pricesIncludeTax) : null;
  const values = Object.fromEntries(orderAllocations.map(row => [row.purchaseOrderId, row.perceptionAmount.replace(".", ",")]));
  const split = totals ? reviewOrderShares(totals.origins, values, totals.iibbPerceptionAmount) : null;
  return { totals, values, ready: Boolean(split?.matches) };
}
