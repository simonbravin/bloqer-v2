"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Building2, Camera, CheckCircle2, FileText, Paperclip, ScanLine, X } from "lucide-react";
import type { InvoiceChatDestination, InvoiceChatIdentity, InvoiceChatReading, InvoiceReadPreview } from "@bloqer/services";
import type { DocumentIntakeFiscalReview } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { InvoiceDeviceList } from "@/features/ap/components/invoice-device-list";
import { InvoiceOfflineCopy } from "@/features/ap/components/invoice-offline-copy";
import { intakeInvoiceHref, intakeSourceFromFile } from "@/features/ap/lib/document-intake-client";
import { makeInvoiceExample } from "@/features/ap/lib/invoice-example";
import { invoiceOriginal, supplierInvoiceDocumentFileError } from "@/features/ap/lib/supplier-invoice-document-review";
import { useInvoiceDeviceCopies, useInvoiceDeviceSession } from "@/features/ap/lib/use-invoice-device";
import { invoiceOffline, useInvoiceConnection } from "@/features/ap/lib/use-invoice-connection";
import { useAiQuotaCooldown } from "@/lib/use-ai-quota-cooldown";
import { invoiceDestinationsAction, invoiceOptionsAction, recoverInvoiceChatAction } from "../invoice-actions";
import { reserveChatOriginal } from "../lib/invoice-chat-delivery";
import { InvoiceChatReview } from "./invoice-chat-review";

type Props = {
  identity: InvoiceChatIdentity;
  currentProjectId: string | null;
  onFileChange: (selected: boolean, saved?: boolean, shared?: boolean) => void;
  onDeny: () => void;
  onNavigate: () => void;
};
type Destinations = NonNullable<Awaited<ReturnType<typeof invoiceDestinationsAction>>["data"]>;
type Options = NonNullable<Awaited<ReturnType<typeof invoiceOptionsAction>>["data"]>;
type Previous = NonNullable<Awaited<ReturnType<typeof recoverInvoiceChatAction>>["data"]>;
type Reading = { preview: InvoiceReadPreview; reading: InvoiceChatReading | null;
  resume?: { id: string; version: number; review: DocumentIntakeFiscalReview | null } };

type CopyStatus = "empty" | "invalid" | "saving" | "protected" | "unprotected";

export function InvoiceChat({ identity, currentProjectId, onFileChange, onNavigate, onDeny }: Props) {
  const [data, setData] = useState<Destinations>();
  const [error, setError] = useState("");
  const [selection, setSelection] = useState(currentProjectId ?? "");
  const [locked, setLocked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [checking, setChecking] = useState(true);
  const [waitingForSignal, setWaitingForSignal] = useState(false);
  // Only expose the local save status while revalidating. Keep the filename,
  // destination, preview and access to the original inside the protected area.
  const [copyStatus, setCopyStatus] = useState<CopyStatus>("empty");
  const identityKey = JSON.stringify(identity);
  const destination = data?.choices.find(d => (d.scope.projectId ?? "company") === selection);
  const target = useRef<string | undefined>(undefined);
  useEffect(() => { target.current = JSON.stringify(destination?.scope); }, [destination]);
  useEffect(() => {
    let generation = 0;
    let pending = false;
    async function verify() {
      if (pending) return;
      pending = true;
      const current = ++generation;
      setChecking(true);
      setWaitingForSignal(false);
      setError("");
      try {
        const result = await invoiceDestinationsAction(JSON.parse(identityKey));
        if (current !== generation) return;
        if (result.denied) { onDeny(); return; }
        if (!result.data) { setError(result.error); return; }
        if (target.current && !result.data.choices.some(d => JSON.stringify(d.scope) === target.current)) {
          onDeny();
          return;
        }
        if (!result.data.choices.length) { setError("No hay destinos habilitados. Verificá la empresa, las obras activas y tus permisos de carga."); return; }
        setData(result.data);
      } catch {
        if (current === generation) setError("No pudimos comprobar tu acceso. Revisá la conexión.");
      } finally {
        if (current === generation) { pending = false; setChecking(false); }
      }
    }
    function resume() {
      if (document.hidden) return;
      if (invoiceOffline()) { setWaitingForSignal(true); return; }
      void verify();
    }
    function visibility() {
      if (!document.hidden) { resume(); return; }
      generation++;
      pending = false;
      setChecking(true);
    }
    void verify();
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      generation++;
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [identityKey, attempt, onDeny]);
  return <>
    {error && <div className="space-y-4 p-5 text-sm"><p role="alert">{error}</p>
      <Button variant="outline" onClick={() => setAttempt(n => n + 1)}>Volver a comprobar</Button></div>}
    {checking && !waitingForSignal && <p role="status" className="p-5 text-sm text-muted-foreground">Verificando acceso…</p>}
    {checking && waitingForSignal && <div role="status" className="space-y-2 p-5 text-sm">
      <p className="font-medium">Sin conexión</p>
      {copyStatus === "protected" ? (
        <p>Original guardado en este dispositivo. Podés cerrar. Con señal, volvé a Cargar factura en el chat y elegí el comprobante guardado. Solo se conserva el archivo cifrado.</p>
      ) : copyStatus === "saving" ? (
        <p>Guardando una copia cifrada… Esperá antes de cerrar.</p>
      ) : copyStatus === "invalid" ? (
        <p>No pudimos guardar el archivo. Guardá la foto en tu galería y, con señal, elegí un PDF, JPG, PNG o WebP de hasta 3 MiB.</p>
      ) : copyStatus === "unprotected" ? (
        <p>No pudimos guardar una copia local. Conservá el original y mantené esta pestaña abierta.</p>
      ) : <p>Conservá el original en tu dispositivo.</p>}
      <p className="text-muted-foreground">Al volver la señal comprobaremos tu acceso sin enviar el archivo.</p>
    </div>}
    {data && <div hidden={checking || !!error} className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
    <div className="space-y-2">
      {!locked && <><label htmlFor="chat-invoice-target" className="text-sm font-medium">¿Dónde querés cargarla?</label>
      <SearchableCombobox id="chat-invoice-target" value={destination ? selection : ""} onValueChange={setSelection}
        placeholder="Elegí la obra o el gasto sin obra"
        options={data.choices.map(d => ({ value: d.scope.projectId ?? "company", label: d.projectName + " · " + d.companyName }))} /></>}
      {currentProjectId && !destination && <p role="status" className="text-sm">La obra actual no está disponible para esta carga. Elegí un destino habilitado.</p>}
      {destination && locked && <p className="flex items-start gap-2 text-sm font-medium">
        <Building2 aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span className="[overflow-wrap:anywhere]">{destination.companyName} · {destination.projectName}</span>
      </p>}
    </div>
    {destination && <InvoiceCapture key={selection} destination={destination} enabled={data.enabled} example={data.example}
      onFileChange={onFileChange} onCopyStatus={setCopyStatus} onLock={setLocked} onNavigate={onNavigate} onDeny={onDeny} />}
    </div>}
  </>;
}

function InvoiceCapture({ destination, enabled, example, onLock, onCopyStatus, onFileChange, onNavigate, onDeny }:
  Pick<Props, "onFileChange" | "onNavigate" | "onDeny"> & { destination: InvoiceChatDestination; enabled: boolean; example: boolean; onCopyStatus: (status: CopyStatus) => void; onLock: (locked: boolean) => void }) {
  const { scope } = destination;
  const [options, setOptions] = useState<Options>();
  const [error, setError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [invalidFile, setInvalidFile] = useState(false);
  const [url, setUrl] = useState("");
  const [result, setResult] = useState<Reading | null>(null);
  const [busy, setBusy] = useState(false);
  const [staged, setStaged] = useState(false);
  const [done, setDone] = useState(false);
  const [previous, setPrevious] = useState<Previous>();
  const reservation = useRef<string | null>(null);
  const [retry, setRetry] = useState(0);
  const request = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const quota = useAiQuotaCooldown();
  const connection = useInvoiceConnection(scope, enabled);
  const session = useInvoiceDeviceSession(scope, enabled, true);
  const shared = staged && Boolean(scope.activeCompanyId);
  const copies = useInvoiceDeviceCopies(scope, session, shared || done ? null : file, enabled && !shared && !done && !exampleSelected(result), false);
  const scopeKey = JSON.stringify(scope);
  const manual = scope.projectId ? "/proyectos/" + scope.projectId + "/facturas-proveedor" : "/finanzas/facturas-proveedor";
  useEffect(() => {
    let live = true;
    void invoiceOptionsAction(JSON.parse(scopeKey)).then(response => {
      if (!live) return;
      if (response.denied) { onDeny(); return; }
      if (response.data) setOptions(response.data);
      else setError(response.error);
    }).catch(() => { if (live) setError("No se pudo verificar el acceso. Revisá la conexión."); });
    return () => { live = false; request.current?.abort(); };
  }, [scopeKey, retry, onDeny]);
  useEffect(() => {
    if (!file) { setUrl(""); return; }
    const href = URL.createObjectURL(file);
    setUrl(href);
    return () => URL.revokeObjectURL(href);
  }, [file]);
  useEffect(() => {
    onLock(Boolean(file) || busy);
    onFileChange(Boolean(file && !done && !exampleSelected(result)), Boolean(copies.active), shared);
    onCopyStatus(invalidFile ? "invalid" : !file || done || shared || exampleSelected(result) ? "empty"
      : copies.active ? "protected" : copies.busy ? "saving" : "unprotected");
  }, [onLock, onCopyStatus, invalidFile, copies.busy, onFileChange, file, copies.active, shared, busy, result, done]);
  useEffect(() => {
    if (connection.offline && request.current) request.current.abort();
    if (connection.reading === "session") onDeny();
  }, [connection.offline, connection.reading, onDeny]);
  function select(next: File | null, sample: Reading | null = null) {
    const original = next && invoiceOriginal(next);
    const invalid = supplierInvoiceDocumentFileError(original);
    setError(invalid ?? "");
    setInvalidFile(Boolean(invalid));
    setFile(invalid ? null : original);
    reservation.current = null;
    setPrevious(undefined);
    setResult(sample);
  }
  async function reserve() {
    if (staged || !result?.reading) return;
    return reserveChatOriginal(copies, reservation, result.reading.key, Boolean(result.resume));
  }
  function clearCopy() {
    void copies.clearAfterUpload().catch(() => setError("El original se guardó. Revisá la copia que quedó en este dispositivo."));
  }
  async function read(choice?: "another" | "resume") {
    if (!file || !enabled || busy || request.current || invoiceOffline() || quota.isBlocked()) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError("");
    const form = new FormData();
    form.set("file", file);
    if (scope.projectId) form.set("projectId", scope.projectId);
    try {
      const source = await intakeSourceFromFile(file);
      if (controller.signal.aborted) return;
      const found = await recoverInvoiceChatAction(scope, { sha256: source.sha256 });
      if (controller.signal.aborted) return;
      if (found.denied) { onDeny(); return; }
      if (found.error) { setError(found.error); return; }
      if (copies.active?.delivery.kind === "attachment") {
        setError("Ya existe una factura para esta copia. Retomá el adjunto desde Nueva factura.");
        return;
      }
      if (found.data && (!choice || found.data.id !== previous?.id || found.data.invoiceId !== previous.invoiceId)) {
        setPrevious(found.data);
        return;
      }
      if (choice === "resume" && (!found.data || found.data.invoiceId || found.data.name !== file.name)) {
        setError("El ingreso anterior cambió. Revisá la bandeja antes de continuar.");
        return;
      }
      if (copies.active && copies.active.delivery.kind !== "pending" && !(choice === "resume" && copies.active.delivery.kind === "uncertain")) {
        setError("Esta copia tiene un guardado sin resolver. Revisá Facturas de proveedor antes de volver a cargar.");
        return;
      }
      const resumeId = choice === "resume" ? found.data?.id : undefined;
      const res = await fetch("/api/ai/supplier-invoice-preview", { method: "POST", signal: controller.signal, body: form,
        redirect: "manual", headers: { "x-bloqer-invoice-scope": scopeKey, "x-bloqer-invoice-chat": "1",
          ...(resumeId ? { "x-bloqer-resume-intake": resumeId } : {}) } });
      if (res.type === "opaqueredirect" || [401, 403, 404, 409].includes(res.status)) { if (!controller.signal.aborted) onDeny(); return; }
      const body = await res.json() as Partial<Reading> & { error?: string };
      if (controller.signal.aborted) return;
      if (!res.ok || !body.preview) setError(quota.onResponse(res, body.error ?? "No pudimos leer el original."));
      else if (!body.reading || !body.preview.canApply) setError(body.preview.blockingReasons.join(" ") || "Continuá con la carga manual.");
      else if (resumeId !== body.resume?.id) setError("No pudimos retomar la revisión. Volvé a comprobar el ingreso.");
      else setResult({ preview: body.preview, reading: body.reading, resume: body.resume });
    } catch {
      if (!controller.signal.aborted) setError("No pudimos completar la lectura. Reintentá o seguí con la carga manual.");
    } finally {
      request.current = null;
      setBusy(false);
    }
  }
  if (!options) return error ? <div className="space-y-3"><p role="alert">{error}</p><Button variant="outline" onClick={() => {
    setError(""); setRetry(n => n + 1);
  }}>Reintentar</Button></div> : <p role="status" className="text-sm">Preparando la carga…</p>;
  return <div className="space-y-4 text-sm">
    {enabled && !connection.offline && !copies.active && !shared && !done && !exampleSelected(result) && (
      session.loading ? <p role="status" className="text-xs text-muted-foreground">Preparando este dispositivo para trabajar sin señal…</p>
        : (!session.access || copies.damaged) && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
          <p role="alert" className="min-w-0 flex-1 basis-44">No pudimos acceder a todas las copias locales. Conservá el original.</p>
          <Button type="button" className="min-h-11" variant="outline" onClick={session.retry}>Reintentar acceso</Button>
        </div>
    )}
    {!file && <>
      {copies.copies.some(c => c.delivery.attempt && !c.example) && (
        <p className="text-sm text-muted-foreground">Para comprobar una carga iniciada en Nueva factura, retomá el original desde esa pantalla.</p>
      )}
      <InvoiceDeviceList copies={copies.copies.filter(c => !c.delivery.attempt && c.delivery.kind !== "attachment" && !c.example)} busy={busy}
        onDiscard={copy => void copies.discard(copy).catch(() => setError("No se pudo eliminar la copia."))}
        onRestore={copy => {
          setBusy(true);
          void copies.restore(copy).then(local => {
            if (!local.copy.delivery.attempt && local.copy.delivery.kind !== "attachment" && !local.copy.example) select(local.file);
            else setError("Revisá esta copia desde Nueva factura.");
          }).catch(() => setError("No se pudo recuperar el original.")).finally(() => setBusy(false));
        }} />
      {enabled && <>
        <input ref={camera} className="sr-only" type="file" aria-label="Foto de la factura" tabIndex={-1}
          accept="image/jpeg,image/png,image/webp" capture="environment"
          onChange={e => { const next = e.target.files?.[0]; e.target.value = ""; if (next) select(next); }} />
        <Button type="button" className="min-h-12 w-full md:hidden" disabled={busy} onClick={() => camera.current?.click()}>
          <Camera aria-hidden className="size-4" />Sacar foto
        </Button>
        <input ref={picker} className="sr-only" type="file" aria-label="Archivo de la factura" tabIndex={-1}
          accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
          onChange={e => { const next = e.target.files?.[0]; e.target.value = ""; if (next) select(next); }} />
        <button type="button" className="flex min-h-12 w-full md:min-h-40 md:flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-muted/20 p-2 md:p-4 hover:bg-muted/60"
          disabled={busy} onClick={() => picker.current?.click()}>
          <span className="md:rounded-full md:border md:bg-background md:p-3"><Paperclip aria-hidden className="size-5" /></span>
          <span className="font-medium">Adjuntar PDF o foto</span>
          <span className="hidden text-xs md:block text-muted-foreground">PDF, JPG, PNG o WebP · Hasta 3 MiB</span>
        </button>
        <p className="text-xs text-muted-foreground md:hidden">PDF, JPG, PNG o WebP · Hasta 3 MiB</p>
        <p className="text-sm text-muted-foreground">Podés revisar el proveedor y los importes antes de guardar. Si hay órdenes de compra, seguí en la revisión completa.</p>
      </>}
      {!enabled && <p className="rounded-lg border p-3">{example ? "Estás en la demo local. Probá el recorrido con un comprobante ficticio." : "La lectura de archivos no está habilitada en este entorno."}</p>}
      {example && <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => {
        const sample = makeInvoiceExample(options.suppliers);
        select(sample.file, { preview: sample.preview, reading: null });
      }}><ScanLine className="size-4" />Probar con factura de ejemplo</Button>}
    </>}
    {file && !staged && <div className="flex min-w-0 items-center gap-3 rounded-lg border px-3 py-2">
      <FileText aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{file.name}</p>
        {url && <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs text-primary underline">Ver original</a>}
        {url && copies.active?.delivery.kind === "uncertain" && <a href={url} download={file.name}
          className="ml-3 text-xs text-primary underline">Descargar copia</a>}
      </div>
      <Button type="button" size="icon" variant="ghost" aria-label="Quitar archivo" disabled={busy || copies.busy} onClick={() => {
        if (!result || exampleSelected(result) || window.confirm("¿Quitar el archivo y descartar los cambios de esta revisión?")) select(null);
      }}><X className="size-4" /></Button>
    </div>}
    {!staged && !exampleSelected(result) && (copies.active ? (
      <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-100">
        <p className="flex items-center gap-2 font-medium"><CheckCircle2 aria-hidden className="size-4 shrink-0" />Original guardado en este dispositivo</p>
        <p className="mt-1 text-xs leading-5">{connection.offline && "Sin conexión. "}Podés cerrar. Con señal, volvé a Cargar factura en el chat y elegí {copies.active.delivery.kind === "pending" ? "Retomar" : "Revisar"}. Solo se conserva el archivo cifrado.</p>
      </div>
    ) : copies.busy ? <p role="status">Guardando una copia cifrada… Esperá antes de cerrar.</p>
      : (connection.offline || copies.fallback) && <InvoiceOfflineCopy file={file} originalUrl={url} disconnected={connection.offline} />)}
    {error && <p role="alert" className="rounded-lg border border-destructive/40 p-3">{error}</p>}
    {previous && file && !result && <section className="space-y-3 rounded-xl border bg-muted/20 p-4">
      <h3 className="font-medium">Ya usaste este archivo en este destino</h3>
      <p className="break-words">{previous.name} · {new Date(previous.createdAt).toLocaleString("es-AR")}</p>
      {previous.invoiceId
        ? <Link className="inline-flex min-h-11 items-center text-primary underline" href={intakeInvoiceHref(previous.invoiceId, scope.projectId)}
            onClick={onNavigate}>Abrir factura existente</Link>
        : <>
          {scope.activeCompanyId && <Link className="inline-flex min-h-11 items-center text-primary underline"
            href={"/ingreso-documental/" + previous.id} onClick={onNavigate}>Abrir ingreso pendiente</Link>}
          {file.name === previous.name ? <Button className="min-h-11 w-full" disabled={busy || connection.offline || copies.busy || quota.blocked}
            onClick={() => void read("resume")}>Leer y retomar este ingreso</Button>
            : <p>Para retomar la carga en el chat, elegí el archivo con su nombre original.</p>}
        </>}
      {(!copies.active || copies.active.delivery.kind === "pending") && <Button variant="outline" className="min-h-11 w-full"
        disabled={busy || connection.offline || copies.busy || quota.blocked} onClick={() => {
          if (window.confirm("Esto inicia otro ingreso con el mismo archivo. ¿Es una carga diferente?")) void read("another");
        }}>Es otra carga</Button>}
    </section>}
    {file && !result && !previous && <>
      <p className="text-xs leading-5 text-muted-foreground">Al leer, enviás el comprobante al servicio de IA. Todavía no se guarda en la bandeja.</p>
      <Button className="min-h-11 w-full" type="button" onClick={() => void read()} disabled={busy || connection.offline || quota.blocked || copies.busy}>
        <ScanLine aria-hidden className="size-4" />{busy ? "Leyendo…" : "Leer comprobante"}
      </Button>
      {busy && <Button type="button" variant="outline" onClick={() => request.current?.abort()}>Cancelar lectura</Button>}
    </>}
    {result && file && <InvoiceChatReview {...options} {...result} file={file} url={url} destination={destination}
      disabled={connection.offline || copies.busy} onDeny={onDeny} reserve={reserve} onNavigate={onNavigate} onBusy={setBusy}
      onReadAgain={() => { setStaged(false); select(file); }}
      onSaved={() => { if (!staged && scope.activeCompanyId) clearCopy(); setStaged(true); }}
      onDone={() => { if (!shared) clearCopy(); setDone(true); onFileChange(false); }} />}
    {!result && !busy && <Link className="inline-flex min-h-11 items-center text-primary underline" href={manual}
      onClick={event => {
        if (file && !window.confirm("Para seguir manualmente necesitás seleccionar el archivo otra vez. ¿Continuar?")) event.preventDefault();
        else onNavigate();
      }}>Ir a Facturas de proveedor</Link>}
  </div>;
}

function exampleSelected(result: Reading | null) {
  return result?.reading === null;
}
