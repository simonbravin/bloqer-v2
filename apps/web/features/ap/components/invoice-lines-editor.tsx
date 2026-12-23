"use client";

import type { StoredDocumentLineMoney } from "@bloqer/utils";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Percent, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  addDecimal,
  normalizeDiscountPct,
  roundMoney,
  resolveDocumentLineAmounts,
} from "@bloqer/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DecimalInput, reportInvalidDecimalInputs } from "@/components/ui/decimal-input";
import { Label } from "@/components/ui/label";
import { formatDecimalArFromString, formatRatePctFromString } from "@/lib/format-money";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { SEARCHABLE_NONE, wbsToSearchableOptions } from "@/lib/searchable-options";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { IVA_RATE_PRESETS, IVA_RATE_LABEL_ES, normalizeIvaRatePreset } from "@bloqer/domain";
import { DocumentTaxTotalsFooter } from "@/features/finance/components/iibb-perception-fields";
import { COST_CATEGORY_OPTIONS, type CostCategoryOptionValue } from "@/lib/cost-category-colors";
import { cn } from "@/lib/utils";

export type InvoiceLine = {
  id?: string;
  originalMoney?: StoredDocumentLineMoney;
  description: string;
  quantity: string;
  unitPrice: string;
  taxRate: string;
  discountPct: string;
  wbsNodeId?: string | null;
  /** Set when line comes from OC draft ([D-066]); kept for submit. */
  purchaseOrderLineId?: string | null;
  /** Optional APU hint ([D-110]); cleared when partida changes. */
  costAnalysisLineId?: string | null;
  /** Job-cost nature ([D-099]). */
  costType?: CostCategoryOptionValue | null;
};

export type InvoiceWbsOption = {
  id: string;
  code: string;
  name: string;
  /** Owning budget, so the same WBS code on an addendum is distinguishable. */
  budgetName?: string;
  /** APU sole CostCategory used to pre-select `costType` ([D-099]). */
  dominantCostType?: CostCategoryOptionValue | null;
};

function createLineKey(): string {
  return crypto.randomUUID();
}

function safeDecimal(v: string): string {
  const t = v.trim();
  if (!t || !/^-?\d+(\.\d+)?$/.test(t) || t.startsWith("-")) return "0";
  return t;
}

const EMPTY_LINE: InvoiceLine = {
  description: "",
  quantity: "1",
  unitPrice: "",
  taxRate: "21",
  discountPct: "0",
  wbsNodeId: null,
  purchaseOrderLineId: null,
  costAnalysisLineId: null,
  costType: "MATERIAL",
};

/** Client preview aligned with UI 2 dp display ([D-053] / [D-086] / [D-093]). */
function linePreview(l: InvoiceLine, pricesIncludeTax: boolean) {
  try {
    const r = resolveDocumentLineAmounts({
      previous: l.originalMoney,
      quantity: safeDecimal(l.quantity),
      unitPrice: safeDecimal(l.unitPrice),
      taxRatePercent: safeDecimal(l.taxRate),
      discountPct: safeDecimal(l.discountPct ?? "0"),
      pricesIncludeTax,
    });
    return { subtotal: r.lineSubtotal, tax: r.lineTax, total: r.lineTotal };
  } catch {
    return { subtotal: "0.00", tax: "0.00", total: "0.00" };
  }
}

interface Props {
  lines: InvoiceLine[];
  onChange: (lines: InvoiceLine[]) => void;
  /** When set, each line must pick a WBS ITEM ([D-055]). */
  requireWbs?: boolean;
  wbsOptions?: InvoiceWbsOption[];
  /** Factura B: unit price is gross ([D-086]). */
  pricesIncludeTax?: boolean;
  /**
   * Treat the first line's costType as user-chosen so changing partida does not
   * restomp LABOR/EQUIPMENT prefill from Mano de obra / Equipos ([D-099]).
   */
  seedFirstLineCostTypeAsManual?: boolean;
  /** Document-level Percepción IIBB % ([D-112]). Controlled; omit both to hide. */
  iibbPerceptionRate?: string;
  onIibbPerceptionRateChange?: (v: string) => void;
  /** Assisted entry keeps unread values empty until the user completes them. */
  documentReview?: boolean;
  amountsPending?: boolean;
  /** Only the new invoice dialog uses the condensed editor. */
  compact?: boolean;
  zeroTax?: boolean;
}

export function InvoiceLinesEditor({
  lines,
  onChange,
  requireWbs = false,
  wbsOptions = [],
  pricesIncludeTax = false,
  seedFirstLineCostTypeAsManual = false,
  iibbPerceptionRate,
  onIibbPerceptionRateChange,
  documentReview = false,
  amountsPending = false,
  compact = false,
  zeroTax = false,
}: Props) {
  const wbsCombobox = useMemo(() => wbsToSearchableOptions(wbsOptions), [wbsOptions]);
  const [headerDiscount, setHeaderDiscount] = useState("");
  const [discountRevision, setDiscountRevision] = useState(0);
  const headerDiscountRef = useRef<HTMLDivElement>(null);
  const editorId = useId();
  const [{ lineKeys, manualCostTypeKeys }, setLineState] = useState(() => {
    const keys = Array.from({ length: Math.max(lines.length, 1) }, (_, index) => `${editorId}-${index}`);
    const manual =
      seedFirstLineCostTypeAsManual && keys[0]
        ? new Set<string>([keys[0]!])
        : new Set<string>();
    return { lineKeys: keys, manualCostTypeKeys: manual };
  });

  function setLineKeys(updater: (prev: string[]) => string[]) {
    setLineState((prev) => ({ ...prev, lineKeys: updater(prev.lineKeys) }));
  }

  function setManualCostTypeKeys(updater: (prev: Set<string>) => Set<string>) {
    setLineState((prev) => ({
      ...prev,
      manualCostTypeKeys: updater(prev.manualCostTypeKeys),
    }));
  }

  // Keep React keys aligned when the parent replaces lines (PO import, form reset, etc.).
  useEffect(() => {
    setLineKeys((prev) => {
      if (prev.length === lines.length) return prev;
      if (lines.length > prev.length) {
        return [
          ...prev,
          ...Array.from({ length: lines.length - prev.length }, createLineKey),
        ];
      }
      // Preserve existing keys (incl. manual costType seed) when shrinking.
      return prev.slice(0, Math.max(lines.length, 1));
    });
  }, [lines.length]);
  function update(i: number, field: keyof InvoiceLine, value: string | null) {
    const lineKey = lineKeys[i] ?? String(i);
    const next = lines.map((l, idx) => {
      if (idx !== i) return l;
      const patched: InvoiceLine = { ...l, [field]: value };
      // Changing EDT breaks the OC-line link only when the partida actually changes ([D-066]).
      if (field === "wbsNodeId" && value !== l.wbsNodeId) {
        patched.purchaseOrderLineId = null;
        patched.costAnalysisLineId = null;
        // Auto-type from APU sole category when the user has not overridden `costType`.
        if (!manualCostTypeKeys.has(lineKey)) {
          const wbs = wbsOptions.find((w) => w.id === value);
          const dominant = wbs?.dominantCostType ?? null;
          patched.costType = dominant && COST_CATEGORY_OPTIONS.some((o) => o.value === dominant)
            ? dominant
            : documentReview ? null : "MATERIAL";
        }
      }
      return patched;
    });
    onChange(next);
  }

  function updateCostType(i: number, value: CostCategoryOptionValue) {
    const lineKey = lineKeys[i] ?? String(i);
    setManualCostTypeKeys((prev) => {
      if (prev.has(lineKey)) return prev;
      const next = new Set(prev);
      next.add(lineKey);
      return next;
    });
    onChange(lines.map((l, idx) => (idx === i ? { ...l, costType: value } : l)));
  }

  function addLine() {
    setLineKeys((keys) => [...keys, createLineKey()]);
    onChange([
      ...lines,
      documentReview
        ? { ...EMPTY_LINE, quantity: "", taxRate: "", discountPct: "", costType: null }
        : { ...EMPTY_LINE, taxRate: zeroTax ? "0" : EMPTY_LINE.taxRate },
    ]);
  }

  function removeLine(i: number) {
    if (lines.length <= 1) return;
    const removedKey = lineKeys[i];
    setLineKeys((keys) => keys.filter((_, idx) => idx !== i));
    if (removedKey) {
      setManualCostTypeKeys((prev) => {
        if (!prev.has(removedKey)) return prev;
        const next = new Set(prev);
        next.delete(removedKey);
        return next;
      });
    }
    onChange(lines.filter((_, idx) => idx !== i));
  }

  const totals = lines.reduce(
    (acc, l) => {
      const p = linePreview(l, pricesIncludeTax);
      return {
        subtotal: roundMoney(addDecimal(acc.subtotal, p.subtotal)),
        tax: roundMoney(addDecimal(acc.tax, p.tax)),
        total: roundMoney(addDecimal(acc.total, p.total)),
      };
    },
    { subtotal: "0.00", tax: "0.00", total: "0.00" },
  );

  const discountTools = (
    <div ref={headerDiscountRef} className="flex flex-wrap items-center gap-2">
      <Label htmlFor="invoice-header-discount" className="text-xs text-muted-foreground whitespace-nowrap">
        Descuento general %
      </Label>
      <DecimalInput
        precision={4}
        id="invoice-header-discount"
        value={headerDiscount}
        onValueChange={setHeaderDiscount}
        placeholder="0"
        className="h-10 w-24 text-base sm:h-9 sm:text-sm"
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          if (!reportInvalidDecimalInputs(headerDiscountRef.current)) return;
          if (headerDiscount.trim() === "") {
            toast.error("Ingresá un descuento entre 0 y 100");
            return;
          }
          try {
            const pct = normalizeDiscountPct(headerDiscount);
            onChange(lines.map((l) => ({ ...l, discountPct: pct })));
            setDiscountRevision((revision) => revision + 1);
            toast.success("Descuento copiado a todas las líneas");
          } catch {
            toast.error("El descuento debe estar entre 0 y 100");
          }
        }}
      >
        Aplicar a todas
      </Button>
    </div>
  );
  const addButton = (
    <Button type="button" variant="outline" size="sm" className="min-h-10 sm:min-h-9" onClick={addLine}>
      <Plus className="mr-1 size-4" aria-hidden />Agregar línea
    </Button>
  );

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{compact ? "Conceptos" : "Líneas"}</h3>
        <div className="flex flex-wrap items-center gap-2">
          {compact ? null : discountTools}
          {addButton}
        </div>
      </div>
      {!compact && <p className="text-xs text-muted-foreground">
        El descuento % se aplica al subtotal de la línea, antes de IVA. El precio unitario de lista no cambia.
        «Descuento general %» copia el mismo porcentaje a todas las líneas.
      </p>}

      <div className="space-y-2">
        {lines.map((line, i) => {
          const lineKey = lineKeys[i] ?? String(i);
          const p = linePreview(line, pricesIncludeTax);
          const descriptionId = `invoice-line-${lineKey}-description`;
          const quantityId = `invoice-line-${lineKey}-quantity`;
          const unitPriceId = `invoice-line-${lineKey}-unit-price`;
          const taxRateId = `invoice-line-${lineKey}-tax-rate`;
          const wbsId = `invoice-line-${lineKey}-wbs`;
          const selectedWbs = wbsOptions.find((w) => w.id === line.wbsNodeId);
          const showMixedCostTypeHint = Boolean(selectedWbs && selectedWbs.dominantCostType == null && line.wbsNodeId);

          const removeButton = lines.length > 1 && (
            <button type="button" onClick={() => removeLine(i)}
              className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              aria-label={`Eliminar línea ${i + 1}`}>
              <Trash2 className="size-4" aria-hidden />
            </button>
          );
          const wbsField = requireWbs && (
            <div className="min-w-0 space-y-1">
              <Label htmlFor={wbsId} className="text-xs">
                {compact ? "Partida EDT" : "Partida EDT (obligatorio)"}
              </Label>
              <SearchableCombobox
                id={wbsId}
                popoverWidth="wide"
                options={wbsCombobox}
                value={line.wbsNodeId ?? ""}
                onValueChange={(v) =>
                  update(i, "wbsNodeId", !v || v === SEARCHABLE_NONE ? null : v)
                }
                placeholder="Partida…"
                searchPlaceholder="Buscar partida…"
                emptyText="Sin partidas"
                className={cn("h-9 text-xs", (compact || documentReview) && "h-11 text-base sm:h-10 sm:text-sm")}
              />
            </div>
          );
          const costField = requireWbs && (
            <div className="space-y-1">
              <Label htmlFor={`invoice-line-${lineKey}-cost-type`} className="text-xs">
                Tipo de costo
              </Label>
              <Select
                value={line.costType ?? (documentReview ? "" : "MATERIAL")}
                onValueChange={(v) => updateCostType(i, v as CostCategoryOptionValue)}
              >
                <SelectTrigger
                  id={`invoice-line-${lineKey}-cost-type`}
                  className={cn("h-9 text-xs", (compact || documentReview) && "h-11 text-base sm:h-10 sm:text-sm")}
                >
                  <SelectValue placeholder="Seleccionar tipo" />
                </SelectTrigger>
                <SelectContent>
                  {COST_CATEGORY_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs leading-snug text-muted-foreground">
                {showMixedCostTypeHint
                  ? "Esta partida tiene varios tipos en su APU. Elegí el correcto."
                  : "Se sugiere solo desde el APU de la partida. Cambialo para jornales, empleados o alquileres."}
              </p>
            </div>
          );
          const description = (
            <div className="space-y-1">
              <Label htmlFor={descriptionId} className="text-xs">
                Descripción
              </Label>
              <Input
                id={descriptionId}
                required
                value={line.description}
                onChange={(e) => update(i, "description", e.target.value)}
                placeholder="Descripción del ítem"
                className={cn("h-9 text-sm", (compact || documentReview) && "h-11 text-base sm:h-10 sm:text-sm")}
              />
            </div>
          );
          const quantityAndPrice = <>
            <div className="space-y-1 min-w-0">
              <Label htmlFor={quantityId} className="text-xs">
                Cantidad
              </Label>
              <DecimalInput
                precision={4}
                id={quantityId}
                required
                value={line.quantity}
                onValueChange={(v) => update(i, "quantity", v)}
                placeholder={documentReview ? "Completar" : "1,00"}
                className={cn("h-9 text-sm", (compact || documentReview) && "h-11 text-base sm:h-10 sm:text-sm")}
              />
            </div>
            <div className="space-y-1 min-w-0">
              <Label htmlFor={unitPriceId} className="text-xs">
                {compact ? pricesIncludeTax ? "Precio con IVA" : "Precio unitario" : pricesIncludeTax ? "P. unit. (c/IVA)" : "P. unit."}
              </Label>
              <DecimalInput
                precision={4}
                id={unitPriceId}
                required
                value={line.unitPrice}
                onValueChange={(v) => update(i, "unitPrice", v)}
                placeholder={documentReview ? "Completar" : "0,00"}
                className={cn("h-9 text-sm", (compact || documentReview) && "h-11 text-base sm:h-10 sm:text-sm")}
              />
            </div>
          </>;
          const discountAndTax = <>
            <div className="space-y-1 min-w-0">
              <Label htmlFor={`${lineKey}-discount`} className="text-xs">
                Desc. %
              </Label>
              <DecimalInput
                key={discountRevision}
                precision={4}
                id={`${lineKey}-discount`}
                required={documentReview}
                value={line.discountPct ?? "0"}
                onValueChange={(v) => update(i, "discountPct", v)}
                placeholder={documentReview ? "Completar" : "0"}
                className={cn("h-9 text-sm", (compact || documentReview) && "h-11 text-base sm:h-10 sm:text-sm")}
              />
            </div>
            <div className="space-y-1 min-w-0">
              <Label htmlFor={taxRateId} className="text-xs">
                IVA %
              </Label>
              <Select
                disabled={zeroTax}
                value={normalizeIvaRatePreset(line.taxRate) ?? ""}
                onValueChange={(v) => update(i, "taxRate", v)}
              >
                <SelectTrigger id={taxRateId} className={cn("h-9 text-sm", (compact || documentReview) && "h-11 text-base sm:h-10 sm:text-sm")}>
                  <SelectValue placeholder={line.taxRate || "Seleccionar"} />
                </SelectTrigger>
                <SelectContent>
                  {IVA_RATE_PRESETS.map((rate) => (
                    <SelectItem key={rate} value={rate}>
                      {IVA_RATE_LABEL_ES[rate]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>;
          const breakdown = <>
            <div className="space-y-1 min-w-0">
              <Label className="text-xs">Subtotal</Label>
              <p className="flex min-h-9 items-center break-all text-sm tabular-nums text-muted-foreground">
                {amountsPending ? "Por completar" : formatDecimalArFromString(p.subtotal)}
              </p>
            </div>
            <div className="space-y-1 min-w-0">
              <Label className="text-xs">IVA</Label>
              <p className="flex min-h-9 items-center break-all text-sm tabular-nums text-muted-foreground">
                {amountsPending ? "Por completar" : formatDecimalArFromString(p.tax)}
              </p>
            </div>
            {!compact && <div className="space-y-1 min-w-0">
              <Label className="text-xs">Total</Label>
              <p className="flex min-h-9 items-center break-all text-sm tabular-nums font-semibold">
                {amountsPending ? "Por completar" : formatDecimalArFromString(p.total)}
              </p>
            </div>}
          </>;

          if (!compact) return (
            <section key={lineKey} aria-label={`Línea ${i + 1}`} className="form-section space-y-3 p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-medium text-muted-foreground">Línea {i + 1}</p>
                {removeButton}
              </div>
              {requireWbs && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{wbsField}{costField}</div>}
              {description}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">{quantityAndPrice}{discountAndTax}{breakdown}</div>
            </section>
          );

          const costLabel = COST_CATEGORY_OPTIONS.find(o => o.value === line.costType)?.label;
          const hasMissingDetails = !line.taxRate || !line.discountPct || (requireWbs && !line.costType);
          const summary = [
            requireWbs ? costLabel ?? "Tipo pendiente" : null,
            line.taxRate ? `IVA ${formatRatePctFromString(line.taxRate)}%` : "IVA pendiente",
            line.discountPct ? `Dto. ${formatRatePctFromString(line.discountPct)}%` : documentReview ? "Dto. pendiente" : "Sin descuento",
          ].filter(Boolean).join(" · ");
          return (
            <section key={lineKey} aria-label={`Línea ${i + 1}`} className="min-w-0 rounded-lg border bg-card px-3 pb-1 pt-3">
              <div className={cn("grid min-w-0 grid-cols-2 gap-2.5", requireWbs
                ? "sm:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(5rem,.45fr)_minmax(7.5rem,.65fr)]"
                : "sm:grid-cols-[minmax(0,2fr)_minmax(5rem,.55fr)_minmax(7.5rem,.85fr)]")}>
                {wbsField && <div className="col-span-2 min-w-0 sm:col-span-1">{wbsField}</div>}
                <div className="col-span-2 min-w-0 sm:col-span-1">{description}</div>
                {quantityAndPrice}
              </div>
              <div className="mt-1 flex flex-wrap items-start justify-between gap-x-2">
                <details className="group min-w-0 flex-1 open:basis-full" open={(documentReview && hasMissingDetails) || showMixedCostTypeHint || undefined}>
                  <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden"
                    onClick={(event) => {
                      const panel = event.currentTarget.parentElement;
                      if (panel?.hasAttribute("open") && !reportInvalidDecimalInputs(panel)) event.preventDefault();
                    }}>
                    <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
                    <span>{summary}</span>
                  </summary>
                  <div className={cn("grid grid-cols-2 gap-2.5 border-t pt-2", requireWbs ? "sm:grid-cols-[2fr_1fr_1fr]" : "sm:grid-cols-2")}>
                    {costField && <div className="col-span-2 sm:col-span-1">{costField}</div>}
                    {discountAndTax}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">{breakdown}</div>
                </details>
                <div className="ml-auto flex min-h-10 items-center gap-1.5 text-sm font-semibold tabular-nums">
                  {line.purchaseOrderLineId && <span className="text-xs font-medium text-sky-700 dark:text-sky-300">De OC</span>}
                  <span className="sr-only">Total de la línea {i + 1}</span>
                  {amountsPending ? "Por completar" : formatDecimalArFromString(p.total)}
                  {removeButton}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {compact && <details className="group">
        <summary onClick={event => {
          if (!reportInvalidDecimalInputs(headerDiscountRef.current)) event.preventDefault();
        }} className="flex min-h-8 cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
          <Percent className="size-3.5" aria-hidden />Descuento general
          <ChevronDown aria-hidden className="size-3.5 group-open:rotate-180" />
        </summary>
        <div className="space-y-2 pb-2 pt-1">
          {discountTools}
          <p className="text-xs text-muted-foreground">Aplicar a todas reemplaza el descuento de cada línea antes del IVA. El precio de lista se conserva.</p>
        </div>
      </details>}

      <DocumentTaxTotalsFooter
        compactCurrency={compact ? "ARS" : undefined}
        incomplete={amountsPending}
        preserveEmptyRate={documentReview}
        subtotal={totals.subtotal}
        taxAmount={totals.tax}
        iibbPerceptionRate={iibbPerceptionRate}
        onIibbPerceptionRateChange={onIibbPerceptionRateChange}
      />
      {amountsPending ? <p className="text-sm text-muted-foreground">Completá cantidades, precios, descuentos, IVA e IIBB e indicá si los precios incluyen IVA para ver el total. Ingresá 0 en los descuentos o impuestos que no correspondan.</p> : null}
      {requireWbs && wbsOptions.length === 0 ? (
        <p className="text-xs text-destructive" role="alert">
          No hay partidas EDT disponibles. Aprobá un presupuesto con ítems EDT antes de
          cargar la factura.
        </p>
      ) : null}
      {compact ? null : requireWbs ? (
        <p className="text-xs text-muted-foreground">
          Cada línea de factura de proyecto debe imputar a una partida EDT. Los totales son
          una vista previa; el servidor recalcula al guardar.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Los totales son una vista previa. El servidor recalcula al guardar.
        </p>
      )}
    </div>
  );
}
