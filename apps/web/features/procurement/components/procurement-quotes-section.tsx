"use client";

import { useRef, useState } from "react";
import { formatDbDate } from "@/lib/format";
import type { QuoteLineOfferKind } from "@bloqer/domain";
import { quoteLineOfferLabel, requestAwardAvailability } from "../lib/purchase-request-award-selection";
import { PurchaseRequestAwardMatrix } from "./purchase-request-award-matrix";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";
import { ProcurementQuoteStatusBadge } from "./procurement-quote-status-badge";
import {
  ProcurementQuoteForm,
  ProcurementQuoteRowActions,
  SelectQuoteButton,
  type ProcurementQuoteEditValues,
} from "./procurement-quote-form";
import type { SupplierOption } from "./purchase-order-form";
import {
  formatMoneyAmount,
  formatQtyWithUnit,
  formatRatePctFromString,
  formatUnitPriceFromString,
  isZeroRatePct,
} from "@/lib/format-money";
import { PoLineBudgetRef } from "./po-line-budget-ref";

type PrLine = {
  id: string;
  wbsNodeCode?: string | null;
  description: string;
  unit: string;
  quantity: string;
  budgetUnitCostSnapshot?: string | null;
  budgetCurrency: string | null;
  awardedPurchaseOrderId?: string | null;
};

type QuoteRow = {
  id: string;
  awardRevision: string;
  supplierName: string;
  status: string;
  totalAmount: string;
  totalAmountArs: string;
  currency: string;
  fxRate?: string;
  validUntil: string | null;
  leadTimeDays: number | null;
  iibbPerceptionRate?: string;
  iibbPerceptionAmount: string;
  lines: Array<{
    offerKind: QuoteLineOfferKind | null;
    purchaseRequestLineId: string;
    description: string;
    unitPrice: string;
    taxRate: string;
    discountPct: string;
    quantity: string;
    unit: string;
    lineTotal: string;
    lineSubtotal: string;
    lineTax: string;
    budgetCurrency: string | null;
  }>;
};

interface Props {
  projectId: string;
  purchaseRequestId: string;
  prLines: PrLine[];
  suppliers: SupplierOption[];
  quotes: QuoteRow[];
  canQuote: boolean;
  minQuotesRequired: number;
  maxReached: boolean;
  canCreateSupplier: boolean;
  today: string;
  /** New quotes only while SC is SUBMITTED (service gate). */
  allowCreateQuotes?: boolean;
  /** Quotes referenced by an active OC — no edit/delete ([BR-PUR-024]). */
  frozenQuoteIds?: string[];
}

export function ProcurementQuotesSection({
  projectId,
  purchaseRequestId,
  prLines,
  suppliers,
  quotes,
  canQuote,
  minQuotesRequired,
  canCreateSupplier,
  maxReached,
  today,
  allowCreateQuotes = true,
  frozenQuoteIds = [],
}: Props) {
  const [editingQuoteId, setEditingQuoteId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const submitting = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  function startEditing(quoteId: string) {
    if (submitting.current) return;
    setEditingQuoteId(quoteId);
    headingRef.current?.scrollIntoView({ block: "start" });
  }
  const canAdd = allowCreateQuotes && canQuote && !maxReached && suppliers.length > 0;
  const showAdd = canAdd && (quotes.length === 0 || adding);
  const { blocked, missing, quickAwards } = requestAwardAvailability(prLines, quotes, minQuotesRequired, today);
  const frozen = new Set(frozenQuoteIds);
  const freeLineIds = new Set(prLines.filter((l) => !l.awardedPurchaseOrderId).map((l) => l.id));

  const editingQuote = quotes.find((q) => q.id === editingQuoteId && q.status === "RECEIVED" && !frozen.has(q.id));
  const editValues: ProcurementQuoteEditValues | undefined = editingQuote
    ? {
        quoteId: editingQuote.id,
        currency: editingQuote.currency,
        fxRate: editingQuote.fxRate,
        supplierName: editingQuote.supplierName,
        validUntil: editingQuote.validUntil,
        leadTimeDays: editingQuote.leadTimeDays,
        iibbPerceptionRate: editingQuote.iibbPerceptionRate,
        lines: editingQuote.lines.map((l) => ({
          offerKind: l.offerKind,
          purchaseRequestLineId: l.purchaseRequestLineId,
          originalMoney: {
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRate: l.taxRate,
            discountPct: l.discountPct,
            lineSubtotal: l.lineSubtotal,
            lineTax: l.lineTax,
            lineTotal: l.lineTotal,
          },
          unitPrice: l.unitPrice,
          taxRate: l.taxRate,
          discountPct: l.discountPct,
        })),
      }
    : undefined;

  const showEditor = Boolean(editingQuote) || showAdd;
  const canAward = canQuote && allowCreateQuotes;

  return (
    <section id="cotizaciones" className="min-w-0 space-y-4" aria-label="Cotizaciones de la solicitud">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 ref={headingRef} className="scroll-mt-20 text-lg font-semibold">
          Cotizaciones <span className="ml-1 text-sm font-normal text-muted-foreground">{quotes.length}</span>
        </h2>
        {canAdd && !showEditor && (
          <Button type="button" onClick={() => setAdding(true)} className="min-h-11 gap-2 md:min-h-10">
            <Plus className="size-4" aria-hidden /> Cargar cotización
          </Button>
        )}
      </div>

      {canQuote && editingQuote && editValues ? (
        <ProcurementQuoteForm
          key={editValues.quoteId}
          projectId={projectId}
          purchaseRequestId={purchaseRequestId}
          suppliers={suppliers}
          lines={prLines}
          mode="edit"
          editValues={editValues}
          onCancelEdit={() => setEditingQuoteId(null)}
          onPendingChange={(pending) => {
            submitting.current = pending;
          }}
        />
      ) : showAdd ? (
        <ProcurementQuoteForm
          key="create"
          projectId={projectId}
          purchaseRequestId={purchaseRequestId}
          suppliers={suppliers}
          lines={prLines}
          onCancelEdit={quotes.length ? () => setAdding(false) : undefined}
          onPendingChange={(pending) => {
            submitting.current = pending;
          }}
        />
      ) : canAward && maxReached ? (
        <p className="text-sm text-muted-foreground">
          Se alcanzó el máximo de cotizaciones de esta empresa para la solicitud.
        </p>
      ) : canAward && !suppliers.length ? (
        <p className="text-sm text-muted-foreground">
          {quotes.length
            ? "No quedan otros proveedores activos para cotizar."
            : "No hay proveedores activos para cargar cotizaciones."}{" "}
          {canCreateSupplier && (
            <a
              className="font-medium text-foreground underline underline-offset-4"
              target="_blank"
              rel="noopener noreferrer"
              href="/directorio/nuevo?role=SUPPLIER"
            >
              Agregar proveedor en otra pestaña
            </a>
          )}
        </p>
      ) : !quotes.length ? (
        <p className="text-sm text-muted-foreground">Sin cotizaciones cargadas.</p>
      ) : null}

      {quotes.length > 0 && (
        <div
          className={`grid min-w-0 gap-3 ${quotes.length === 1 ? "" : quotes.length === 2 ? "md:grid-cols-2" : "md:grid-cols-2 xl:grid-cols-3"}`}
        >
          {quotes.map((q) => {
            const reason = blocked.get(q.id);
            const quickAward = quickAwards.get(q.id);
            return (
              <article
                key={q.id}
                className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3 sm:p-4"
                aria-label={q.supplierName}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="min-w-0 break-words text-sm font-semibold">{q.supplierName}</h3>
                  <ProcurementQuoteStatusBadge status={q.status} />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">
                    {frozen.has(q.id) ? "Oferta completa con impuestos" : "Total con impuestos"} · {q.currency}
                  </p>
                  <p className="break-words text-xl font-semibold tabular-nums tracking-tight">
                    {formatMoneyAmount(q.totalAmount, q.currency)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Incluye {formatMoneyAmount(q.iibbPerceptionAmount, q.currency)} de IIBB
                  </p>
                  {q.currency !== "ARS" && q.totalAmountArs && (
                    <p className="text-xs text-muted-foreground">
                      Equivale a {formatMoneyAmount(q.totalAmountArs, "ARS")} · TC {q.fxRate}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap justify-between gap-1 text-sm">
                  <span>
                    {q.leadTimeDays == null
                      ? "Sin plazo"
                      : q.leadTimeDays === 0
                        ? "Entrega inmediata"
                        : `Entrega en ${q.leadTimeDays} ${q.leadTimeDays === 1 ? "día" : "días"}`}
                  </span>
                  <span className={reason ? "font-medium text-destructive" : "text-muted-foreground"}>
                    {reason === "Oferta vencida" ? "Vencida" : q.validUntil ? "Hasta" : "Sin vigencia informada"}
                    {q.validUntil && ` ${formatDbDate(q.validUntil)}`}
                    {reason === "Revisar IIBB" && " · Revisar IIBB"}
                  </span>
                </div>
                <details className="border-t pt-2 text-xs">
                  <summary className="cursor-pointer py-1 text-sm font-medium">
                    Detalle de la oferta ({q.lines.length})
                  </summary>
                  <ul className="divide-y">
                    {q.lines.map((l) => (
                      <li key={l.purchaseRequestLineId} className="space-y-1 break-words py-2 text-muted-foreground">
                        <p className="font-medium text-foreground">
                          {l.description} · {quoteLineOfferLabel(l, freeLineIds.has(l.purchaseRequestLineId))}
                        </p>
                        <p>
                          {formatQtyWithUnit(l.quantity, l.unit)} × {formatUnitPriceFromString(l.unitPrice)}{" "}
                          {q.currency} neto · IVA {formatRatePctFromString(l.taxRate)}%
                          {!isZeroRatePct(l.discountPct) && ` · Desc. ${formatRatePctFromString(l.discountPct)}%`}
                        </p>
                        <p>Total con IVA · {formatMoneyAmount(l.lineTotal, q.currency)} (sin IIBB)</p>
                        <div>
                          Ref.{" "}
                          <PoLineBudgetRef
                            unitCost={
                              prLines.find((line) => line.id === l.purchaseRequestLineId)?.budgetUnitCostSnapshot
                            }
                            currency={l.budgetCurrency}
                            purchaseCurrency={q.currency}
                            compact
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                </details>
                {canAward && !showEditor && (q.status === "RECEIVED" || q.status === "SELECTED") && (
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-1">
                    {quickAward && (
                      <SelectQuoteButton
                        key={JSON.stringify(quickAward)}
                        group={quickAward}
                        projectId={projectId}
                        purchaseRequestId={purchaseRequestId}
                        supplierName={q.supplierName}
                      />
                    )}
                    {q.status === "RECEIVED" && !frozen.has(q.id) ? (
                      <ProcurementQuoteRowActions
                        quoteId={q.id}
                        projectId={projectId}
                        purchaseRequestId={purchaseRequestId}
                        canManage={canQuote}
                        onEdit={() => startEditing(q.id)}
                      />
                    ) : (
                      <span className="text-xs text-muted-foreground">En uso por OC · Solo lectura</span>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      {canAward && (
        <div hidden={showEditor}>
          <PurchaseRequestAwardMatrix
            key={JSON.stringify([
              purchaseRequestId,
              minQuotesRequired,
              today,
              quotes.map((q) => [q.id, q.awardRevision]),
              prLines.map((l) => l.awardedPurchaseOrderId),
            ])}
            projectId={projectId}
            purchaseRequestId={purchaseRequestId}
            prLines={prLines}
            quotes={quotes}
            canAward={canAward}
            blocked={blocked}
            missing={missing}
            minimum={minQuotesRequired}
          />
        </div>
      )}
    </section>
  );
}

export type { PrLine, QuoteRow };
