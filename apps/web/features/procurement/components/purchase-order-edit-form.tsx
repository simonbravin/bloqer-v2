"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DEFAULT_IIBB_PERCEPTION_RATE_PCT } from "@bloqer/domain";
import { compareDecimal } from "@bloqer/utils";
import type { PurchaseOrderView } from "@bloqer/services";
import type { VarianceSettings } from "@bloqer/services/purchase-variance-pure";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ManualFxField } from "@/features/finance/components/manual-fx-field";
import { AutoGrowTextarea } from "@/components/ui/auto-grow-textarea";
import { PROCUREMENT_FORM_ACTIONS_CLASS, PROCUREMENT_FORM_FIELDS_CLASS, PROCUREMENT_FORM_PAGE_CLASS } from "@/features/procurement/lib/procurement-form-layout";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { CONTACT_PICKER_SEARCH_PLACEHOLDER, toSearchableOptions } from "@/lib/searchable-options";
import { toDateInput } from "@/lib/date-input";
import { isPositiveQty } from "@/lib/format-money";
import {
  DEFAULT_PURCHASE_ORDER_LINE,
  PurchaseOrderLinesEditor,
  type PurchaseOrderLine,
  type ProductOption,
  type WbsOption,
} from "./purchase-order-lines-editor";
import { updatePurchaseOrderAction } from "@/app/(app)/proyectos/[id]/ordenes-compra/actions";
import type { ProcurementDocumentReview } from "@bloqer/validators";
import type { SupplierOption } from "./purchase-order-form";
import { purchaseOrderPreview } from "../lib/purchase-order-preview";
import { useProcurementAction } from "../lib/use-procurement-action";

interface Props {
  projectId: string;
  order: PurchaseOrderView;
  review: ProcurementDocumentReview;
  suppliers: SupplierOption[];
  wbsOptions: WbsOption[];
  productOptions?: ProductOption[];
  /** Show emergency reason only for direct OC when policy + OWNER/ADMIN. */
  allowEmergencyDirectPo?: boolean;
  varianceSettings?: VarianceSettings;
}

export function PurchaseOrderEditForm({
  projectId,
  order,
  review,
  suppliers,
  wbsOptions,
  productOptions = [],
  allowEmergencyDirectPo = false,
  varianceSettings,
}: Props) {
  const router = useRouter();
  const { pending: isPending, run: startTransition, isRunning } = useProcurementAction();
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [supplierContactId, setSupplierContactId] = useState(order.supplierContactId);
  const [fxRate, setFxRate] = useState(order.fxRate ?? "");
  const awardLocked = Boolean(order.purchaseRequestId);
  const [lines, setLines] = useState<PurchaseOrderLine[]>(
    order.lines.length > 0
      ? order.lines.map((l) => ({
          id: l.id,
          originalMoney: { quantity: l.quantity, unitPrice: l.unitPrice, taxRate: l.taxRate, discountPct: l.discountPct ?? "0", lineSubtotal: l.lineSubtotal, lineTax: l.lineTax, lineTotal: l.lineTotal },
          wbsNodeId:   l.wbsNodeId,
          productId:   l.productId ?? null,
          costAnalysisLineId: l.costAnalysisLineId ?? null,
          costType: (l.costType as PurchaseOrderLine["costType"]) ?? "MATERIAL",
          purchaseRequestLineId: l.purchaseRequestLineId ?? null,
          description: l.description,
          unit:        l.unit,
          quantity:    l.quantity,
          unitPrice:   l.unitPrice,
          taxRate:     l.taxRate,
          discountPct: l.discountPct ?? "0",
          sortOrder:   l.sortOrder,
          varianceJustification: l.varianceJustification,
        }))
      : [{ ...DEFAULT_PURCHASE_ORDER_LINE }],
  );
  const [iibbPerceptionRate, setIibbPerceptionRate] = useState(
    order.iibbPerceptionRate?.trim()
      ? order.iibbPerceptionRate
      : DEFAULT_IIBB_PERCEPTION_RATE_PCT,
  );

  const { invalidDiscountIndex } = purchaseOrderPreview(lines, iibbPerceptionRate);
  const negativeIibb = compareDecimal(iibbPerceptionRate || "0", "0") < 0;
  const showEmergency =
    allowEmergencyDirectPo && !order.purchaseRequestId;

  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [error]);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isRunning()) return;
    setError(null);
    if (negativeIibb || invalidDiscountIndex >= 0) {
      setError(negativeIibb ? "La alícuota de IIBB no puede ser negativa." : `Revisá el descuento de la línea ${invalidDiscountIndex + 1}.`);
      return;
    }
    if (lines.some((l) => !l.wbsNodeId)) {
      setError("Cada línea debe tener un ítem EDT");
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
      setError("Completar descripción, cantidad (> 0) y precio (≥ 0) en todas las líneas");
      return;
    }
    const fd = new FormData(e.currentTarget);
    const emergencyReason = showEmergency
      ? ((fd.get("emergencyReason") as string) || null)
      : undefined;
    startTransition(async () => {
      const res = await updatePurchaseOrderAction(order.id, projectId, {
        supplierContactId,
        fxRate: order.currency === "ARS" ? undefined : fxRate,
        issueDate:            fd.get("issueDate") as string,
        expectedDeliveryDate: (fd.get("expectedDeliveryDate") as string) || null,
        notes:                (fd.get("notes") as string) || null,
        ...(emergencyReason !== undefined ? { emergencyReason } : {}),
        iibbPerceptionRate,
        lines:                lines.map((l, i) => ({
          ...l,
          wbsNodeId: l.wbsNodeId!,
          purchaseRequestLineId: l.purchaseRequestLineId ?? null,
          sortOrder: l.sortOrder ?? i,
        })),
      }, review);
      if ("error" in res) {
        setError(res.error);
      } else {
        router.push(`/proyectos/${projectId}/ordenes-compra/${order.id}`);
      }
    });
  }

  return (
    <div className={`${PROCUREMENT_FORM_PAGE_CLASS} rounded-lg border bg-card p-4 sm:p-6`}>
      <form onSubmit={handleSubmit} className={`space-y-6 ${PROCUREMENT_FORM_FIELDS_CLASS}`}>
<fieldset disabled={isPending} className="min-w-0 space-y-5">
        {error && (
          <p
            ref={errorRef}
            className="rounded bg-destructive/10 p-3 text-sm text-destructive"
            role="alert"
          >
            {error}
          </p>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2 space-y-1">
            <Label htmlFor="po-supplier">Proveedor</Label>
            {awardLocked ? (
              <p className="min-h-11 rounded-md border bg-muted/40 px-3 py-2 text-sm md:min-h-9">
                {order.supplierName}
              </p>
            ) : (
              <SearchableCombobox
                id="po-supplier"
                popoverWidth="wide"
                options={toSearchableOptions(suppliers)}
                value={supplierContactId}
                onValueChange={setSupplierContactId}
                placeholder="Seleccionar proveedor…"
                searchPlaceholder={CONTACT_PICKER_SEARCH_PLACEHOLDER}
                emptyText="Ningún proveedor coincide."
              />
            )}
          </div>

          <div className="space-y-1">
            <Label htmlFor="issueDate">Fecha de emisión</Label>
            <Input
              id="issueDate" name="issueDate" type="date" required
              defaultValue={toDateInput(order.issueDate)}
              className="min-h-11 md:min-h-9"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="expectedDeliveryDate">Fecha de entrega esperada</Label>
            <Input
              id="expectedDeliveryDate" name="expectedDeliveryDate" type="date"
              defaultValue={toDateInput(order.expectedDeliveryDate)}
              className="min-h-11 md:min-h-9"
            />
          </div>
        </div>

        <hr />

        <p className="text-sm text-muted-foreground">Moneda de la OC: {order.currency}</p>
        <ManualFxField id="po-edit-fx-rate" currency={order.currency} value={fxRate} onValueChange={setFxRate} disabled={isPending} />

        <PurchaseOrderLinesEditor
          lines={lines}
          currency={order.currency}
          onChange={setLines}
          wbsOptions={wbsOptions}
          productOptions={productOptions}
          showVarianceJustification
          varianceSettings={varianceSettings}
          structureLocked={awardLocked}
          iibbPerceptionRate={iibbPerceptionRate}
          onIibbPerceptionRateChange={setIibbPerceptionRate}
        />

        <hr />

        {negativeIibb && <p role="alert" className="text-sm text-destructive">La alícuota de IIBB no puede ser negativa. Usá 0 si no corresponde.</p>}
        {showEmergency && (
          <div className="space-y-1">
            <Label htmlFor="emergencyReason">Motivo de emergencia (si supera umbral sin SC)</Label>
            <AutoGrowTextarea
              id="emergencyReason"
              name="emergencyReason"
              defaultValue={order.emergencyReason ?? ""}
            />
            <p className="text-xs text-muted-foreground">
              Obligatorio al enviar si el monto supera el umbral de solicitud.
            </p>
          </div>
        )}

        <div className="space-y-1">
          <Label htmlFor="notes">Notas</Label>
          <AutoGrowTextarea id="notes" name="notes" defaultValue={order.notes ?? ""} />
        </div>

        <div className={PROCUREMENT_FORM_ACTIONS_CLASS}>
          <Button type="button" variant="outline" className="min-h-11 md:min-h-9" onClick={() => router.back()}>
            Cancelar
          </Button>
          <Button type="submit" className="min-h-11 md:min-h-9" disabled={isPending || negativeIibb || invalidDiscountIndex >= 0}>
            {isPending ? "Guardando…" : "Guardar cambios"}
          </Button>
        </div>
      </fieldset>
</form>
    </div>
  );
}
