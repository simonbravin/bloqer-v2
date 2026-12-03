"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useHasMounted } from "@/lib/media-query";

type Change = { action: "submit" | "answer" | "close" | "cancel"; expectedVersion: string; response?: string; reason?: string };
type Prompt = { action: "submit" | "close" | "cancel"; version: string };
type Props = {
  version: string; detailPath: string; status: string; responseDays: number | null;
  canEdit: boolean; canSubmit: boolean; canAnswer: boolean; canClose: boolean; canCancel: boolean;
  changeAction: (input: Change) => Promise<{ id: string } | { error: string }>;
};

export function RfiActions({ version, detailPath, status, responseDays, canEdit, canSubmit, canAnswer, canClose, canCancel, changeAction }: Props) {
  const router = useRouter();
  const mounted = useHasMounted();
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [answer, setAnswer] = useState<{ text: string; version: string } | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const exceptional = status === "SUBMITTED";
  const requiresReason = prompt?.action === "close" && exceptional;

  async function apply(input: Change) {
    setError("");
    try {
      const result = await changeAction(input);
      if ("error" in result) setError(result.error);
      else { setAnswer(null); setReason(""); setPrompt(null); }
    } catch {
      setError("La respuesta del servidor se interrumpió. Revisá la ficha antes de reintentar.");
    }
    router.refresh();
  }

  function request(action: Prompt["action"]) { setError(""); setPrompt({ action, version }); }
  function submitAnswer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!answer?.text.trim()) return;
    startTransition(async () => { await apply({ action: "answer", response: answer.text, expectedVersion: answer.version }); });
  }

  return <div className="space-y-4">
    {canAnswer && <form className="max-w-2xl space-y-2" onSubmit={submitAnswer}>
      <Label htmlFor="rfi-answer">Respuesta</Label>
      <Textarea id="rfi-answer" required rows={3} disabled={!mounted || pending} value={answer?.text ?? ""}
        onChange={e => setAnswer({ text: e.target.value, version: answer?.version ?? version })} />
      {answer && answer.version !== version && <div className="text-sm">
        <p role="alert">La consulta cambió. Revisá la pregunta antes de registrar la respuesta.</p>
        <Button type="button" variant="outline" onClick={() => { setAnswer({ ...answer, version }); setError(""); }}>Conservar mi respuesta</Button>
      </div>}
      <Button type="submit" className="min-h-11" disabled={!mounted || pending || !answer?.text.trim() || answer.version !== version}>
        {pending ? "Registrando…" : "Registrar respuesta"}
      </Button>
    </form>}
    {status === "DRAFT" && responseDays === null && <p className="text-sm text-muted-foreground">
      Para enviar, el jefe debe guardar el plazo de respuesta en Consultas técnicas.
    </p>}
    {error && !prompt && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap gap-2">
      {canEdit && <Button variant="outline" className="min-h-11" asChild><Link href={`${detailPath}/editar`}>Editar borrador</Link></Button>}
      {canSubmit && <Button className="min-h-11" disabled={!mounted || responseDays === null || pending}
        onClick={() => request("submit")}>Enviar consulta</Button>}
      {canClose && <Button className="min-h-11" variant={exceptional ? "outline" : "default"} disabled={!mounted || pending}
        onClick={() => request("close")}>{exceptional ? "Cerrar sin respuesta" : "Cerrar consulta"}</Button>}
      {canCancel && <Button className="min-h-11" variant="outline" disabled={!mounted || pending}
        onClick={() => request("cancel")}>Cancelar consulta</Button>}
    </div>
    {prompt && <ConfirmDialog open onOpenChange={open => { if (!open) setPrompt(null); }}
      title={prompt.action === "submit" ? "Enviar consulta" : prompt.action === "cancel" ? "Cancelar consulta" : exceptional ? "Cerrar sin respuesta" : "Cerrar consulta"}
      confirmLabel={prompt.action === "submit" ? "Confirmar envío" : prompt.action === "cancel" ? "Confirmar cancelación" : "Confirmar cierre"}
      cancelLabel="Volver" confirmDisabled={(requiresReason && !reason.trim()) || prompt.version !== version}
      description={<div className="space-y-2">{prompt.action === "submit" ? "El vencimiento se calculará con el plazo vigente de la obra al enviar la consulta." :
        prompt.action === "cancel" ? "La consulta quedará cancelada. Su historial seguirá disponible." :
        requiresReason ? <div className="space-y-2">
          <Label htmlFor="rfi-close-reason">Motivo del cierre sin respuesta</Label>
          <Textarea id="rfi-close-reason" required rows={3} value={reason} onChange={e => setReason(e.target.value)} />
        </div> : "Se conservarán la pregunta, su respuesta y el historial del cierre."}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {prompt.version !== version && <p role="alert">La consulta cambió. Volvé a la ficha para revisar la versión actual.</p>}
      </div>}
      onConfirm={() => apply({ action: prompt.action, expectedVersion: prompt.version, ...(requiresReason ? { reason } : {}) })} />}
  </div>;
}
