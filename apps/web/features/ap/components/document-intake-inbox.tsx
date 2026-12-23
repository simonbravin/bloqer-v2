"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { DocumentIntakeView, SupplierInvoiceCaptureScope } from "@bloqer/services";
import { DOCUMENT_INTAKE_MAX_FILES, DOCUMENT_INTAKE_MAX_BYTES, type PrepareDocumentIntakeInput } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { prepareIntakeAction, recoverIntakeAction } from "@/app/(app)/ingreso-documental/actions";
import { useAiQuotaCooldown } from "@/lib/use-ai-quota-cooldown";
import { intakeSourceFromFile, unwrapIntakeResult, uploadIntakeFile, intakeInvoiceHref } from "../lib/document-intake-client";
import { readIntakeOriginal } from "../lib/document-intake-preview";
import { intakeFileAttempt, manualIntakeAttempt } from "../lib/document-intake-attempt";

type Upload = { key: string; claim: ReturnType<typeof intakeFileAttempt>; file: File; id?: string; progress: number; error?: string; done?: string };

function canReadOriginal(item: DocumentIntakeView) {
  return item.canEdit && item.source?.verified && !item.discardedAt && !item.finalizedAt && !item.resultInvoiceId;
}

const readingKey = (item: DocumentIntakeView) => JSON.stringify([item.id, item.reviewVersion]);

async function prepare(input: PrepareDocumentIntakeInput, scope: SupplierInvoiceCaptureScope, signal: AbortSignal) {
  signal.throwIfAborted();
  const result = await prepareIntakeAction(input, scope)
    .catch(() => ({ uncertain: true, error: "Se cortó la conexión. Reintentá esta carga." }));
  signal.throwIfAborted();
  if (result.uncertain) {
    const recovered = unwrapIntakeResult(await recoverIntakeAction(input.idempotencyKey, scope)
      .catch(() => ({ error: "Se cortó la conexión. Al recuperar la señal, reintentá esta carga." })));
    signal.throwIfAborted();
    if (recovered) return recovered;
  }
  return unwrapIntakeResult(result);
}
export function DocumentIntakeInbox({ items, scope: current, canCreate, storageConfigured }: {
  items: DocumentIntakeView[]; scope: SupplierInvoiceCaptureScope; canCreate: boolean; storageConfigured: boolean;
}) {
  const quota = useAiQuotaCooldown();
  const router = useRouter();
  // A refresh can preserve client state. Files and attempt keys always belong to the original mount.
  const [scope] = useState(current);
  const changed = JSON.stringify(current) !== JSON.stringify(scope);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [readStatus, setReadStatus] = useState<Record<string, string>>({});
  const [aiEnabled, setAiEnabled] = useState(false);
  // The same component survives pagination, filter changes and server refreshes.
  // Only read versions the operator can still see and select on this page.
  const selectedItems = aiEnabled ? items.filter(item => canReadOriginal(item) && selected.includes(readingKey(item))) : [];
  const abort = useRef<AbortController | null>(null);
  const batch = useRef<AbortController | null>(null);
  const [manual] = useState(() => manualIntakeAttempt(scope));
  useEffect(() => { manual.snapshot(); }, [manual]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/ai/supplier-invoice-preview", { signal: controller.signal, cache: "no-store" })
      .then(r => r.ok ? r.json() : null).then(r => setAiEnabled(r?.enabled === true)).catch(() => undefined);
    return () => { controller.abort(); abort.current?.abort(); batch.current?.abort(); };
  }, [changed, canCreate]);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  const update = (key: string, patch: Partial<Upload>) => setUploads(rows => rows.map(row => row.key === key ? { ...row, ...patch } : row));

  async function uploadOne(row: Upload, controller: AbortController) {
    const { signal } = controller;
    try {
      update(row.key, { error: undefined });
      const source = await intakeSourceFromFile(row.file);
      signal.throwIfAborted();
      const attempt = await row.claim(source);
      const item = await prepare({ idempotencyKey: attempt.idempotencyKey, batchKey: attempt.batchKey, projectId: scope.projectId, source }, scope, signal);
      signal.throwIfAborted();
      update(row.key, { id: item.id });
      if (!item.finalized && !item.discarded && !item.verified) {
        await uploadIntakeFile(item.id, row.file, progress => update(row.key, { progress }), scope, signal);
      }
      signal.throwIfAborted();
      attempt.complete();
      update(row.key, { progress: 100, done: item.finalized ? "Borrador creado" : item.discarded ? "Descartado" : "Original verificado" });
    } catch (err) {
      if (signal.aborted) return;
      const message = err instanceof Error ? err.message : "No se completó la subida. Reintentá este ingreso.";
      if (err && typeof err === "object" && "denied" in err && err.denied) {
        controller.abort();
        setUploads([]); setError(message);
        router.refresh();
      } else update(row.key, { error: message });
    }
  }
  async function runUploads(rows: Upload[]) {
    if (changed || !canCreate || running.current) return;
    running.current = true; setBusy(true); setError(null);
    const controller = new AbortController(); batch.current = controller;
    let next = 0;
    try {
      await Promise.all([0, 1].map(async () => {
        while (!controller.signal.aborted && next < rows.length) {
          const row = rows[next++];
          if (row) await uploadOne(row, controller);
        }
      }));
      if (!controller.signal.aborted) router.refresh();
    } finally { batch.current = null; running.current = false; setBusy(false); }
  }
  function selectFiles(files: FileList | null) {
    if (!files?.length || running.current) return;
    const selectedFiles = Array.from(files);
    if (selectedFiles.length > DOCUMENT_INTAKE_MAX_FILES) { setError("Seleccioná hasta 20 archivos por lote"); return; }
    if (selectedFiles.some(file => !file.size || file.size > DOCUMENT_INTAKE_MAX_BYTES)) { setError("Cada archivo debe tener entre 1 byte y 3 MiB"); return; }
    const batchKey = crypto.randomUUID();
    const claimed = new Set<string>();
    const rows = selectedFiles.map(file => ({ key: crypto.randomUUID(), claim: intakeFileAttempt(scope, batchKey, claimed), file, progress: 0 }));
    setUploads(rows); void runUploads(rows);
  }
  async function createManual() {
    if (changed || !canCreate || running.current) return;
    running.current = true; setBusy(true); setError(null);
    const controller = new AbortController(); batch.current = controller;
    try {
      const item = await prepare({ idempotencyKey: await manual.claim(), projectId: scope.projectId }, scope, controller.signal);
      if (!controller.signal.aborted) {
        manual.complete();
        router.push(`/ingreso-documental/${item.id}`);
      }
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo preparar el ingreso"); }
    finally { batch.current = null; running.current = false; setBusy(false); }
  }
  async function readSelected() {
    if (!selectedItems.length || running.current || quota.isBlocked()) return;
    running.current = true; setBusy(true);
    const controller = new AbortController(); abort.current = controller;
    try {
      for (const item of selectedItems) {
        if (controller.signal.aborted || quota.isBlocked()) break;
        const key = readingKey(item);
        setReadStatus(rows => ({ ...rows, [key]: "Leyendo…" }));
        try {
          await readIntakeOriginal(item.id, item.reviewVersion, { ...scope, projectId: item.projectId }, controller.signal, quota.onResponse);
          setReadStatus(rows => ({ ...rows, [key]: "Lectura lista: abrí Revisar para aplicarla. Todavía no se guardó." }));
        } catch (err) {
          setReadStatus(rows => ({ ...rows, [key]: controller.signal.aborted ? "Lectura cancelada" : err instanceof Error ? err.message : "No se pudo leer" }));
          if (err && typeof err === "object" && "status" in err && (err.status === 429 || err.status === 503)) break;
        }
      }
    } finally { abort.current = null; running.current = false; setBusy(false); }
  }
  if (changed) return <p role="alert">Cambió la cuenta, la empresa o la obra. Volvé a abrir la bandeja.</p>;
  return <div className="space-y-5">
    {canCreate ? <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="Cargar documentos">
      <div className="flex flex-wrap items-center gap-3">
        <label className="min-w-0 flex-1 space-y-2 text-sm font-medium">Cargar un lote de comprobantes
          <Input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp" disabled={busy || !storageConfigured}
            onChange={event => { selectFiles(event.target.files); event.target.value = ""; }} />
        </label>
        <Button variant="outline" disabled={busy} onClick={() => void createManual()}>Ingreso manual sin archivo</Button>
      </div>
      <p className="text-xs text-muted-foreground">Facturas y notas de crédito o débito. Hasta 20 archivos PDF, JPEG, PNG o WebP por lote, de hasta 3 MiB cada uno.</p>
      {!storageConfigured ? <p role="status" className="text-sm">El almacenamiento no está disponible. Podés preparar un ingreso manual.</p> : null}
      {uploads.map(row => <div key={row.key} className="space-y-1 rounded-md border p-3 text-sm">
        <div className="flex flex-wrap justify-between gap-2"><span className="break-all">{row.file.name}</span><span>{row.done ?? `${row.progress}%`}</span></div>
        <progress className="h-2 w-full" value={row.progress} max={100} aria-label={`Subida de ${row.file.name}`} />
        {row.error ? <p role="alert">{row.error}</p> : null}
        <div className="flex flex-wrap gap-2">{row.error ? <Button variant="outline" size="sm" disabled={busy} onClick={() => void runUploads([row])}>Reintentar esta carga</Button> : null}
          {row.id ? <Button asChild variant="link" size="sm"><Link href={`/ingreso-documental/${row.id}`}>Abrir ingreso</Link></Button> : null}</div>
      </div>)}
    </section> : null}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {aiEnabled ? <div className="space-y-2"><div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={quota.blocked || busy || !selectedItems.length} onClick={() => void readSelected()}>Leer seleccionados ({selectedItems.length})</Button>
      {abort.current ? <Button variant="outline" onClick={() => abort.current?.abort()}>Cancelar lecturas</Button> : null}
    </div><p className="text-xs text-muted-foreground">La lectura envía los archivos seleccionados al proveedor IA configurado, uno por vez. Las propuestas quedan en esta sesión hasta que las revises y guardes.</p></div> : null}
    {!items.length ? <p className="rounded-lg border p-6 text-sm text-muted-foreground">No hay ingresos en esta vista.</p> :
      <ul className="space-y-3">{items.map(item => <li key={item.id} className="space-y-2 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex min-w-0 items-start gap-3">
          {aiEnabled && item.source && canReadOriginal(item) ? <input type="checkbox" className="mt-1 h-5 w-5" aria-label={`Seleccionar ${item.source.originalFileName}`}
            disabled={busy} checked={selected.includes(readingKey(item))} onChange={e => {
              const checked = e.target.checked;
              const key = readingKey(item);
              setSelected(ids => checked ? [...ids, key] : ids.filter(id => id !== key));
            }} /> : null}
          <div className="min-w-0"><p className="break-all font-medium">{item.source?.originalFileName ?? "Ingreso manual"}</p>
            <p className="text-sm text-muted-foreground">{item.finalizedAt ? "Borrador creado" : item.discardedAt ? "Descartado" : item.source && !item.source.verified ? "Original pendiente" : item.hasReview ? "Revisión guardada" : "Pendiente de revisión"} · {new Date(item.createdAt).toLocaleDateString("es-AR")}</p></div>
        </div><Button asChild variant="outline"><Link href={item.resultInvoiceId ? intakeInvoiceHref(item.resultInvoiceId, item.projectId) : `/ingreso-documental/${item.id}`}>{item.resultInvoiceId ? item.resultKind === "INVOICE" ? "Abrir factura" : "Abrir nota" : "Revisar"}</Link></Button></div>
        {item.batchKey ? <Link className="inline-flex min-h-11 items-center text-xs text-primary underline" href={`/ingreso-documental?batchKey=${item.batchKey}${item.projectId ? `&projectId=${item.projectId}` : ""}`}>Ver este lote</Link> : null}
        {canReadOriginal(item) && readStatus[readingKey(item)] ? <p role="status" className="text-sm">{readStatus[readingKey(item)]}</p> : null}
      </li>)}</ul>}
  </div>;
}
