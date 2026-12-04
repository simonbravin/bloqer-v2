"use client";

import { useId, useRef, useState } from "react";
import { isContractDocumentLink, resolveAllowedMimeType } from "@bloqer/validators";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useIdempotencyKey } from "@/lib/use-idempotency-key";
import { clientUploadDocument } from "../lib/client-upload-document";
import { DocumentUploadZone } from "./document-upload-zone";

const CATEGORY_OPTIONS = [
  { value: "CONTRACT", label: "Contrato" },
  { value: "PLAN", label: "Plano" },
  { value: "PERMIT", label: "Permiso" },
  { value: "TECHNICAL", label: "Técnico" },
  { value: "PHOTO", label: "Foto / evidencia" },
  { value: "INVOICE", label: "Factura" },
  { value: "RECEIPT", label: "Remito" },
  { value: "CERTIFICATE", label: "Certificado" },
  { value: "REPORT", label: "Informe" },
  { value: "JOBSITE_EVIDENCE", label: "Evidencia obra" },
  { value: "BUDGET", label: "Presupuesto" },
  { value: "QUOTE", label: "Cotización" },
  { value: "OTHER", label: "Otro" },
];

export type DocumentFormProps = {
  /** Project UUID, or `null` for corporate SUPPLIER_INVOICE / SALES_INVOICE uploads. */
  projectId: string | null;
  /** Library folder destination ([D-113]); ignored for operational linkedEntity. */
  folderId?: string | null;
  replacesAttachmentId?: string;
  storageConfigured: boolean;
  linkedEntity?:
    | { type: "RFI"; id: string }
    | { type: "CONTRACT"; id: string }
    | { type: "ADDENDUM"; id: string; contractId: string }
    | { type: "JOBSITE_LOG"; id: string }
    | { type: "CERTIFICATION"; id: string }
    | { type: "SUPPLIER_INVOICE"; id: string }
    | { type: "SALES_INVOICE"; id: string }
    | { type: "PURCHASE_ORDER"; id: string }
    | { type: "PURCHASE_RECEIPT"; id: string }
    | { type: "PURCHASE_REQUEST"; id: string }
    | { type: "PROCUREMENT_QUOTE"; id: string }
    | { type: "SUBCONTRACT"; id: string }
    | { type: "SUBCONTRACT_CERTIFICATION"; id: string; subcontractId: string }
    | { type: "BUDGET"; id: string };
  defaultCategory?: string;
  /** Navigate here after upload when not using dialog mode. */
  afterUploadPath?: string;
  cancelHref?: string;
  submitLabel?: string;
  placeholderWarning?: string;
  layout?: "page" | "dialog";
  onSuccess?: () => void;
  onCancel?: () => void;
  onPendingChange?: (pending: boolean) => void;
};

export function DocumentForm({
  projectId,
  folderId,
  replacesAttachmentId,
  storageConfigured,
  linkedEntity,
  defaultCategory = "OTHER",
  afterUploadPath,
  cancelHref,
  submitLabel = "Subir documento",
  placeholderWarning,
  layout = "page",
  onSuccess,
  onCancel,
  onPendingChange,
}: DocumentFormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [category, setCategory] = useState(defaultCategory);
  const [description, setDescription] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [attemptStarted, setAttemptStarted] = useState(false);
  const submitting = useRef(false);
  const categoryId = useId();
  const descriptionId = useId();
  const { idempotencyKey, rotateIdempotencyKey } = useIdempotencyKey();
  const contractualPdf = isContractDocumentLink(linkedEntity?.type);

  function handleFileSelect(file: File | null) {
    if (contractualPdf && file && resolveAllowedMimeType(file.name, file.type) !== "application/pdf") {
      setSelectedFile(null);
      setError("Seleccioná el original en formato PDF.");
      return;
    }
    setSelectedFile(file);
    if (file) rotateIdempotencyKey();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting.current) return;
    setError(null);

    if (!selectedFile) {
      setError("Seleccioná un archivo");
      return;
    }

    submitting.current = true;
    setAttemptStarted(true);
    setPending(true);
    onPendingChange?.(true);

    try {
      const result = await clientUploadDocument({
        file: selectedFile,
        projectId,
        folderId,
        replacesAttachmentId,
        category,
        description,
        linkedEntityType: linkedEntity?.type,
        linkedEntityId: linkedEntity?.id,
        idempotencyKey,
      });

      if ("error" in result) {
        setError(result.error);
        setPending(false);
        onPendingChange?.(false);
        return;
      }

      const { documentId } = result;
      toast.success("Documento guardado.");
      rotateIdempotencyKey();
      setAttemptStarted(false);
      setSelectedFile(null);
      setDescription("");
      setCategory(defaultCategory);

      if (onSuccess) {
        onSuccess();
      } else {
        const nextPath =
          afterUploadPath ??
          (projectId ? `/proyectos/${projectId}/documentos/${documentId}` : null);
        if (nextPath) router.push(nextPath);
      }

      router.refresh();
      setPending(false);
      onPendingChange?.(false);
    } catch {
      setError("Error al subir el archivo. Intentá de nuevo.");
      setPending(false);
      onPendingChange?.(false);
    } finally {
      submitting.current = false;
    }
  }

  function handleCancel() {
    if (onCancel) {
      onCancel();
      return;
    }
    router.push(cancelHref ?? (projectId ? `/proyectos/${projectId}/documentos` : "/finanzas"));
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {!storageConfigured && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-900/10 dark:text-amber-300">
          {placeholderWarning ??
            "El almacenamiento no está disponible. Conservá el original; podrás subirlo cuando se restablezca."}
        </div>
      )}

      <DocumentUploadZone
        selectedFile={selectedFile}
        onFileSelect={handleFileSelect}
        onValidationError={setError}
        disabled={pending || attemptStarted}
        fileInputAccept={contractualPdf ? "application/pdf,.pdf" : undefined}
        formatsHint={contractualPdf ? "PDF · máx. 50 MB" : undefined}
        allowCamera={!contractualPdf}
      />

      {!contractualPdf && <div className="space-y-1">
        <Label htmlFor={categoryId}>Categoría</Label>
        <Select value={category} onValueChange={setCategory} disabled={pending || attemptStarted}>
          <SelectTrigger id={categoryId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CATEGORY_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>}

      <div className="space-y-1">
        <Label htmlFor={descriptionId}>Descripción</Label>
        <Textarea
          id={descriptionId}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Descripción opcional…"
          rows={layout === "dialog" ? 2 : 3}
          disabled={pending || attemptStarted}
        />
      </div>

      {attemptStarted && !pending ? <p className="text-sm text-muted-foreground">Se conservan el archivo y sus datos para reintentar la misma carga. Antes de cancelar o iniciar otra, revisá si ya aparece en Documentos.</p> : null}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className="flex gap-2 justify-end">
        <Button type="button" variant="outline" onClick={handleCancel} disabled={pending}>
          Cancelar
        </Button>
        <Button type="submit" disabled={pending || !selectedFile || !storageConfigured}>
          {pending ? "Subiendo…" : attemptStarted ? "Reintentar carga" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
