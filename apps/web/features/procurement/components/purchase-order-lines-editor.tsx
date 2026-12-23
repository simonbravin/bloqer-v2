"use client";

import type { StoredDocumentLineMoney } from "@bloqer/utils";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { normalizeDiscountPct } from "@bloqer/utils";
import { IVA_RATE_PRESETS, IVA_RATE_LABEL_ES, normalizeIvaRatePreset } from "@bloqer/domain";
import {
  DEFAULT_VARIANCE_SETTINGS,
  evaluateLineVarianceLenient,
  varianceJustificationReasonEs,
  type VarianceSettings,
} from "@bloqer/services/purchase-variance-pure";
import {
  formatDecimalArFromString,
  formatQtyDisplay,
  formatRatePctWithSymbol,
  formatUnitPriceFromString,
  isPositiveMoneyAmount,
  isPositiveQty,
  variancePctTone,
} from "@/lib/format-money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DecimalInput, reportInvalidDecimalInputs } from "@/components/ui/decimal-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { SEARCHABLE_NONE, productsToSearchableOptions, toSearchableOptions, withNoneOption, wbsToSearchableOptions } from "@/lib/searchable-options";
import { UnitSelect } from "@/features/budgets/components/unit-select";
import { budgetUnitLabel } from "@/lib/budget-units";
import { DocumentTaxTotalsFooter } from "@/features/finance/components/iibb-perception-fields";
import { COST_CATEGORY_OPTIONS, type CostCategoryOptionValue } from "@/lib/cost-category-colors";
import { lineBudgetReference, purchaseOrderPreview, quantityForBalance } from "../lib/purchase-order-preview";
import { PurchaseOrderBudgetPicker, type BudgetSelection } from "./purchase-order-budget-picker";

export type PurchaseOrderLine = {
  id?: string;
  originalMoney?: StoredDocumentLineMoney;
  wbsNodeId: string | null;
  productId: string | null;
  costAnalysisLineId: string | null;
  /** Job-cost nature ([D-099]). */
  costType: CostCategoryOptionValue;
  /** SC line link for award-sourced OCs ([BR-PUR-024]). */
  purchaseRequestLineId?: string | null;
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  taxRate: string;
  discountPct: string;
  /** Persist original sortOrder from SC/quote when editing award OCs. */
  sortOrder?: number;
  varianceJustification?: string | null;
};

export type WbsApuOption = {
  id: string;
  description: string;
  unit: string;
  unitCost: string;
  productId: string | null;
  category?: string;
  /** Suggested shortfall for this resource. Null when unknown or outside the permitted scope. */
  quantity: string | null;
  needQty?: string | null;
  orderedQty?: string | null;
  shortfallQty?: string | null;
};

export type WbsOption = {
  id: string;
  code: string;
  name: string;
  budgetName: string;
  budgetCurrency?: string;
  budgetWarning?: string | null;
  budgetUnitCost?: string | null;
  directUnitCost?: string | null;
  materialReferences?: Array<Pick<WbsApuOption, "id" | "productId" | "description" | "unit" | "unitCost"> & { purchasable: boolean }>;
  budgetUnit?: string | null;
  availableSaldo?: string | null;
  wouldExceedBudget?: boolean;
  apuLines?: WbsApuOption[];
  /** APU sole CostCategory used to pre-select `costType` ([D-099]). */
  dominantCostType?: CostCategoryOptionValue | null;
};
export type ProductOption = { id: string; sku: string; name: string; unit: string };

interface Props {
  lines: PurchaseOrderLine[];
  currency?: string;
  onChange: (lines: PurchaseOrderLine[]) => void;
  wbsOptions: WbsOption[];
  productOptions?: ProductOption[];
  showVarianceJustification?: boolean;
  varianceSettings?: VarianceSettings;
  /** Award-sourced OC: no add/remove lines ([BR-PUR-024]). */
  structureLocked?: boolean;
  /** Quick entry is only available for new direct orders. */
  creating?: boolean;
  /** Document-level Percepción IIBB % ([D-112]). Controlled; omit both to hide. */
  iibbPerceptionRate?: string;
  onIibbPerceptionRateChange?: (v: string) => void;
}

export const DEFAULT_PURCHASE_ORDER_LINE: PurchaseOrderLine = {
  wbsNodeId: null,
  productId: null,
  costAnalysisLineId: null,
  costType: "MATERIAL",
  description: "",
  unit: "",
  quantity: "1",
  unitPrice: "",
  taxRate: "21",
  discountPct: "0",
};

function suggestedCostType(value?: string | null): CostCategoryOptionValue {
  return COST_CATEGORY_OPTIONS.find((option) => option.value === value)?.value ?? "MATERIAL";
}

/** Never turn a removed insumo's defaults into manual values for the next one. */
function unlinkApu(line: PurchaseOrderLine, wbs: WbsOption | undefined, manualType: boolean): PurchaseOrderLine {
  return {
    ...line,
    costAnalysisLineId: null,
    costType: manualType ? line.costType : suggestedCostType(wbs?.dominantCostType),
    productId: null,
    description: "",
    unit: "",
    quantity: "",
    unitPrice: "",
    varianceJustification: null,
  };
}

function guardDecimalDraft(event: React.MouseEvent<HTMLElement>) {
  const details = event.currentTarget.closest("details");
  if (details?.open && !reportInvalidDecimalInputs(details)) event.preventDefault();
}

const LINE_FIELD_CLASS = "min-h-11 text-sm md:min-h-9 md:h-9";

function createLineKey(): string {
  return crypto.randomUUID();
}

export function PurchaseOrderLinesEditor({
  lines,
  currency = "ARS",
  onChange,
  wbsOptions,
  productOptions = [],
  showVarianceJustification = false,
  varianceSettings = DEFAULT_VARIANCE_SETTINGS,
  structureLocked = false,
  creating = false,
  iibbPerceptionRate,
  onIibbPerceptionRateChange,
}: Props) {
  const wbsComboboxOptions = useMemo(
    () => wbsToSearchableOptions(wbsOptions),
    [wbsOptions],
  );
  const productComboboxOptions = useMemo(
    () => withNoneOption(productsToSearchableOptions(productOptions), { label: "Sin producto" }),
    [productOptions],
  );
  const productIds = useMemo(() => new Set(productOptions.map((option) => option.id)), [productOptions]);
  const [openPricing, setOpenPricing] = useState<Set<string>>(() => new Set());
  const [headerDiscount, setHeaderDiscount] = useState("");
  const [discountRevision, setDiscountRevision] = useState(0);
  const [decimalRevisions, setDecimalRevisions] = useState<Record<string, number>>({});
  const itemsRef = useRef<HTMLDivElement>(null);
  const quickEntry = creating && !structureLocked;
  const headerDiscountRef = useRef<HTMLDivElement>(null);
  const editorId = useId();
  const [lineKeys, setLineKeys] = useState<string[]>(() =>
    Array.from({ length: Math.max(lines.length, 1) }, (_, index) => `${editorId}-${index}`),
  );
  // Lines whose `costType` the user set manually. We must not overwrite that
  // when the WBS changes (auto-typing from the APU sole category only kicks in for
  // untouched lines). Persisted lines already carry the user's choice, so the
  // set only tracks changes within this editing session.
  const [manualCostTypeKeys, setManualCostTypeKeys] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setLineKeys((prev) => {
      if (prev.length === lines.length) return prev;
      if (lines.length > prev.length) {
        return [
          ...prev,
          ...Array.from({ length: lines.length - prev.length }, createLineKey),
        ];
      }
      if (lines.length <= 1) return [createLineKey()];
      return prev.slice(0, lines.length);
    });
  }, [lines.length]);

  function replaceLineDecimals(i: number, ...fields: ("quantity" | "unitPrice")[]) {
    if (fields.length === 0) return;
    const lineKey = lineKeys[i] ?? String(i);
    setDecimalRevisions((previous) => {
      const next = { ...previous };
      for (const field of fields) {
        const key = `${lineKey}-${field}`;
        next[key] = (previous[key] ?? 0) + 1;
      }
      return next;
    });
  }

  function update(i: number, field: keyof PurchaseOrderLine, value: string | null) {
    const line = lines[i]!;
    if (field === "wbsNodeId" && value === line.wbsNodeId) return;
    const lineKey = lineKeys[i] ?? String(i);
    let patched: PurchaseOrderLine = { ...line, [field]: value };
    if (field === "wbsNodeId") {
      const wbs = wbsOptions.find((option) => option.id === value);
      const manualType = manualCostTypeKeys.has(lineKey);
      if (line.costAnalysisLineId) {
        patched = unlinkApu(patched, wbs, manualType);
        replaceLineDecimals(i, "quantity", "unitPrice");
      } else {
        patched.costAnalysisLineId = null;
        if (!manualType) patched.costType = suggestedCostType(wbs?.dominantCostType);
        if (line.wbsNodeId) patched.varianceJustification = null;
      }
    }
    onChange(lines.map((current, idx) => idx === i ? patched : current));
  }

  function updateCostType(i: number, value: CostCategoryOptionValue) {
    const lineKey = lineKeys[i] ?? String(i);
    // Remember that this line's cost type was set by the user; changing the
    // partida later should not stomp on it.
    setManualCostTypeKeys((prev) => {
      if (prev.has(lineKey)) return prev;
      const next = new Set(prev);
      next.add(lineKey);
      return next;
    });
    onChange(lines.map((l, idx) => (idx === i ? { ...l, costType: value } : l)));
  }

  function fromApu(line: PurchaseOrderLine, { wbs, apu }: BudgetSelection, manualType = false): PurchaseOrderLine {
    // A stale APU must never attach a product outside the current catalog.
    const linked = apu.productId && productIds.has(apu.productId) ? apu.productId : null;
    return {
      ...line,
      wbsNodeId: wbs.id,
      costAnalysisLineId: apu.id,
      costType: manualType ? line.costType : suggestedCostType(apu.category),
      description: apu.description,
      unit: apu.unit,
      productId: linked,
      quantity: apu.quantity && isPositiveQty(apu.quantity) ? apu.quantity : line.quantity,
      unitPrice: !line.unitPrice.trim() && wbs.budgetCurrency === currency ? apu.unitCost : line.unitPrice,
    };
  }

  function applyApuHint(i: number, line: PurchaseOrderLine, apuId: string | null, wbs?: WbsOption) {
    if (apuId === line.costAnalysisLineId) return;
    const manualType = manualCostTypeKeys.has(lineKeys[i] ?? String(i));
    if (!apuId) {
      const cleared = unlinkApu(line, wbs, manualType);
      replaceLineDecimals(i, "quantity", "unitPrice");
      onChange(lines.map((current, idx) => idx === i ? cleared : current));
      return;
    }
    const apu = wbs?.apuLines?.find((a) => a.id === apuId);
    if (!apu || !wbs) return;
    const replacing = Boolean(line.costAnalysisLineId || (line.productId && line.productId !== apu.productId));
    const blank = !line.description.trim() && !line.productId &&
      !line.unit && !line.unitPrice.trim() && line.quantity === DEFAULT_PURCHASE_ORDER_LINE.quantity;
    const source = replacing ? unlinkApu(line, wbs, manualType) : blank ? { ...line, quantity: "" } : line;
    const next = fromApu(source, { wbs, apu }, manualType);
    onChange(lines.map((current, idx) => idx === i ? next : current));
    if (replacing || blank || isPositiveQty(apu.quantity)) replaceLineDecimals(i, "quantity");
    if (replacing || (!line.unitPrice.trim() && wbs.budgetCurrency === currency)) replaceLineDecimals(i, "unitPrice");
    if (!quickEntry) toast.success("Insumo APU aplicado. Revisá la cantidad, la unidad y el precio.");
  }

  function consumePartidaSaldo(
    i: number, line: PurchaseOrderLine, available: string | null, copyPrice: string | null, row: Element | null,
  ) {
    if (!available || !isPositiveMoneyAmount(available)) return;
    if (!reportInvalidDecimalInputs(row?.querySelector('[data-po-decimal="discount"]') ?? null)) return;
    if (!reportInvalidDecimalInputs(row?.querySelector('[data-po-decimal="unitPrice"]') ?? null)) return;
    for (const other of itemsRef.current?.querySelectorAll<HTMLElement>("section[data-po-wbs]") ?? []) {
      if (other !== row && other.dataset.poWbs === line.wbsNodeId && !reportInvalidDecimalInputs(other)) return;
    }
    const currentPrice = line.unitPrice.trim();
    const price = currentPrice || copyPrice;
    if (!price) {
      toast.error("Ingresá un precio unitario en la moneda y unidad de la línea.");
      return;
    }
    let quantity: string | null;
    try {
      quantity = quantityForBalance(line, price, available);
    } catch {
      toast.error("Revisá el precio y el descuento de la línea.");
      return;
    }
    if (!quantity) {
      toast.error("El saldo y el precio con descuento no permiten calcular una cantidad válida.");
      return;
    }
    const next = { ...line, unitPrice: price, quantity };
    onChange(lines.map((current, idx) => idx === i ? next : current));
    replaceLineDecimals(i, "quantity", ...(currentPrice ? [] : ["unitPrice"] as const));
    toast.success("Cantidad ajustada al saldo neto de esta partida.");
  }

  function addBudgetItems(items: BudgetSelection[]) {
    if (!quickEntry || !items.length) return;
    // Only replace the initial blank placeholder. Retain in-progress manual lines and their input drafts.
    const first = lines[0];
    const initial = lines.length === 1 && first &&
      !manualCostTypeKeys.has(lineKeys[0] ?? "") &&
      (Object.keys(DEFAULT_PURCHASE_ORDER_LINE) as (keyof PurchaseOrderLine)[])
        .every((field) => first[field] === DEFAULT_PURCHASE_ORDER_LINE[field]) &&
      !first.varianceJustification && !itemsRef.current?.querySelector('[data-decimal-input][aria-invalid="true"]');
    const additions = items.map((item) =>
      fromApu({ ...DEFAULT_PURCHASE_ORDER_LINE, quantity: "" }, item),
    );
    const keys = additions.map(createLineKey);
    setLineKeys((current) => initial ? keys : [...current, ...keys]);
    onChange(initial ? additions : [...lines, ...additions]);
  }

  function addLine() {
    if (structureLocked) return;
    setLineKeys((keys) => [...keys, createLineKey()]);
    onChange([...lines, { ...DEFAULT_PURCHASE_ORDER_LINE }]);
  }

  function removeLine(i: number) {
    if (structureLocked || lines.length <= 1) return;
    setLineKeys((keys) => keys.filter((_, idx) => idx !== i));
    onChange(lines.filter((_, idx) => idx !== i));
  }

  const totals = useMemo(() => purchaseOrderPreview(lines, iibbPerceptionRate), [lines, iibbPerceptionRate]);
  const incomplete = totals.incomplete && (totals.invalidDiscountIndex !== -1 || lines.length > 1 ||
    Boolean(lines[0]?.wbsNodeId || lines[0]?.description.trim() || lines[0]?.unitPrice.trim()));

  const generalDiscount = (
    <div ref={headerDiscountRef} className="flex flex-wrap items-center gap-2">
      <Label htmlFor="po-header-discount" className="text-xs text-muted-foreground whitespace-nowrap">
        Descuento general %
      </Label>
      <DecimalInput
        precision={4}
        id="po-header-discount"
        value={headerDiscount}
        onValueChange={setHeaderDiscount}
        placeholder="0"
        className="h-11 w-20 text-sm md:h-10"
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11 md:min-h-8"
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

  return (
    <div className="space-y-3">
      {quickEntry ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <span className="sm:hidden">Ítems</span><span className="hidden sm:inline">Ítems de la orden</span>
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">{lines.length}</span>
          </h3>
          {wbsOptions.some((option) => option.apuLines?.length) && (
            <PurchaseOrderBudgetPicker wbsOptions={wbsOptions} lines={lines} currency={currency} onAdd={addBudgetItems} />
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">Líneas</p>
            {!structureLocked ? (
              <Button type="button" variant="outline" size="sm" className="min-h-11 md:min-h-8" onClick={addLine}>
                + Agregar línea
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">Ítems fijados por la adjudicación</p>
            )}
          </div>
          {generalDiscount}
          <p className="text-xs text-muted-foreground">
            Cada línea debe imputar a un ítem EDT. Para gastos generales usá la partida de
            indirectos del presupuesto.
          </p>
        </>
      )}

      <div ref={itemsRef} className="space-y-3">
        {lines.map((line, i) => {
          const lineKey = lineKeys[i] ?? String(i);
          const { amounts, invalidDiscount } = totals.rows[i]!;
          const wbs = wbsOptions.find((w) => w.id === line.wbsNodeId);
          const { currencyComparable, unitComparable, copyPrice, budgetUnitCost, budgetUnit, selectedApu, partidaRefIsGlobal } =
            lineBudgetReference(line, wbs, currency);
          const sameUnitApus = (wbs?.apuLines ?? []).filter(
            (a) => a.unit.trim().toLowerCase() === line.unit.trim().toLowerCase(),
          );
          const liveVariance = evaluateLineVarianceLenient(
            {
              unit: line.unit,
              unitPrice: line.unitPrice.trim() || "0",
              discountPct: line.discountPct?.trim() || "0",
              budgetUnitCost,
              budgetUnit,
              budgetCurrency: wbs?.budgetCurrency ?? null,
              purchaseCurrency: currency,
            },
            varianceSettings,
          );
          const justificationRequired = Boolean(
            liveVariance.requiresJustification && !line.varianceJustification?.trim(),
          );
          const varianceTone = liveVariance.variancePct
            ? variancePctTone(liveVariance.variancePct)
            : "muted";

          const product = productOptions.find((option) => option.id === line.productId);
          const productWarning = product && line.unit.trim().toLowerCase() !== product.unit.trim().toLowerCase() && (
            <p role="status" className="text-xs text-amber-800 dark:text-amber-200">
              El producto usa {budgetUnitLabel(product.unit)}. Revisá la unidad y la cantidad.
            </p>
          );
          const costLabel = COST_CATEGORY_OPTIONS.find((option) => option.value === line.costType)?.label;
          const wbsSelector = (
            <div className="min-w-0 space-y-1">
              <Label htmlFor={`po-line-${lineKey}-wbs`} className="text-xs">{quickEntry ? "Partida EDT" : "EDT (obligatorio)"}</Label>
              <SearchableCombobox id={`po-line-${lineKey}-wbs`}
                popoverWidth="wide"
                className={LINE_FIELD_CLASS}
                options={wbsComboboxOptions}
                value={line.wbsNodeId ?? ""}
                onValueChange={(v) => update(i, "wbsNodeId", v || null)}
                placeholder={quickEntry ? "Elegir partida…" : "Elegir EDT…"}
                searchPlaceholder="Buscar partida…"
              />
            </div>
          );
          const saldo = currencyComparable && !wbs?.budgetWarning ? wbs?.availableSaldo : null;
          const available = saldo != null ? totals.availableForRow(i, saldo) : null;
          const projected = saldo != null ? totals.projectedBalance(i, saldo) : null;
          const balance = saldo != null && (
            available == null ? (
              <span className="text-xs text-muted-foreground">Completá las demás líneas de esta partida para calcular el saldo.</span>
            ) : (
              <button
                type="button"
                disabled={!isPositiveMoneyAmount(available) || invalidDiscount || (!line.unitPrice.trim() && !copyPrice)}
                onClick={(event) => consumePartidaSaldo(i, line, available, copyPrice, event.currentTarget.closest("section"))}
                title="Ajustar la cantidad para consumir este saldo"
                className={`max-w-full break-words text-left text-xs enabled:underline decoration-dotted underline-offset-2 enabled:hover:opacity-80 ${
                  available.startsWith("-") ? "text-destructive" : "text-muted-foreground"
                }`}
              >
                Saldo para esta línea {currency} {formatDecimalArFromString(available)}
              </button>
            )
          );
          const alerts = (
            <>
              {projected ? (
                <p role="status" className={projected.exceeds ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                  Saldo proyectado {currency} {formatDecimalArFromString(projected.amount)}
                  {projected.exceeds ? " · El costo proyectado supera el presupuesto de la partida. Podés continuar." : ""}
                </p>
              ) : saldo != null && !amounts && wbs?.wouldExceedBudget ? (
                <p role="status" className="text-xs text-destructive">Esta partida ya superó su presupuesto. Podés continuar.</p>
              ) : null}
              {wbs?.budgetWarning ? <p className="text-xs text-amber-900 dark:text-amber-100" role="status">{wbs.budgetWarning}</p> : null}
              {wbs && !currencyComparable ? <p className="text-xs text-amber-900 dark:text-amber-100">Referencia en {wbs.budgetCurrency ?? "moneda no identificada"}. Ingresá el precio en {currency}. No se convierte automáticamente.</p> : null}
            </>
          );
          const costSelector = (
            <div className="space-y-1">
              <Label htmlFor={`po-line-${lineKey}-cost-type`} className="text-xs">
                Tipo de costo
              </Label>
              <Select
                value={line.costType ?? "MATERIAL"}
                onValueChange={(v) => updateCostType(i, v as CostCategoryOptionValue)}
              >
                <SelectTrigger id={`po-line-${lineKey}-cost-type`} className={LINE_FIELD_CLASS}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {COST_CATEGORY_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!quickEntry && (
                <p className="text-[10px] text-muted-foreground leading-snug">
                  {wbs && wbs.dominantCostType == null && line.wbsNodeId
                    ? "Esta partida tiene varios tipos en su APU; elegí el correcto."
                    : "Sugerido desde APU."}
                </p>
              )}
            </div>
          );
          const apuSelector = (
            <div className="min-w-0 space-y-1">
              <Label htmlFor={`po-line-${lineKey}-apu`} className="text-xs">Insumo APU</Label>
              <SearchableCombobox id={`po-line-${lineKey}-apu`}
                popoverWidth="wide"
                className={LINE_FIELD_CLASS}
                options={withNoneOption(
                  toSearchableOptions(
                    (wbs?.apuLines ?? []).map((a) => ({
                      id: a.id,
                      label:
                        a.shortfallQty != null || a.quantity != null
                          ? `${a.description} (faltante ${formatQtyDisplay(a.shortfallQty ?? a.quantity)} ${budgetUnitLabel(a.unit)})`
                          : `${a.description} (${budgetUnitLabel(a.unit)})`,
                    })),
                  ),
                  { label: "Sin insumo APU" },
                )}
                value={line.costAnalysisLineId ?? SEARCHABLE_NONE}
                onValueChange={(v) =>
                  applyApuHint(i, line, !v || v === SEARCHABLE_NONE ? null : v, wbs)
                }
                placeholder="Opcional…"
                searchPlaceholder="Buscar insumo…"
                disabled={!line.costAnalysisLineId && !wbs?.apuLines?.length}
              />
            </div>
          );
          const apuChangeHint = line.costAnalysisLineId && (
            <p className="mt-2 text-xs text-muted-foreground">
              Al cambiar de partida o de insumo, o al quitarlo, se limpian los datos y la justificación del insumo anterior.
            </p>
          );
          const shortfall = selectedApu?.shortfallQty ?? selectedApu?.quantity;
          const apuInfo = selectedApu ? (
            <p className="text-xs text-muted-foreground">
              {selectedApu.needQty != null && `Necesidad ${formatQtyDisplay(selectedApu.needQty)} · `}
              {selectedApu.orderedQty != null && `Pedido ${formatQtyDisplay(selectedApu.orderedQty)} · `}
              {shortfall == null ? "Cantidad a definir" : `Faltante ${formatQtyDisplay(shortfall)} ${budgetUnitLabel(selectedApu.unit)}`}
              {!quickEntry && selectedApu.unitCost ? ` · ${formatDecimalArFromString(selectedApu.unitCost)}/u` : ""}
            </p>
          ) : null;
          const productSelector = productOptions.length > 0 && (
            <div className="min-w-0 space-y-1">
              <Label htmlFor={`po-line-${lineKey}-product`} className="text-xs">Producto</Label>
              <SearchableCombobox id={`po-line-${lineKey}-product`}
                popoverWidth="wide"
                className={LINE_FIELD_CLASS}
                options={productComboboxOptions}
                value={line.productId ?? SEARCHABLE_NONE}
                onValueChange={(v) => {
                  const selected = productOptions.find((pr) => pr.id === v);
                  const next = {
                    ...line,
                    productId: selected?.id ?? null,
                  };
                  if (selected && !line.unit) next.unit = selected.unit;
                  if (quickEntry && selected && (!line.description.trim() || (!line.costAnalysisLineId && line.description === product?.name))) {
                    next.description = selected.name;
                  }
                  onChange(lines.map((l, idx) => (idx === i ? next : l)));
                }}
                placeholder="Sin producto"
                searchPlaceholder="Buscar producto…"
              />
            </div>
          );
          const descriptionField = (
            <div className="min-w-0 space-y-1">
              <Label htmlFor={`po-line-${lineKey}-description`} className="text-xs">Descripción</Label>
              <Input id={`po-line-${lineKey}-description`}
                required
                value={line.description}
                onChange={(e) => update(i, "description", e.target.value)}
                placeholder="Descripción del ítem"
                className={LINE_FIELD_CLASS}
              />
            </div>
          );
          const quantityFields = (
            <>
              <div className="space-y-1 min-w-0">
                <Label htmlFor={`po-line-${lineKey}-unit`} className="text-xs">Unidad</Label>
                <UnitSelect id={`po-line-${lineKey}-unit`}
                  value={line.unit}
                  suggestedUnit={product?.unit}
                  onChange={(v) => update(i, "unit", v)}
                  compact={quickEntry}
                  placeholder={quickEntry ? "Elegir" : "un"}
                  className={`${LINE_FIELD_CLASS} w-full ${quickEntry ? "gap-0 px-1.5 sm:px-2" : ""}`}
                />
              </div>
              <div className="space-y-1 min-w-0">
                <Label htmlFor={`po-line-${lineKey}-quantity`} className="text-xs">Cantidad</Label>
                <DecimalInput id={`po-line-${lineKey}-quantity`}
                  key={decimalRevisions[`${lineKey}-quantity`] ?? 0}
                  precision={4}
                  required
                  value={line.quantity}
                  onValueChange={(v) => update(i, "quantity", v)}
                  placeholder={quickEntry && selectedApu ? "—" : "1,00"}
                  className={LINE_FIELD_CLASS}
                />
              </div>
              <div className="space-y-1 min-w-0" data-po-decimal="unitPrice">
                <Label htmlFor={`po-line-${lineKey}-unit-price`} className="text-xs">Precio unitario</Label>
                <DecimalInput id={`po-line-${lineKey}-unit-price`}
                  key={decimalRevisions[`${lineKey}-unitPrice`] ?? 0}
                  precision={4}
                  required
                  value={line.unitPrice}
                  onValueChange={(v) => update(i, "unitPrice", v)}
                  placeholder="0,00"
                  className={LINE_FIELD_CLASS}
                />
              </div>
            </>
          );
          const reference = budgetUnitCost != null && (
            <button
              type="button"
              disabled={!copyPrice}
              onClick={() => {
                if (!copyPrice) return;
                update(i, "unitPrice", copyPrice);
                replaceLineDecimals(i, "unitPrice");
                toast.success("Precio unitario completado con la referencia de la línea.");
              }}
              title={copyPrice ? "Usar este costo como precio unitario" : "La referencia requiere la misma moneda y unidad"}
              className="max-w-full break-words text-left enabled:underline decoration-dotted underline-offset-2 enabled:hover:text-foreground"
            >
              {quickEntry && "Ref. "}{wbs?.budgetCurrency ?? "Moneda no disponible"} {formatDecimalArFromString(budgetUnitCost)}
              {budgetUnit ? ` / ${budgetUnitLabel(budgetUnit) || budgetUnit}` : ""}
              {!unitComparable && line.unit && " (unidad distinta)"}
            </button>
          );
          const globalHint = partidaRefIsGlobal && (
            <p className="text-xs text-muted-foreground leading-snug">
              La partida global no tiene un precio unitario.
              {sameUnitApus.length > 0
                ? ` Insumo APU en ${budgetUnitLabel(line.unit) || line.unit} · ${sameUnitApus
                    .map((a) => `${a.description} (${formatDecimalArFromString(a.unitCost)})`)
                    .join(", ")}.`
                : " Elegí un insumo APU para tomar su referencial."}
            </p>
          );
          const variance = (
            <span>
              Desvío{" "}
              {liveVariance.variancePct ? (
                <span
                  className={
                    varianceTone === "success"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : varianceTone === "danger"
                        ? "text-destructive"
                        : undefined
                  }
                >
                  {formatRatePctWithSymbol(liveVariance.variancePct)}
                </span>
              ) : !currencyComparable ? (
                "moneda no comparable"
              ) : partidaRefIsGlobal ? (
                "no aplica (partida global)"
              ) : liveVariance.varianceTier === "UNIT_MISMATCH" ? (
                "unidad distinta"
              ) : liveVariance.varianceTier === "NO_BUDGET_BASELINE" ? (
                "sin referencial"
              ) : (
                "—"
              )}
            </span>
          );
          const taxFields = (
            <>
              <div className="space-y-1 min-w-0" data-po-decimal="discount">
                <Label htmlFor={`po-line-${lineKey}-discount`} className="text-xs">Desc. %</Label>
                <DecimalInput key={discountRevision} id={`po-line-${lineKey}-discount`}
                  precision={4}
                  aria-invalid={invalidDiscount || undefined}
                  aria-describedby={invalidDiscount ? `po-line-${lineKey}-discount-error` : undefined}
                  value={line.discountPct ?? "0"}
                  onValueChange={(v) => update(i, "discountPct", v)}
                  placeholder="0"
                  className={invalidDiscount ? `${LINE_FIELD_CLASS} border-destructive` : LINE_FIELD_CLASS}
                />
                {invalidDiscount && (
                  <p id={`po-line-${lineKey}-discount-error`} role="alert" className="text-xs text-destructive">
                    Línea {i + 1} · Ingresá un descuento entre 0 y 100 %.
                  </p>
                )}
              </div>
              <div className="space-y-1 min-w-0">
                <Label htmlFor={`po-line-${lineKey}-tax`} className="text-xs">IVA %</Label>
                <Select
                  value={normalizeIvaRatePreset(line.taxRate) ?? undefined}
                  onValueChange={(v) => update(i, "taxRate", v)}
                >
                  <SelectTrigger id={`po-line-${lineKey}-tax`} className={LINE_FIELD_CLASS}>
                    <SelectValue placeholder={line.taxRate || "21"} />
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
            </>
          );
          const justification = showVarianceJustification && (
            <div className="space-y-1">
              <Label htmlFor={`po-line-${lineKey}-justification`} className="text-xs">
                Justificación desvío
                {justificationRequired ? " (obligatoria)" : ""}
              </Label>
              <Input id={`po-line-${lineKey}-justification`}
                value={line.varianceJustification ?? ""}
                onChange={(e) => update(i, "varianceJustification", e.target.value)}
                placeholder={
                  justificationRequired
                    ? "Explicá el motivo de la compra para esta línea…"
                    : "Si el precio supera el referencial…"
                }
                aria-invalid={justificationRequired || undefined}
                className={
                  justificationRequired
                    ? `${LINE_FIELD_CLASS} border-destructive`
                    : LINE_FIELD_CLASS
                }
              />
              {justificationRequired && liveVariance ? (
                <p className="text-xs text-destructive leading-snug">
                  Esta línea pide nota ({varianceJustificationReasonEs(liveVariance.varianceTier)})
                  antes de enviar a aprobación.
                </p>
              ) : liveVariance?.varianceTier === "NONE" && partidaRefIsGlobal ? (
                <p className="text-xs text-muted-foreground leading-snug">
                  Sin referencial unitario no hay desvío que justificar. El saldo de la partida sigue
                  siendo un aviso al enviar.
                </p>
              ) : null}
            </div>
          );
          if (!quickEntry) {
            return (
              <section
                data-po-wbs={line.wbsNodeId}
                key={lineKey}
                aria-label={`Línea ${i + 1}`}
                className="form-section min-w-0 space-y-4 p-3 sm:p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-medium text-muted-foreground">Línea {i + 1}</p>
                  {lines.length > 1 && !structureLocked && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeLine(i)}
                      className="h-11 w-11 shrink-0 text-muted-foreground hover:text-destructive md:h-10 md:w-10"
                      aria-label={`Eliminar línea ${i + 1}`}
                    >
                      ✕
                    </Button>
                  )}
                </div>

                {/* Row 1: EDT + Insumo APU */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 [&>div]:min-w-0">
                  <div className="space-y-1 sm:col-span-2">
                    {wbsSelector}
                    {balance}
                    {alerts}
                  </div>
                  {costSelector}
                  <div className="space-y-1">
                    {apuSelector}
                    {apuInfo}
                    {apuChangeHint}
                  </div>
                </div>
                {productSelector}
                {productWarning}
                {descriptionField}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {quantityFields}
                  <div className="min-w-0 space-y-1">
                    <Label className="text-xs">Ref. presupuesto</Label>
                    <div className="flex min-h-11 items-center text-sm tabular-nums text-muted-foreground md:min-h-9">
                      {reference || "—"}
                    </div>
                    {globalHint}
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  PU ({currency}) {line.unitPrice.trim() ? formatUnitPriceFromString(line.unitPrice) : "—"}
                  {" · "}
                  Ref ({wbs?.budgetCurrency ?? "moneda no disponible"}) {budgetUnitCost ? formatUnitPriceFromString(budgetUnitCost) : "—"}
                  {" · "}
                  {variance}
                </p>
                <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3">
                  {taxFields}
                  <div className="col-span-2 min-w-0 space-y-1 rounded-md bg-background/60 px-3 sm:col-span-1">
                    <p className="text-xs text-muted-foreground">Total</p>
                    <p className="flex min-h-11 items-center break-all text-sm font-semibold tabular-nums md:min-h-10">
                      {amounts ? formatDecimalArFromString(amounts.lineTotal) : "—"}
                    </p>
                  </div>
                </div>
                {justification}
              </section>
            );
          }

          const showApu = Boolean(line.costAnalysisLineId || wbs?.apuLines?.length);
          const selectors = (
            <div className={`grid min-w-0 flex-1 gap-3 ${showApu && productSelector
              ? "sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1fr)]"
              : showApu || productSelector ? "sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]" : ""}`}>
              {wbsSelector}
              {showApu && apuSelector}
              {productSelector}
            </div>
          );
          const mixedCost = wbs && !wbs.dominantCostType && !selectedApu && !manualCostTypeKeys.has(lineKey);
          const showReason = liveVariance.requiresJustification;
          return (
            <section
              data-po-wbs={line.wbsNodeId}
              key={lineKey}
              aria-label={`Línea ${i + 1}`}
              className="min-w-0 space-y-2 rounded-xl border bg-muted/20 px-3 pb-1 pt-2 sm:px-4"
            >
              <div className={`flex gap-2 ${selectedApu ? "items-start" : "items-end"}`}>
                {selectedApu && wbs ? (
                  <details className="group min-w-0 flex-1">
                    <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 text-xs [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0 break-words">
                        <span className="font-medium">{wbs.code} · {wbs.name}</span>
                        <span className="text-muted-foreground"> · {wbs.budgetName}{product ? ` · ${product.sku}` : ""}</span>
                        {selectedApu.description !== line.description && (
                          <span className="mt-0.5 block text-muted-foreground">Insumo APU · {selectedApu.description}</span>
                        )}
                        {product && product.name !== selectedApu.description && (
                          <span className="mt-0.5 block text-muted-foreground">Producto · {product.name}</span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-1 font-medium text-sky-800 dark:text-sky-300">
                        <span className="group-open:hidden">Cambiar</span>
                        <span className="hidden group-open:inline">Listo</span>
                        <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />
                      </span>
                    </summary>
                    {selectors}
                    {apuChangeHint}
                  </details>
                ) : selectors}
                {lines.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => removeLine(i)}
                    className="size-11 shrink-0 text-muted-foreground hover:text-destructive md:size-10"
                    aria-label={`Eliminar línea ${i + 1}`}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.35fr)] gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_8rem] sm:gap-3">
                <div className="col-span-3 min-w-0 sm:col-span-1">{descriptionField}</div>
                {quantityFields}
              </div>
              {productWarning}
              {wbs && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 tabular-nums">
                    {reference}
                    {balance}
                    {line.unitPrice.trim() && !invalidDiscount && variance}
                  </div>
                  {apuInfo}
                  {globalHint}
                  {alerts}
                  {mixedCost && <p>La partida combina tipos de costo. Revisá el tipo elegido para esta línea.</p>}
                </div>
              )}
              <div className="flex flex-wrap items-start justify-between gap-x-3 border-t pt-1">
                <details className="group min-w-0 basis-full open:basis-full sm:flex-1" open={invalidDiscount || openPricing.has(lineKey)}>
                  <summary
                    className="flex min-h-10 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 py-1 text-xs font-medium text-primary [&::-webkit-details-marker]:hidden"
                    onClick={(event) => {
                      guardDecimalDraft(event);
                      if (event.defaultPrevented) return;
                      event.preventDefault();
                      if (invalidDiscount) return;
                      setOpenPricing((previous) => {
                        const next = new Set(previous);
                        if (next.has(lineKey)) next.delete(lineKey);
                        else next.add(lineKey);
                        return next;
                      });
                    }}
                  >
                    <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
                    <span>{costLabel}</span>
                    <span className="text-muted-foreground">·</span>
                    <span>IVA {formatRatePctWithSymbol(line.taxRate)}</span>
                    <span className="text-muted-foreground">·</span>
                    <span>{invalidDiscount ? "Revisar descuento" : `Dto. ${formatRatePctWithSymbol(line.discountPct || "0")}`}</span>
                    {!showReason && line.varianceJustification?.trim() && <span>· Con justificación</span>}
                  </summary>
                  <div className="mb-3 grid grid-cols-2 items-end gap-3 sm:grid-cols-3 [&>div:first-child]:col-span-2 sm:[&>div:first-child]:col-span-1">
                    {costSelector}
                    {taxFields}
                  </div>
                  {!showReason && justification}
                </details>
                <div className="ml-auto flex min-h-9 items-center gap-2 text-sm tabular-nums sm:min-h-10">
                  <span className="text-xs text-muted-foreground">Con IVA</span>
                  <strong className="break-all font-semibold">{amounts ? `${currency} ${formatDecimalArFromString(amounts.lineTotal)}` : "—"}</strong>
                </div>
              </div>
              {showReason && justification}
            </section>
          );
        })}
      </div>

      {quickEntry ? (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <Button type="button" variant="outline" size="sm" className="min-h-11 gap-2 md:min-h-9" onClick={addLine}>
            <Plus className="size-4" aria-hidden />
            Agregar línea
          </Button>
          <details className="group min-w-0">
            <summary
              className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground md:min-h-9 [&::-webkit-details-marker]:hidden"
              onClick={guardDecimalDraft}
            >
              Descuento general
              <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />
            </summary>
            {generalDiscount}
          </details>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Totales en {currency}. Las referencias de otra moneda no se convierten ni se comparan.</p>
      )}
      <DocumentTaxTotalsFooter
        compactCurrency={quickEntry ? currency : undefined}
        incomplete={incomplete}
        subtotal={totals.subtotal}
        taxAmount={totals.tax}
        iibbPerceptionRate={iibbPerceptionRate}
        onIibbPerceptionRateChange={onIibbPerceptionRateChange}
      />
    </div>
  );
}
