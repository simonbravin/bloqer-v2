"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import type { ProcurementDocumentReview } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { PROCUREMENT_FORM_ACTIONS_CLASS, PROCUREMENT_FORM_FIELDS_CLASS } from "../lib/procurement-form-layout";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AutoGrowTextarea } from "@/components/ui/auto-grow-textarea";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { SEARCHABLE_NONE, toSearchableOptions, withNoneOption, wbsToSearchableOptions } from "@/lib/searchable-options";
import { DecimalInput } from "@/components/ui/decimal-input";
import { UnitSelect } from "@/features/budgets/components/unit-select";
import { budgetUnitLabel } from "@/lib/budget-units";
import { formatDecimalArFromString, formatQtyDisplay } from "@/lib/format-money";
import type { WbsApuOption, WbsOption } from "./purchase-order-lines-editor";
import {
  createPurchaseRequestAction,
  updatePurchaseRequestAction,
} from "@/app/(app)/proyectos/[id]/solicitudes-compra/actions";
import {
  apuCommitmentHintText,
  apuQuantityHint,
  applyApuToPurchaseRequestLine,
  availableApuLinesForRow,
  changeRequestWbs,
  matchesRequestUnit,
  computeApuCoverage,
  computeApuLineEstimatedAmount,
  createEmptyPurchaseRequestLine,
  createPurchaseRequestLineFromInitial,
  createPurchaseRequestLineKey,
  formatApuCoverageHint,
  isBlankPurchaseRequestLine,
  mergeApuShortfallLines,
  preparePurchaseRequestLinesForSubmit,
  sumPurchaseRequestApuEstimates,
  type PurchaseRequestApuLine,
  type PurchaseRequestLineDraft,
} from "../lib/purchase-request-form-lines";
import { procurementAmberCalloutClass } from "../lib/procurement-ui";
import { useProcurementAction } from "../lib/use-procurement-action";
import type { ProcurementDraftActor } from "../procurement-draft-actions";
import { useProcurementDraft } from "./use-procurement-draft";

type PurchaseRequestFormProps = ({
  mode: "edit";
  purchaseRequestId: string;
  review: ProcurementDocumentReview;
} | {
  mode?: "create";
  purchaseRequestId?: never;
  review?: never;
}) & {
  draftActor: ProcurementDraftActor;
  projectId: string;
  companyId: string;
  wbsOptions: WbsOption[];
  initialValues?: {
    neededByDate?: string | null;
    notes?: string | null;
    wbsNodeId?: string | null;
    lines?: Array<{
      wbsNodeName?: string | null;
      wbsNodeCode?: string | null;
      description: string;
      quantity: string;
      unit: string;
      productId?: string | null;
      costAnalysisLineId?: string | null;
      costType?: "MATERIAL" | "LABOR" | "EQUIPMENT" | "SUBCONTRACT" | "OTHER";
    }>;
  };
  initialLine?: {
    wbsNodeId?: string;
    description?: string;
    quantity?: string;
    productId?: string;
    costAnalysisLineId?: string;
    unit?: string;
    /** Board costType when Pedir without APU ([D-109]). */
    costType?: "MATERIAL" | "LABOR" | "EQUIPMENT" | "SUBCONTRACT" | "OTHER";
  };
  prefilledFromMaterials?: boolean;
  /** Origin board for banner (`materiales` | `mano-obra` | `equipos`). */
  prefillFrom?: "materiales" | "mano-obra" | "equipos";
  variant?: "card" | "plain";
  extraSections?: React.ReactNode;
  onCancel?: () => void;
  onSuccess?: () => void;
  onPendingChange?: (pending: boolean) => void;
  /** Historical quotes or multiple WBS: edit header without replacing source line IDs. */
  readOnlyLines?: boolean;
  onCreated?: (id: string) => Promise<{ navigate?: boolean; message?: string } | void>;
  hasPendingEvidence?: boolean;
  /** D-148: an applied proposal must be completed and explicitly reviewed. */
  requireAudioReview?: boolean;
};

function apuComboboxOptions(apuLines: PurchaseRequestApuLine[]) {
  return withNoneOption(
    toSearchableOptions(
      apuLines.map((a) => {
        const hint = apuQuantityHint(a);
        return {
          id: a.id,
          label: hint != null
            ? `${a.description} (faltante ${formatQtyDisplay(hint)} ${budgetUnitLabel(a.unit)})`
            : `${a.description} (${budgetUnitLabel(a.unit)} · Cantidad a definir)`,
        };
      }),
    ),
    { label: "Carga manual" },
  );
}

const EMPTY_APU_LINES: WbsApuOption[] = [];

export function PurchaseRequestForm({
  draftActor,
  projectId,
  companyId,
  wbsOptions,
  mode,
  purchaseRequestId,
  review,
  initialValues,
  initialLine,
  prefilledFromMaterials = false,
  prefillFrom,
  variant = "card",
  extraSections,
  onCancel,
  onSuccess,
  onPendingChange,
  readOnlyLines = false,
  onCreated,
  hasPendingEvidence = false,
  requireAudioReview = false,
}: PurchaseRequestFormProps) {
  const router = useRouter();
  const action = useProcurementAction(onPendingChange);
  const { pending, run: startTransition } = action;
  const draft = useProcurementDraft("request", draftActor, companyId, projectId, action, onSuccess, hasPendingEvidence);
  const [error, setError] = useState<string | null>(null);
  const [neededByDateValue, setNeededByDateValue] = useState(initialValues?.neededByDate ?? "");
  const [notesValue, setNotesValue] = useState(initialValues?.notes ?? "");
  const [reviewedSnapshot, setReviewedSnapshot] = useState<string | null>(null);
  const isEdit = mode === "edit";
  const requireNeededByDate = !isEdit || Boolean(initialValues?.neededByDate);
  const [wbsNodeId, setWbsNodeId] = useState<string>(initialValues?.wbsNodeId ?? initialLine?.wbsNodeId ?? "");
  const [referencesCleared, setReferencesCleared] = useState(false);
  const [lines, setLines] = useState<PurchaseRequestLineDraft[]>(() => {
    if (initialValues?.lines && initialValues.lines.length > 0) {
      return initialValues.lines.map((line) => ({
        rowKey: createPurchaseRequestLineKey(),
        costAnalysisLineId: line.costAnalysisLineId ?? null,
        description: line.description,
        quantity: line.quantity,
        unit: line.unit,
        productId: line.productId ?? null,
        costType: line.costType,
      }));
    }
    const base =
      initialLine?.description || initialLine?.costAnalysisLineId
        ? createPurchaseRequestLineFromInitial(initialLine)
        : createEmptyPurchaseRequestLine(initialLine?.unit ?? "");
    if (initialLine?.costAnalysisLineId) {
      const wbs = wbsOptions.find((w) => w.id === initialLine.wbsNodeId);
      const apu = wbs?.apuLines?.find((a) => a.id === initialLine.costAnalysisLineId);
      // Board URLs can predate an award, invoice, permission change or company switch.
      // Keep the current catalog as the sole source for the initial APU quantity.
      if (apu) return [applyApuToPurchaseRequestLine(base, apu)];
      return [{ ...base, costAnalysisLineId: null, productId: null, quantity: "" }];
    }
    return prefilledFromMaterials ? [{ ...base, productId: null, quantity: "" }] : [base];
  });

  const wbsComboboxOptions = useMemo(() => wbsToSearchableOptions(wbsOptions), [wbsOptions]);
  const reviewSnapshot = JSON.stringify({ wbsNodeId, lines, neededByDateValue, notesValue });
  const audioReviewed = reviewedSnapshot === reviewSnapshot;
  const selectedWbs = useMemo(() => wbsOptions.find((w) => w.id === wbsNodeId), [wbsOptions, wbsNodeId]);
  const apuCatalog = selectedWbs?.apuLines ?? EMPTY_APU_LINES;
  const apuCoverage = useMemo(() => computeApuCoverage(apuCatalog, lines), [apuCatalog, lines]);
  const coverageHint = formatApuCoverageHint(apuCoverage);
  const itemCount = lines.filter((line) => !isBlankPurchaseRequestLine(line)).length;
  const draftEstimateTotal = useMemo(() => sumPurchaseRequestApuEstimates(lines, apuCatalog), [lines, apuCatalog]);

  function onWbsChange(nextWbsId: string) {
    if (nextWbsId === wbsNodeId || isEdit) return;
    setReviewedSnapshot(null);
    setWbsNodeId(nextWbsId);
    const wbs = wbsOptions.find((w) => w.id === nextWbsId);
    setReferencesCleared(lines.some((line) => line.costAnalysisLineId || line.productId));
    setLines((prev) => changeRequestWbs(prev, wbs?.budgetUnit ?? "", requireAudioReview));
  }

  function updateLine(rowKey: string, patch: Partial<PurchaseRequestLineDraft>) {
    setReviewedSnapshot(null);
    setLines((prev) =>
      prev.map((l) =>
        l.rowKey === rowKey
          ? {
              ...l,
              unit: requireAudioReview ? l.unit : l.unit || selectedWbs?.budgetUnit || "un",
              ...patch,
            }
          : l,
      ),
    );
  }

  function applyApuOnLine(rowKey: string, apuId: string | null) {
    setReviewedSnapshot(null);
    setReferencesCleared(false);
    const apu = apuId ? apuCatalog.find((a) => a.id === apuId) : null;
    setLines((prev) => prev.map((l) => (l.rowKey === rowKey ? applyApuToPurchaseRequestLine(l, apu ?? undefined) : l)));
  }

  function addEmptyLine() {
    setReviewedSnapshot(null);
    setLines((prev) => [...prev, createEmptyPurchaseRequestLine(selectedWbs?.budgetUnit ?? "")]);
  }

  function addShortfallLines() {
    setReviewedSnapshot(null);
    setReferencesCleared(false);
    setLines((prev) => mergeApuShortfallLines(apuCatalog, prev, selectedWbs?.budgetUnit ?? ""));
  }

  function removeLine(rowKey: string) {
    setReviewedSnapshot(null);
    setLines((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((l) => l.rowKey !== rowKey);
    });
  }

  return (
    <div className={variant === "card" ? "rounded-lg border bg-card p-4 sm:p-6" : undefined}>
      {!isEdit && draft.notice}
      <form
        className={`space-y-4 ${PROCUREMENT_FORM_FIELDS_CLASS}`}
        onSubmit={(event) => {
          event.preventDefault();
          const fd = new FormData(event.currentTarget);
          startTransition(async () => {
            setError(null);
            if (
              requireAudioReview &&
              (!audioReviewed ||
                lines.some((line) => !line.description.trim() || !line.quantity.trim() || !line.unit.trim()))
            ) {
              setError(
                "Completá descripción, cantidad y unidad de cada renglón y confirmá la revisión antes de guardar.",
              );
              return;
            }
            if (!readOnlyLines && !selectedWbs) {
              setError("Elegí una partida disponible de la obra.");
              return;
            }
            const neededByDate = fd.get("neededByDate")?.toString() ?? "";
            if ((requireNeededByDate || neededByDate) && !/^\d{4}-\d{2}-\d{2}$/.test(neededByDate)) {
              setError("La fecha requerida es obligatoria");
              return;
            }
            const prepared = readOnlyLines
              ? { ok: true as const, lines: [] }
              : preparePurchaseRequestLinesForSubmit(lines, wbsNodeId, selectedWbs?.budgetUnit ?? "un", apuCatalog, {
                  defaultCostType:
                    initialValues?.lines?.[0]?.costType ??
                    initialLine?.costType ??
                    (prefillFrom === "mano-obra"
                      ? "LABOR"
                      : prefillFrom === "equipos"
                        ? "EQUIPMENT"
                        : prefillFrom === "materiales"
                          ? "MATERIAL"
                          : undefined),
                });
            if (!prepared.ok) {
              setError(prepared.error);
              return;
            }
            const payload = {
              ...(neededByDate ? { neededByDate } : {}),
              notes: fd.get("notes")?.toString() || null,
              ...(!readOnlyLines ? { lines: prepared.lines } : {}),
            };
            const result = isEdit
              ? await updatePurchaseRequestAction(purchaseRequestId, projectId, payload, review)
              : await draft.save((idempotencyKey) => createPurchaseRequestAction(
                  projectId,
                  {
                    idempotencyKey,
                    projectId,
                    neededByDate,
                    lines: prepared.lines,
                    ...payload,
                  },
                  companyId,
                  draftActor,
                ));
            if ("error" in result) {
              setError(result.error);
              return;
            }
            if (isEdit) {
              toast.success("Solicitud actualizada.");
              onSuccess?.();
              router.replace(`/proyectos/${projectId}/solicitudes-compra/${purchaseRequestId}`);
              router.refresh();
              return;
            }
            let created: { navigate?: boolean; message?: string } | void = undefined;
            try {
              created = await onCreated?.(result.id);
            } catch {
              created = {
                navigate: false,
                message: "Solicitud creada correctamente. Algún archivo no pudo subirse.",
              };
            }
            if (created?.message) {
              toast.warning(created.message);
            } else {
              toast.success("Solicitud creada.");
            }
            if (created?.navigate === false) {
              return;
            }
            onSuccess?.();
            router.replace(`/proyectos/${projectId}/solicitudes-compra/${result.id}`);
            router.refresh();
          });
        }}
      >
        {requireAudioReview && (
          <p className={procurementAmberCalloutClass}>Revisá la propuesta del audio y completá los datos que faltan.</p>
        )}
        {prefilledFromMaterials && (
          <p className="text-sm text-muted-foreground">
            Desde {prefillFrom === "mano-obra" ? "Mano de obra" : prefillFrom === "equipos" ? "Equipos" : "Materiales"}{" "}
            · Revisá la partida y la cantidad.
          </p>
        )}

        <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
          {readOnlyLines ? (
            <p className={procurementAmberCalloutClass}>
              Se conservan los ítems y sus partidas. Podés ajustar la fecha y las notas.
            </p>
          ) : (
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="pr-wbs">
                Partida del presupuesto <span className="text-muted-foreground">(EDT)</span>
              </Label>
              {wbsOptions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  La obra necesita partidas en un presupuesto aprobado o cerrado para guardar la solicitud.
                </p>
              ) : (
                <SearchableCombobox
                  id="pr-wbs"
                  popoverWidth="wide"
                  options={wbsComboboxOptions}
                  value={selectedWbs?.id ?? ""}
                  onValueChange={onWbsChange}
                  placeholder="Elegir partida…"
                  searchPlaceholder="Buscar por código o nombre…"
                  disabled={isEdit || pending}
                />
              )}
              {isEdit && <p className="text-xs text-muted-foreground">La partida se conserva al editar.</p>}
              {selectedWbs?.availableSaldo != null && (
                <p className="text-xs text-muted-foreground">
                  Saldo de la partida · {formatDecimalArFromString(selectedWbs.availableSaldo)}{" "}
                  {selectedWbs.budgetCurrency}
                </p>
              )}
              {selectedWbs?.budgetWarning && (
                <p className={procurementAmberCalloutClass} role="status">
                  {selectedWbs.budgetWarning}
                </p>
              )}
              {selectedWbs?.wouldExceedBudget && (
                <p className="text-xs text-destructive">La partida está cerca del límite o ya lo superó.</p>
              )}
            </div>
          )}
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="neededByDate">Fecha requerida{!requireNeededByDate && " (opcional)"}</Label>
            <Input
              id="neededByDate"
              name="neededByDate"
              type="date"
              required={requireNeededByDate}
              aria-required={requireNeededByDate}
              value={neededByDateValue}
              onChange={(event) => {
                setNeededByDateValue(event.target.value);
                setReviewedSnapshot(null);
              }}
              disabled={pending}
              className="w-full min-w-0 max-w-full px-2"
            />
          </div>
        </div>

        {referencesCleared && (
          <p role="status" className={procurementAmberCalloutClass}>
            Cambiaste de partida. Conservamos las descripciones y cantidades como carga manual. Revisá las unidades o
            elegí los insumos del nuevo presupuesto.
          </p>
        )}
        {readOnlyLines ? (
          <ul className="divide-y rounded-lg border text-sm">
            {initialValues?.lines?.map((line, index) => (
              <li key={index} className="flex flex-wrap justify-between gap-2 p-3">
                <div className="min-w-0 break-words">
                  {line.description}
                  <p className="text-xs text-muted-foreground">
                    {[line.wbsNodeCode, line.wbsNodeName].filter(Boolean).join(" — ") || "Sin partida registrada"}
                  </p>
                </div>
                <span>
                  {formatQtyDisplay(line.quantity)} {line.unit}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <fieldset disabled={pending} className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">¿Qué necesitás en obra?</h2>
              {apuCoverage.remainingWithShortfallCount > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-11 md:min-h-9"
                  onClick={addShortfallLines}
                >
                  Agregar faltantes ({apuCoverage.remainingWithShortfallCount})
                </Button>
              )}
            </div>
            {lines.map((line, index) => {
              const apu = apuCatalog.find((item) => item.id === line.costAnalysisLineId);
              const comparable = apu && matchesRequestUnit(line.unit, apu);
              const estimate = comparable ? computeApuLineEstimatedAmount(line.quantity, apu.unitCost) : null;
              return (
                <section
                  key={line.rowKey}
                  aria-label={`Línea ${index + 1}`}
                  className="min-w-0 space-y-3 rounded-lg border bg-card p-3"
                >
                  {(apuCatalog.length > 0 || lines.length > 1) && (
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-medium">
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        {apuCatalog.length > 0 && (
                          <>
                            <Label htmlFor={`pr-apu-${line.rowKey}`} className="sr-only">
                              Insumo APU (opcional)
                            </Label>
                            <SearchableCombobox
                              id={`pr-apu-${line.rowKey}`}
                              popoverWidth="wide"
                              options={apuComboboxOptions(availableApuLinesForRow(apuCatalog, lines, line.rowKey))}
                              value={line.costAnalysisLineId ?? ""}
                              onValueChange={(v) => applyApuOnLine(line.rowKey, v === SEARCHABLE_NONE ? null : v)}
                              placeholder="Completar desde el presupuesto…"
                              searchPlaceholder="Buscar insumo…"
                              disabled={pending}
                            />
                          </>
                        )}
                      </div>
                      {lines.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-11 shrink-0 text-muted-foreground hover:text-destructive md:size-10"
                          onClick={() => removeLine(line.rowKey)}
                          aria-label={`Quitar línea ${index + 1}`}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </div>
                  )}
                  <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_10rem] [&>div]:min-w-0">
                    <div className="col-span-2 space-y-1.5 sm:col-span-1">
                      <Label htmlFor={`description-${line.rowKey}`}>Descripción / material</Label>
                      <Input
                        id={`description-${line.rowKey}`}
                        value={line.description}
                        placeholder="Ej. Cemento de 50 kg"
                        onChange={(e) => updateLine(line.rowKey, { description: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`quantity-${line.rowKey}`}>Cantidad</Label>
                      <DecimalInput
                        key={line.costAnalysisLineId ?? "manual"}
                        precision={4}
                        id={`quantity-${line.rowKey}`}
                        value={line.quantity}
                        aria-describedby={apu && comparable ? `quantity-hint-${line.rowKey}` : undefined}
                        onValueChange={(v) => updateLine(line.rowKey, { quantity: v })}
                        placeholder="Cantidad"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`unit-${line.rowKey}`}>Unidad</Label>
                      <UnitSelect
                        id={`unit-${line.rowKey}`}
                        value={requireAudioReview ? line.unit : line.unit || selectedWbs?.budgetUnit || "un"}
                        onChange={(v) => updateLine(line.rowKey, { unit: v })}
                      />
                    </div>
                  </div>
                  {apu &&
                    (comparable ? (
                      <div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
                        <span id={`quantity-hint-${line.rowKey}`}>{apuCommitmentHintText(apu, formatQtyDisplay, budgetUnitLabel)}</span>
                        {apu.unitCost && (
                          <span>
                            Ref. {formatDecimalArFromString(apu.unitCost)} {selectedWbs?.budgetCurrency}/{apu.unit}
                            {estimate &&
                              ` · Est. ${formatDecimalArFromString(estimate)} ${selectedWbs?.budgetCurrency ?? ""}`}
                          </span>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-amber-800 dark:text-amber-300" role="status">
                        La referencia está en {apu.unit}. Revisá la unidad antes de guardar.
                      </p>
                    ))}
                </section>
              );
            })}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="outline" size="sm" className="min-h-11 md:min-h-10" onClick={addEmptyLine}>
                + Agregar insumo
              </Button>
              {draftEstimateTotal && selectedWbs?.budgetCurrency ? (
                <p className="text-sm font-medium tabular-nums">
                  Estimado · {formatDecimalArFromString(draftEstimateTotal)} {selectedWbs.budgetCurrency}
                </p>
              ) : selectedWbs && coverageHint ? (
                <p className="text-xs text-muted-foreground">{coverageHint}</p>
              ) : null}
            </div>
          </fieldset>
        )}

        <div className="grid items-start gap-3 sm:grid-cols-2">
          <details className="group rounded-lg border bg-card" open={Boolean(initialValues?.notes) || undefined}>
            <summary className="flex min-h-11 cursor-pointer items-center justify-between px-3 text-sm font-medium">
              Notas{notesValue.trim() ? " (1)" : ""}
              <span className="text-xs text-muted-foreground group-open:hidden">
                {notesValue.trim() ? "Ver" : "Agregar"}
              </span>
            </summary>
            <div className="px-3 pb-3">
              <Label htmlFor="notes" className="sr-only">
                Notas
              </Label>
              <AutoGrowTextarea
                id="notes"
                name="notes"
                placeholder="Indicaciones para Compras…"
                disabled={pending}
                value={notesValue}
                onChange={(event) => {
                  setNotesValue(event.target.value);
                  setReviewedSnapshot(null);
                }}
              />
            </div>
          </details>
          {extraSections}
        </div>

        {requireAudioReview ? (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={audioReviewed}
              disabled={
                pending ||
                !wbsNodeId ||
                !neededByDateValue ||
                lines.some((line) => !line.description.trim() || !line.quantity.trim() || !line.unit.trim())
              }
              onChange={(event) => setReviewedSnapshot(event.target.checked ? reviewSnapshot : null)}
            />
            Revisé la partida, los renglones, unidades, cantidades y fecha. Guardar crea solo un borrador.
          </label>
        ) : null}
        {error && (
          <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        {!isEdit && (
          <p className="text-xs text-muted-foreground">
            {itemCount} {itemCount === 1 ? "ítem" : "ítems"} · Revisá el borrador antes de enviarlo a Compras.
          </p>
        )}
        <div className={PROCUREMENT_FORM_ACTIONS_CLASS}>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 md:min-h-9"
            disabled={pending}
            onClick={onCancel ?? (() => router.back())}
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            className="min-h-11 md:min-h-9"
            data-testid={isEdit ? "purchase-request-edit-submit" : "purchase-request-create-submit"}
            disabled={pending || (requireAudioReview && !audioReviewed) || (!readOnlyLines && !selectedWbs)}
          >
            {pending ? "Guardando…" : isEdit ? "Guardar cambios" : "Guardar borrador"}
          </Button>
        </div>
      </form>
    </div>
  );
}
