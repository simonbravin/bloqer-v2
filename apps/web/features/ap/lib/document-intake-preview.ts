import type { SupplierInvoiceDocumentPreview } from "@bloqer/ai";
import { intakeOriginalAction } from "@/app/(app)/ingreso-documental/actions";
import { unwrapIntakeResult } from "./document-intake-client";

let reading = false;
const proposals = new Map<string, { version: number; preview: SupplierInvoiceDocumentPreview }>();

/** Ephemeral browser memory only. Never autosave an AI response over a human review. */
export function takeIntakeProposal(id: string, version: number) {
  const proposal = proposals.get(id);
  proposals.delete(id);
  return proposal?.version === version ? proposal.preview : null;
}

export async function readIntakeOriginal(id: string, version: number, projectId: string | null, signal?: AbortSignal, onResponse?: (response: Response, message: string) => string) {
  if (reading) throw new Error("Esperá a que termine la lectura en curso");
  reading = true;
  try {
    const original = unwrapIntakeResult(await intakeOriginalAction(id));
    const download = await fetch(original.url, { signal });
    if (!download.ok) throw new Error("No se pudo recuperar el original. El ingreso se conserva.");
    const blob = await download.blob();
    if (blob.size !== original.source.sizeBytes || blob.size > 3 * 1024 * 1024) throw new Error("El original no coincide con el archivo guardado");
    const form = new FormData();
    form.set("intakeId", id);
    form.set("file", new File([blob], original.source.originalFileName, { type: original.source.mimeType }));
    if (projectId) form.set("projectId", projectId);
    const response = await fetch("/api/ai/supplier-invoice-preview", { method: "POST", body: form, signal });
    const result = await response.json() as { preview?: SupplierInvoiceDocumentPreview; error?: string };
    if (!response.ok || !result.preview) throw Object.assign(new Error(onResponse?.(response, result.error ?? "No se pudo leer el documento") ?? result.error ?? "No se pudo leer el documento"), { status: response.status });
    proposals.set(id, { version, preview: result.preview });
    return result.preview;
  } finally { reading = false; }
}
