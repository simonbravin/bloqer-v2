"use client";

import { useEffect, useRef, useState } from "react";
import type { SupplierInvoiceCaptureScope } from "@bloqer/services";
import { useInvoiceDeviceSession } from "../lib/use-invoice-device";
import { useInvoiceCaptureGuard } from "../lib/use-invoice-capture-guard";
import { ReceiptText } from "lucide-react";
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
import {
  SupplierInvoiceForm,
  type POOption,
  type SupplierOption,
  type TreasuryAccountOption,
} from "./supplier-invoice-form";
import type { InvoiceWbsOption } from "./invoice-lines-editor";

interface Props {
  captureScope: SupplierInvoiceCaptureScope;
  allowExample?: boolean;
  companyName?: string;
  projectName?: string;
  projectId: string;
  suppliers: SupplierOption[];
  companyCountry?: string | null;
  companyIvaCondition?: string | null;
  poOptions: POOption[];
  wbsOptions: InvoiceWbsOption[];
  treasuryAccounts?: TreasuryAccountOption[];
  canPayNow?: boolean;
  storageConfigured?: boolean;
  defaultOpen?: boolean;
  initialLine?: {
    wbsNodeId?: string;
    description?: string;
    quantity?: string;
    unit?: string;
    costType?: string;
    costAnalysisLineId?: string;
  };
}

export function NewProjectSupplierInvoiceDialog({
  companyName,
  projectName,
  projectId,
  suppliers,
  companyCountry,
  companyIvaCondition,
  poOptions,
  wbsOptions,
  treasuryAccounts = [],
  canPayNow = false,
  storageConfigured = false,
  captureScope,
  allowExample,
  defaultOpen = false,
  initialLine,
}: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(defaultOpen);
  const pendingRef = useRef(false);
  const capture = useInvoiceCaptureGuard(open, setOpen);
  const deviceSession = useInvoiceDeviceSession(captureScope, Boolean(storageConfigured || allowExample), open);
  function onPendingChange(pending: boolean) { pendingRef.current = pending; }

  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);

  function clearCreateQueryParams() {
    const hasCreate = searchParams.get("create") === "1";
    const hasError = Boolean(searchParams.get("error"));
    const hasPrefill =
      Boolean(searchParams.get("from")) ||
      Boolean(searchParams.get("wbsNodeId")) ||
      Boolean(searchParams.get("description")) ||
      Boolean(searchParams.get("quantity")) ||
      Boolean(searchParams.get("costType")) ||
      Boolean(searchParams.get("costAnalysisLineId")) ||
      Boolean(searchParams.get("unit"));
    if (!hasCreate && !hasError && !hasPrefill) return;

    const next = new URLSearchParams(searchParams.toString());
    next.delete("create");
    next.delete("error");
    next.delete("from");
    next.delete("wbsNodeId");
    next.delete("description");
    next.delete("quantity");
    next.delete("costType");
    next.delete("costAnalysisLineId");
    next.delete("unit");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  function closeDialog() {
    if (pendingRef.current || !capture.canClose()) return;
    setOpen(false);
    clearCreateQueryParams();
  }

  /** Avoid router.replace racing the form's router.push to the detail page. */
  function handleSuccess() {
    capture.onFileChange(false);
    setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && (pendingRef.current || !capture.canClose())) return;
        setOpen(next);
        if (!next) clearCreateQueryParams();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">Nueva factura</Button>
      </DialogTrigger>
      {/* Keep the order list in place when previews or invoice lines expand the form. */}
      <DialogContent className="top-[2dvh] block max-h-[96dvh] translate-y-0 [scrollbar-gutter:stable] sm:top-[4dvh] w-[calc(100%-1rem)] max-w-[60rem] overflow-y-auto p-0 sm:max-h-[92dvh] sm:w-[calc(100%-2rem)]">
        <DialogHeader className="flex-row items-center gap-3 space-y-0 border-b px-4 py-4 pr-10 text-left sm:px-6 sm:pr-12">
          <span className="rounded-lg bg-sky-100 p-2 text-sky-800 dark:bg-sky-400/10 dark:text-sky-300"><ReceiptText className="size-5" aria-hidden /></span>
          <div className="min-w-0 space-y-1">
            <DialogTitle>Nueva factura de proveedor</DialogTitle>
            <DialogDescription className="break-words text-xs">{[companyName, projectName ?? "Obra", "ARS"].filter(Boolean).join(" · ")}</DialogDescription>
          </div>
        </DialogHeader>
        {open ? (
          <SupplierInvoiceForm
            projectId={projectId}
            suppliers={suppliers}
            companyCountry={companyCountry}
            companyIvaCondition={companyIvaCondition}
            poOptions={poOptions}
            wbsOptions={wbsOptions}
            treasuryAccounts={treasuryAccounts}
            canPayNow={canPayNow}
            storageConfigured={storageConfigured}
            captureScope={captureScope}
            deviceSession={deviceSession}
            allowExample={allowExample}
            onFileChange={capture.onFileChange}
            confirmLeave={capture.canClose}
            variant="plain"
            onCancel={closeDialog}
            onSuccess={handleSuccess}
            onPendingChange={onPendingChange}
            initialLine={initialLine}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
