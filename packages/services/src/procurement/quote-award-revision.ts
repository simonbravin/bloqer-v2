import { createHash } from "node:crypto";

import type { Prisma } from "@bloqer/database";

type Offer = Prisma.ProcurementQuoteGetPayload<{
  include: {
    lines: { include: { purchaseRequestLine: { select: {
      purchaseRequestId: true; description: true; quantity: true; unit: true;
      productId: true; costAnalysisLineId: true; wbsNodeId: true;
    } } } };
  };
}>;

/** Optimistic review of the displayed offer, independent of row order.
 * Include money and classification even if a historical edit bypassed updatedAt.
 * This is not a permission check. The writer rechecks access under the SC lock. */
export function quoteAwardRevision(quote: Offer, request: { companyId: string; projectId: string }): string {
  const lines = [...quote.lines]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map(({ purchaseRequestLine: line, ...offer }) => [
      offer.id, offer.purchaseRequestLineId, line.purchaseRequestId, line.description, line.unit,
      line.quantity, line.wbsNodeId, line.costAnalysisLineId, line.productId, offer.offerKind,
      offer.unitPrice, offer.discountPct, offer.taxRate, offer.lineSubtotal, offer.lineTax, offer.lineTotal,
    ]);
  return createHash("sha256").update(JSON.stringify([
    quote.tenantId, request.companyId, request.projectId, quote.purchaseRequestId, quote.id,
    quote.supplierContactId, quote.status, quote.updatedAt, quote.validUntil, quote.leadTimeDays,
    quote.currency, quote.fxRate, quote.subtotal, quote.taxAmount, quote.iibbPerceptionRate,
    quote.iibbPerceptionAmount, quote.totalAmount, quote.totalAmountArs, lines,
  ])).digest("hex");
}
