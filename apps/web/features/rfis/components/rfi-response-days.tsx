"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useHasMounted } from "@/lib/media-query";

type Props = { days: number | null; saveAction: (days: number, expectedDays: number | null) => Promise<{ ok: true } | { error: string }> };

export function RfiResponseDays({ days, saveAction }: Props) {
  const router = useRouter();
  const mounted = useHasMounted();
  const [draft, setDraft] = useState<{ text: string; original: number | null } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const changed = draft !== null && draft.original !== days;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || changed || draft.text === "") return;
    startTransition(async () => {
      setError(""); setMessage("");
      try {
        const result = await saveAction(Number(draft.text), draft.original);
        if ("error" in result) setError(result.error);
        else { setDraft(null); setMessage("Plazo guardado."); }
      } catch { setError("Se interrumpió la conexión. Revisá el plazo antes de reintentar."); }
      router.refresh();
    });
  }

  return <details className="rounded-xl border bg-card px-4 py-3 sm:px-6">
    <summary className="cursor-pointer py-1 font-medium">Plazo de respuesta
      <span className="ml-2 text-sm font-normal text-muted-foreground">{days === null ? "Sin configurar" : days === 1 ? "1 día corrido" : `${days} días corridos`}</span>
    </summary>
    <form className="mt-3 max-w-md space-y-3" onSubmit={save}>
      <p className="text-sm text-muted-foreground">Se aplica a las consultas que se envíen a partir del cambio.</p>
      <Label htmlFor="rfi-days">Días corridos</Label>
      <Input id="rfi-days" type="number" min="0" step="1" inputMode="numeric" required disabled={!mounted || pending}
        value={draft?.text ?? (days === null ? "" : String(days))} onChange={e => {
          setDraft({ text: e.target.value, original: draft ? draft.original : days }); setMessage(""); setError("");
        }} />
      {changed && <div className="space-y-1 text-sm"><p role="alert">El plazo de la obra cambió. Revisá el valor vigente.</p>
        <Button type="button" variant="outline" onClick={() => { setDraft(null); setError(""); }}>Ver plazo vigente</Button></div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
      <Button type="submit" variant="outline" className="min-h-11" disabled={!mounted || !draft || pending || changed}>
        {pending ? "Guardando…" : "Guardar plazo"}
      </Button>
    </form>
  </details>;
}
