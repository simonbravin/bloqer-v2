"use client";

import type { StoredDocumentLineMoney } from "@bloqer/utils";
import type { CreatePurchaseOrderFromQuoteLinesInput } from "@bloqer/validators";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { addDecimal, compareDecimal, resolveDocumentLineAmounts, AMERICAS_CURRENCY_OPTIONS } from "@bloqer/utils";
import {
  DEFAULT_IIBB_PERCEPTION_RATE_PCT,
  IVA_RATE_LABEL_ES,
  IVA_RATE_PRESETS,
  QUOTE_LINE_OFFER_KINDS,
  QUOTE_LINE_OFFER_LABELS,
  type QuoteLineOfferKind,
} from "@bloqer/domain";
import { Button } from "@/components/ui/button";
import { PROCUREMENT_FORM_ACTIONS_CLASS, PROCUREMENT_FORM_FIELDS_CLASS } from "../lib/procurement-form-layout";
import { Input } from "@/components/ui/input";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Label } from "@/components/ui/label";
import { CurrencySelect } from "@/components/ui/currency-select";
import { ManualFxField } from "@/features/finance/components/manual-fx-field";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmAlertDialog } from "@/components/ui/reason-alert-dialog";
import type { SupplierOption } from "./purchase-order-form";
import { CONTACT_PICKER_SEARCH_PLACEHOLDER, toSearchableOptions } from "@/lib/searchable-options";
import { formatMoneyAmount, formatQtyFromString } from "@/lib/format-money";
import { PricesIncludeTaxCheckbox } from "@/features/finance/components/invoice-letter-fields";
import { initialQuoteLineMoney, quoteGlobalTaxRate } from "../lib/quote-line-edit-values";
import { DocumentTaxTotalsFooter, IibbPerceptionFields } from "@/features/finance/components/iibb-perception-fields";
import {
  createProcurementQuoteAction,
  deleteProcurementQuoteAction,
  selectQuoteAndCreatePoAction,
  updateProcurementQuoteAction,
} from "@/app/(app)/proyectos/[id]/solicitudes-compra/actions";
import { useProcurementAction } from "../lib/use-procurement-action";
import { PoLineBudgetRef } from "./po-line-budget-ref";
import { QuoteDocumentAssistant } from "./quote-document-assistant";
import type { QuoteDocumentPrefill } from "../lib/quote-document-mapping";

/** Default alícuota IVA for new quote forms (matches IVA_RATE_PRESETS). */
const DEFAULT_QUOTE_TAX_RATE = "21";

type PrLine = {
  id: string;
  description: string;
  unit: string;
  quantity: string;
  budgetUnitCostSnapshot?: string | null;
  budgetCurrency: string | null;
};

type LineMoney = { unitPrice: string; discountPct: string; taxRate: string };

type QuoteLineInitial = {
  offerKind: QuoteLineOfferKind | null;
  originalMoney?: StoredDocumentLineMoney;
  purchaseRequestLineId: string;
  unitPrice: string;
  taxRate: string;
  discountPct: string;
};

export type ProcurementQuoteEditValues = {
  quoteId: string;
  currency: string;
  fxRate?: string;
  supplierName: string;
  validUntil: string | null;
  leadTimeDays: number | null;
  iibbPerceptionRate?: string;
  lines: QuoteLineInitial[];
};

interface ProcurementQuoteFormProps {
  projectId: string;
  purchaseRequestId: string;
  suppliers: SupplierOption[];
  lines: PrLine[];
  mode?: "create" | "edit";
  editValues?: ProcurementQuoteEditValues;
  onCancelEdit?: () => void;
  onPendingChange?: (pending: boolean) => void;
}

/** DecimalInput may emit "" while clearing; treat as zero for calc/payload. */
function decimalOrZero(raw: string | null | undefined): string {
  const t = (raw ?? "").trim();
  return t === "" ? "0" : t;
}

function linePreview(
  qty: string,
  unitPrice: string,
  taxRate: string,
  discountPct: string,
  pricesIncludeTax: boolean,
  previous?: StoredDocumentLineMoney,
) {
  try {
    if (
      compareDecimal(decimalOrZero(discountPct), "0") < 0 ||
      compareDecimal(decimalOrZero(discountPct), "100") > 0 ||
      compareDecimal(decimalOrZero(taxRate), "0") < 0 ||
      compareDecimal(decimalOrZero(unitPrice), "0") < 0
    )
      return null;
    return resolveDocumentLineAmounts({
      quantity: qty,
      unitPrice: decimalOrZero(unitPrice),
      taxRatePercent: decimalOrZero(taxRate),
      discountPct: decimalOrZero(discountPct),
      pricesIncludeTax,
      previous,
    });
  } catch {
    return null;
  }
}

export function ProcurementQuoteForm({
  projectId,
  purchaseRequestId,
  suppliers,
  lines,
  mode = "create",
  editValues,
  onCancelEdit,
  onPendingChange,
}: ProcurementQuoteFormProps) {
  const router = useRouter();
  const { pending, run: startTransition, isRunning } = useProcurementAction(onPendingChange);
  const [error, setError] = useState<string | null>(null);
  const isEdit = mode === "edit" && editValues != null;
  const [currency, setCurrency] = useState(isEdit ? editValues.currency : "ARS");
  const [fxRate, setFxRate] = useState(editValues?.fxRate ?? "");
  const fxRateRef = useRef(fxRate);
  fxRateRef.current = fxRate;

  const lineInitialByPrId = useMemo(() => {
    const map = new Map<string, QuoteLineInitial>();
    for (const l of editValues?.lines ?? []) {
      map.set(l.purchaseRequestLineId, l);
    }
    return map;
  }, [editValues?.lines]);

  const defaultTaxRate = isEdit ? quoteGlobalTaxRate(editValues.lines) : DEFAULT_QUOTE_TAX_RATE;

  const [supplierId, setSupplierId] = useState("");
  const [pricesIncludeTax, setPricesIncludeTax] = useState(false);
  const [taxRate, setTaxRate] = useState<string>(defaultTaxRate);
  const [iibbPerceptionRate, setIibbPerceptionRate] = useState(
    editValues?.iibbPerceptionRate?.trim() ? editValues.iibbPerceptionRate : DEFAULT_IIBB_PERCEPTION_RATE_PCT,
  );
  /** Remount create form after success so uncontrolled date/plazo + DecimalInput drafts reset. */
  const [createEpoch, setCreateEpoch] = useState(0);
  const [assisted, setAssisted] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const reviewedRef = useRef(false);
  const [assistedDates, setAssistedDates] = useState<{ validUntil: string; leadTimeDays: string } | null>(null);
  const [assistedSummary, setAssistedSummary] = useState("");
  function invalidateReview() {
    reviewedRef.current = false;
    setReviewed(false);
  }
  const [lineMoney, setLineMoney] = useState<Record<string, LineMoney>>(() =>
    Object.fromEntries(
      lines.map((l) => {
        const initial = lineInitialByPrId.get(l.id);
        return [l.id, initialQuoteLineMoney(initial, defaultTaxRate || DEFAULT_QUOTE_TAX_RATE)];
      }),
    ),
  );
  const [offerKinds, setOfferKinds] = useState<Record<string, QuoteLineOfferKind | null>>(() =>
    Object.fromEntries(
      lines.map((line) => [line.id, isEdit ? (lineInitialByPrId.get(line.id)?.offerKind ?? null) : "QUOTED"]),
    ),
  );
  const ratesBeforeOmission = useRef<Record<string, string>>({});
  const offerKindsRef = useRef(offerKinds);
  offerKindsRef.current = offerKinds;

  // Submit reads refs so DecimalInput flushSync-on-submit is visible (avoids stale closure).
  const supplierIdRef = useRef(supplierId);
  const pricesIncludeTaxRef = useRef(pricesIncludeTax);
  const taxRateRef = useRef(taxRate);
  const iibbPerceptionRateRef = useRef(iibbPerceptionRate);
  const lineMoneyRef = useRef(lineMoney);
  supplierIdRef.current = supplierId;
  pricesIncludeTaxRef.current = pricesIncludeTax;
  taxRateRef.current = taxRate;
  iibbPerceptionRateRef.current = iibbPerceptionRate;
  lineMoneyRef.current = lineMoney;

  function blankLineMoney(rate: string): Record<string, LineMoney> {
    return Object.fromEntries(lines.map((l) => [l.id, { unitPrice: "0", discountPct: "0", taxRate: rate }]));
  }

  function resetCreateForm() {
    ratesBeforeOmission.current = {};
    setAssisted(false);
    invalidateReview();
    setAssistedDates(null);
    setAssistedSummary("");
    setCurrency("ARS");
    setFxRate("");
    fxRateRef.current = "";
    const rate = DEFAULT_QUOTE_TAX_RATE;
    const nextMoney = blankLineMoney(rate);
    setSupplierId("");
    supplierIdRef.current = "";
    setPricesIncludeTax(false);
    pricesIncludeTaxRef.current = false;
    setTaxRate(rate);
    taxRateRef.current = rate;
    setIibbPerceptionRate(DEFAULT_IIBB_PERCEPTION_RATE_PCT);
    iibbPerceptionRateRef.current = DEFAULT_IIBB_PERCEPTION_RATE_PCT;
    setLineMoney(nextMoney);
    lineMoneyRef.current = nextMoney;
    const nextKinds = Object.fromEntries(lines.map((line) => [line.id, "QUOTED" as const]));
    setOfferKinds(nextKinds);
    offerKindsRef.current = nextKinds;
    setError(null);
    setCreateEpoch((n) => n + 1);
  }

  function applyGlobalTaxRate(next: string) {
    invalidateReview();
    setTaxRate(next);
    taxRateRef.current = next;
    setLineMoney((prev) => {
      const updated = Object.fromEntries(
        Object.entries(prev).map(([id, row]) => {
          if (offerKindsRef.current[id] === "NOT_QUOTED") {
            ratesBeforeOmission.current[id] = next;
            return [id, row];
          }
          return [id, { ...row, taxRate: next }];
        }),
      );
      lineMoneyRef.current = updated;
      return updated;
    });
  }

  function hasPositiveUnitPrice(moneyMap: Record<string, LineMoney>): boolean {
    return lines.some((line) => {
      const raw = decimalOrZero(moneyMap[line.id]?.unitPrice);
      try {
        return compareDecimal(raw, "0") > 0;
      } catch {
        return false;
      }
    });
  }

  function applyDocument(value: QuoteDocumentPrefill) {
    if (isEdit || isRunning()) return;
    ratesBeforeOmission.current = {};
    const p = value.preview;
    const nextMoney = Object.fromEntries(
      lines.map((line) => {
        const source = value.lines[line.id];
        return [
          line.id,
          {
            unitPrice: source?.offerKind === "NOT_QUOTED" ? "0" : (source?.unitPrice ?? ""),
            discountPct: source?.offerKind === "NOT_QUOTED" ? "0" : (source?.discountPct ?? ""),
            taxRate: source?.offerKind === "NOT_QUOTED" ? "0" : (source?.taxRate ?? ""),
          },
        ];
      }),
    );
    const nextKinds = Object.fromEntries(lines.map((line) => [line.id, value.lines[line.id]?.offerKind ?? null]));
    setSupplierId("");
    supplierIdRef.current = "";
    setCurrency(AMERICAS_CURRENCY_OPTIONS.some((c) => c.code === p.currency) ? p.currency! : "");
    setFxRate("");
    fxRateRef.current = "";
    setLineMoney(nextMoney);
    lineMoneyRef.current = nextMoney;
    setOfferKinds(nextKinds);
    offerKindsRef.current = nextKinds;
    setTaxRate("");
    taxRateRef.current = "";
    setPricesIncludeTax(p.pricesIncludeTax ?? false);
    pricesIncludeTaxRef.current = p.pricesIncludeTax ?? false;
    setIibbPerceptionRate(p.iibbPerceptionRate ?? "");
    iibbPerceptionRateRef.current = p.iibbPerceptionRate ?? "";
    setAssistedDates({
      validUntil: p.validUntil ?? "",
      leadTimeDays: p.leadTimeDays == null ? "" : String(p.leadTimeDays),
    });
    setAssistedSummary(
      `Proveedor leído: ${p.supplierName ?? "Sin identificar"}. Total leído: ${p.total ?? "Sin identificar"} ${p.currency ?? ""}. ${p.pricesIncludeTax === null ? "No se identificó si incluye IVA: confirmá el modo de precios." : "Confirmá el modo de precios y los impuestos."}`,
    );
    setAssisted(true);
    invalidateReview();
    setError(null);
    setCreateEpoch((n) => n + 1);
  }

  const quoteTotals = useMemo(() => {
    let subtotal = "0";
    let tax = "0";
    let incomplete = !currency || (assisted && !iibbPerceptionRate.trim());
    for (const line of lines) {
      const money = lineMoney[line.id];
      const preview = linePreview(
        line.quantity,
        money?.unitPrice ?? "0",
        money?.taxRate ?? taxRate,
        money?.discountPct ?? "0",
        pricesIncludeTax,
        lineInitialByPrId.get(line.id)?.originalMoney,
      );
      const kind = offerKinds[line.id];
      if (
        !preview ||
        (kind !== "NOT_QUOTED" && !money?.taxRate.trim()) ||
        (kind === "QUOTED" && compareDecimal(preview.lineTotal, "0") <= 0) ||
        (kind === "BONIFIED" && compareDecimal(preview.lineTotal, "0") !== 0) ||
        (assisted &&
          (!kind ||
            (kind !== "NOT_QUOTED" &&
              (!money?.unitPrice.trim() || !money.taxRate.trim() || !money.discountPct.trim()))))
      ) {
        incomplete = true;
        continue;
      }
      subtotal = addDecimal(subtotal, preview.lineSubtotal);
      tax = addDecimal(tax, preview.lineTax);
    }
    return { subtotal, tax, incomplete };
  }, [
    assisted,
    currency,
    offerKinds,
    lineMoney,
    lines,
    pricesIncludeTax,
    taxRate,
    iibbPerceptionRate,
    lineInitialByPrId,
  ]);

  function changeMoney(id: string, field: keyof LineMoney, value: string) {
    invalidateReview();
    const next = { ...lineMoneyRef.current, [id]: { ...lineMoneyRef.current[id]!, [field]: value } };
    lineMoneyRef.current = next;
    setLineMoney(next);
    if (field === "taxRate") {
      const rate = quoteGlobalTaxRate(
        lines.filter((line) => offerKindsRef.current[line.id] !== "NOT_QUOTED").map((line) => next[line.id]!),
      );
      taxRateRef.current = rate;
      setTaxRate(rate);
    }
  }

  function buildPayload(
    leadTimeDays: number | null,
    validUntil: string | null,
    moneyMap: Record<string, LineMoney>,
    opts: {
      supplierContactId: string;
      taxRate: string;
      iibbPerceptionRate: string;
      pricesIncludeTax: boolean;
    },
  ) {
    return {
      purchaseRequestId,
      supplierContactId: opts.supplierContactId,
      currency,
      fxRate: currency === "ARS" ? undefined : fxRateRef.current,
      validUntil,
      leadTimeDays,
      pricesIncludeTax: opts.pricesIncludeTax,
      iibbPerceptionRate: decimalOrZero(opts.iibbPerceptionRate),
      lines: lines.map((line, i) => {
        const money = moneyMap[line.id];
        return {
          purchaseRequestLineId: line.id,
          offerKind: offerKindsRef.current[line.id],
          unitPrice: decimalOrZero(money?.unitPrice),
          taxRate: money?.taxRate ?? opts.taxRate,
          discountPct: decimalOrZero(money?.discountPct),
          sortOrder: i,
        };
      }),
    };
  }

  return (
    <form
      key={isEdit ? editValues!.quoteId : `create-${createEpoch}`}
      className={`w-full min-w-0 space-y-4 rounded-xl border bg-card p-3 sm:p-4 ${PROCUREMENT_FORM_FIELDS_CLASS}`}
      onChangeCapture={(event) => {
        if (event.target.getAttribute("name") !== "quoteDocumentReviewed") invalidateReview();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (isRunning()) return;
        const fd = new FormData(event.currentTarget);
        startTransition(async () => {
          setError(null);
          const currentSupplierId = supplierIdRef.current;
          const currentLineMoney = lineMoneyRef.current;
          const currentTaxRate = taxRateRef.current;
          const currentIibb = iibbPerceptionRateRef.current;
          const currentPricesIncludeTax = pricesIncludeTaxRef.current;

          if (
            assisted &&
            (!reviewedRef.current ||
              !currency ||
              !currentIibb.trim() ||
              lines.some(
                (line) =>
                  !offerKindsRef.current[line.id] ||
                  (offerKindsRef.current[line.id] !== "NOT_QUOTED" &&
                    [
                      currentLineMoney[line.id]?.unitPrice,
                      currentLineMoney[line.id]?.taxRate,
                      currentLineMoney[line.id]?.discountPct,
                    ].some((value) => !value?.trim())),
              ))
          ) {
            setError(
              "Completá moneda, impuestos, importes y clasificación de cada ítem; revisá el total y confirmá la revisión antes de registrar.",
            );
            return;
          }

          if (!isEdit && !currentSupplierId) {
            setError("Seleccioná un proveedor");
            return;
          }
          if (quoteTotals.incomplete) {
            setError(
              "Revisá los ítems. Cada precio cotizado debe dar un total positivo. Si no hay precio, elegí No cotizado o Bonificado.",
            );
            return;
          }
          if (!hasPositiveUnitPrice(currentLineMoney)) {
            setError("Ingresá al menos un precio unitario mayor a cero.");
            return;
          }
          const leadRaw = fd.get("leadTimeDays")?.toString() ?? "";
          const leadTimeDays = leadRaw.trim() === "" ? null : Number(leadRaw);
          if (leadTimeDays != null && (!Number.isInteger(leadTimeDays) || leadTimeDays < 0 || leadTimeDays > 3650)) {
            setError("Plazo de entrega inválido");
            return;
          }
          const validUntil = fd.get("validUntil")?.toString() || null;
          const payload = buildPayload(leadTimeDays, validUntil, currentLineMoney, {
            supplierContactId: currentSupplierId,
            taxRate: currentTaxRate,
            iibbPerceptionRate: currentIibb,
            pricesIncludeTax: currentPricesIncludeTax,
          });

          const result = isEdit
            ? await updateProcurementQuoteAction(projectId, editValues!.quoteId, purchaseRequestId, {
                currency: payload.currency,
                fxRate: payload.fxRate,
                validUntil: payload.validUntil,
                leadTimeDays: payload.leadTimeDays,
                pricesIncludeTax: payload.pricesIncludeTax,
                iibbPerceptionRate: payload.iibbPerceptionRate,
                lines: payload.lines,
              })
            : await createProcurementQuoteAction(projectId, payload);

          if ("error" in result) {
            setError(result.error);
            return;
          }
          toast.success(isEdit ? "Cotización actualizada." : "Cotización registrada.");
          if (!isEdit) resetCreateForm();
          onCancelEdit?.();
          router.refresh();
        });
      }}
    >
      <fieldset disabled={pending} className="min-w-0 space-y-4">
        <h3 className="text-base font-semibold">
          {isEdit ? "Editar cotización" : "Cargar cotización"}
          {currency && ` · ${currency}`}
        </h3>
        {!isEdit ? (
          <QuoteDocumentAssistant
            key={purchaseRequestId}
            projectId={projectId}
            purchaseRequestId={purchaseRequestId}
            lines={lines}
            disabled={pending}
            onApply={applyDocument}
          />
        ) : null}
        {assisted ? (
          <p className="text-sm text-muted-foreground">
            {assistedSummary} Los campos vacíos son datos pendientes, no importes cero. Los ítems sin vincular requieren
            clasificación manual.
          </p>
        ) : null}
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_10rem_11rem] [&>div]:min-w-0">
          <div className="min-w-0 sm:col-span-2 lg:col-span-1">
            {isEdit ? (
              <div className="space-y-1">
                <p className="text-sm text-muted-foreground">Proveedor</p>
                <p className="text-sm font-medium">{editValues.supplierName}</p>
              </div>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="quote-supplier">Proveedor</Label>
                {suppliers.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No hay proveedores activos. Cree un contacto con rol Proveedor primero.
                  </p>
                ) : (
                  <SearchableCombobox
                    id="quote-supplier"
                    popoverWidth="wide"
                    options={toSearchableOptions(suppliers)}
                    value={supplierId}
                    onValueChange={(id) => {
                      invalidateReview();
                      setSupplierId(id);
                      supplierIdRef.current = id;
                    }}
                    placeholder="Elegir proveedor…"
                    searchPlaceholder={CONTACT_PICKER_SEARCH_PLACEHOLDER}
                    emptyText="Ningún proveedor coincide."
                  />
                )}
              </div>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor={isEdit ? "editLeadTimeDays" : "leadTimeDays"}>Entrega (días)</Label>
            <Input
              id={isEdit ? "editLeadTimeDays" : "leadTimeDays"}
              name="leadTimeDays"
              type="number"
              min={0}
              max={3650}
              placeholder="Ej. 7"
              defaultValue={assistedDates?.leadTimeDays ?? editValues?.leadTimeDays ?? undefined}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={isEdit ? "editValidUntil" : "validUntil"}>Vigencia hasta</Label>
            <Input
              id={isEdit ? "editValidUntil" : "validUntil"}
              name="validUntil"
              type="date"
              defaultValue={assistedDates?.validUntil ?? editValues?.validUntil ?? undefined}
            />
          </div>
        </div>

        <div
          className={`grid min-w-0 grid-cols-2 items-end gap-3 sm:grid-cols-3 [&>div]:min-w-0 ${currency === "ARS" ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,1.4fr)]" : "lg:grid-cols-5"}`}
        >
          <div className="space-y-1">
            <Label htmlFor="quote-currency">Moneda</Label>
            <CurrencySelect
              id="quote-currency"
              value={currency}
              disabled={pending}
              onValueChange={(next) => {
                if (next === currency) return;
                invalidateReview();
                setCurrency(next);
                setFxRate("");
                fxRateRef.current = "";
              }}
            />
          </div>
          <ManualFxField
            id="quote-fx-rate"
            currency={currency}
            value={fxRate}
            onValueChange={(next) => {
              invalidateReview();
              setFxRate(next);
              fxRateRef.current = next;
            }}
            disabled={pending}
          />

          <div className="space-y-1">
            <Label htmlFor={isEdit ? "editQuoteTaxRate" : "quoteTaxRate"}>Alícuota IVA</Label>
            <Select value={taxRate} onValueChange={applyGlobalTaxRate}>
              <SelectTrigger id={isEdit ? "editQuoteTaxRate" : "quoteTaxRate"}>
                <SelectValue placeholder="Conservar IVA por ítem" />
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
          <IibbPerceptionFields
            id={isEdit ? "editQuoteIibbRate" : "quoteIibbRate"}
            rate={iibbPerceptionRate}
            onRateChange={(v) => {
              invalidateReview();
              setIibbPerceptionRate(v);
              iibbPerceptionRateRef.current = v;
            }}
            label="Alícuota IIBB"
          />
          <PricesIncludeTaxCheckbox
            checked={pricesIncludeTax}
            onCheckedChange={(v) => {
              invalidateReview();
              setPricesIncludeTax(v);
              pricesIncludeTaxRef.current = v;
            }}
            editModeHint={isEdit}
          />
        </div>

        {iibbPerceptionRate.trim().startsWith("-") && (
          <p role="alert" className="text-sm text-destructive">
            Con IIBB negativo no se puede generar una OC. Revisá la alícuota de la oferta.
          </p>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-t pt-3">
          <h4 className="text-sm font-semibold">Precios del proveedor</h4>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {pricesIncludeTax ? "Unitarios con IVA incluido" : "Unitarios sin IVA"} · {currency}
          </span>
        </div>
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Cómo cargar precios y ofertas parciales</summary>
          <p className="mt-2">
            Indicá si los precios incluyen IVA antes de escribirlos. Si cambiás el modo, revisá los importes. El
            descuento se aplica antes de los impuestos. La alícuota general actualiza los ítems ofrecidos. Podés ajustar
            el IVA de cada uno.
          </p>
          <p className="mt-1">
            Elegí No cotizado si el proveedor omitió el ítem. Bonificado indica que lo entrega sin cargo y permite
            elegirlo expresamente. Los ceros históricos sin clasificar requieren revisión. El total de la cotización
            debe ser positivo.
          </p>
        </details>

        {lines.map((line) => {
          const money = lineMoney[line.id] ?? {
            unitPrice: "0",
            discountPct: "0",
            taxRate,
          };
          const preview = linePreview(
            line.quantity,
            money.unitPrice,
            money.taxRate,
            money.discountPct,
            pricesIncludeTax,
            lineInitialByPrId.get(line.id)?.originalMoney,
          );
          return (
            <div
              key={line.id}
              className="grid min-w-0 grid-cols-2 gap-3 rounded-lg border p-3 text-sm md:grid-cols-[minmax(0,1.6fr)_minmax(8rem,1fr)_minmax(0,2fr)] md:items-end [&>div]:min-w-0"
            >
              <div className="col-span-2 md:col-span-1 md:self-center">
                <p className="break-words font-medium">{line.description}</p>
                <p className="text-muted-foreground">
                  {formatQtyFromString(line.quantity)} {line.unit}
                </p>
                <div className="mt-1 text-xs text-muted-foreground">
                  Ref. presup.:
                  <PoLineBudgetRef
                    unitCost={line.budgetUnitCostSnapshot}
                    currency={line.budgetCurrency}
                    purchaseCurrency={currency}
                    compact
                  />
                </div>
              </div>
              <div className="col-span-2 space-y-1 md:col-span-1">
                <Label htmlFor={`offerKind_${line.id}`}>Oferta del ítem</Label>
                <Select
                  value={offerKinds[line.id] ?? "LEGACY"}
                  disabled={pending}
                  onValueChange={(value) => {
                    invalidateReview();
                    const kind = value === "LEGACY" ? null : (value as QuoteLineOfferKind);
                    const previousKind = offerKindsRef.current[line.id];
                    if (kind === "NOT_QUOTED" && previousKind !== "NOT_QUOTED")
                      ratesBeforeOmission.current[line.id] = money.taxRate;
                    const nextKinds = { ...offerKindsRef.current, [line.id]: kind };
                    offerKindsRef.current = nextKinds;
                    setOfferKinds(nextKinds);
                    if (previousKind === "NOT_QUOTED" && kind !== "NOT_QUOTED") {
                      changeMoney(line.id, "taxRate", ratesBeforeOmission.current[line.id] ?? taxRate ?? "");
                    } else if (
                      kind === "NOT_QUOTED" ||
                      (kind === "BONIFIED" &&
                        (!money.unitPrice.trim() ||
                          !money.discountPct.trim() ||
                          !preview ||
                          compareDecimal(preview.lineTotal, "0") !== 0))
                    ) {
                      const nextMoney = {
                        ...lineMoneyRef.current,
                        [line.id]: {
                          ...money,
                          unitPrice: "0",
                          discountPct: "0",
                          taxRate: kind === "NOT_QUOTED" ? "0" : money.taxRate,
                        },
                      };
                      lineMoneyRef.current = nextMoney;
                      setLineMoney(nextMoney);
                    }
                  }}
                >
                  <SelectTrigger id={`offerKind_${line.id}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {assisted && offerKinds[line.id] == null ? (
                      <SelectItem value="LEGACY" disabled>
                        Sin revisar
                      </SelectItem>
                    ) : null}
                    {isEdit && lineInitialByPrId.get(line.id)?.offerKind == null ? (
                      <SelectItem value="LEGACY">Sin clasificar (histórico)</SelectItem>
                    ) : null}
                    {QUOTE_LINE_OFFER_KINDS.map((kind) => (
                      <SelectItem key={kind} value={kind}>
                        {QUOTE_LINE_OFFER_LABELS[kind]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {offerKinds[line.id] === "NOT_QUOTED" ? (
                <p className="col-span-2 text-xs text-muted-foreground md:col-span-1 md:self-center">
                  No participa en la adjudicación.
                </p>
              ) : (
                <div className="col-span-2 grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)] items-end gap-2 md:col-span-1 [&>div]:min-w-0">
                  <div className="space-y-1">
                    <Label htmlFor={`unitPrice_${line.id}`}>
                      <span className="sr-only">
                        {pricesIncludeTax ? "Precio unitario con IVA" : "Precio unitario neto (sin IVA)"}
                      </span>
                      <span aria-hidden>{pricesIncludeTax ? "Con IVA" : "Unitario neto"}</span>
                    </Label>
                    <DecimalInput
                      precision={4}
                      id={`unitPrice_${line.id}`}
                      disabled={pending || (offerKinds[line.id] === "BONIFIED" && !assisted)}
                      value={money.unitPrice}
                      onValueChange={(v) => changeMoney(line.id, "unitPrice", v)}
                      placeholder="0,00"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`discountPct_${line.id}`}>Desc. %</Label>
                    <DecimalInput
                      precision={4}
                      id={`discountPct_${line.id}`}
                      disabled={pending || (offerKinds[line.id] === "BONIFIED" && !assisted)}
                      value={money.discountPct}
                      onValueChange={(v) => changeMoney(line.id, "discountPct", v)}
                      placeholder="0"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`lineTaxRate_${line.id}`}>IVA %</Label>
                    <DecimalInput
                      precision={4}
                      id={`lineTaxRate_${line.id}`}
                      value={money.taxRate}
                      onValueChange={(v) => changeMoney(line.id, "taxRate", v)}
                      disabled={pending}
                      placeholder="IVA"
                    />
                  </div>
                </div>
              )}
              {offerKinds[line.id] !== "NOT_QUOTED" && (
                <div className="col-span-full flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {!preview ? (
                    <p role="alert" className="text-destructive">
                      Revisá precio, IVA y descuento (0 a 100 %).
                    </p>
                  ) : offerKinds[line.id] == null && assisted ? (
                    <p>Clasificá la oferta del ítem.</p>
                  ) : offerKinds[line.id] === "QUOTED" && compareDecimal(preview.lineTotal, "0") <= 0 ? (
                    <p>Ingresá el precio o cambiá el tipo de oferta.</p>
                  ) : !money.taxRate.trim() ? (
                    <p>Completá el IVA del ítem. Si está exento, ingresá 0.</p>
                  ) : offerKinds[line.id] === "BONIFIED" && compareDecimal(preview.lineTotal, "0") !== 0 ? (
                    <p>El ítem bonificado debe tener importe cero.</p>
                  ) : assisted && (!money.discountPct.trim() || !money.unitPrice.trim()) ? (
                    <p>Completá los datos de la oferta.</p>
                  ) : (
                    <>
                      <span>Neto {formatMoneyAmount(preview.lineSubtotal, currency)}</span>
                      <span>IVA {formatMoneyAmount(preview.lineTax, currency)}</span>
                      <span className="font-medium text-foreground">
                        Con IVA {formatMoneyAmount(preview.lineTotal, currency)}
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}

        <DocumentTaxTotalsFooter
          subtotal={quoteTotals.subtotal}
          taxAmount={quoteTotals.tax}
          iibbPerceptionRate={iibbPerceptionRate}
          showIibbRateInput={false}
          totalLabel="Total cotización"
          incomplete={quoteTotals.incomplete}
          compactCurrency={currency}
        />

        {assisted ? (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="quoteDocumentReviewed"
              checked={reviewed}
              onChange={(event) => {
                reviewedRef.current = event.target.checked;
                setReviewed(event.target.checked);
              }}
            />
            Revisé proveedor, moneda, cantidades, clasificación, IVA, IIBB, plazo, vigencia y total contra la oferta
            original.
          </label>
        ) : null}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className={PROCUREMENT_FORM_ACTIONS_CLASS}>
          {onCancelEdit ? (
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onCancelEdit}>
              Cancelar
            </Button>
          ) : null}
          <Button
            type="submit"
            size="sm"
            disabled={
              pending ||
              quoteTotals.incomplete ||
              (!isEdit && (!supplierId || suppliers.length === 0)) ||
              (assisted && !reviewed)
            }
          >
            {pending ? "Guardando…" : isEdit ? "Guardar cambios" : "Registrar cotización"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

export function SelectQuoteButton({
  group,
  supplierName,
  projectId,
  purchaseRequestId,
}: {
  group: CreatePurchaseOrderFromQuoteLinesInput;
  projectId: string;
  purchaseRequestId: string;
  supplierName: string;
}) {
  const count = group.purchaseRequestLineIds.length;
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { pending, run: startTransition, isRunning } = useProcurementAction();

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="min-h-11 md:min-h-9"
        disabled={pending}
        onClick={() => setOpen(true)}
      >
        Adjudicar cotizados ({count})
      </Button>
      <ConfirmAlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!isRunning()) setOpen(next);
        }}
        title={`¿Generar una OC para ${supplierName}?`}
        description={`Se incluirán los ítems pendientes con precio positivo (${count}), independientemente de la selección por ítem. Para repartir la compra o incluir bonificados, cancelá y usá Adjudicar por ítem.`}
        confirmLabel="Generar OC en borrador"
        pending={pending}
        onConfirm={() => {
          if (isRunning()) return;
          startTransition(async () => {
            const result = await selectQuoteAndCreatePoAction(group, projectId, purchaseRequestId);
            if ("error" in result) {
              toast.error(result.error);
              if (result.refreshOffer) {
                setOpen(false);
                router.refresh();
              }
              return;
            }
            router.push(`/proyectos/${projectId}/ordenes-compra/${result.purchaseOrderId}`);
            router.refresh();
          });
        }}
      />
    </>
  );
}

export function ProcurementQuoteRowActions({
  quoteId,
  projectId,
  purchaseRequestId,
  canManage,
  onEdit,
  onDeleted,
}: {
  quoteId: string;
  projectId: string;
  purchaseRequestId: string;
  canManage: boolean;
  onEdit: () => void;
  onDeleted?: () => void;
}) {
  const router = useRouter();
  const { pending, run: startTransition, isRunning } = useProcurementAction();
  const [deleteOpen, setDeleteOpen] = useState(false);

  if (!canManage) return null;

  return (
    <div className="flex flex-wrap justify-end gap-1 [&>button]:min-h-11 md:[&>button]:min-h-9">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() => {
          if (!isRunning()) onEdit();
        }}
      >
        Editar
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="text-destructive hover:text-destructive"
        disabled={pending}
        onClick={() => setDeleteOpen(true)}
      >
        Eliminar
      </Button>
      <ConfirmAlertDialog
        open={deleteOpen}
        onOpenChange={(next) => {
          if (!isRunning()) setDeleteOpen(next);
        }}
        title="¿Eliminar cotización?"
        description="Se borra la cotización y sus importes. Podés cargar una nueva del mismo proveedor después."
        confirmLabel="Eliminar"
        variant="destructive"
        pending={pending}
        onConfirm={() => {
          startTransition(async () => {
            const result = await deleteProcurementQuoteAction(quoteId, projectId, purchaseRequestId);
            if ("error" in result) {
              toast.error(result.error);
              return;
            }
            toast.success("Cotización eliminada.");
            setDeleteOpen(false);
            onDeleted?.();
            router.refresh();
          });
        }}
      />
    </div>
  );
}
