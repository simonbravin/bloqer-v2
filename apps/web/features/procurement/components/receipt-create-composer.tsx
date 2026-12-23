"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ReceiptForm, type WarehouseOption } from "./receipt-form";
import { Button } from "@/components/ui/button";
import { PendingEvidencePicker } from "@/features/documents/components/pending-evidence-picker";
import { PendingEvidenceRetryPanel } from "@/features/documents/components/pending-evidence-retry-panel";
import { usePendingEntityEvidence } from "@/features/documents/lib/use-pending-entity-evidence";
import type { ReceiptOrderItem } from "../lib/receipt-quantities";

type Props = {
  projectId: string;
  purchaseOrderId: string;
  purchaseOrderCode: string;
  supplierName: string;
  poLines: ReceiptOrderItem[];
  warehouseOptions?: WarehouseOption[];
  existingDraftReceiptId?: string | null;
};

export function ReceiptCreateComposer({
  projectId,
  purchaseOrderId,
  purchaseOrderCode,
  supplierName,
  poLines,
  warehouseOptions,
  existingDraftReceiptId,
}: Props) {
  const router = useRouter();
  // Only a fresh entry resumes an existing draft. A Server Action revalidation
  // may supply the just-created ID before its response/upload has completed;
  // it must preserve this mounted composer's original File and retry queue.
  const [resumeDraftId] = useState(existingDraftReceiptId ?? null);
  useEffect(() => {
    if (resumeDraftId) router.replace(`/proyectos/${projectId}/recepciones/${resumeDraftId}`);
  }, [projectId, resumeDraftId, router]);
  const evidence = usePendingEntityEvidence({
    projectId,
    linkedEntityType: "PURCHASE_RECEIPT",
    category: "RECEIPT",
    afterUploadPath: (id) => `/proyectos/${projectId}/recepciones/${id}`,
    createdLabel: "Recepción creada correctamente",
    itemNounSingular: "archivo",
    itemNounPlural: "archivos",
    detailHref: (id) => `/proyectos/${projectId}/recepciones/${id}`,
  });

  const detailHref = evidence.createdId
    ? `/proyectos/${projectId}/recepciones/${evidence.createdId}`
    : `/proyectos/${projectId}/ordenes-compra/${purchaseOrderId}`;

  if (resumeDraftId) {
    return <div className="space-y-3">
      <p role="status" className="text-sm text-muted-foreground">Abriendo recepción guardada.</p>
      <Button asChild variant="outline">
        <a href={`/proyectos/${projectId}/recepciones/${resumeDraftId}`}>Ver recepción</a>
      </Button>
    </div>;
  }

  if (evidence.retryVisible) {
    const n = evidence.failedCount;
    return (
      <PendingEvidenceRetryPanel
        title="Recepción creada correctamente."
        description={
          n === 1
            ? "1 archivo no pudo subirse. La recepción quedó guardada. Podés reintentar o abrirla."
            : `${n} archivos no pudieron subirse. La recepción quedó guardada. Podés reintentar o abrirla.`
        }
        queue={evidence.queue}
        retrying={evidence.retrying}
        detailHref={detailHref}
        detailLabel="Ver recepción"
        onRetryAll={() => void evidence.retryFailed()}
        onRetryOne={(clientId) => void evidence.retryOne(clientId)}
      />
    );
  }

  return (
    <ReceiptForm
      projectId={projectId}
      purchaseOrderId={purchaseOrderId}
      purchaseOrderCode={purchaseOrderCode}
      supplierName={supplierName}
      poLines={poLines}
      evidenceFiles={evidence.files.map(item => item.file)}
      warehouseOptions={warehouseOptions}
      onCreated={evidence.handleCreated}
      onDocumentApplied={file => evidence.setFiles(current => current.some(item => item.file === file)
        ? current : [...current, { clientId: crypto.randomUUID(), file }])}
      extraSections={
        <PendingEvidencePicker
          files={evidence.files}
          onChange={evidence.setFiles}
          title="Foto / remito"
          description="Los archivos se suben al guardar el borrador."
          emptyLabel="Todavía no hay foto ni remito."
          fileInputTestId="receipt-evidence-file"
        />
      }
    />
  );
}
