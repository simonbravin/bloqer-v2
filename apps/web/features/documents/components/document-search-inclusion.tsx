"use client";

import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { setDocumentSearchIncludedAction } from "../document-search-actions";

interface Props { projectId: string; documentId: string; pageCount: number; canEdit: boolean }

export function DocumentSearchInclusion({ projectId, documentId, pageCount, canEdit }: Props) {
  const [count, setCount] = useState(pageCount);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [pending, startTransition] = useTransition();
  useEffect(() => { setReady(true); }, []);
  function toggle() {
    setError("");
    startTransition(async () => {
      try {
        const result = await setDocumentSearchIncludedAction(projectId, documentId, count === 0);
        if (result.pageCount !== undefined) setCount(result.pageCount);
        else setError(result.error);
      } catch {
        setError("No se pudo actualizar la inclusión. Volvé a intentar.");
      }
    });
  }
  return (
    <section className="space-y-2 rounded-lg border bg-card p-4">
      <h2 className="font-semibold">Búsqueda en documentos</h2>
      <p className="text-sm text-muted-foreground" role="status">
        {count ? `Esta versión está incluida. Páginas disponibles: ${count}.` : "Podés incluir esta versión si el PDF tiene texto seleccionable."}
      </p>
      {canEdit && <Button type="button" variant="outline" disabled={!ready || pending} onClick={toggle}>
        {pending ? "Actualizando…" : count ? "Retirar de la búsqueda" : "Incluir en la búsqueda"}
      </Button>}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </section>
  );
}
