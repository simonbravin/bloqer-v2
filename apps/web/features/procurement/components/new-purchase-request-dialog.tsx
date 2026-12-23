"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { PROCUREMENT_FORM_DIALOG_CLASS } from "@/features/procurement/lib/procurement-form-layout";
import { useHasMounted, useIsMdUp } from "@/lib/media-query";
import { PurchaseRequestCreateComposer } from "./purchase-request-create-composer";
import type { WbsOption } from "./purchase-order-lines-editor";
import type { ProcurementDraftActor } from "../procurement-draft-actions";

interface Props {
  draftActor: ProcurementDraftActor;
  projectId: string;
  companyId: string;
  companyName: string;
  projectName: string;
  wbsOptions: WbsOption[];
  defaultOpen?: boolean;
  triggerLabel?: string;
  triggerVariant?: "default" | "outline";
  initialLine?: {
    wbsNodeId?: string;
    description?: string;
    quantity?: string;
    productId?: string;
    costAnalysisLineId?: string;
    unit?: string;
    costType?: "MATERIAL" | "LABOR" | "EQUIPMENT" | "SUBCONTRACT" | "OTHER";
  };
  prefilledFromMaterials?: boolean;
  /** Preserves `from=mano-obra|equipos|materiales` on mobile redirect to /nueva. */
  prefillFrom?: "materiales" | "mano-obra" | "equipos";
}

export function NewPurchaseRequestDialog({
  draftActor,
  projectId,
  companyId,
  companyName,
  projectName,
  wbsOptions,
  defaultOpen = false,
  triggerLabel = "Nueva solicitud",
  triggerVariant = "default",
  initialLine,
  prefilledFromMaterials = false,
  prefillFrom,
}: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(defaultOpen);
  const [desktopDraft, setDesktopDraft] = useState(false);
  const submitting = useRef(false);
  const hasMounted = useHasMounted();
  const isMdUp = useIsMdUp();

  const nuevoHref = useMemo(() => {
    const next = new URLSearchParams();
    if (initialLine?.wbsNodeId) next.set("wbsNodeId", initialLine.wbsNodeId);
    if (initialLine?.description) next.set("description", initialLine.description);
    if (initialLine?.quantity) next.set("quantity", initialLine.quantity);
    if (initialLine?.productId) next.set("productId", initialLine.productId);
    if (initialLine?.costAnalysisLineId) next.set("costAnalysisLineId", initialLine.costAnalysisLineId);
    if (initialLine?.unit) next.set("unit", initialLine.unit);
    if (initialLine?.costType) next.set("costType", initialLine.costType);
    const from = prefillFrom ?? (prefilledFromMaterials ? "materiales" : undefined);
    if (from) next.set("from", from);
    const query = next.toString();
    return `/proyectos/${projectId}/solicitudes-compra/nueva${query ? `?${query}` : ""}`;
  }, [projectId, initialLine, prefilledFromMaterials, prefillFrom]);

  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);

  useEffect(() => {
    if (!hasMounted || !open || desktopDraft) return;
    if (isMdUp) setDesktopDraft(true);
    else if (defaultOpen) router.replace(nuevoHref);
  }, [hasMounted, isMdUp, open, desktopDraft, defaultOpen, router, nuevoHref]);

  function clearCreateQueryParams() {
    const hasCreate = searchParams.get("create") === "1";
    const hasPrefill =
      Boolean(searchParams.get("from")) ||
      Boolean(searchParams.get("wbsNodeId")) ||
      Boolean(searchParams.get("description")) ||
      Boolean(searchParams.get("quantity")) ||
      Boolean(searchParams.get("productId")) ||
      Boolean(searchParams.get("costAnalysisLineId")) ||
      Boolean(searchParams.get("unit")) ||
      Boolean(searchParams.get("costType"));
    if (!hasCreate && !hasPrefill) return;

    const next = new URLSearchParams(searchParams.toString());
    next.delete("create");
    next.delete("from");
    next.delete("wbsNodeId");
    next.delete("description");
    next.delete("quantity");
    next.delete("productId");
    next.delete("costAnalysisLineId");
    next.delete("unit");
    next.delete("costType");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  function closeDialog() {
    if (submitting.current) return;
    setOpen(false);
    setDesktopDraft(false);
    clearCreateQueryParams();
  }

  function handleSuccess() {
    setOpen(false);
    setDesktopDraft(false);
  }

  if (!hasMounted) {
    return (
      <Button variant={triggerVariant} className="min-h-11" disabled>
        {triggerLabel}
      </Button>
    );
  }

  if (!isMdUp && !(open && desktopDraft)) {
    return (
      <Button asChild variant={triggerVariant} className="min-h-11">
        <Link href={nuevoHref}>{triggerLabel}</Link>
      </Button>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && submitting.current) return;
        setOpen(next);
        setDesktopDraft(next);
        if (!next) clearCreateQueryParams();
      }}
    >
      <DialogTrigger asChild>
        <Button variant={triggerVariant}>{triggerLabel}</Button>
      </DialogTrigger>
      <DialogContent
        className={`${PROCUREMENT_FORM_DIALOG_CLASS} top-[3dvh] block max-h-[94dvh] translate-y-0 p-0 sm:[scrollbar-gutter:stable]`}
      >
        <DialogHeader className="space-y-1 border-b py-4 pl-5 pr-14 text-left">
          <DialogTitle>Nueva solicitud de compra</DialogTitle>
          <DialogDescription className="break-words text-xs">
            {companyName} · {projectName}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <div className="p-4 sm:p-5">
            <PurchaseRequestCreateComposer
              draftActor={draftActor}
              companyId={companyId}
              projectId={projectId}
              wbsOptions={wbsOptions}
              initialLine={initialLine}
              prefilledFromMaterials={prefilledFromMaterials}
              prefillFrom={prefillFrom}
              variant="plain"
              onCancel={closeDialog}
              onSuccess={handleSuccess}
              onPendingChange={(pending) => {
                submitting.current = pending;
              }}
            />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
