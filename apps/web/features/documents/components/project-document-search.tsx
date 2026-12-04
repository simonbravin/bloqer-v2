"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { DocumentPageHit } from "@bloqer/services/document-search";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime } from "@/lib/format";
import { searchDocumentPagesAction } from "../document-search-actions";

export function ProjectDocumentSearch({ projectId }: { projectId: string }) {
  const [question, setQuestion] = useState("");
  const [archived, setArchived] = useState(false);
  const [result, setResult] = useState<{ indexedDocuments: number; hits: DocumentPageHit[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const sequence = useRef(0);
  function clearResults() {
    sequence.current++;
    setResult(null);
    setError("");
    setBusy(false);
  }
  useEffect(() => {
    setReady(true);
    // Restored tabs must run a fresh authorized search before displaying private text.
    const clearWhenHidden = () => { if (document.hidden) clearResults(); };
    const onRestore = (event: PageTransitionEvent) => { if (event.persisted) clearResults(); };
    document.addEventListener("visibilitychange", clearWhenHidden);
    window.addEventListener("pageshow", onRestore);
    window.addEventListener("pagehide", clearResults);
    return () => {
      document.removeEventListener("visibilitychange", clearWhenHidden);
      window.removeEventListener("pageshow", onRestore);
      window.removeEventListener("pagehide", clearResults);
    };
  }, []);
  async function search(event: FormEvent) {
    event.preventDefault();
    clearResults();
    const request = sequence.current;
    setBusy(true);
    try {
      const response = await searchDocumentPagesAction(projectId, question, archived);
      if (request !== sequence.current) return;
      if (response.data) setResult(response.data);
      else setError(response.error);
    } catch {
      if (request === sequence.current) setError("No se pudo completar la consulta. Volvé a intentar.");
    } finally {
      if (request === sequence.current) setBusy(false);
    }
  }
  return <div className="max-w-3xl space-y-5">
    <form onSubmit={search} className="rounded-lg border bg-card p-4">
      <fieldset disabled={!ready} className="min-w-0 space-y-3">
        <Label htmlFor="document-question">¿Qué necesitás encontrar?</Label>
        <Input id="document-question" minLength={2} maxLength={300} required value={question} onChange={e => { clearResults(); setQuestion(e.target.value); }} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={archived} onChange={e => { clearResults(); setArchived(e.target.checked); }} />
          Incluir versiones archivadas
        </label>
        <Button type="submit" disabled={busy || question.trim().length < 2}>{busy ? "Buscando…" : "Buscar pasajes"}</Button>
      </fieldset>
    </form>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {result && <section aria-label="Resultados de la búsqueda" className="space-y-3">
      <p role="status" className="text-sm text-muted-foreground">
        {result.hits.length ? `Pasajes encontrados: ${result.hits.length}.` : result.indexedDocuments ? "No encontramos un pasaje para esta consulta." : "No hay PDF incluidos que puedas consultar con estos filtros."}
      </p>
      {result.hits.map(hit => <article key={`${hit.documentId}-${hit.pageNumber}`} className="space-y-2 rounded-lg border bg-card p-4">
        <blockquote className="whitespace-pre-wrap break-words">{hit.excerpt}</blockquote>
        <a className="break-words text-sm font-medium text-primary underline" href={`/proyectos/${projectId}/documentos/${hit.documentId}/paginas/${hit.pageNumber}`}>
          {hit.fileName} · página {hit.pageNumber}
        </a>
        <p className="text-xs text-muted-foreground">Versión del {formatDateTime(hit.registeredAt)}{hit.archived && " · Archivada"}</p>
      </article>)}
    </section>}
  </div>;
}
