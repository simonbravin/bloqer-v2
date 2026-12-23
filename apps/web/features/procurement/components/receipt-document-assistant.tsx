"use client";

import { useAiQuotaCooldown } from "@/lib/use-ai-quota-cooldown";

import { useEffect, useRef, useState } from "react";
import type { PurchaseReceiptDocumentPreview } from "@bloqer/ai";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { procurementActionBtnClass } from "../lib/procurement-ui";
import { mapReceiptDocumentLines, type ReceiptDocumentPrefill, type ReceiptOrderLine } from "../lib/receipt-document-mapping";

const endpoint = "/api/ai/purchase-receipt-preview";
export function ReceiptDocumentAssistant({ projectId, purchaseOrderId, lines, disabled, onApply, onKeepOriginal, onPendingFileChange }: {
  projectId: string; purchaseOrderId: string; lines: ReceiptOrderLine[]; disabled: boolean;
  onApply(value: ReceiptDocumentPrefill, file: File): void;
  onKeepOriginal(file: File): void;
  onPendingFileChange(pending: boolean): void;
}) {
  const quota = useAiQuotaCooldown();
  const [enabled, setEnabled] = useState(false), [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null), [preview, setPreview] = useState<PurchaseReceiptDocumentPreview | null>(null);
  const [choices, setChoices] = useState<string[]>([]), [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!file) { setFileUrl(null); return; }
    const url = URL.createObjectURL(file); setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { signal: controller.signal }).then(response => response.ok ? response.json() : null).then(result => {
      if (!controller.signal.aborted) setEnabled(result?.enabled === true);
    }).catch(() => undefined);
    return () => { controller.abort(); active.current?.abort(); };
  }, []);
  function clear() { active.current?.abort(); active.current = null; setBusy(false); setPreview(null); setChoices([]); setReviewed(false); setError(null); }
  async function read() {
    if (quota.isBlocked()) return;
    if (!file || active.current || disabled) return;
    if (!file.size || file.size > 3 * 1024 * 1024 || !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type)) { setError("Elegí un PDF, JPG, PNG o WebP de hasta 3 MiB."); return; }
    const controller = new AbortController(); active.current = controller;
    setBusy(true); setError(null); setPreview(null); setChoices([]); setReviewed(false);
    try {
      const form = new FormData(); form.set("file", file); form.set("projectId", projectId); form.set("purchaseOrderId", purchaseOrderId);
      const response = await fetch(endpoint, { method: "POST", body: form, signal: controller.signal });
      const result = await response.json();
      if (controller.signal.aborted || active.current !== controller) return;
      if (!response.ok) { setError(quota.onResponse(response, result.error || "No se pudo leer el remito.")); return; }
      setPreview(result.preview); setChoices(result.preview.lines.map(() => ""));
    } catch { if (!controller.signal.aborted && active.current === controller) setError("No se pudo leer el remito. Reintentá o continuá por carga manual."); }
    finally { if (active.current === controller) { active.current = null; setBusy(false); } }
  }
  if (!enabled) return null;
  const mapping = preview ? mapReceiptDocumentLines(preview, lines, choices) : null;
  return <section className="min-w-0 space-y-4 [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:py-2 md:[&_button]:min-h-10">
    <Button type="button" variant="outline" className={procurementActionBtnClass} disabled={disabled} onClick={() => { clear(); setFile(null); onPendingFileChange(false); setOpen(!open); }}>{open ? "Cerrar lectura de remito" : "Leer remito desde archivo"}</Button>
    {open ? <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Al leer, se envía el archivo al proveedor de IA configurado. Revisá cada dato antes de aplicar. Se reemplazan la fecha y las cantidades del formulario. Los ítems sin vincular quedan en cero. El original se agrega a Foto / remito y se sube al guardar el borrador.</p>
      <Label htmlFor={`receipt-file-${purchaseOrderId}`}>Archivo de remito</Label>
      <Input id={`receipt-file-${purchaseOrderId}`} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" disabled={disabled || busy} onChange={event => { clear(); const selected = event.target.files?.[0] ?? null; setFile(selected); onPendingFileChange(Boolean(selected)); }} />
      {fileUrl ? <a href={fileUrl} target="_blank" rel="noopener noreferrer" className="block text-sm underline">Abrir original seleccionado</a> : null}
      <Button type="button" disabled={quota.blocked || disabled || busy || !file} onClick={() => void read()}>{busy ? "Leyendo remito…" : "Leer remito"}</Button>
      {busy ? <Button type="button" variant="outline" onClick={clear}>Cancelar lectura</Button> : null}
      {file ? <Button type="button" variant="outline" disabled={disabled} onClick={() => {
        clear(); onKeepOriginal(file); setFile(null); onPendingFileChange(false); setOpen(false);
      }}>Usar carga manual y adjuntar original</Button> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {preview ? <div className="space-y-3">
        <p className="text-sm break-words">Proveedor leído: {preview.supplierName ?? "No identificado"} · Remito: {preview.documentNumber ?? "Sin identificar"} · Fecha de recepción: {preview.receiptDate ?? "Sin identificar"}</p>
        {[...preview.blockingReasons, ...preview.warnings].map((message, index) => <p key={index} className="text-sm text-muted-foreground">{message}</p>)}
        {preview.lines.map((line, index) => <div key={index} className="space-y-1 rounded border p-2">
          <p className="text-sm break-words">{index + 1}. {line.description ?? "Descripción pendiente"} · {line.quantity ?? "Cantidad desconocida"} {line.unit ?? "Unidad desconocida"}</p>
          <Label htmlFor={`receipt-map-${purchaseOrderId}-${index}`}>Vincular renglón {index + 1}</Label>
          <select id={`receipt-map-${purchaseOrderId}-${index}`} className="w-full min-w-0 max-w-full rounded-md border border-input bg-background p-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm" disabled={disabled} value={choices[index] ?? ""} onChange={event => {
            const selected = event.currentTarget.value; setChoices(old => old.map((value, i) => i === index ? selected : value)); setReviewed(false);
          }}>
            <option value="">Elegir ítem de la OC…</option>
            {lines.map(row => <option key={row.id} value={row.id}>{row.description} · Pendiente {row.remainingQuantity} {row.unit}</option>)}
            <option value="exclude">Excluir de este formulario</option>
          </select>
        </div>)}
        {mapping?.error ? <p role="status" className="text-sm text-muted-foreground">{mapping.error}</p> : null}
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={reviewed} disabled={disabled || !mapping?.value} onChange={event => setReviewed(event.target.checked)} />Revisé el original, las unidades, correspondencias y exclusiones.</label>
        <Button type="button" disabled={disabled || !reviewed || !mapping?.value} onClick={() => {
          if (!reviewed || !mapping?.value || !file) return;
          onApply(mapping.value, file); clear(); setFile(null); onPendingFileChange(false); setOpen(false);
        }}>Aplicar remito al formulario</Button>
      </div> : null}
    </div> : null}
  </section>;
}
