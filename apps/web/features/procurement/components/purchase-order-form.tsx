"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, NotebookPen } from "lucide-react";
import { DEFAULT_IIBB_PERCEPTION_RATE_PCT } from "@bloqer/domain";
import { compareDecimal, toIsoDateInTimeZone } from "@bloqer/utils";
import type { VarianceSettings } from "@bloqer/services/purchase-variance-pure";
import { Button } from "@/components/ui/button";
import { PROCUREMENT_FORM_FIELDS_CLASS } from "../lib/procurement-form-layout";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CurrencySelect } from "@/components/ui/currency-select";
import { ManualFxField } from "@/features/finance/components/manual-fx-field";
import { AutoGrowTextarea } from "@/components/ui/auto-grow-textarea";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { CONTACT_PICKER_SEARCH_PLACEHOLDER, toSearchableOptions } from "@/lib/searchable-options";
import { budgetUnitLabel } from "@/lib/budget-units";
import { formatDecimalArFromString, formatQtyDisplay, isPositiveQty } from "@/lib/format-money";
import {
  DEFAULT_PURCHASE_ORDER_LINE,
  PurchaseOrderLinesEditor,
  type PurchaseOrderLine,
  type ProductOption,
  type WbsOption,
} from "./purchase-order-lines-editor";
import { createPurchaseOrderAction } from "@/app/(app)/proyectos/[id]/ordenes-compra/actions";
import { createPurchaseRequestAction } from "@/app/(app)/proyectos/[id]/solicitudes-compra/actions";
import { reportInvalidDecimalInputs } from "@/components/ui/decimal-input";
import { orderEntryPolicy, orderToRequestLines } from "../lib/direct-order-entry";
import { purchaseOrderPreview } from "../lib/purchase-order-preview";
import { useProcurementAction } from "../lib/use-procurement-action";
import type { ProcurementDraftActor } from "../procurement-draft-actions";
import { useProcurementDraft } from "./use-procurement-draft";

export type SupplierOption = { id: string; label: string; searchValue?: string };

interface Props {
  draftActor: ProcurementDraftActor;
  projectId: string;
  companyId: string;
  suppliers: SupplierOption[];
  wbsOptions: WbsOption[];
  productOptions?: ProductOption[];
  /** Show emergency reason only when policy allows AND actor is OWNER/ADMIN. */
  allowEmergencyDirectPo?: boolean;
  allowDirectPo: boolean;
  canCreateRequest: boolean;
  purchaseRequestRequiredAboveArs: string | null;
  varianceSettings?: VarianceSettings;
  variant?: "card" | "plain";
  onCancel?: () => void;
  onSuccess?: () => void;
  onPendingChange?: (pending: boolean) => void;
}

export function PurchaseOrderForm({
  draftActor,
  projectId,
  companyId,
  suppliers,
  wbsOptions,
  productOptions = [],
  allowEmergencyDirectPo = false,
  allowDirectPo,
  canCreateRequest,
  purchaseRequestRequiredAboveArs,
  varianceSettings,
  variant = "card",
  onCancel,
  onSuccess,
  onPendingChange,
}: Props) {
  const router = useRouter();
  const action = useProcurementAction(onPendingChange);
  const { pending: isPending, run: startTransition, isRunning } = action;
  const orderDraft = useProcurementDraft("order", draftActor, companyId, projectId, action, onSuccess);
  const requestDraft = useProcurementDraft("request", draftActor, companyId, projectId, action, onSuccess);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const orderRef = useRef<HTMLFormElement>(null);
  const reviewRef = useRef<HTMLHeadingElement>(null);
  const [review, setReview] = useState<{ date: string } | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [supplierContactId, setSupplierContactId] = useState("");
  const [issueDate] = useState(() => toIsoDateInTimeZone());
  const [changedCurrency, setChangedCurrency] = useState(false);
  const [currency, setCurrency] = useState("ARS");
  const [fxRate, setFxRate] = useState("");
  const [lines, setLines] = useState<PurchaseOrderLine[]>([{ ...DEFAULT_PURCHASE_ORDER_LINE }]);
  const [iibbPerceptionRate, setIibbPerceptionRate] = useState(DEFAULT_IIBB_PERCEPTION_RATE_PCT);

  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [error]);

  const preview = purchaseOrderPreview(lines, iibbPerceptionRate);
  const policy = orderEntryPolicy({
    allowDirectPo, allowEmergencyDirectPo, purchaseRequestRequiredAboveArs,
    currency, fxRate, total: preview.total, incomplete: preview.incomplete, iibbPerceptionRate,
  });
  const blocked = policy.requiresRequest && !policy.emergencyAvailable;
  const requestHref = `/proyectos/${projectId}/solicitudes-compra?create=1`;
  const requestLines = review ? orderToRequestLines(lines, wbsOptions) : null;
  const reviewing = Boolean(review && canCreateRequest);
  const hasItems = lines.some((line) => line.wbsNodeId || line.description.trim() || line.productId || line.unitPrice);
  const offerRequest = blocked && canCreateRequest && hasItems;
  const cancel = onCancel ?? (() => router.back());

  useEffect(() => {
    if (reviewing) reviewRef.current?.focus();
  }, [reviewing]);

  function reviewRequest() {
    if (isRunning() || !canCreateRequest || !orderRef.current) return;
    if (!reportInvalidDecimalInputs(orderRef.current)) return;
    const prepared = orderToRequestLines(lines, wbsOptions);
    if (!prepared.ok) {
      setError(prepared.error);
      return;
    }
    setError(null);
    setReviewError(null);
    const fd = new FormData(orderRef.current);
    setReview({ date: String(fd.get("expectedDeliveryDate") ?? "") });
  }

  function submitRequest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reviewing || isRunning() || !requestLines?.ok) return;
    const fd = new FormData(event.currentTarget);
    const neededByDate = String(fd.get("neededByDate") ?? "");
    const notes = String(fd.get("requestNotes") ?? "").trim() || null;
    setReviewError(null);
    startTransition(async () => {
      const result = await requestDraft.save((idempotencyKey) => createPurchaseRequestAction(projectId, {
        idempotencyKey, projectId, neededByDate, notes, lines: requestLines.lines,
      }, companyId, draftActor));
      if ("error" in result) {
        setReviewError(result.error);
        return;
      }
      onSuccess?.();
      router.push(`/proyectos/${projectId}/solicitudes-compra/${result.id}`);
    });
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isRunning() || reviewing) return;
    setError(null);
    if (preview.invalidDiscountIndex >= 0) {
      setError(`Revisá el descuento de la línea ${preview.invalidDiscountIndex + 1}. Debe estar entre 0 y 100 %.`);
      return;
    }
    if (policy.negativeRate) {
      setError("La alícuota de IIBB no puede ser negativa.");
      return;
    }
    if (blocked) {
      setError("La política de la empresa requiere una solicitud de compra.");
      return;
    }
    if (!supplierContactId) {
      setError("Elegí un proveedor.");
      return;
    }
    const missingWbs = lines.findIndex((line) => !line.wbsNodeId);
    if (missingWbs !== -1) {
      setError(`Elegí una partida EDT en la línea ${missingWbs + 1}.`);
      return;
    }
    if (
      lines.some((l) => {
        if (!l.description.trim() || !isPositiveQty(l.quantity) || l.unitPrice.trim() === "") {
          return true;
        }
        try {
          return compareDecimal(l.unitPrice, "0") < 0;
        } catch {
          return true;
        }
      })
    ) {
      setError("Revisá la descripción, la cantidad mayor que cero y el precio de cada línea.");
      return;
    }
    if (policy.totalArs == null) {
      setError(currency === "ARS" ? "Revisá los importes de la orden." : "Revisá los importes y el tipo de cambio de la orden.");
      return;
    }
    const fd = new FormData(e.currentTarget);
    const emergencyReason = allowEmergencyDirectPo ? String(fd.get("emergencyReason") ?? "").trim() || null : null;
    if (policy.emergencyAvailable && !emergencyReason) {
      setError("Completá el motivo de emergencia o continuá como solicitud de compra.");
      return;
    }
    startTransition(async () => {
      const res = await orderDraft.save((idempotencyKey) => createPurchaseOrderAction(projectId, {
        idempotencyKey,
        projectId,
        supplierContactId,
        issueDate: fd.get("issueDate") as string,
        expectedDeliveryDate: (fd.get("expectedDeliveryDate") as string) || null,
        currency,
        fxRate: currency === "ARS" ? undefined : fxRate,
        notes: (fd.get("notes") as string) || null,
        internalNotes: null,
        emergencyReason,
        iibbPerceptionRate,
        lines: lines.map((l, i) => ({
          ...l,
          wbsNodeId: l.wbsNodeId!,
          sortOrder: i,
        })),
      }, companyId, draftActor));
      if ("error" in res) {
        setError(res.error);
        router.refresh();
      } else {
        onSuccess?.();
        router.push(`/proyectos/${projectId}/ordenes-compra/${res.id}`);
      }
    });
  }

  if (!policy.canStart && !hasItems) {
    return (
      <div className="space-y-4 rounded-xl bg-card p-5">
        {orderDraft.notice}
        {canCreateRequest && requestDraft.notice}
        <p role="status" className="text-sm">
          La empresa exige una solicitud de compra antes de generar una orden.
          {!canCreateRequest && " Pedile a una persona con permiso de Compras que la prepare."}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={cancel}>Volver</Button>
          {canCreateRequest && <Button asChild className="min-h-11"><Link href={requestHref}>Nueva solicitud</Link></Button>}
        </div>
      </div>
    );
  }

  return (
    <div className={variant === "card" ? "rounded-xl border bg-card" : undefined}>
      {!reviewing && orderDraft.notice}
      {canCreateRequest && requestDraft.notice}
      <form ref={orderRef} hidden={reviewing} onSubmit={handleSubmit} className={PROCUREMENT_FORM_FIELDS_CLASS}>
        <fieldset disabled={isPending} className="min-w-0 space-y-3 px-3 py-3 sm:px-5 sm:py-4">
          {error && (
            <p ref={errorRef} className="rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          {(!allowDirectPo || purchaseRequestRequiredAboveArs) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-xs" role="status">
              <span>
                {!allowDirectPo ? "Esta empresa exige solicitud previa." : null}
                {purchaseRequestRequiredAboveArs && (
                  <> Desde ARS {formatDecimalArFromString(purchaseRequestRequiredAboveArs)} se requiere solicitud con cotizaciones{allowEmergencyDirectPo ? ", salvo emergencia justificada" : ""}.</>
                )}
              </span>
              {canCreateRequest && !hasItems && <Link href={requestHref} className="font-medium underline underline-offset-2">Nueva solicitud</Link>}
            </div>
          )}
          <div className="grid grid-cols-6 gap-x-2 gap-y-3 sm:gap-3 lg:grid-cols-[minmax(0,1fr)_9.5rem_9.5rem_6rem] [&>div]:min-w-0 [&>div]:space-y-1 [&_label]:text-xs">
            <div className="col-span-4 lg:col-span-1">
              <Label htmlFor="po-supplier">Proveedor</Label>
              {suppliers.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No hay proveedores activos. Creá un contacto con el rol Proveedor.
                </p>
              ) : (
                <SearchableCombobox
                  id="po-supplier"
                  popoverWidth="wide"
                  options={toSearchableOptions(suppliers)}
                  value={supplierContactId}
                  onValueChange={setSupplierContactId}
                  placeholder="Elegir proveedor…"
                  searchPlaceholder={CONTACT_PICKER_SEARCH_PLACEHOLDER}
                  emptyText="Ningún proveedor coincide."
                  disabled={isPending}
                />
              )}
            </div>
            <div className="col-span-3 lg:col-span-1">
              <Label htmlFor="issueDate">Emisión</Label>
              <Input id="issueDate" name="issueDate" type="date" defaultValue={issueDate} required className="px-2" />
            </div>
            <div className="col-span-3 lg:col-span-1">
              <Label htmlFor="expectedDeliveryDate">Entrega prevista</Label>
              <Input id="expectedDeliveryDate" name="expectedDeliveryDate" type="date" className="px-2" />
            </div>
            <div className="col-span-2 col-start-5 row-start-1 lg:col-span-1 lg:col-start-auto lg:row-start-auto">
              <Label htmlFor="po-currency">Moneda</Label>
              <CurrencySelect
                id="po-currency"
                compact
                triggerClassName="min-w-0 px-2"
                value={currency}
                disabled={isPending}
                onValueChange={(next) => {
                  if (next === currency) return;
                  setCurrency(next);
                  setFxRate("");
                  setChangedCurrency(lines.some((line) => Boolean(line.unitPrice.trim())));
                  setLines((current) => current.map((line) =>
                    line.costAnalysisLineId ? { ...line, unitPrice: "" } : line,
                  ));
                }}
              />
            </div>
          </div>

          <ManualFxField key={currency} id="po-fx-rate" currency={currency} value={fxRate} onValueChange={setFxRate} disabled={isPending} />
          {changedCurrency && (
            <p role="status" className="text-xs text-amber-800 dark:text-amber-200">
              Revisá los precios en {currency}. Los importes manuales no se convierten y los de insumos APU se deben volver a completar.
            </p>
          )}

          {wbsOptions.length ? (
            <PurchaseOrderLinesEditor
              creating
              lines={lines}
              currency={currency}
              onChange={setLines}
              wbsOptions={wbsOptions}
              productOptions={productOptions}
              showVarianceJustification
              varianceSettings={varianceSettings}
              iibbPerceptionRate={iibbPerceptionRate}
              onIibbPerceptionRateChange={setIibbPerceptionRate}
            />
          ) : (
            <p role="status" className="rounded-lg border bg-muted/30 p-4 text-sm">
              Esta obra no tiene partidas disponibles para la orden. Revisá el presupuesto de la obra.
            </p>
          )}

          {policy.negativeRate && <p role="alert" className="text-sm text-destructive">La alícuota de IIBB no puede ser negativa. Usá 0 si no corresponde.</p>}
          {policy.requiresRequest && hasItems && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              <div className="min-w-0 flex-1 basis-56">
                {policy.reachesThreshold && policy.totalArs != null && <strong>El total de ARS {formatDecimalArFromString(policy.totalArs)} alcanza el umbral. </strong>}
                {policy.emergencyAvailable ? "Prepará una solicitud o justificá la emergencia." : "La empresa exige una solicitud previa."}
                {!canCreateRequest && " Pedí la solicitud a un usuario habilitado."}
              </div>
              {canCreateRequest && policy.emergencyAvailable && (
                <Button type="button" variant="outline" className="min-h-11" disabled={isPending} onClick={reviewRequest}>
                  Continuar como solicitud
                </Button>
              )}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <details className="group min-w-0">
              <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
                <NotebookPen className="size-4 text-muted-foreground" aria-hidden />
                Notas
                <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" aria-hidden />
              </summary>
              <AutoGrowTextarea id="notes" name="notes" aria-label="Notas" placeholder="Indicaciones para esta orden…" />
            </details>
            {allowEmergencyDirectPo && purchaseRequestRequiredAboveArs && (
              <details open={policy.emergencyAvailable || undefined} className="group min-w-0">
                <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
                  Motivo de emergencia
                  <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" aria-hidden />
                </summary>
                <AutoGrowTextarea id="emergencyReason" name="emergencyReason" aria-label="Motivo de emergencia" maxLength={2000} />
                <p className="mt-1 text-xs text-muted-foreground">
                  Obligatorio para una compra de emergencia sin solicitud a partir del umbral de la empresa.
                </p>
              </details>
            )}
          </div>
        </fieldset>

        <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-end gap-2 rounded-b-xl border-t bg-background px-3 py-3 sm:px-5">
          <p className="mr-auto w-full text-xs text-muted-foreground sm:w-auto">{blocked ? "Solicitud previa requerida." : "Se guarda como borrador."}</p>
          <Button type="button" variant="outline" className="min-h-11 px-3 md:min-h-10" disabled={isPending} onClick={cancel}>
            Cancelar
          </Button>
          {offerRequest ? (
            <Button type="button" className="h-auto min-h-11 flex-1 whitespace-normal px-3 sm:flex-none md:min-h-10" disabled={isPending} onClick={reviewRequest}>
              Continuar como solicitud
            </Button>
          ) : (
            <Button type="submit" className="min-h-11 flex-1 px-3 sm:flex-none md:min-h-10" disabled={isPending || blocked || policy.negativeRate || preview.invalidDiscountIndex >= 0 || !suppliers.length || !wbsOptions.length}>
              {isPending ? "Guardando…" : "Crear orden de compra"}
            </Button>
          )}
        </div>
      </form>

      {reviewing && review && (
        <form onSubmit={submitRequest} className={PROCUREMENT_FORM_FIELDS_CLASS}>
          <fieldset disabled={isPending} className="min-w-0 space-y-4 p-4 sm:p-5">
            <div className="space-y-1">
              <h3 tabIndex={-1} ref={reviewRef} className="text-base font-semibold outline-none">Revisar solicitud de compra</h3>
              <p className="text-sm text-muted-foreground">
                Se conservarán las partidas y cantidades. El proveedor y los precios se definen al cotizar.
                Podés volver a la orden sin perder lo cargado.
              </p>
            </div>
            {requestLines?.ok ? (
              <ul className="divide-y rounded-lg border px-3">
                {requestLines.lines.map((row) => {
                  const wbs = wbsOptions.find((w) => w.id === row.wbsNodeId);
                  return (
                    <li key={row.sortOrder} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                      <div className="min-w-0 flex-1 basis-48 break-words">
                        <p className="font-medium">{row.description}</p>
                        <p className="text-xs text-muted-foreground">{wbs?.code} · {wbs?.name} · {wbs?.budgetName}</p>
                      </div>
                      <span className="tabular-nums">{formatQtyDisplay(row.quantity)} {budgetUnitLabel(row.unit)}</span>
                    </li>
                  );
                })}
              </ul>
            ) : <p role="alert" className="text-sm text-destructive">{requestLines?.error}</p>}
            <div className="max-w-xs space-y-1">
              <Label htmlFor="po-request-date">Fecha requerida</Label>
              <Input id="po-request-date" name="neededByDate" type="date" defaultValue={review.date} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="po-request-notes">Notas de la solicitud</Label>
              <AutoGrowTextarea id="po-request-notes" name="requestNotes" />
            </div>
            {reviewError && <p role="alert" className="text-sm text-destructive">{reviewError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setReview(null)}>Volver a la orden</Button>
              <Button type="submit" className="min-h-11" disabled={isPending || !requestLines?.ok}>
                {isPending ? "Guardando…" : "Crear solicitud en borrador"}
              </Button>
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}
