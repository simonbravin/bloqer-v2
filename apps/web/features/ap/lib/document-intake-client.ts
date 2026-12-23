import type { SupplierInvoiceCaptureScope } from "@bloqer/services";
import type { DocumentIntakeSource } from "@bloqer/validators";
import { documentIntakeSourceSchema, resolveAllowedMimeType } from "@bloqer/validators";
import { resumeIntakeUploadAction, confirmIntakeSourceAction } from "@/app/(app)/ingreso-documental/actions";

export async function intakeSourceFromFile(file: File): Promise<DocumentIntakeSource> {
  if (!file.size || file.size > 3 * 1024 * 1024) throw new Error("Elegí un archivo de hasta 3 MiB");
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())))
    .map(byte => byte.toString(16).padStart(2, "0")).join("");
  return documentIntakeSourceSchema.parse({ originalFileName: file.name, sizeBytes: file.size,
    mimeType: resolveAllowedMimeType(file.name, file.type), sha256 });
}

export function unwrapIntakeResult<T>(result: { data?: T; error?: string; denied?: boolean }): T {
  if (result.error || result.data === undefined) {
    throw Object.assign(new Error(result.error ?? "No se pudo confirmar la respuesta. Recuperá el ingreso."), { denied: result.denied });
  }
  return result.data;
}

/** Upload the existing intent; a lost PUT response is confirmed against its immutable digest. */
export async function uploadIntakeFile(id: string, file: File, onProgress: (value: number) => void,
  scope: SupplierInvoiceCaptureScope, signal: AbortSignal) {
  signal.throwIfAborted();
  const intent = unwrapIntakeResult(await resumeIntakeUploadAction(id, scope));
  await putIntakeOriginal(intent, file, onProgress, signal);
  signal.throwIfAborted();
  const item = unwrapIntakeResult(await confirmIntakeSourceAction(id, scope));
  signal.throwIfAborted();
  onProgress(100);
  return item;
}

export async function putIntakeOriginal(intent: NonNullable<Awaited<ReturnType<typeof resumeIntakeUploadAction>>["data"]>,
  file: File, onProgress: (value: number) => void, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const source = await intakeSourceFromFile(file);
  signal?.throwIfAborted();
  if (source.sha256 !== intent.source.sha256 || source.originalFileName !== intent.source.originalFileName ||
      source.mimeType !== intent.source.mimeType || source.sizeBytes !== intent.source.sizeBytes) {
    throw new Error("Seleccioná el mismo archivo original: nombre, tipo, tamaño y contenido deben coincidir.");
  }
  if (intent.uploadUrl) {
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", intent.uploadUrl!);
      xhr.timeout = 120_000;
      xhr.setRequestHeader("Content-Type", resolveAllowedMimeType(file.name, file.type) ?? file.type);
      xhr.setRequestHeader("If-None-Match", "*");
      xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress(Math.round(event.loaded * 90 / event.total)); };
      xhr.onload = () => xhr.status >= 200 && xhr.status < 300 || xhr.status === 412
        ? resolve() : reject(new Error("No se pudo subir el original. Reintentá sobre este ingreso."));
      xhr.onerror = xhr.ontimeout = () => reject(new Error("Se cortó la subida. El ingreso se conserva para reintentar."));
      const abort = () => xhr.abort();
      xhr.onabort = () => reject(new Error("La carga se interrumpió. Conservá el original."));
      xhr.onloadend = () => signal?.removeEventListener("abort", abort);
      signal?.addEventListener("abort", abort, { once: true });
      xhr.send(file);
    });
  }
  onProgress(95);
}

export function intakeInvoiceHref(invoiceId: string, projectId: string | null) {
  return projectId ? `/proyectos/${projectId}/facturas-proveedor/${invoiceId}` : `/finanzas/facturas-proveedor/${invoiceId}`;
}
