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
import { SupplierInvoiceForm, type SupplierOption } from "./supplier-invoice-form";

interface Props {
  captureScope: SupplierInvoiceCaptureScope;
  allowExample?: boolean;
  companyName?: string;
  suppliers: SupplierOption[];
  companyCountry?: string | null;
  companyIvaCondition?: string | null;
  defaultOpen?: boolean;
  storageConfigured?: boolean;
}

export function NewCompanySupplierInvoiceDialog({
  companyName,
  suppliers,
  companyCountry,
  companyIvaCondition,
  defaultOpen = false,
  storageConfigured = false,
  captureScope,
  allowExample,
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

  function clearCreateQueryParam() {
    if (searchParams.get("create") !== "1") return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("create");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  function closeDialog() {
    if (pendingRef.current || !capture.canClose()) return;
    setOpen(false);
    clearCreateQueryParam();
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
        if (!next) clearCreateQueryParam();
      }}
    >
      <DialogTrigger asChild>
        <Button>Nueva factura</Button>
      </DialogTrigger>
      <DialogContent className="block max-h-[96dvh] w-[calc(100%-1rem)] max-w-[60rem] overflow-y-auto p-0 sm:max-h-[92dvh] sm:w-[calc(100%-2rem)]">
        <DialogHeader className="flex-row items-center gap-3 space-y-0 border-b px-4 py-4 pr-10 text-left sm:px-6 sm:pr-12">
          <span className="rounded-lg bg-sky-100 p-2 text-sky-800 dark:bg-sky-400/10 dark:text-sky-300"><ReceiptText className="size-5" aria-hidden /></span>
          <div className="min-w-0 space-y-1">
            <DialogTitle>Nueva factura de gasto</DialogTitle>
            <DialogDescription className="break-words text-xs">{[companyName, "Gasto sin obra", "ARS"].filter(Boolean).join(" · ")}</DialogDescription>
          </div>
        </DialogHeader>
        {open ? (
          <SupplierInvoiceForm
            companyFinanzas
            suppliers={suppliers}
            companyCountry={companyCountry}
            companyIvaCondition={companyIvaCondition}
            poOptions={[]}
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
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
