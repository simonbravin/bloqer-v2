"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { changeOrderTransitions, type ChangeOrderTransition } from "@/features/change-orders/lib/change-order-view";
import { useHasMounted } from "@/lib/media-query";

type Props = {
  actions: ChangeOrderTransition[]; version: string; sourceRfiId?: string;
  saveAction: (data: FormData) => Promise<{ id: string } | { error: string }>;
};

export function ChangeOrderActions({ actions, version, sourceRfiId, saveAction }: Props) {
  const mounted = useHasMounted();
  const router = useRouter();
  const prefix = useId();
  const [prompt, setPrompt] = useState<{ action: ChangeOrderTransition; version: string } | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const stale = Boolean(prompt && (version !== prompt.version || !actions.includes(prompt.action)));
  const reasonRequired = prompt?.action === "reject" || prompt?.action === "cancel";
  async function confirm() {
    if (!prompt || stale) return;
    const data = new FormData();
    data.set("action", prompt.action);
    data.set("version", prompt.version);
    if (sourceRfiId) data.set("sourceRfiId", sourceRfiId);
    if (reason.trim()) data.set("reason", reason.trim());
    setError("");
    try {
      const result = await saveAction(data);
      if ("error" in result) setError(result.error);
      else setPrompt(null);
    } catch { setError("La conexión se interrumpió. Revisá el estado de la orden antes de reintentar."); }
    router.refresh();
  }
  return <>
    {actions.map(action => <Button key={action} disabled={!mounted} className="min-h-11"
      variant={action === "cancel" || action === "reject" ? "outline" : "default"}
      onClick={() => { setReason(""); setError(""); setPrompt({ action, version }); }}>{changeOrderTransitions[action].label}</Button>)}
    {prompt && <ConfirmDialog open onOpenChange={open => { if (!open) setPrompt(null); }} title={changeOrderTransitions[prompt.action].label}
      confirmLabel={changeOrderTransitions[prompt.action].confirm} cancelLabel="Volver" confirmDisabled={stale || (reasonRequired && !reason.trim())}
      variant={prompt.action === "cancel" ? "destructive" : "default"} onConfirm={confirm}
      description={<div className="space-y-3"><p>{changeOrderTransitions[prompt.action].prompt}</p>
        {(reasonRequired || prompt.action === "apply") && <div className="space-y-1">
          <Label htmlFor={prefix + "-reason"}>{prompt.action === "apply" ? "Nota de aplicación (opcional)" : "Motivo"}</Label>
          <Textarea id={prefix + "-reason"} required={reasonRequired} rows={3} maxLength={400} value={reason} onChange={e => setReason(e.target.value)} />
        </div>}
        {stale && <p role="alert">La orden cambió. Volvé a revisar la ficha antes de confirmar.</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </div>} />}
  </>;
}
