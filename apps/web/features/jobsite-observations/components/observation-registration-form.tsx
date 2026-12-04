"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useHasMounted } from "@/lib/media-query";

type Props = {
  projectId: string;
  assignees: { id: string; label: string }[];
  registerAction: (form: FormData) => Promise<{ id: string } | { error: string }>;
};

export function ObservationRegistrationForm({ projectId, assignees, registerAction }: Props) {
  const router = useRouter();
  const mounted = useHasMounted();
  const [attemptId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    form.set("id", attemptId);
    setError("");
    startTransition(async () => {
      try {
        const result = await registerAction(form);
        if ("error" in result) setError(result.error);
        else router.push(`/proyectos/${projectId}/observaciones/${result.id}`);
      } catch {
        setError("Se interrumpió la conexión. Reintentá desde este formulario.");
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={!mounted || pending} className="space-y-4">
        <legend className="sr-only">Registrar observación</legend>
        <div className="space-y-1.5">
          <Label htmlFor="observation-description">Descripción</Label>
          <Textarea id="observation-description" name="description" required rows={3} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="observation-assignee">Responsable</Label>
          <select id="observation-assignee" name="assigneeUserId" required defaultValue=""
            className="block min-h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm">
            <option value="" disabled>Elegí un responsable</option>
            {assignees.map(person => <option key={person.id} value={person.id}>{person.label}</option>)}
          </select>
        </div>
        {assignees.length === 0 && <p className="text-sm text-muted-foreground">Esta obra necesita un usuario activo con permiso de carga para asignarle la observación.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={pending || assignees.length === 0} className="min-h-11">
          {pending ? "Registrando…" : "Registrar observación"}
        </Button>
      </fieldset>
    </form>
  );
}
