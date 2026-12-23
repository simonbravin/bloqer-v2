"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { cancelPurchaseReceiptAction } from "@/app/(app)/proyectos/[id]/ordenes-compra/actions";
import { Button } from "@/components/ui/button";
import { ConfirmAlertDialog } from "@/components/ui/reason-alert-dialog";
import { procurementActionBtnClass } from "../lib/procurement-ui";

type Props = {
  projectId: string;
  receiptId: string;
  purchaseOrderId: string;
  receiptCode: string;
  orderCode: string;
  confirmed: boolean;
  updatedAt: string;
};

export function CancelReceiptButton(props: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function cancel() {
    setError(null);
    const result = await cancelPurchaseReceiptAction(
      props.receiptId,
      props.projectId,
      props.purchaseOrderId,
      props.updatedAt,
    );
    if ("error" in result) {
      setError(result.error);
      return;
    }
    toast.success("Recepción anulada");
    setOpen(false);
    router.refresh();
  }
  return (
    <>
      <Button
        variant="ghost"
        className={`${procurementActionBtnClass} text-destructive`}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        Anular recepción
      </Button>
      <ConfirmAlertDialog
        open={open}
        onOpenChange={setOpen}
        title="Anular recepción"
        variant="destructive"
        confirmLabel="Sí, anular recepción"
        cancelLabel="Volver"
        onConfirm={cancel}
        description={
          <>
            <p className="[overflow-wrap:anywhere]">
              {props.receiptCode} · {props.orderCode}
            </p>
            <p>
              {props.confirmed
                ? "Se descontarán las cantidades recibidas de la OC y se revertirán los movimientos de stock asociados."
                : "Se anulará el borrador y se liberarán las cantidades reservadas en la OC."}
            </p>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
          </>
        }
      />
    </>
  );
}
