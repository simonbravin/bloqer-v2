"use client";

import { INLINE_DOCUMENT_PREVIEW_MIME_TYPES, isInlineDocumentPreviewMime, resolveAllowedMimeType } from "@bloqer/validators";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { clientUploadDocument } from "@/features/documents/lib/client-upload-document";
import { useHasMounted } from "@/lib/media-query";
import { useIdempotencyKey } from "@/lib/use-idempotency-key";

export function ObservationFileUpload({ projectId, observationId }: { projectId: string; observationId: string }) {
  const router = useRouter();
  const mounted = useHasMounted();
  const input = useRef<HTMLInputElement>(null);
  const { idempotencyKey, rotateIdempotencyKey } = useIdempotencyKey();
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = input.current?.files?.[0];
    if (!file || !isInlineDocumentPreviewMime(resolveAllowedMimeType(file.name, file.type) ?? "")) {
      setError("Elegí una foto o un PDF.");
      return;
    }
    setError("");
    startTransition(async () => {
      try {
        const result = await clientUploadDocument({
          projectId, linkedEntityType: "JOBSITE_OBSERVATION", linkedEntityId: observationId,
          category: "JOBSITE_EVIDENCE", file, idempotencyKey,
        });
        if ("error" in result) {
          setError(result.error);
          return;
        }
        if (input.current) input.current.value = "";
        rotateIdempotencyKey();
        router.refresh();
      } catch {
        setError("Se interrumpió la carga. Reintentá con el mismo archivo.");
      }
    });
  }

  return (
    <form onSubmit={upload} className="space-y-2">
      <Label htmlFor="observation-evidence-file">Foto o PDF de la resolución</Label>
      <Input id="observation-evidence-file" type="file" ref={input} required disabled={!mounted || pending}
        className="min-h-11" aria-invalid={!!error} aria-describedby={error ? "observation-file-error" : undefined}
        accept={INLINE_DOCUMENT_PREVIEW_MIME_TYPES.join(",")}
        onChange={() => { rotateIdempotencyKey(); setError(""); }} />
      {error && <p id="observation-file-error" role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" variant="outline" disabled={!mounted || pending} className="min-h-11">
        {pending ? "Subiendo…" : "Adjuntar evidencia"}
      </Button>
    </form>
  );
}
