"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { formatDbDate } from "@/lib/format";
import { PoLineBudgetRef } from "./po-line-budget-ref";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableScroll } from "@/components/ui/table-scroll";
import { createPurchaseOrdersFromAwardsAction } from "@/app/(app)/proyectos/[id]/solicitudes-compra/actions";
import { formatMoneyAmount, formatQtyWithUnit, formatUnitPriceFromString } from "@/lib/format-money";
import {
  buildPurchaseRequestAwardGroups,
  canAwardQuoteLine,
  missingOfferLabel,
  quoteLineOfferLabel,
} from "../lib/purchase-request-award-selection";
import type { QuoteLineOfferKind } from "@bloqer/domain";
import { useAwardResult } from "./purchase-request-award-feedback";
import { useProcurementAction } from "../lib/use-procurement-action";
import { procurementActionBtnClass } from "../lib/procurement-ui";

type PrLine = {
  id: string;
  description: string;
  unit: string;
  quantity: string;
  awardedPurchaseOrderId?: string | null;
  budgetUnitCostSnapshot?: string | null;
  budgetCurrency: string | null;
  wbsNodeCode?: string | null;
};

type QuoteLineCol = {
  offerKind: QuoteLineOfferKind | null;
  purchaseRequestLineId: string;
  unitPrice: string;
  /** Persisted line total after discount + IVA; excludes document-level IIBB. */
  lineTotal: string;
};

type QuoteCol = {
  id: string;
  awardRevision: string;
  supplierName: string;
  status: string;
  currency: string;
  validUntil: string | null;
  leadTimeDays: number | null;
  lines: QuoteLineCol[];
};

interface Props {
  projectId: string;
  purchaseRequestId: string;
  prLines: PrLine[];
  quotes: QuoteCol[];
  canAward: boolean;
  blocked: Map<string, string>;
  missing: Map<string, number>;
  minimum: number;
}

/**
 * Matrix: each free PR line → one RECEIVED quote. Batch-creates N OCs in one transaction.
 */
export function PurchaseRequestAwardMatrix({
  projectId,
  purchaseRequestId,
  prLines,
  quotes,
  canAward,
  blocked,
  missing,
  minimum,
}: Props) {
  const router = useRouter();
  const { setCreated } = useAwardResult();
  const { pending, run: startTransition } = useProcurementAction();
  const [error, setError] = useState<string | null>(null);

  // RECEIVED + SELECTED: after cancelling one covering OC, the still-used quote stays SELECTED
  // while free lines can be re-awarded to that same supplier ([BR-PUR-024]).
  const awardableQuotes = useMemo(
    () => quotes.filter((q) => q.status === "RECEIVED" || q.status === "SELECTED"),
    [quotes],
  );

  const freeLines = useMemo(() => prLines.filter((l) => !l.awardedPurchaseOrderId), [prLines]);

  const [selection, setSelection] = useState<Record<string, string>>({});
  const selected = freeLines.filter((line) => Boolean(selection[line.id]));
  const selectedCount = selected.length;
  const orderCount = new Set(selected.map((line) => selection[line.id])).size;
  const selectionBlocked = selected.some((line) => blocked.has(selection[line.id]!) || missing.has(line.id));

  if (!canAward || freeLines.length === 0 || awardableQuotes.length === 0) {
    return null;
  }

  function quoteLineFor(quoteId: string, lineId: string): QuoteLineCol | null {
    const q = awardableQuotes.find((x) => x.id === quoteId);
    return q?.lines.find((l) => l.purchaseRequestLineId === lineId) ?? null;
  }

  function onGenerate() {
    if (selectionBlocked || pending) return;
    setError(null);
    let groups;
    try {
      groups = buildPurchaseRequestAwardGroups(prLines, quotes, selection);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Revisá los ítems seleccionados.");
      return;
    }

    startTransition(async () => {
      const res = await createPurchaseOrdersFromAwardsAction(projectId, {
        purchaseRequestId,
        groups,
      });
      if ("error" in res) {
        if (res.refreshOffer) {
          setSelection({});
          toast.error(res.error);
          router.refresh();
          return;
        }
        setError(res.error);
        return;
      }
      if (res.purchaseOrderIds.length === 1) {
        router.push(`/proyectos/${projectId}/ordenes-compra/${res.purchaseOrderIds[0]}`);
        return;
      }
      setCreated(res.purchaseOrderIds);
      setSelection({});
      router.refresh();
    });
  }

  return (
    <div className="min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold">Adjudicar por ítem</h3>
        <p className="text-xs text-muted-foreground">
          Mínimo por ítem · {minimum} {minimum === 1 ? "oferta" : "ofertas"}
        </p>
      </div>
      <p className="text-sm text-muted-foreground">
        Elegí un proveedor por ítem. Podés dejar pendientes y repartir el pedido entre proveedores.
      </p>
      <div className="space-y-3 md:hidden">
        {freeLines.map((line) => {
          const selectedQuote = awardableQuotes.find((q) => q.id === selection[line.id]);
          const selectedLine = selectedQuote ? quoteLineFor(selectedQuote.id, line.id) : null;
          return (
            <div key={line.id} className="space-y-2 rounded-md border p-3">
              <label htmlFor={`award-mobile-${line.id}`} className="block text-sm font-medium">
                {line.description} · {formatQtyWithUnit(line.quantity, line.unit)}
              </label>
              {missing.has(line.id) && (
                <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
                  {missingOfferLabel(missing.get(line.id)!)}
                </p>
              )}
              <select
                id={`award-mobile-${line.id}`}
                className="min-h-11 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={selection[line.id] ?? ""}
                disabled={pending || missing.has(line.id)}
                onChange={(e) => {
                  const quoteId = e.currentTarget.value;
                  setSelection((prev) => ({ ...prev, [line.id]: quoteId }));
                }}
              >
                <option value="">Dejar pendiente</option>
                {awardableQuotes.map((q) => {
                  const ql = quoteLineFor(q.id, line.id);
                  return (
                    <option key={q.id} value={q.id} disabled={blocked.has(q.id) || !ql || !canAwardQuoteLine(ql)}>
                      {q.supplierName}
                      {blocked.has(q.id) ? ` · ${blocked.get(q.id)}` : ""}
                      {ql
                        ? ` · ${quoteLineOfferLabel(ql)} · ${formatMoneyAmount(ql.lineTotal, q.currency)}`
                        : " · Sin renglón"}
                    </option>
                  );
                })}
              </select>
              {selectedLine && selectedQuote && (
                <div className="space-y-0.5 text-sm">
                  <p className="break-words font-medium">{selectedQuote.supplierName}</p>
                  <p className="font-semibold tabular-nums">
                    {formatMoneyAmount(selectedLine.lineTotal, selectedQuote.currency)} con IVA
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Unitario neto · {formatUnitPriceFromString(selectedLine.unitPrice)} {selectedQuote.currency}
                  </p>
                </div>
              )}
              <div className="text-xs text-muted-foreground">
                {line.wbsNodeCode && `EDT ${line.wbsNodeCode} · `}Ref.{" "}
                <PoLineBudgetRef
                  unitCost={line.budgetUnitCostSnapshot}
                  currency={line.budgetCurrency}
                  purchaseCurrency={selectedQuote?.currency}
                  compact
                />
              </div>
            </div>
          );
        })}
      </div>
      <div className="hidden md:block">
        <TableScroll stickyFirstColumn>
          <Table aria-label="Comparativa para adjudicar por ítem">
            <TableHeader>
              <TableRow>
                <TableHead className="w-56 min-w-56 max-w-56">Ítem</TableHead>
                {awardableQuotes.map((q) => (
                  <TableHead key={q.id} className="min-w-48 max-w-64 whitespace-normal py-3 text-center break-words">
                    {q.supplierName}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {q.currency} · {q.leadTimeDays == null ? "Sin plazo" : `${q.leadTimeDays} d`}
                      {q.validUntil ? ` · Hasta ${formatDbDate(q.validUntil)}` : ""}
                      {blocked.has(q.id) && (
                        <span className="block font-medium text-destructive">{blocked.get(q.id)}</span>
                      )}
                    </span>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {freeLines.map((line) => (
                <TableRow key={line.id}>
                  <TableCell className="w-56 min-w-56 max-w-56 whitespace-normal">
                    <p className="break-words font-medium">{line.description}</p>
                    <p className="text-xs text-muted-foreground">{formatQtyWithUnit(line.quantity, line.unit)}</p>
                    <div className="text-xs text-muted-foreground">
                      {line.wbsNodeCode && `EDT ${line.wbsNodeCode} · `}Ref.{" "}
                      <PoLineBudgetRef unitCost={line.budgetUnitCostSnapshot} currency={line.budgetCurrency} compact />
                    </div>
                    {missing.has(line.id) && (
                      <span className="mt-1 block text-xs font-medium text-amber-800 dark:text-amber-300">
                        {missingOfferLabel(missing.get(line.id)!)}
                      </span>
                    )}
                    {selection[line.id] ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        aria-label={`Dejar pendiente: ${line.description}`}
                        onClick={() => setSelection((prev) => ({ ...prev, [line.id]: "" }))}
                      >
                        Dejar pendiente
                      </Button>
                    ) : null}
                  </TableCell>
                  {awardableQuotes.map((q) => {
                    const ql = quoteLineFor(q.id, line.id);
                    const checked = selection[line.id] === q.id;
                    const disabled =
                      pending || blocked.has(q.id) || missing.has(line.id) || !ql || !canAwardQuoteLine(ql);
                    return (
                      <TableCell key={q.id} className="px-1 py-1 text-center">
                        <label
                          className={`flex min-h-16 flex-wrap items-center justify-center gap-x-3 rounded-lg border p-2 transition-colors focus-within:ring-2 focus-within:ring-ring ${checked ? "border-primary bg-primary/10" : disabled ? "cursor-not-allowed border-transparent text-muted-foreground" : "cursor-pointer border-transparent hover:bg-muted/50"}`}
                        >
                          <input
                            type="radio"
                            name={`award-${line.id}`}
                            aria-label={`${q.supplierName}: ${line.description}`}
                            checked={checked}
                            onChange={() => setSelection((prev) => ({ ...prev, [line.id]: q.id }))}
                            className="size-4 accent-primary"
                            disabled={disabled}
                          />
                          {ql && canAwardQuoteLine(ql) ? (
                            <span className="text-right">
                              <span className="block text-sm font-semibold tabular-nums">
                                {ql.offerKind === "BONIFIED"
                                  ? "Bonificado"
                                  : formatMoneyAmount(ql.lineTotal, q.currency)}
                              </span>
                              <span className="block text-xs tabular-nums text-muted-foreground">
                                {formatUnitPriceFromString(ql.unitPrice)} {q.currency}/u neto
                              </span>
                            </span>
                          ) : (
                            <span className="text-xs">{ql ? quoteLineOfferLabel(ql) : "Sin renglón"}</span>
                          )}
                        </label>
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>
      </div>
      <p className="text-xs text-muted-foreground">
        Cada total de ítem incluye descuento e IVA. El unitario es neto antes del descuento. El IIBB se calcula en cada
        OC.
      </p>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <div className="min-w-0 text-sm" aria-live="polite">
          <p className="font-medium">
            {selectedCount} de {freeLines.length} ítems pendientes seleccionados
          </p>
          <p className="text-xs text-muted-foreground">
            {orderCount > 0
              ? `${orderCount} OC en borrador · ${freeLines.length - selectedCount} sin adjudicar`
              : "Las órdenes se generan en borrador."}
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {selectedCount > 0 && (
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                setSelection({});
                setError(null);
              }}
            >
              Limpiar selección
            </Button>
          )}
          <Button
            type="button"
            onClick={onGenerate}
            className={procurementActionBtnClass}
            disabled={pending || selectedCount === 0 || selectionBlocked}
            data-testid="award-generate-pos"
          >
            {pending ? "Generando…" : "Generar órdenes seleccionadas"}
          </Button>
        </div>
      </div>
    </div>
  );
}
