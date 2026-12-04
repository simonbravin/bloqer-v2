"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { documentDownloadHref } from "@/features/documents/lib/document-file-utils";
import { useHasMounted } from "@/lib/media-query";

export type ContractTransition = "activate" | "submit" | "approve" | "return" | "sign" | "cancel";
const labels: Record<ContractTransition, string> = {
  activate: "Activar contrato", submit: "Enviar a revisión", approve: "Aprobar adenda",
  return: "Devolver a borrador", sign: "Registrar firma", cancel: "Cancelar adenda",
};
const confirmLabels: Record<ContractTransition, string> = {
  activate: "Confirmar activación", submit: "Confirmar envío", approve: "Confirmar aprobación",
  return: "Confirmar devolución", sign: "Confirmar firma", cancel: "Confirmar cancelación",
};
const prompts: Record<ContractTransition, string> = {
  activate: "Revisá el PDF firmado elegido como original del contrato.",
  submit: "La propuesta pasará a revisión con las condiciones que figuran en esta ficha.",
  approve: "Se registrará tu aprobación de las condiciones propuestas. La firma se registra en un paso posterior.",
  return: "Indicá qué debe corregirse antes de volver a enviar la adenda.",
  sign: "Verificá las condiciones y el PDF firmado. El cambio contractual rige desde la fecha pactada.",
  cancel: "Se conservarán la propuesta y el motivo de cancelación en el historial.",
};

type Props = {
  actions: ContractTransition[]; originals: { id: string; fileName: string }[]; version: string;
  saveAction: (data: FormData) => Promise<{ id: string } | { error: string }>;
};

export function ContractTransitionActions({ actions, originals, version, saveAction }: Props) {
  const router = useRouter();
  const prefix = useId();
  const mounted = useHasMounted();
  const [prompt, setPrompt] = useState<{ action: ContractTransition; version: string } | null>(null);
  const [documentId, setDocumentId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const needsDocument = prompt?.action === "activate" || prompt?.action === "sign";
  const needsReason = prompt?.action === "return" || prompt?.action === "cancel";
  const selected = originals.find(doc => doc.id === documentId);
  const changed = prompt !== null && (prompt.version !== version || !actions.includes(prompt.action));

  function open(action: ContractTransition) {
    setPrompt({ action, version }); setError(""); setReason("");
    setDocumentId(originals.length === 1 ? originals[0]!.id : "");
  }
  async function confirm() {
    if (!prompt || changed) return;
    const data = new FormData();
    data.set("action", prompt.action); data.set("version", prompt.version);
    if (needsDocument && selected) data.set("documentId", selected.id);
    if (needsReason) data.set("reason", reason);
    setError("");
    try {
      const result = await saveAction(data);
      if ("error" in result) setError(result.error);
      else setPrompt(null);
    } catch { setError("La conexión se interrumpió. Revisá el resultado antes de reintentar."); }
    router.refresh();
  }

  return <div className="space-y-2">
    {!originals.length && (actions.includes("activate") || actions.includes("sign")) && (
      <p className="text-sm text-muted-foreground">Adjuntá el PDF firmado para continuar.</p>
    )}
    <div className="flex flex-wrap gap-2">{actions.map(action => (
      <Button key={action} className="min-h-11" variant={action === "cancel" || action === "return" ? "outline" : "default"}
        disabled={!mounted || ((action === "activate" || action === "sign") && originals.length === 0)}
        onClick={() => open(action)}>{labels[action]}</Button>
    ))}</div>
    {prompt && <ConfirmDialog open onOpenChange={value => { if (!value) setPrompt(null); }}
      title={labels[prompt.action]} confirmLabel={confirmLabels[prompt.action]} cancelLabel="Volver"
      confirmDisabled={changed || (needsDocument && !selected) || (needsReason && !reason.trim())}
      variant={prompt.action === "cancel" ? "destructive" : "default"} onConfirm={confirm}
      description={<div className="space-y-3"><p>{prompts[prompt.action]}</p>
        {needsDocument && <div className="space-y-2"><Label htmlFor={prefix + "-pdf"}>PDF firmado</Label>
          <select id={prefix + "-pdf"} required value={documentId} onChange={e => setDocumentId(e.target.value)}
            className="block min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <option value="" disabled>Elegí el PDF firmado</option>
            {originals.map(doc => <option key={doc.id} value={doc.id}>{doc.fileName}</option>)}
          </select>
          {selected && <a href={documentDownloadHref(selected.id, "inline")} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center font-medium text-primary underline">Revisar PDF seleccionado</a>}
        </div>}
        {needsReason && <div className="space-y-2"><Label htmlFor={prefix + "-reason"}>{prompt.action === "return" ? "Motivo de devolución" : "Motivo de cancelación"}</Label>
          <Textarea id={prefix + "-reason"} required rows={3} maxLength={400} aria-describedby={prefix + "-reason-limit"}
            value={reason} onChange={e => setReason(e.target.value)} />
          <p id={prefix + "-reason-limit"}>Hasta 400 caracteres.</p></div>}
        {changed && <p role="alert">La ficha cambió. Volvé a revisarla antes de confirmar.</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </div>} />}
  </div>;
}
