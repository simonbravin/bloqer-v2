import { prisma } from "@bloqer/database";

import { quoteAwardRevision } from "../quote-award-revision";

/** SQL fixtures only. Capture the quote before invoking the actual award service. */
export async function reviewQuoteAward(procurementQuoteId: string, lineIds?: string[]) {
  const quote = await prisma.procurementQuote.findUniqueOrThrow({
    where: { id: procurementQuoteId },
    include: {
      purchaseRequest: true,
      lines: { include: { purchaseRequestLine: { include: { awardedPurchaseOrder: { select: { status: true } } } } } },
    },
  });
  return {
    procurementQuoteId,
    awardRevision: quoteAwardRevision(quote, quote.purchaseRequest),
    purchaseRequestLineIds: lineIds ?? quote.lines.filter(({ purchaseRequestLine: line, lineTotal, offerKind }) =>
      (!line.awardedPurchaseOrderId || line.awardedPurchaseOrder?.status === "CANCELLED") &&
      lineTotal.greaterThan(0) && offerKind !== "NOT_QUOTED" && offerKind !== "BONIFIED",
    ).map(line => line.purchaseRequestLineId),
  };
}
