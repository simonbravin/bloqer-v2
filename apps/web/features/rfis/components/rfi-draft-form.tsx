"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useHasMounted } from "@/lib/media-query";

type Recipient = { kind: "USER" | "CONTACT"; id: string; label: string };
type Props = {
  projectId: string;
  recipients: Recipient[];
  existing?: { id: string; subject: string; description: string; priority: string | null; recipient: string; version: string };
  saveAction: (data: FormData) => Promise<{ id: string } | { error: string; conflict?: boolean }>;
};

export function RfiDraftForm({ projectId, recipients, existing, saveAction }: Props) {
  const mounted = useHasMounted();
  const router = useRouter();
  const [id] = useState(() => crypto.randomUUID());
  const [version, setVersion] = useState(existing?.version);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const base = `/proyectos/${projectId}/consultas-tecnicas`;
  const changed = existing && existing.version !== version;
  const defaultRecipient = recipients.some(r => `${r.kind}:${r.id}` === existing?.recipient) ? existing?.recipient : "";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changed) return;
    const data = new FormData(event.currentTarget);
    data.set("id", id);
    if (version) data.set("version", version);
    setError("");
    startTransition(async () => {
      try {
        const result = await saveAction(data);
        if ("error" in result) {
          setError(result.error);
          if (result.conflict && existing) router.refresh();
        }
        else router.push(`${base}/${result.id}`);
      } catch { setError("Se interrumpió la conexión. Reintentá desde este formulario."); }
    });
  }

  return <form onSubmit={submit}>
    <fieldset disabled={!mounted || pending} className="space-y-4">
      <legend className="sr-only">Datos de la consulta técnica</legend>
      <div className="space-y-1.5"><Label htmlFor="rfi-subject">Asunto</Label>
        <Input id="rfi-subject" name="subject" required defaultValue={existing?.subject} /></div>
      <div className="space-y-1.5"><Label htmlFor="rfi-question">Pregunta</Label>
        <Textarea id="rfi-question" name="description" required rows={4} defaultValue={existing?.description} /></div>
      <div className="space-y-1.5"><Label htmlFor="rfi-recipient">Destinatario</Label>
        <select id="rfi-recipient" name="recipient" required defaultValue={defaultRecipient}
          className="block min-h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:ring-2 focus-visible:ring-ring md:text-sm">
          <option value="" disabled>Elegí un destinatario</option>
          {(["USER", "CONTACT"] as const).map(kind => {
            const options = recipients.filter(r => r.kind === kind);
            return options.length > 0 && <optgroup key={kind} label={kind === "USER" ? "Usuarios de la obra" : "Contactos"}>
              {options.map(r => <option key={r.id} value={`${kind}:${r.id}`}>{r.label}</option>)}
            </optgroup>;
          })}
        </select>
        {!recipients.length && <p className="text-sm text-muted-foreground">Esta obra todavía no tiene destinatarios disponibles.</p>}
      </div>
      <div className="space-y-1.5"><Label htmlFor="rfi-priority">Prioridad (opcional)</Label>
        <Input id="rfi-priority" name="priority" defaultValue={existing?.priority ?? ""} /></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {changed && <div className="space-y-2 rounded-md border p-3 text-sm">
        <p role="alert">Otra persona actualizó el borrador. Compará la versión guardada con los cambios de este formulario.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" className="min-h-11"><Link href={`${base}/${existing.id}`} target="_blank" rel="noopener noreferrer">
            Ver versión guardada (otra pestaña)
          </Link></Button>
          <Button type="button" className="min-h-11" variant="outline" onClick={() => {
            setVersion(existing.version); setError("");
          }}>Conservar mis cambios</Button>
        </div>
      </div>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11" disabled={pending || !recipients.length || changed}>{pending ? "Guardando…" : "Guardar borrador"}</Button>
        <Button asChild variant="outline" className="min-h-11"><Link href={existing ? `${base}/${existing.id}` : base}>Volver sin guardar</Link></Button>
      </div>
    </fieldset>
  </form>;
}
