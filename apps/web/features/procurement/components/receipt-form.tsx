"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  PROCUREMENT_FORM_ACTIONS_CLASS,
  PROCUREMENT_FORM_FIELDS_CLASS,
  PROCUREMENT_FORM_PAGE_CLASS,
} from "../lib/procurement-form-layout";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmAlertDialog } from "@/components/ui/reason-alert-dialog";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toIsoDateInTimeZone } from "@bloqer/utils";
import {
  createPurchaseReceiptAction,
  updatePurchaseReceiptAction,
  confirmPurchaseReceiptAction,
  cancelPurchaseReceiptAction,
} from "@/app/(app)/proyectos/[id]/ordenes-compra/actions";
import {
  buildReceiptLines,
  receiptProgress,
  receiptQuantity,
  type ReceiptLine,
  type ReceiptOrderItem,
  type ReceiptDraftItem,
} from "../lib/receipt-quantities";
import { DecimalInput } from "@/components/ui/decimal-input";
import { isPositiveQty, compareQty } from "@/lib/format-money";
import { useIdempotencyKey } from "@/lib/use-idempotency-key";
import { procurementActionBtnClass } from "@/features/procurement/lib/procurement-ui";
import { useProcurementAction } from "../lib/use-procurement-action";
import { ReceiptDocumentAssistant } from "./receipt-document-assistant";
import type { ReceiptDocumentPrefill } from "../lib/receipt-document-mapping";

function todayLocalInputDate(): string {
  return toIsoDateInTimeZone();
}

export type WarehouseOption = { id: string; name: string };

type CreateProps = {
  mode?: "create";
  projectId: string;
  purchaseOrderId: string;
  purchaseOrderCode: string;
  supplierName: string;
  poLines: ReceiptOrderItem[];
  warehouseOptions?: WarehouseOption[];
  extraSections?: ReactNode;
  evidenceFiles?: File[];
  onCreated?: (id: string) => Promise<{ navigate?: boolean; message?: string } | void>;
  onDocumentApplied?: (file: File) => void;
};

type EditProps = {
  mode: "edit";
  projectId: string;
  purchaseOrderId: string;
  purchaseOrderCode: string;
  receiptId: string;
  supplierName: string;
  poLines: ReceiptOrderItem[];
  warehouseOptions?: WarehouseOption[];
  initialReceiptDate: string;
  initialNotes: string | null;
  initialWarehouseId: string | null;
  initialLines: ReceiptDraftItem[];
  initialUpdatedAt: string;
  extraSections?: ReactNode;
};

export type ReceiptFormProps = CreateProps | EditProps;

function ReceiptQtyInput({
  line,
  index,
  onChange,
}: {
  line: ReceiptLine;
  index: number;
  onChange: (index: number, value: string) => void;
}) {
  const inputId = `receipt-qty-${line.key}`;
  return (
    <div className="min-w-0 flex-1 space-y-1 md:space-y-0">
      <Label htmlFor={inputId} className="text-sm font-semibold md:sr-only">
        Cantidad recibida
      </Label>
      <DecimalInput
        id={inputId}
        value={line.quantityReceived}
        onValueChange={(v) => onChange(index, v)}
        scale={/\.\d{2}\d*[1-9]/.test(line.quantityReceived) ? 4 : 2}
        precision={4}
        placeholder="0,00"
        className="h-11 min-h-11 text-base tabular-nums md:h-8 md:min-h-8 md:text-sm"
        aria-label={`Cantidad recibida de ${line.description}${line.split ? `, renglón ${index + 1}` : ""}`}
      />
    </div>
  );
}

type PendingAction = "save" | "confirm" | "cancel" | null;

const receiptRowColumns =
  "md:grid-cols-[minmax(0,1.6fr)_minmax(0,0.9fr)_minmax(10rem,1.2fr)_minmax(0,0.9fr)] md:gap-3 md:px-3";

export function ReceiptForm(props: ReceiptFormProps) {
  const isEdit = props.mode === "edit";
  const { projectId, purchaseOrderId, purchaseOrderCode, poLines, warehouseOptions = [], extraSections } = props;

  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending: isPending, run: startTransition, isRunning } = useProcurementAction();
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => {
      const disconnected = navigator.onLine === false;
      setOffline(disconnected);
      if (disconnected && !isPending) setCancelOpen(false);
    };
    update();
    window.addEventListener("offline", update);
    window.addEventListener("online", update);
    return () => {
      window.removeEventListener("offline", update);
      window.removeEventListener("online", update);
    };
  }, [isPending]);
  const [error, setError] = useState<string | null>(null);
  const [receiptDate, setReceiptDate] = useState(isEdit ? props.initialReceiptDate : todayLocalInputDate());
  const version = useRef(isEdit ? props.initialUpdatedAt : "");
  const [pendingFile, setPendingFile] = useState(false);
  const [appliedFile, setAppliedFile] = useState<File | null>(null);
  const [review, setReview] = useState<"attached" | "removed" | null>(null);
  const [createdReceiptId, setCreatedReceiptId] = useState<string | null>(null);
  const createdReceiptRef = useRef<string | null>(null);
  const [warehouseId, setWarehouseId] = useState<string>(
    isEdit && props.initialWarehouseId ? props.initialWarehouseId : "__none__",
  );
  // Keep the key after a lost response or a failed attachment. Retrying must not create another receipt.
  const { idempotencyKey } = useIdempotencyKey();
  const actionBtn = procurementActionBtnClass;

  const [lines, setLines] = useState<ReceiptLine[]>(() =>
    buildReceiptLines(poLines, isEdit ? props.initialLines : undefined),
  );

  const progress = receiptProgress(lines);
  const warehouse = warehouseOptions.find(option => option.id === warehouseId);
  const unavailableWarehouse = warehouseId !== "__none__" && !warehouse;
  const onlyItem = progress.count === 1 ? lines[0] : undefined;
  const coverage = progress.selected === 0 ? "Sin cantidades" : progress.exceeds ? "Supera el saldo" :
    progress.pendingCount ? "Entrega parcial" : "Cubre todo el pendiente";
  const needsWarehouse = progress.requiresWarehouse && (warehouseId === "__none__" || unavailableWarehouse);
  const coverageStyle = progress.exceeds || (progress.pendingCount > 0 && progress.selected > 0)
    ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
    : progress.selected ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
      : "bg-muted text-muted-foreground";
  const hasSplit = lines.some((line) => line.split);
  const files = isEdit ? [] : (props.evidenceFiles ?? []);
  const evidenceCount = files.length;
  const attachment = appliedFile && files.includes(appliedFile) ? "attached" : "removed";
  const documentReviewed = review === attachment;
  const disableSave = offline || isPending || pendingFile || unavailableWarehouse || (appliedFile !== null && !documentReviewed);

  function invalidateReview() {
    setReview(null);
    setError(null);
  }

  function updateQty(i: number, value: string) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, quantityReceived: value } : l)));
    invalidateReview();
  }

  function setAllQuantities(complete: boolean) {
    if (hasSplit) return;
    setLines((previous) => previous.map((line) => ({ ...line, quantityReceived: complete ? line.remaining : "0" })));
    invalidateReview();
  }

  function applyDocument(value: ReceiptDocumentPrefill, file: File) {
    if (props.mode === "edit" || isRunning() || createdReceiptRef.current) return;
    setLines(buildReceiptLines(poLines, undefined, value.quantities));
    setReceiptDate(value.receiptDate ?? "");
    setAppliedFile(file);
    setReview(null);
    setError(null);
    props.onDocumentApplied?.(file);
  }

  function validateActiveLines(): ReceiptLine[] | null {
    if (pendingFile || unavailableWarehouse) return null;
    if (appliedFile !== null && !documentReviewed) {
      setError("Revisá la fecha, las cantidades y el depósito antes de guardar el borrador.");
      return null;
    }
    const activeLines = lines.filter((l) => isPositiveQty(l.quantityReceived));
    if (lines.some((line) => line.quantityReceived.trim() && compareQty(line.quantityReceived, "0") < 0)) {
      setError("Las cantidades recibidas no pueden ser negativas");
      return null;
    }
    if (activeLines.length === 0) {
      setError("Ingresá al menos una cantidad mayor a cero.");
      return null;
    }
    // The service applies the company's tolerance against the current OC quantities.
    return activeLines;
  }

  function readHeader(form: HTMLFormElement) {
    const fd = new FormData(form);
    return {
      receiptDate: fd.get("receiptDate") as string,
      notes: ((fd.get("notes") as string) || null) as string | null,
      warehouseId: warehouseId === "__none__" ? null : warehouseId,
    };
  }

  function payloadLines(activeLines: ReceiptLine[]) {
    return activeLines.map((l) => ({
      purchaseOrderLineId: l.purchaseOrderLineId,
      quantityReceived: l.quantityReceived,
      notes: l.notes,
    }));
  }

  async function finishCreatedReceipt(id: string) {
    const onCreated = props.mode !== "edit" ? props.onCreated : undefined;
    let created: { navigate?: boolean; message?: string } | void;
    try {
      created = await onCreated?.(id);
    } catch {
      setError(
        "La recepción quedó guardada. No se pudo completar la carga de archivos. Podés reintentar sobre la misma recepción.",
      );
      return;
    }
    if (created?.message) toast.warning(created.message);
    if (created?.navigate === false) return;
    router.push(`/proyectos/${projectId}/recepciones/${id}`);
    router.refresh();
  }

  function handleCreateSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (offline || isRunning()) return;
    if (createdReceiptRef.current) return;
    setError(null);
    const activeLines = validateActiveLines();
    if (!activeLines) return;
    const header = readHeader(e.currentTarget);

    setPendingAction("save");
    startTransition(async () => {
      try {
        const res = await createPurchaseReceiptAction(projectId, {
          purchaseOrderId,
          warehouseId: header.warehouseId,
          receiptDate: header.receiptDate,
          notes: header.notes,
          idempotencyKey,
          lines: payloadLines(activeLines),
        });
        if ("error" in res) {
          setError(res.error);
          return;
        }
        createdReceiptRef.current = res.id;
        setCreatedReceiptId(res.id);
        await finishCreatedReceipt(res.id);
      } catch {
        setError(
          "No se pudo comprobar el resultado. Reintentá con los mismos datos. Se conserva la operación para evitar duplicados.",
        );
      } finally {
        setPendingAction(null);
      }
    });
  }

  function handleSaveDraft(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (offline || isRunning()) return;
    if (!isEdit) return;
    setError(null);
    const activeLines = validateActiveLines();
    if (!activeLines) return;
    const header = readHeader(e.currentTarget);
    const { receiptId } = props;

    setPendingAction("save");
    startTransition(async () => {
      try {
        const res = await updatePurchaseReceiptAction(
          receiptId,
          projectId,
          purchaseOrderId,
          {
            warehouseId: header.warehouseId,
            receiptDate: header.receiptDate,
            notes: header.notes,
            lines: payloadLines(activeLines),
          },
          version.current,
        );
        if ("error" in res) {
          setError(res.error);
          return;
        }
        version.current = res.updatedAt;
        toast.success("Borrador actualizado");
        router.refresh();
      } catch {
        setError("No se pudo verificar el guardado. Recargá para revisar el borrador.");
      } finally {
        setPendingAction(null);
      }
    });
  }

  function handleConfirm() {
    if (offline || isRunning()) return;
    if (!isEdit || needsWarehouse) return;
    const form = formRef.current;
    if (!form) return;
    if (!form.reportValidity()) return;
    setError(null);
    const activeLines = validateActiveLines();
    if (!activeLines) return;
    const header = readHeader(form);
    const { receiptId } = props;

    setPendingAction("confirm");
    startTransition(async () => {
      try {
        const saved = await updatePurchaseReceiptAction(
          receiptId,
          projectId,
          purchaseOrderId,
          {
            warehouseId: header.warehouseId,
            receiptDate: header.receiptDate,
            notes: header.notes,
            lines: payloadLines(activeLines),
          },
          version.current,
        );
        if ("error" in saved) {
          setError(saved.error);
          return;
        }
        version.current = saved.updatedAt;
        const confirmed = await confirmPurchaseReceiptAction(receiptId, projectId, purchaseOrderId, saved.updatedAt);
        if ("error" in confirmed) {
          setError(`Se guardó el borrador, pero no se pudo confirmar. ${confirmed.error}`);
          return;
        }
        if (confirmed.autoDraftApWarning) {
          toast.warning(confirmed.autoDraftApWarning);
        } else {
          toast.success("Recepción confirmada");
        }
        router.refresh();
      } catch {
        setError("No se pudo verificar la confirmación. Recargá para revisar la recepción.");
      } finally {
        setPendingAction(null);
      }
    });
  }

  function handleAnular() {
    if (offline || isRunning()) return;
    if (!isEdit) return;
    const { receiptId } = props;
    setError(null);
    setPendingAction("cancel");
    startTransition(async () => {
      try {
        const res = await cancelPurchaseReceiptAction(receiptId, projectId, purchaseOrderId, version.current);
        if ("error" in res) {
          setError(res.error);
          return;
        }
        toast.success("Recepción anulada");
        setCancelOpen(false);
        router.push(`/proyectos/${projectId}/ordenes-compra/${purchaseOrderId}`);
        router.refresh();
      } catch {
        setError("No se pudo verificar la anulación. Recargá para revisar la recepción.");
      } finally {
        setPendingAction(null);
      }
    });
  }

  if (!isEdit && createdReceiptId) {
    return (
      <div className="rounded-lg border bg-card p-4 sm:p-6 space-y-3">
        <p role="status" className="font-medium">
          Recepción creada correctamente.
        </p>
        <p className="text-sm text-muted-foreground">
          {isPending
            ? evidenceCount
              ? "Completando la carga de archivos…"
              : "Abriendo el borrador…"
            : "La recepción quedó guardada. Podés abrirla para continuar."}
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href={`/proyectos/${projectId}/recepciones/${createdReceiptId}`}>Ver recepción</a>
          </Button>
          {props.onCreated && (!isPending || Boolean(evidenceCount || error)) && (
            <Button
              type="button"
              disabled={isPending}
              onClick={() => {
                if (isRunning()) return;
                setError(null);
                startTransition(() => finishCreatedReceipt(createdReceiptId));
              }}
            >
              Reintentar carga de archivos
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (lines.length === 0) {
    return (
      <div className="rounded-lg border bg-card p-6">
        <p className="text-sm text-muted-foreground">
          No hay cantidades pendientes de recepcionar en esta orden de compra.
        </p>
      </div>
    );
  }

  const defaultNotes = isEdit ? (props.initialNotes ?? "") : "";

  return (
    <div className={`${PROCUREMENT_FORM_PAGE_CLASS} rounded-xl border bg-card p-4 sm:p-5`}>
      <form
        ref={formRef}
        onSubmit={isEdit ? handleSaveDraft : handleCreateSubmit}
        className={PROCUREMENT_FORM_FIELDS_CLASS}
      >
        <fieldset disabled={isPending} className="min-w-0 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="text-xs font-medium text-muted-foreground">{purchaseOrderCode} · Proveedor</p>
              <p className="text-base font-semibold">{props.supplierName}</p>
            </div>
            {props.mode !== "edit" && props.onDocumentApplied && (
              <ReceiptDocumentAssistant
                projectId={projectId}
                purchaseOrderId={purchaseOrderId}
                lines={poLines.filter((line) => progress.pending.has(line.id))}
                disabled={isPending}
                onApply={applyDocument}
                onPendingFileChange={setPendingFile}
                onKeepOriginal={(file) => {
                  if (isRunning() || createdReceiptRef.current) return;
                  props.onDocumentApplied?.(file);
                  setReview(null);
                }}
              />
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="receiptDate">Fecha de recepción</Label>
              <Input
                id="receiptDate"
                name="receiptDate"
                type="date"
                required
                value={receiptDate}
                onChange={(event) => {
                  setReceiptDate(event.target.value);
                  invalidateReview();
                }}
              />
            </div>
            <div className="min-w-0 space-y-1">
              {(warehouseOptions.length > 0 || unavailableWarehouse) && (
                <>
                  <Label htmlFor="receipt-warehouse">Depósito destino</Label>
                  <Select
                    value={warehouseId}
                    disabled={isPending}
                    onValueChange={(value) => {
                      setWarehouseId(value);
                      invalidateReview();
                    }}
                  >
                    <SelectTrigger id="receipt-warehouse" className="w-full [&>span]:truncate">
                      <SelectValue placeholder="Seleccionar depósito" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Sin depósito</SelectItem>
                      {unavailableWarehouse && (
                        <SelectItem value={warehouseId} disabled>
                          Depósito no disponible
                        </SelectItem>
                      )}
                      {warehouseOptions.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          {w.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </>
              )}
              <p
                className={`text-xs ${needsWarehouse || unavailableWarehouse ? "font-medium text-amber-800 dark:text-amber-300" : "text-muted-foreground"}`}
                role="status"
              >
                {unavailableWarehouse
                  ? "El depósito guardado ya no está disponible. Revisá el destino antes de guardar."
                  : needsWarehouse
                    ? warehouseOptions.length
                      ? "Elegí un depósito para confirmar el ingreso a stock. Podés guardar el borrador sin elegirlo."
                      : "Para confirmar productos necesitás un depósito habilitado. Revisá Inventario o pedí acceso."
                    : progress.requiresWarehouse
                      ? "Al confirmar, los productos ingresan a este depósito."
                      : progress.selected === 0
                        ? "Ingresá las cantidades que llegaron."
                        : "Las líneas sin producto asociado no generan stock."}
              </p>
            </div>
          </div>

          <section className="space-y-3" aria-labelledby="delivery-quantities">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 id="delivery-quantities" className="font-semibold">
                  ¿Qué llegó?
                </h2>
                <p className="text-xs text-muted-foreground">Ajustá lo recibido y dejá en cero lo que falta.</p>
              </div>
              {!hasSplit && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 md:min-h-9"
                    disabled={lines.every((line) => compareQty(line.quantityReceived, line.remaining) === 0)}
                    onClick={() => setAllQuantities(true)}
                  >
                    Completar todo
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 md:min-h-9"
                    disabled={lines.every((line) => compareQty(line.quantityReceived, "0") === 0)}
                    onClick={() => setAllQuantities(false)}
                  >
                    Poner en cero
                  </Button>
                </div>
              )}
            </div>
            <div className="md:overflow-hidden md:rounded-lg md:border">
              <div
                aria-hidden
                className={`hidden border-b bg-muted/50 py-2 text-xs font-medium text-muted-foreground md:grid ${receiptRowColumns}`}
              >
                <span>Ítem de la OC</span>
                <span>Pendiente</span>
                <span>Recibido ahora</span>
                <span className="text-right">Queda</span>
              </div>
              <ul aria-label="Líneas de la recepción" className="space-y-3 md:divide-y md:space-y-0">
                {lines.map((line, i) => {
                  const balance = progress.pending.get(line.purchaseOrderLineId)!;
                  const over = compareQty(balance, "0") < 0;
                  const complete = compareQty(balance, "0") === 0;
                  return (
                    <li
                      key={line.key}
                      className={`grid grid-cols-2 items-center gap-2 rounded-lg border p-3 text-sm md:rounded-none md:border-0 md:py-3 ${receiptRowColumns}`}
                    >
                      <div className="col-span-2 min-w-0 [overflow-wrap:anywhere] md:col-span-1">
                        <p className="font-medium leading-snug">{line.description}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Pedido {receiptQuantity(line.ordered, line.unit)}
                          {isPositiveQty(line.previouslyReceived) &&
                            ` · Ya recibido ${receiptQuantity(line.previouslyReceived, line.unit)}`}
                          {line.stock && " · Stock"}
                        </p>
                        {line.split && (
                          <p className="text-xs text-muted-foreground">
                            Saldo compartido entre renglones del mismo ítem.
                          </p>
                        )}
                        {line.notes && <p className="mt-1 text-xs">{line.notes}</p>}
                      </div>
                      <div className="min-w-0 tabular-nums [overflow-wrap:anywhere]">
                        <span className="block text-xs text-muted-foreground md:sr-only">Pendiente</span>
                        {receiptQuantity(line.remaining, line.unit)}
                      </div>
                      <div className="col-span-2 row-start-3 flex min-w-0 items-end gap-2 md:col-span-1 md:row-auto md:items-center">
                        <ReceiptQtyInput line={line} index={i} onChange={updateQty} />
                        {lines.length > 1 && !line.split && (
                          <Button
                            type="button"
                            variant="ghost"
                            className="h-11 shrink-0 px-2 text-xs md:h-10"
                            aria-label={`${isPositiveQty(line.quantityReceived) ? "Omitir" : "Completar"} ${line.description}`}
                            onClick={() => updateQty(i, isPositiveQty(line.quantityReceived) ? "0" : line.remaining)}
                          >
                            {isPositiveQty(line.quantityReceived) ? "Omitir" : "Todo"}
                          </Button>
                        )}
                      </div>
                      <div
                        className={`min-w-0 text-right font-medium tabular-nums [overflow-wrap:anywhere] ${over ? "text-amber-800 dark:text-amber-300" : complete ? "text-emerald-700 dark:text-emerald-300" : ""}`}
                      >
                        {!over && <span className="block text-xs text-muted-foreground md:sr-only">Queda</span>}
                        {over
                          ? `Exceso de ${receiptQuantity(balance.slice(1), line.unit)}`
                          : complete
                            ? "Completo"
                            : receiptQuantity(balance, line.unit)}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="hidden flex-wrap items-center justify-between gap-2 text-sm md:flex" role="status">
              <span className="font-medium">
                {progress.count === 1
                  ? progress.selected
                    ? "1 ítem en esta entrega"
                    : "Sin cantidades recibidas"
                  : `${progress.selected} de ${progress.count} ítems en esta entrega`}
              </span>
              {progress.exceeds ? (
                <span className="text-amber-800 dark:text-amber-300">
                  Hay cantidades por encima del saldo. Se verificará la tolerancia de la empresa al guardar.
                </span>
              ) : (
                progress.selected > 0 && (
                  <span className="text-muted-foreground">
                    {coverage}
                  </span>
                )
              )}
            </div>
          </section>

          <div className="divide-y rounded-lg border px-3 text-sm">
            {extraSections && (
              <details open={evidenceCount > 0 || undefined}>
                <summary className="cursor-pointer py-3 font-medium">
                  Adjuntar foto o remito{evidenceCount > 0 && ` (${evidenceCount})`}
                </summary>
                <div className="pb-3">{extraSections}</div>
              </details>
            )}
            <details open={Boolean(defaultNotes) || undefined}>
              <summary className="cursor-pointer py-3 font-medium">Notas de la entrega</summary>
              <div className="pb-3">
                <Label htmlFor="notes" className="sr-only">
                  Notas (opcional)
                </Label>
                <Textarea id="notes" name="notes" rows={2} defaultValue={defaultNotes} onChange={invalidateReview} />
              </div>
            </details>
          </div>

          {appliedFile && attachment === "removed" && (
            <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">
              Quitaste el remito que se usó para completar los datos. Revisá los valores de nuevo antes de guardar sin
              ese archivo.
            </p>
          )}
          {appliedFile && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={documentReviewed}
                onChange={(event) => setReview(event.target.checked ? attachment : null)}
              />
              Revisé la fecha, las cantidades y el depósito contra el remito. Guardar sólo crea el borrador.
            </label>
          )}
          {pendingFile && (
            <p className="text-sm text-muted-foreground" role="status">
              Aplicá el remito, adjuntalo para carga manual o cerrá la lectura antes de guardar.
            </p>
          )}
          {error && !cancelOpen && (
            <p className="rounded bg-destructive/10 p-3 text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <div className="space-y-2">
            <section
              aria-label="Resumen de la entrega"
              className="space-y-2 rounded-xl border bg-muted/25 p-3 text-sm md:hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">{purchaseOrderCode}</h2>
                <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${coverageStyle}`}>
                  {coverage}
                </span>
              </div>
              <dl aria-live="polite" aria-atomic="true" className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5 border-t pt-2 [&_dd]:text-right [&_dd]:font-medium [&_dd]:tabular-nums [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted-foreground">
                <dt>En esta entrega</dt>
                <dd>{onlyItem
                  ? receiptQuantity(progress.totals.get(onlyItem.purchaseOrderLineId) ?? "0", onlyItem.unit)
                  : `${progress.selected} de ${progress.count} ítems`}</dd>
                {!progress.exceeds && onlyItem ? (
                  <>
                    <dt>Por recibir</dt>
                    <dd>{receiptQuantity(progress.pending.get(onlyItem.purchaseOrderLineId)!, onlyItem.unit)}</dd>
                  </>
                ) : !onlyItem && (
                  <>
                    <dt>Con saldo pendiente</dt>
                    <dd>{progress.pendingCount === 1 ? "1 ítem" : `${progress.pendingCount} ítems`}</dd>
                  </>
                )}
                {(progress.requiresWarehouse || unavailableWarehouse) && (
                  <>
                    <dt>Depósito</dt>
                    <dd>
                      {warehouse ? warehouse.name : (warehouseOptions.length > 0 || unavailableWarehouse) ? (
                        <button type="button" className="min-h-11 text-right text-amber-800 underline underline-offset-4 dark:text-amber-300"
                          onClick={() => {
                            const control = formRef.current?.querySelector<HTMLButtonElement>("#receipt-warehouse");
                            control?.focus({ preventScroll: true });
                            control?.scrollIntoView({ block: "center" });
                          }}>
                          {unavailableWarehouse ? "Revisar depósito" : "Elegir depósito"}
                        </button>
                      ) : <span className="text-amber-800 dark:text-amber-300">Sin depósito habilitado</span>}
                    </dd>
                  </>
                )}
              </dl>
              {progress.exceeds && (
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  Se verificará la tolerancia de la empresa al guardar.
                </p>
              )}
            </section>
            {offline ? <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
              Sin conexión. Mantené abierta esta pestaña y conservá el remito. Cuando vuelva la señal, revisá los datos y guardá el borrador.
            </p> : <p className="text-xs text-muted-foreground">
              {isEdit
                ? "Al confirmar se actualiza lo recibido en la OC. La factura se revisa por separado."
                : "Guardá el borrador para revisarlo. La OC y el stock se actualizan recién al confirmar."}
            </p>}
          </div>
          <div className={`${PROCUREMENT_FORM_ACTIONS_CLASS} !static`}>
            {isEdit ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  className={`${actionBtn} text-destructive sm:mr-auto`}
                  disabled={offline || isPending}
                  onClick={() => {
                    setError(null);
                    setCancelOpen(true);
                  }}
                >
                  {pendingAction === "cancel" ? "Anulando…" : "Anular recepción"}
                </Button>
                <Button type="submit" variant="outline" className={actionBtn} disabled={disableSave}>
                  {pendingAction === "save" ? "Guardando…" : "Guardar borrador"}
                </Button>
                <Button
                  type="button"
                  className={actionBtn}
                  disabled={disableSave || needsWarehouse}
                  onClick={handleConfirm}
                >
                  {pendingAction === "confirm" ? "Confirmando…" : "Confirmar recepción"}
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="outline" disabled={isPending} onClick={() => router.back()}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={disableSave}>
                  {pendingAction === "save" ? "Guardando…" : "Guardar borrador"}
                </Button>
              </>
            )}
          </div>
        </fieldset>
      </form>
      <ConfirmAlertDialog
        open={cancelOpen}
        onOpenChange={(open) => {
          if (!isRunning()) {
            setCancelOpen(open);
            setError(null);
          }
        }}
        title="Anular recepción en borrador"
        confirmLabel="Anular recepción"
        variant="destructive"
        pending={isPending}
        description={
          <div className="space-y-2">
            <p>La recepción quedará anulada. Podés crear otra si necesitás corregir el registro.</p>
            {error ? (
              <p className="text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        }
        onConfirm={handleAnular}
      />
    </div>
  );
}
