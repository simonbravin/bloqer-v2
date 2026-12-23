"use client";

import { useEffect, useRef, useState } from "react";
import { ClipboardList } from "lucide-react";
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
import { PurchaseOrderForm, type SupplierOption } from "./purchase-order-form";
import type { VarianceSettings } from "@bloqer/services/purchase-variance-pure";
import type { ProductOption, WbsOption } from "./purchase-order-lines-editor";
import { useHasMounted, useIsMdUp } from "@/lib/media-query";
import type { ProcurementDraftActor } from "../procurement-draft-actions";

interface Props {
  draftActor: ProcurementDraftActor;
  projectId: string;
  projectName: string;
  companyName: string;
  companyId: string;
  canCreateRequest: boolean;
  allowDirectPo: boolean;
  purchaseRequestRequiredAboveArs: string | null;
  suppliers: SupplierOption[];
  wbsOptions: WbsOption[];
  productOptions: ProductOption[];
  allowEmergencyDirectPo?: boolean;
  varianceSettings?: VarianceSettings;
  defaultOpen?: boolean;
  triggerLabel?: string;
  triggerVariant?: "default" | "outline";
}

export function NewPurchaseOrderDialog({
  draftActor,
  projectId,
  projectName,
  companyName,
  companyId,
  canCreateRequest,
  allowDirectPo,
  purchaseRequestRequiredAboveArs,
  suppliers,
  wbsOptions,
  productOptions,
  allowEmergencyDirectPo = false,
  varianceSettings,
  defaultOpen = false,
  triggerLabel = "Nueva OC",
  triggerVariant = "default",
}: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(defaultOpen);
  const [desktopDraft, setDesktopDraft] = useState(false);
  const submitting = useRef(false);
  const hasMounted = useHasMounted();
  const isMdUp = useIsMdUp();
  const nuevoHref = `/proyectos/${projectId}/ordenes-compra/nueva`;

  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);

  // Choose the entry surface once per opening. Zoom and rotation must not unmount an active draft.
  useEffect(() => {
    if (!hasMounted || !open || desktopDraft) return;
    if (isMdUp) setDesktopDraft(true);
    else if (defaultOpen) router.replace(nuevoHref);
  }, [hasMounted, isMdUp, open, desktopDraft, defaultOpen, router, nuevoHref]);

  function clearCreateQueryParam() {
    if (searchParams.get("create") !== "1") return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("create");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  function closeDialog() {
    if (submitting.current) return;
    setOpen(false);
    setDesktopDraft(false);
    clearCreateQueryParam();
  }

  /** Avoid router.replace racing the form's router.push to the detail page. */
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
        if (!next) clearCreateQueryParam();
      }}
    >
      <DialogTrigger asChild>
        <Button variant={triggerVariant}>{triggerLabel}</Button>
      </DialogTrigger>
      <DialogContent className="top-[2dvh] block max-h-[96dvh] w-[calc(100%-1rem)] max-w-5xl translate-y-0 overflow-y-auto overscroll-contain p-0 sm:top-[4dvh] sm:max-h-[92dvh] sm:w-[calc(100%-2rem)] sm:[scrollbar-gutter:stable] [&>button]:right-2 [&>button]:top-3 [&>button]:grid [&>button]:size-11 [&>button]:place-items-center">
        <DialogHeader className="flex-row items-center gap-3 space-y-0 border-b py-4 pl-5 pr-14 text-left">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-100 text-sky-800 dark:bg-sky-400/10 dark:text-sky-300">
            <ClipboardList className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 space-y-1">
            <DialogTitle>Nueva orden de compra</DialogTitle>
            <DialogDescription className="break-words text-xs">
              {companyName} · {projectName}
            </DialogDescription>
          </div>
        </DialogHeader>
        {open ? (
          <PurchaseOrderForm
            draftActor={draftActor}
            projectId={projectId}
            companyId={companyId}
            canCreateRequest={canCreateRequest}
            suppliers={suppliers}
            wbsOptions={wbsOptions}
            productOptions={productOptions}
            allowDirectPo={allowDirectPo}
            purchaseRequestRequiredAboveArs={purchaseRequestRequiredAboveArs}
            allowEmergencyDirectPo={allowEmergencyDirectPo}
            varianceSettings={varianceSettings}
            variant="plain"
            onCancel={closeDialog}
            onSuccess={handleSuccess}
            onPendingChange={(pending) => { submitting.current = pending; }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
