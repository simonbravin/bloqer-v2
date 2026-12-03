"use client";

import { useEffect, useState, type ReactNode } from "react";
import { getPurchaseOrderInvoiceDraftPreviewAction } from "@/app/(app)/proyectos/[id]/facturas-proveedor/actions";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Label } from "@/components/ui/label";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { formatQtyDisplay, formatUnitPriceFromString } from "@/lib/format-money";
import { toSearchableOptions } from "@/lib/searchable-options";
import type { ReceivedInvoiceLine } from "../lib/project-order-invoice";
import type { POOption } from "./supplier-invoice-form";

export function ReceivedOrderOptions({ projectId, supplierId, orders, children, currency = "ARS" }: {
  projectId: string; supplierId: string; orders: POOption[]; currency?: string;
  children: (line: ReceivedInvoiceLine) => ReactNode;
}) {
  const [orderId, setOrderId] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ orderId: string; lines: ReceivedInvoiceLine[]; error?: string } | null>(null);
  const code = orders.find(row => row.id === orderId)?.code;
  useEffect(() => {
    if (!code || !orderId || !supplierId) return;
    let current = true;
    setResult(null);
    void getPurchaseOrderInvoiceDraftPreviewAction(projectId, orderId).then(preview => {
      if (!current) return;
      if ("error" in preview) { setResult({ orderId, lines: [], error: preview.error }); return; }
      if (preview.supplierContactId !== supplierId || preview.currency !== currency || preview.summary.unlinkedInvoiceCount) {
        setResult({ orderId, lines: [], error: "Revisá el proveedor, la moneda y los vínculos de las facturas previas de esta OC." }); return;
      }
      const candidates = preview.lines.flatMap(line => line.purchaseOrderLineId && line.wbsNodeId
        ? [{ ...line, purchaseOrderLineId: line.purchaseOrderLineId, purchaseOrderId: orderId, code, available: line.quantity }] : []);
      setResult({ orderId, lines: candidates });
    }).catch(() => { if (current) setResult({ orderId, lines: [], error: "No se pudieron cargar los renglones recibidos." }); });
    return () => { current = false; };
  }, [projectId, orderId, code, supplierId, currency, attempt]);
  const loaded = result?.orderId === orderId ? result : null;
  return <div className="space-y-3">
    {supplierId && orders.length >= 2 ? <>
      <Label htmlFor="received-order">Buscar orden de compra</Label>
      <SearchableCombobox id="received-order" value={orderId} onValueChange={setOrderId}
        options={toSearchableOptions(orders.map(row => ({ id: row.id, label: row.code })))}
        placeholder="Elegir OC…" searchPlaceholder="Buscar por número de OC…" />
      {orderId && !loaded && <p role="status" className="text-sm">Cargando renglones…</p>}
      {loaded?.error && <div role="alert" className="text-sm">{loaded.error} <Button type="button" variant="outline" size="sm" onClick={() => setAttempt(n => n + 1)}>Reintentar</Button></div>}
      {loaded && !loaded.error && !loaded.lines.length && <p role="status" className="text-sm">Esta orden no tiene renglones recibidos disponibles para facturar.</p>}
      {loaded?.lines.map(children)}
    </> : <p className="text-sm text-muted-foreground">{supplierId ? "Este proveedor necesita al menos dos OC de la obra en ARS para consolidar." : "Elegí el proveedor para ver sus órdenes."}</p>}
  </div>;
}

export function ReceivedOrderLinePicker({ projectId, supplierId, orders, lines, onChange }: {
  projectId: string; supplierId: string; orders: POOption[]; lines: ReceivedInvoiceLine[];
  onChange: (next: ReceivedInvoiceLine[]) => void;
}) {
  return <fieldset className="space-y-3">
    <legend className="text-sm font-semibold">Renglones recibidos</legend>
    <ReceivedOrderOptions projectId={projectId} supplierId={supplierId} orders={orders}>
      {line => <label key={line.purchaseOrderLineId} className="flex min-h-11 items-center gap-3 rounded-md border px-3 text-sm">
        <input type="checkbox" checked={lines.some(row => row.purchaseOrderLineId === line.purchaseOrderLineId)}
          onChange={event => onChange(event.target.checked ? [...lines, line] : lines.filter(row => row.purchaseOrderLineId !== line.purchaseOrderLineId))} />
        <span>{line.code} · {line.description} <span className="text-muted-foreground">· Disponible {formatQtyDisplay(line.available)}</span></span>
      </label>}
    </ReceivedOrderOptions>
    {lines.length > 0 && <div className="space-y-2">
      <h3 className="text-sm font-semibold">Renglones elegidos</h3>
      {lines.map(line => <div key={line.purchaseOrderLineId} className="flex flex-wrap items-center gap-3 rounded-md bg-muted/30 p-2">
        <div className="min-w-40 flex-1"><Label htmlFor={`qty-${line.purchaseOrderLineId}`}>Cantidad de {line.code} · {line.description}</Label>
          <p className="text-xs text-muted-foreground">Disponible {formatQtyDisplay(line.available)} · Precio neto {formatUnitPriceFromString(line.unitPrice)}</p></div>
        <DecimalInput id={`qty-${line.purchaseOrderLineId}`} className="w-24" required precision={4} scale={4} value={line.quantity}
          onValueChange={quantity => onChange(lines.map(row => row.purchaseOrderLineId === line.purchaseOrderLineId ? { ...row, quantity } : row))} />
        <Button type="button" variant="ghost" size="sm" aria-label={`Quitar ${line.description} de ${line.code}`}
          onClick={() => onChange(lines.filter(row => row.purchaseOrderLineId !== line.purchaseOrderLineId))}>Quitar</Button>
      </div>)}
    </div>}
  </fieldset>;
}
