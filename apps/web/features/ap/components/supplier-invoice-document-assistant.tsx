"use client";

import { useAiQuotaCooldown } from "@/lib/use-ai-quota-cooldown";

import { useEffect, useRef, useState } from "react";
import { FileSearch, Loader2 } from "lucide-react";
import type { SupplierInvoiceCaptureScope } from "@bloqer/services";
import { invoiceAccessRejected, invoiceOffline } from "../lib/use-invoice-connection";
import type { InvoiceReadPreview as SupplierInvoiceDocumentPreview } from "@bloqer/services";
import type { SupplierOption } from "./supplier-invoice-form";
import { InvoiceSupplierChoice } from "./invoice-supplier-choice";
import { Button } from "@/components/ui/button";
import { formatMoneyAmount } from "@/lib/format-money";
import { supplierInvoiceDocumentFileError } from "../lib/supplier-invoice-document-review";

type Props = {
  captureScope: SupplierInvoiceCaptureScope;
  suppliers: SupplierOption[];
  selectedPayee: string;
  offline: boolean;
  example?: { file: File; preview: SupplierInvoiceDocumentPreview } | null;
  file: File | null;
  originalUrl: string | null;
  projectId?: string;
  disabled: boolean;
  onApply: (preview: SupplierInvoiceDocumentPreview, file: File) => void;
  onBusyChange: (busy: boolean) => void;
  onAccessDenied: () => void;
  onManual: () => void;
};

export function SupplierInvoiceDocumentAssistant({
  file, originalUrl, projectId, disabled, onApply, onBusyChange, onAccessDenied, onManual, captureScope, offline, example, suppliers, selectedPayee,
}: Props) {
  const quota = useAiQuotaCooldown();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<SupplierInvoiceDocumentPreview | null>(null);
  const [previewFile, setPreviewFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const fileError = supplierInvoiceDocumentFileError(file);
  const scope = JSON.stringify(captureScope);

  useEffect(() => {
    if (offline && request.current) {
      request.current.abort();
      setError("La lectura se interrumpió. El archivo queda en esta pestaña para volver a leerlo.");
    }
  }, [offline]);

  useEffect(() => {
    request.current?.abort();
    setPreview(null);
    setPreviewFile(null);
    setReviewed(false);
    setError(null);
    return () => request.current?.abort();
  }, [file, projectId, scope]);

  useEffect(() => {
    if (preview) resultRef.current?.focus();
  }, [preview]);

  async function readDocument() {
    if (invoiceOffline() || offline || denied) return;
    if (example) {
      if (!busy && !disabled && file && example.file === file) {
        setPreviewFile(file);
        setPreview(example.preview);
        setReviewed(false);
      }
      return;
    }
    if (!file || fileError || request.current || busy || disabled || quota.isBlocked()) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    onBusyChange(true);
    setError(null);
    setPreview(null);
    setPreviewFile(null);
    setReviewed(false);
    const data = new FormData();
    data.set("file", file);
    if (projectId) data.set("projectId", projectId);
    try {
      const response = await fetch("/api/ai/supplier-invoice-preview", {
        method: "POST", body: data, redirect: "manual", signal: controller.signal, headers: { "x-bloqer-invoice-scope": scope },
      });
      if (controller.signal.aborted) return;
      if (invoiceAccessRejected(response)) {
        setDenied(true);
        onAccessDenied();
        return;
      }
      const body = await response.json() as { preview?: SupplierInvoiceDocumentPreview; error?: string };
      if (controller.signal.aborted) return;
      if (!response.ok || !body.preview) {
        setError(quota.onResponse(response, body.error ?? "No se pudo leer el comprobante. Reintentá o seguí con la carga manual."));
        return;
      }
      setPreviewFile(file);
      setPreview(body.preview);
    } catch {
      if (!controller.signal.aborted) setError("No se pudo completar la lectura. El archivo sigue seleccionado: reintentá o continuá con la carga manual.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
        onBusyChange(false);
      }
    }
  }

  if (denied) return null;
  const result = previewFile === file ? preview : null;
  const isImage = Boolean(originalUrl && file && ["image/jpeg", "image/png", "image/webp"].includes(file.type));
  return (
    <section aria-label="Lectura asistida del comprobante"
      className={isImage ? "grid min-w-0 items-start gap-4 min-[680px]:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]" : "min-w-0"}>
      {isImage && originalUrl && <a href={originalUrl} target="_blank" rel="noopener noreferrer"
        aria-label="Ampliar imagen original" className="flex min-w-0 justify-center rounded-lg border bg-muted/50 p-2 focus-visible:ring-2 focus-visible:ring-ring">
        {/* Local, revocable object URL. Never proxy an invoice image through the image server. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={originalUrl} alt="Comprobante original" className="max-h-48 min-w-0 rounded object-contain shadow-sm min-[680px]:max-h-[26rem]" />
      </a>}
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="button" className="min-h-11" variant={result ? "outline" : "default"}
            disabled={offline || (!example && quota.blocked) || !file || Boolean(fileError) || disabled || busy}
            onClick={() => void readDocument()}>
            {busy ? <Loader2 className="mr-2 size-4 animate-spin" aria-hidden /> : <FileSearch className="mr-2 size-4" aria-hidden />}
            {busy ? "Leyendo comprobante…" : result ? "Volver a leer" : "Leer comprobante"}
          </Button>
          {busy && <Button type="button" className="min-h-11" variant="outline" onClick={() => request.current?.abort()}>Cancelar lectura</Button>}
          {originalUrl && (isImage || file?.type === "application/pdf") && <a href={originalUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">Ver original (otra pestaña)</a>}
          {file && originalUrl && !offline && !disabled && <a className="inline-flex min-h-11 items-center text-xs text-muted-foreground underline" href={originalUrl} download={file.name}>Descargar copia</a>}
        </div>
        {busy ? <p role="status" className="text-sm text-muted-foreground">Podés cancelar la lectura sin perder el archivo.</p>
          : !result && !offline && !disabled && !fileError && <p className="text-sm text-muted-foreground">
            {example ? "Probá la revisión con una lectura de ejemplo." : "Leer comprobante envía el archivo al proveedor de IA configurado. Después podés corregir la propuesta."}
          </p>}
        {fileError || error ? <div role="alert" className="space-y-2 rounded-lg border border-destructive/40 p-3 text-sm">
          <p>{fileError ?? error}</p>
          <Button type="button" variant="outline" disabled={busy} onClick={onManual}>Continuar con carga manual</Button>
        </div> : null}
        {result && preview && <div ref={resultRef} tabIndex={-1} className="min-w-0 space-y-3 focus:outline-none" aria-label="Resultado de la lectura">
          <div className="rounded-xl border bg-muted/25 p-4">
            <h3 className="font-semibold">Revisá la lectura</h3>
            <p className="mt-1 text-xs text-muted-foreground">Todavía no se guardó una factura.</p>
            <div className="mt-3 grid min-w-0 gap-3 text-sm">
              <div className="flex min-w-0 flex-wrap justify-between gap-2 border-b pb-3">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="text-xs text-muted-foreground">Proveedor leído</p>
                  <p className="font-medium">{preview.supplierName ?? "No identificado"}</p>
                  {preview.supplierTaxId && <p className="text-xs text-muted-foreground">CUIT {preview.supplierTaxId}</p>}
                </div>
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="text-xs text-muted-foreground">Total leído {preview.currency}</p>
                  <strong className="text-lg tabular-nums">{preview.total && preview.currency === "ARS" ? formatMoneyAmount(preview.total, "ARS") : preview.total ?? "No identificado"}</strong>
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-3">
                {[
                  ["Comprobante", [preview.invoiceLetter, preview.fiscalReference].filter(Boolean).join(" ")],
                  ["Renglones", String(preview.lines.length)],
                  ["Emisión", preview.issueDate?.split("-").reverse().join("/")],
                  ["Vencimiento", preview.dueDate?.split("-").reverse().join("/")],
                ].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="font-medium [overflow-wrap:anywhere]">{value || "Por completar"}</dd></div>)}
              </dl>
            </div>
          </div>
          <InvoiceSupplierChoice preview={preview} suppliers={suppliers} selected={selectedPayee} />
          {preview.blockingReasons.length ? <div role="alert" className="space-y-2 rounded-md border border-destructive/40 bg-background p-3 text-sm">
            <p className="font-semibold">Este comprobante necesita carga manual</p>
            <ul className="list-disc space-y-1 pl-5">{preview.blockingReasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
            <Button type="button" variant="outline" disabled={disabled} onClick={onManual}>Continuar con carga manual</Button>
          </div> : null}
          {preview.reviewReasons.length ? <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
            <p className="mb-1 font-medium">Para completar o verificar</p>
            <ul className="list-disc space-y-1 pl-5">{preview.reviewReasons.slice(0, 6).map((reason, index) => <li key={index}>{reason}</li>)}</ul>
            {preview.reviewReasons.length > 6 ? <details><summary className="min-h-11 cursor-pointer py-3 font-medium">Ver {preview.reviewReasons.length - 6} observaciones más</summary><ul className="list-disc space-y-1 pl-5">{preview.reviewReasons.slice(6).map((reason, index) => <li key={index}>{reason}</li>)}</ul></details> : null}
          </div> : null}
          <details className="rounded-md border bg-background px-3">
            <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Ver todos los datos leídos ({preview.lines.length} {preview.lines.length === 1 ? "renglón" : "renglones"})</summary>
            <dl className="grid grid-cols-1 gap-3 pb-3 text-sm sm:grid-cols-2">
              {[
                ["Letra", preview.invoiceLetter], ["Moneda", preview.currency], ["Emisión", preview.issueDate], ["Vencimiento", preview.dueDate],
                ["Precios con IVA", preview.pricesIncludeTax == null ? null : preview.pricesIncludeTax ? "Sí" : "No"],
                ["IIBB %", preview.iibbPerceptionRate], ["Subtotal leído", preview.subtotal], ["IVA leído", preview.taxTotal], ["IIBB leído", preview.iibbPerceptionAmount],
              ].map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="break-words">{value ?? "Por completar"}</dd></div>)}
            </dl>
            <ol className="space-y-3 pb-3">
              {preview.lines.map((line, index) => <li key={index} className="min-w-0 space-y-2 rounded-md border p-3 text-sm">
                <p className="break-words font-medium">{index + 1}. {line.description ?? "Descripción por completar"}</p>
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[
                  ["Cantidad", line.quantity], ["Precio unitario", line.unitPrice], ["IVA %", line.taxRate], ["Descuento %", line.discountPercent],
                ].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words">{value ?? "Por completar"}</dd></div>)}</dl>
              </li>)}
            </ol>
          </details>
          {preview.warnings.length ? <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">{preview.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul> : null}
          {preview.canApply ? <div className="space-y-3 border-t pt-3">
            <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} disabled={disabled} />
              <span>Revisé la lectura. Quiero pasar estos datos al formulario y reemplazar los que ya había cargado.</span>
            </label>
            <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={!reviewed || disabled || !file || previewFile !== file} onClick={() => { if (file && reviewed && !disabled && !offline && !invoiceOffline() && previewFile === file) onApply(preview, file); }}>Usar datos y completar</Button>
          </div> : null}
        </div>}
      </div>
    </section>
  );
}
