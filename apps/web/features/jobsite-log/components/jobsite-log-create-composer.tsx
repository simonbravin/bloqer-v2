"use client";

import { useEffect, useRef, useState } from "react";
import type { JobsiteLogProposal } from "@bloqer/ai";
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
import { JobsiteLogPreparation } from "./jobsite-log-preparation";
import { jobsiteLogProposalDefaults } from "../lib/jobsite-log-proposal";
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
  const restoredStage = recovery?.restored?.stage;
  const [preparing, setPreparing] = useState<boolean | null>(restoredStage === "form" ? false : null);
  const [assistanceAvailable, setAssistanceAvailable] = useState(true);
  const [proposal, setProposal] = useState<JobsiteLogProposal | null>(null);
  const [sourcePhoto, setSourcePhoto] = useState<File | null>(null);
  const capabilityRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    if (restoredStage === "form") return;
    const controller = new AbortController(); capabilityRequest.current = controller;
    function finish(enabled: boolean) {
      if (controller.signal.aborted) return;
      setAssistanceAvailable(enabled);
      setPreparing(enabled || restoredStage === "narrative");
    }
    void fetch("/api/ai/jobsite-log-preview", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = response.ok ? await response.json() as { enabled?: boolean } : null;
        finish(data?.enabled === true);
      }).catch(() => finish(false));
    return () => controller.abort();
  }, [projectId, restoredStage]);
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

  if (preparing === null) {
    return <div className="space-y-3">
      <p role="status" className="text-sm text-muted-foreground">Cargando formulario…</p>
      <Button type="button" variant="outline" onClick={() => { capabilityRequest.current?.abort(); setAssistanceAvailable(false); setPreparing(restoredStage === "narrative"); }}>Continuar manualmente</Button>
    </div>;
  }
  if (preparing) {
    return <JobsiteLogPreparation key={projectId} projectId={projectId}
      onPendingChange={formProps.onSavingChange}
      assistanceAvailable={assistanceAvailable}
      initialNarrative={recovery?.restored?.stage === "narrative" ? recovery.restored.text : ""}
      onNarrativeChange={recovery ? text => text ? recovery.save({ stage: "narrative", text }) : recovery.clear() : undefined}
      onApply={(next, photo) => { setProposal(next); setSourcePhoto(photo); setPreparing(false); }}
      onManual={(photo, narrative) => {
        if (narrative.trim()) setProposal({ logDate: null, title: null, workFront: null, shift: null, weather: null, generalNotes: narrative });
        setSourcePhoto(photo); setPreparing(false);
      }} />;
  }

  return (
    <JobsiteLogForm
      projectId={projectId}
      recovery={recovery}
      onCancel={onCancel}
      onSuccess={onSuccess}
      onCreated={evidence.handleCreated}
      defaultValues={proposal ? jobsiteLogProposalDefaults(proposal) : undefined}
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
