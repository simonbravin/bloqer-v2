import { isQuoteLineAwardable, QUOTE_LINE_OFFER_LABELS, type QuoteLineOfferKind } from "@bloqer/domain";
import { compareDecimal } from "@bloqer/utils";
import type { CreatePurchaseOrderFromQuoteLinesInput } from "@bloqer/validators";

type OfferLine = { offerKind?: QuoteLineOfferKind | null; lineTotal: string };

export function canAwardQuoteLine(line: OfferLine): boolean {
  return isQuoteLineAwardable(line.offerKind, compareDecimal(line.lineTotal, "0") > 0);
}

export function canQuickAwardQuoteLine(line: OfferLine): boolean {
  return line.offerKind !== "BONIFIED" && line.offerKind !== "NOT_QUOTED" && compareDecimal(line.lineTotal, "0") > 0;
}

export function quoteLineOfferLabel(line: OfferLine, pendingAward = true): string {
  return line.offerKind
    ? QUOTE_LINE_OFFER_LABELS[line.offerKind]
    : !pendingAward || compareDecimal(line.lineTotal, "0") > 0
      ? "Sin clasificar (histórico)"
      : "Cero sin clasificar · revisar";
}

type AwardLine = { id: string; awardedPurchaseOrderId?: string | null };
type AwardQuote = {
  id: string;
  awardRevision: string;
  status: string;
  lines: Array<{ purchaseRequestLineId: string } & OfferLine>;
};

/** UI payload only. The service remains responsible for permissions, validity and atomicity. */
export function buildPurchaseRequestAwardGroups(
  lines: AwardLine[],
  quotes: AwardQuote[],
  selection: Record<string, string>,
) {
  const groups = new Map<string, CreatePurchaseOrderFromQuoteLinesInput>();
  for (const line of lines) {
    if (line.awardedPurchaseOrderId) continue;
    const quoteId = selection[line.id];
    if (!quoteId) continue;
    const quote = quotes.find((q) => q.id === quoteId);
    if (
      !quote?.awardRevision ||
      !["RECEIVED", "SELECTED"].includes(quote.status) ||
      !quote.lines.some((l) => l.purchaseRequestLineId === line.id && canAwardQuoteLine(l))
    ) {
      throw new Error("La selección cambió. Revisá el proveedor de cada ítem seleccionado.");
    }
    const group: CreatePurchaseOrderFromQuoteLinesInput = groups.get(quoteId) ?? {
      procurementQuoteId: quoteId, awardRevision: quote.awardRevision, purchaseRequestLineIds: [],
    };
    group.purchaseRequestLineIds.push(line.id);
    groups.set(quoteId, group);
  }
  if (groups.size === 0) throw new Error("Seleccioná al menos un ítem para generar órdenes.");
  return [...groups.values()];
}

type ComparableQuote = AwardQuote & {
  validUntil: string | null;
  iibbPerceptionRate?: string;
};

/** BR-PUR-010: the competition and the chosen offer have different checks.
 * A received line counts even after expiry; only a current offer can be chosen. */
export function requestAwardAvailability(
  lines: AwardLine[],
  quotes: ComparableQuote[],
  minimum: number,
  today: string,
) {
  const eligible = quotes.filter((q) => q.status === "RECEIVED" || q.status === "SELECTED");
  const counts = new Map<string, number>();
  const blocked = new Map<string, string>();
  for (const q of eligible) {
    if (q.validUntil && q.validUntil < today) blocked.set(q.id, "Oferta vencida");
    else if (q.iibbPerceptionRate && compareDecimal(q.iibbPerceptionRate, "0") < 0) blocked.set(q.id, "Revisar IIBB");
    for (const line of q.lines) {
      if (canAwardQuoteLine(line))
        counts.set(line.purchaseRequestLineId, (counts.get(line.purchaseRequestLineId) ?? 0) + 1);
    }
  }
  const missing = new Map<string, number>();
  for (const line of lines) {
    if (line.awardedPurchaseOrderId) continue;
    const short = minimum - (counts.get(line.id) ?? 0);
    if (short > 0) missing.set(line.id, short);
  }
  const quickAwards = new Map<string, CreatePurchaseOrderFromQuoteLinesInput>();
  const free = new Set(lines.filter((l) => !l.awardedPurchaseOrderId).map((l) => l.id));
  for (const q of eligible) {
    if (blocked.has(q.id) || !q.awardRevision) continue;
    const positive = q.lines.filter((l) => free.has(l.purchaseRequestLineId) && canQuickAwardQuoteLine(l));
    if (positive.length && positive.every((l) => !missing.has(l.purchaseRequestLineId))) {
      quickAwards.set(q.id, {
        procurementQuoteId: q.id,
        awardRevision: q.awardRevision,
        purchaseRequestLineIds: positive.map(line => line.purchaseRequestLineId),
      });
    }
  }
  return { blocked, missing, quickAwards };
}

export function missingOfferLabel(count: number): string {
  return count === 1 ? "Falta 1 oferta" : `Faltan ${count} ofertas`;
}
