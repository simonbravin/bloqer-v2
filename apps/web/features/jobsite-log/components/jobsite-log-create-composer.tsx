"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  JobsiteLogForm,
  type ContactOption,
  type ProductOption,
  type SubcontractOption,
  type WarehouseOption,
  type WbsItemOption,
} from "./jobsite-log-form";
import { JobsiteLogEvidencePicker } from "./jobsite-log-evidence-picker";
import { PendingEvidenceRetryPanel } from "@/features/documents/components/pending-evidence-retry-panel";
import { usePendingEntityEvidence } from "@/features/documents/lib/use-pending-entity-evidence";
import type { WbsIncrementalProgressSnapshot } from "@bloqer/services";
import type { JobsiteLogDraftRecovery } from "../lib/jobsite-log-tab-draft";

type Props = {
  projectId: string;
  companyId: string;
  recovery?: JobsiteLogDraftRecovery;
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
  onCancel?: () => void;
  onSavingChange?: (saving: boolean) => void;
  onSuccess?: (id: string) => void;
};

export function JobsiteLogCreateComposer({
  projectId,
  recovery,
  onCancel,
  onSuccess,
  ...formProps
}: Props) {
  const [assistanceAvailable, setAssistanceAvailable] = useState(false);
  const [sourcePhoto, setSourcePhoto] = useState<File | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setAssistanceAvailable(false);
    void fetch("/api/ai/jobsite-log-preview", { cache: "no-store", signal: controller.signal })
      .then(async response => response.ok ? await response.json() as { enabled?: boolean } : null)
      .then(data => { if (!controller.signal.aborted) setAssistanceAvailable(data?.enabled === true); })
      .catch(() => { /* The manual form is already available. */ });
    return () => controller.abort();
  }, [projectId]);
  const evidence = usePendingEntityEvidence({
    projectId,
    linkedEntityType: "JOBSITE_LOG",
    category: "JOBSITE_EVIDENCE",
    afterUploadPath: (id) => `/proyectos/${projectId}/libro-obra/${id}`,
    createdLabel: "Parte creado correctamente",
    itemNounSingular: "foto",
    itemNounPlural: "fotos",
    detailHref: (id) => `/proyectos/${projectId}/libro-obra/${id}`,
    onRetrySuccess: onSuccess,
  });

  const detailHref = evidence.createdId
    ? `/proyectos/${projectId}/libro-obra/${evidence.createdId}`
    : `/proyectos/${projectId}/libro-obra`;

  if (evidence.retryVisible) {
    const failedCount = evidence.failedCount;
    return (
      <PendingEvidenceRetryPanel
        title="Parte creado correctamente."
        description={
          failedCount === 1
            ? "1 foto no pudo subirse. El parte quedó guardado. Podés reintentar las fotos o abrir el parte."
            : `${failedCount} fotos no pudieron subirse. El parte quedó guardado. Podés reintentar las fotos o abrir el parte.`
        }
        itemLabel="Foto"
        queue={evidence.queue}
        retrying={evidence.retrying}
        detailHref={detailHref}
        detailLabel="Ver parte"
        onRetryAll={() => void evidence.retryFailed()}
        onRetryOne={(clientId) => void evidence.retryOne(clientId)}
      />
    );
  }

  return (
    <JobsiteLogForm
      projectId={projectId}
      recovery={recovery}
      onCancel={onCancel}
      onSuccess={onSuccess}
      onCreated={evidence.handleCreated}
      onSourcePhoto={assistanceAvailable ? setSourcePhoto : undefined}
      extraSections={(saving) => (
        <div className="space-y-3">
          {sourcePhoto && !evidence.files.some((item) => item.file === sourcePhoto) && (
            <div className="space-y-2 rounded-md border p-3">
              <p className="break-words text-sm">Foto original: {sourcePhoto.name}. Se adjunta sólo si la agregás.</p>
              <Button type="button" variant="outline" disabled={saving} onClick={() => evidence.setFiles([...evidence.files, { file: sourcePhoto, clientId: crypto.randomUUID() }])}>Agregar foto original a los adjuntos</Button>
            </div>
          )}
          <JobsiteLogEvidencePicker files={evidence.files} onChange={evidence.setFiles} disabled={saving} />
        </div>
      )}
      {...formProps}
    />
  );
}
