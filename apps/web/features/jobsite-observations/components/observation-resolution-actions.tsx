"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { documentDownloadHref } from "@/features/documents/lib/document-file-utils";
import { useHasMounted } from "@/lib/media-query";

type ActionResult = Promise<{ id: string } | { error: string }>;

export function ObservationNoteForm({ note, reviewToken, saveAction }: {
  note: string | null;
  reviewToken: string;
  saveAction: (note: string, reviewToken: string) => ActionResult;
}) {
  const router = useRouter();
  const mounted = useHasMounted();
  const [draft, setDraft] = useState<{ text: string; token: string } | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const stale = draft !== null && draft.token !== reviewToken;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || stale) return;
    setError("");
    setSaved(false);
    startTransition(async () => {
      try {
        const result = await saveAction(draft.text, draft.token);
        if ("error" in result) {
          setError(result.error);
        } else {
          setDraft(null);
          setSaved(true);
        }
      } catch {
        setError("Se interrumpió la conexión. Revisá la nota guardada antes de reintentar.");
      }
      router.refresh();
    });
  }

  return (
    <form onSubmit={save} className="space-y-2">
      <Label htmlFor="observation-note">Nota de resolución (opcional)</Label>
      <Textarea id="observation-note" rows={3} value={draft?.text ?? note ?? ""} disabled={!mounted || pending}
        onChange={event => {
          setDraft({ text: event.target.value, token: draft?.token ?? reviewToken });
          setError(""); setSaved(false);
        }} />
      {stale && <div className="space-y-2 rounded-md border p-3 text-sm">
        <p role="alert">La resolución cambió. Revisá la evidencia actual antes de guardar tu nota.</p>
        <p className="whitespace-pre-wrap break-words">Nota guardada · {note || "Sin nota"}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => { setDraft({ text: draft.text, token: reviewToken }); setError(""); }}>Conservar mi texto</Button>
          <Button type="button" variant="ghost" onClick={() => { setDraft(null); setError(""); }}>Usar nota guardada</Button>
        </div>
      </div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {saved && <p role="status" className="text-sm text-muted-foreground">Nota guardada.</p>}
      <Button type="submit" variant="outline" disabled={!mounted || !draft || pending || stale} className="min-h-11">
        {pending ? "Guardando…" : "Guardar nota"}
      </Button>
    </form>
  );
}

type ReviewedFile = { id: string; originalFileName: string };

export function ObservationClose({ reviewToken, files, closeAction }: {
  reviewToken: string;
  files: ReviewedFile[];
  closeAction: (reviewToken: string) => ActionResult;
}) {
  const mounted = useHasMounted();
  const router = useRouter();
  const [review, setReview] = useState<{ token: string; files: ReviewedFile[] } | null>(null);
  const [error, setError] = useState("");

  async function close() {
    if (!review) return;
    try {
      const result = await closeAction(review.token);
      if ("error" in result) setError(result.error);
    } catch {
      setError("La respuesta se interrumpió. Actualizá la ficha para comprobar el cierre.");
    }
    setReview(null);
    router.refresh();
  }

  return (
    <div className="space-y-2 border-t pt-4">
      {files.length === 0 && <p id="observation-close-requirement" className="text-sm text-muted-foreground">
        Para cerrar, el responsable debe adjuntar al menos una foto o un PDF.
      </p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="button" disabled={!mounted || files.length === 0} className="min-h-11"
        aria-describedby={files.length === 0 ? "observation-close-requirement" : undefined}
        onClick={() => { setError(""); setReview({ token: reviewToken, files }); }}>
        Cerrar observación
      </Button>
      <ConfirmDialog open={review !== null} onOpenChange={open => { if (!open) setReview(null); }}
        title="Cerrar observación" confirmLabel="Confirmar cierre" onConfirm={close}
        description={<>
          <p>Podés abrir los originales antes de confirmar. Al cerrar se conservará esta evidencia.</p>
          <ul aria-label="Archivos de la resolución" className="max-h-40 list-disc space-y-1 overflow-y-auto pl-5">
            {review?.files.map(file => <li key={file.id} className="break-all">
              <a href={documentDownloadHref(file.id, "inline")} target="_blank" rel="noreferrer"
                className="text-primary underline underline-offset-4">
                {file.originalFileName}<span className="sr-only"> (abrir original en otra pestaña)</span>
              </a>
            </li>)}
          </ul>
        </>} />
    </div>
  );
}
