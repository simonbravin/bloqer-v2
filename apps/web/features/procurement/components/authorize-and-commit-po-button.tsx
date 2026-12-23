"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ProcurementDocumentReview } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { authorizeAndCommitPurchaseOrderAction } from "@/app/(app)/proyectos/[id]/ordenes-compra/actions";
import { ActionErrorBanner } from "@/components/feedback/action-error-banner";
import {
  procurementActionBtnClass,
  procurementDialogBtnClass,
} from "../lib/procurement-ui";
import { useProcurementAction } from "../lib/use-procurement-action";

type Props = {
  poId: string;
  projectId: string;
  review: ProcurementDocumentReview;
  orderSummary: string;
  className?: string;
  /** When another primary CTA shares the row, demote to outline. */
  variant?: "default" | "outline";
};

/** [D-105] One-step Autorizar y comprometer (policy-gated). */
export function AuthorizeAndCommitPoButton({
  poId,
  projectId,
  review,
  orderSummary,
  className,
  variant = "default",
}: Props) {
  const router = useRouter();
  const { pending, run: startTransition, isRunning } = useProcurementAction();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function confirm() {
    startTransition(async () => {
      setError(null);
      const res = await authorizeAndCommitPurchaseOrderAction(poId, projectId, review);
      if ("error" in res) {
        setError(res.error);
        setOpen(false);
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <div className="flex w-full flex-col gap-2 sm:w-auto">
        <ActionErrorBanner message={error ?? undefined} className="w-full" />
        <Button
          type="button"
          variant={variant}
          className={className ?? procurementActionBtnClass}
          data-testid="po-authorize-and-commit-button"
          disabled={pending}
          onClick={() => setOpen(true)}
        >
          Autorizar y comprometer
        </Button>
      </div>
      <AlertDialog open={open} onOpenChange={(next) => { if (!isRunning()) setOpen(next); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Autorizar y comprometer?</AlertDialogTitle>
            <AlertDialogDescription>
              <strong className="block break-words">{orderSummary}</strong>
              La orden queda confirmada y compromete el costo en la EDT. Después se puede recibir y facturar.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={procurementDialogBtnClass} disabled={pending}>
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              className={procurementDialogBtnClass}
              disabled={pending}
              onClick={(e) => {
                e.preventDefault();
                confirm();
              }}
            >
              {pending ? "Procesando…" : "Autorizar y comprometer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
