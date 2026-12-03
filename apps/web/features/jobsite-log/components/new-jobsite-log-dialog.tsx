"use client";

import { useEffect, useRef, useState } from "react";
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
import { useHasMounted, useIsMdUp } from "@/lib/media-query";
import { RecoverableJobsiteLog } from "./recoverable-jobsite-log";
import type {
  ContactOption,
  ProductOption,
  SubcontractOption,
  WarehouseOption,
  WbsItemOption,
} from "./jobsite-log-form";
import type { WbsIncrementalProgressSnapshot } from "@bloqer/services";

interface Props {
  draftScope: string;
  projectId: string;
  companyId: string;
  wbsOptions: WbsItemOption[];
  contactOptions: ContactOption[];
  productOptions: ProductOption[];
  warehouseOptions: WarehouseOption[];
  subcontractOptions: SubcontractOption[];
  wbsProgressSnapshot?: WbsIncrementalProgressSnapshot;
  inventoryModuleEnabled?: boolean;
  legacyPhysicalPctWarning?: boolean;
  stockPreviewAction?: (warehouseId: string, productId: string) => Promise<{ balance?: string; error?: string }>;
  action: (fd: FormData) => Promise<{ error: string } | { id: string }>;
  defaultOpen?: boolean;
  triggerLabel?: string;
}

export function NewJobsiteLogDialog({
  draftScope,
  projectId,
  companyId,
  wbsOptions,
  contactOptions,
  productOptions,
  warehouseOptions,
  subcontractOptions,
  wbsProgressSnapshot,
  inventoryModuleEnabled,
  legacyPhysicalPctWarning,
  stockPreviewAction,
  action,
  defaultOpen = false,
  triggerLabel = "+ Nuevo parte",
}: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const handledCreateQuery = useRef(false);
  const hasMounted = useHasMounted();
  const isMdUp = useIsMdUp();
  const nuevoHref = `/proyectos/${projectId}/libro-obra/nuevo`;

  useEffect(() => {
    if (!defaultOpen) { handledCreateQuery.current = false; return; }
    if (!hasMounted || handledCreateQuery.current) return;
    handledCreateQuery.current = true;
    if (open) return;
    if (isMdUp) setOpen(true);
    else router.replace(nuevoHref);
  }, [hasMounted, isMdUp, defaultOpen, open, router, nuevoHref]);

  function clearCreateQueryParam() {
    if (searchParams.get("create") !== "1") return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("create");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  function closeDialog() {
    if (savingRef.current) return;
    setOpen(false);
    clearCreateQueryParam();
  }

  function handleSuccess() {
    setOpen(false);
  }

  if (hasMounted && !isMdUp && !open) {
    return (
      <Button asChild className="min-h-11">
        <Link href={nuevoHref}>{triggerLabel}</Link>
      </Button>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          const url = new URL(window.location.href);
          url.searchParams.set("create", "1");
          window.history.replaceState(window.history.state, "", url);
          setOpen(true);
        }
        else closeDialog();
      }}
    >
      <DialogTrigger asChild>
        <Button className="min-h-11 md:min-h-9">{triggerLabel}</Button>
      </DialogTrigger>
      <DialogContent closeButtonDisabled={saving} className="max-h-[90dvh] w-[calc(100vw-1.5rem)] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Nuevo parte de obra</DialogTitle>
          <DialogDescription className="sr-only">
            Completá el encabezado, avance e incidencias del parte diario.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <RecoverableJobsiteLog
            key={draftScope}
            draftScope={draftScope}
            projectId={projectId}
            companyId={companyId}
            wbsOptions={wbsOptions}
            contactOptions={contactOptions}
            productOptions={productOptions}
            warehouseOptions={warehouseOptions}
            subcontractOptions={subcontractOptions}
            wbsProgressSnapshot={wbsProgressSnapshot}
            inventoryModuleEnabled={inventoryModuleEnabled}
            legacyPhysicalPctWarning={legacyPhysicalPctWarning}
            stockPreviewAction={stockPreviewAction}
            action={action}
            onCancel={closeDialog}
            onSavingChange={(value) => { savingRef.current = value; setSaving(value); }}
            onSuccess={handleSuccess}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
