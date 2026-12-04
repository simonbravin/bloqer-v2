"use client";

import { useAiQuotaCooldown } from "@/lib/use-ai-quota-cooldown";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { DocumentIntakeView } from "@bloqer/services";
import { DOCUMENT_INTAKE_MAX_FILES, DOCUMENT_INTAKE_MAX_BYTES } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { prepareIntakeAction, recoverIntakeAction } from "@/app/(app)/ingreso-documental/actions";
import { intakeSourceFromFile, unwrapIntakeResult, uploadIntakeFile, intakeInvoiceHref } from "../lib/document-intake-client";
import { readIntakeOriginal } from "../lib/document-intake-preview";

type Upload = { key: string; batchKey: string; file: File; id?: string; progress: number; error?: string; done?: boolean };
export function DocumentIntakeInbox({ items, projectId, companyId, canCreate, storageConfigured }: {
  items: DocumentIntakeView[]; companyId: string; projectId: string | null; canCreate: boolean; storageConfigured: boolean;
}) {
  const quota = useAiQuotaCooldown();
  const router = useRouter();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [readStatus, setReadStatus] = useState<Record<string, string>>({});
  const [aiEnabled, setAiEnabled] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const manualKey = useRef<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/ai/supplier-invoice-preview", { signal: controller.signal, cache: "no-store" })
      .then(r => r.ok ? r.json() : null).then(r => setAiEnabled(r?.enabled === true)).catch(() => undefined);
    return () => { controller.abort(); abort.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  const update = (key: string, patch: Partial<Upload>) => setUploads(rows => rows.map(row => row.key === key ? { ...row, ...patch } : row));

  async function uploadOne(row: Upload) {
    try {
      update(row.key, { error: undefined });
      const source = await intakeSourceFromFile(row.file);
      let item;
      try { item = unwrapIntakeResult(await prepareIntakeAction({ idempotencyKey: row.key, batchKey: row.batchKey, projectId, source }, companyId)); }
      catch (err) {
        const recovered = unwrapIntakeResult(await recoverIntakeAction(row.key));
        if (!recovered) throw err;
        item = recovered;
      }
      update(row.key, { id: item.id });
      await uploadIntakeFile(item.id, row.file, progress => update(row.key, { progress }));
      update(row.key, { done: true });
    } catch (err) { update(row.key, { error: err instanceof Error ? err.message : "No se completó la subida. Reintentá este ingreso." }); }
  }
  async function runUploads(rows: Upload[]) {
    if (running.current) return;
    running.current = true; setBusy(true); setError(null);
    let next = 0;
    try {
      await Promise.all([0, 1].map(async () => { while (next < rows.length) { const row = rows[next++]; if (row) await uploadOne(row); } }));
      router.refresh();
    } finally { running.current = false; setBusy(false); }
  }
  function selectFiles(files: FileList | null) {
    if (!files?.length || running.current) return;
    const selectedFiles = Array.from(files);
    if (selectedFiles.length > DOCUMENT_INTAKE_MAX_FILES) { setError("Seleccioná hasta 20 archivos por lote"); return; }
    if (selectedFiles.some(file => !file.size || file.size > DOCUMENT_INTAKE_MAX_BYTES)) { setError("Cada archivo debe tener entre 1 byte y 3 MiB"); return; }
    const batchKey = crypto.randomUUID();
    const rows = selectedFiles.map(file => ({ key: crypto.randomUUID(), batchKey, file, progress: 0 }));
    setUploads(rows); void runUploads(rows);
  }
  async function createManual() {
    if (running.current) return;
    running.current = true; setBusy(true); setError(null);
    manualKey.current ??= crypto.randomUUID();
    try {
      const item = unwrapIntakeResult(await prepareIntakeAction({ idempotencyKey: manualKey.current, projectId }, companyId));
      router.push(`/ingreso-documental/${item.id}`);
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo preparar el ingreso"); }
    finally { running.current = false; setBusy(false); }
  }
  async function readSelected() {
    if (running.current || quota.isBlocked()) return;
    running.current = true; setBusy(true);
    const controller = new AbortController(); abort.current = controller;
    try {
      for (const item of items.filter(item => selected.includes(item.id))) {
        if (controller.signal.aborted || quota.isBlocked()) break;
        setReadStatus(rows => ({ ...rows, [item.id]: "Leyendo…" }));
        try {
          await readIntakeOriginal(item.id, item.reviewVersion, item.projectId, controller.signal, quota.onResponse);
          setReadStatus(rows => ({ ...rows, [item.id]: "Lectura lista: abrí Revisar para aplicarla. Todavía no se guardó." }));
        } catch (err) {
          setReadStatus(rows => ({ ...rows, [item.id]: controller.signal.aborted ? "Lectura cancelada" : err instanceof Error ? err.message : "No se pudo leer" }));
          if (err && typeof err === "object" && "status" in err && (err.status === 429 || err.status === 503)) break;
        }
      }
    } finally { abort.current = null; running.current = false; setBusy(false); }
  }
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
        <div className="flex flex-wrap justify-between gap-2"><span className="break-all">{row.file.name}</span><span>{row.done ? "Original verificado" : `${row.progress}%`}</span></div>
        <progress className="h-2 w-full" value={row.progress} max={100} aria-label={`Subida de ${row.file.name}`} />
        {row.error ? <p role="alert">{row.error}</p> : null}
        <div className="flex flex-wrap gap-2">{row.error ? <Button variant="outline" size="sm" disabled={busy} onClick={() => void runUploads([row])}>Reintentar esta carga</Button> : null}
          {row.id ? <Button asChild variant="link" size="sm"><Link href={`/ingreso-documental/${row.id}`}>Abrir ingreso</Link></Button> : null}</div>
      </div>)}
    </section> : null}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {aiEnabled ? <div className="space-y-2"><div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={quota.blocked || busy || !selected.length} onClick={() => void readSelected()}>Leer seleccionados ({selected.length})</Button>
      {abort.current ? <Button variant="outline" onClick={() => abort.current?.abort()}>Cancelar lecturas</Button> : null}
    </div><p className="text-xs text-muted-foreground">La lectura envía los archivos seleccionados al proveedor IA configurado, uno por vez. Las propuestas quedan en esta sesión hasta que las revises y guardes.</p></div> : null}
    {!items.length ? <p className="rounded-lg border p-6 text-sm text-muted-foreground">No hay ingresos en esta vista.</p> :
      <ul className="space-y-3">{items.map(item => <li key={item.id} className="space-y-2 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex min-w-0 items-start gap-3">
          {aiEnabled && item.source?.verified && item.canEdit && !item.discardedAt ? <input type="checkbox" className="mt-1 h-5 w-5" aria-label={`Seleccionar ${item.source.originalFileName}`}
            disabled={busy} checked={selected.includes(item.id)} onChange={e => setSelected(ids => e.target.checked ? [...ids, item.id] : ids.filter(id => id !== item.id))} /> : null}
          <div className="min-w-0"><p className="break-all font-medium">{item.source?.originalFileName ?? "Ingreso manual"}</p>
            <p className="text-sm text-muted-foreground">{item.finalizedAt ? "Borrador creado" : item.discardedAt ? "Descartado" : item.source && !item.source.verified ? "Original pendiente" : item.hasReview ? "Revisión guardada" : "Pendiente de revisión"} · {new Date(item.createdAt).toLocaleDateString("es-AR")}</p></div>
        </div><Button asChild variant="outline"><Link href={item.resultInvoiceId ? intakeInvoiceHref(item.resultInvoiceId, item.projectId) : `/ingreso-documental/${item.id}`}>{item.resultInvoiceId ? item.resultKind === "INVOICE" ? "Abrir factura" : "Abrir nota" : "Revisar"}</Link></Button></div>
        {item.batchKey ? <Link className="inline-flex min-h-11 items-center text-xs text-primary underline" href={`/ingreso-documental?batchKey=${item.batchKey}${item.projectId ? `&projectId=${item.projectId}` : ""}`}>Ver este lote</Link> : null}
        {readStatus[item.id] ? <p role="status" className="text-sm">{readStatus[item.id]}</p> : null}
      </li>)}</ul>}
  </div>;
}
