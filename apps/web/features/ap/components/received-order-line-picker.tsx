"use client";

import { useEffect, useState, type ReactNode } from "react";
import { getPurchaseOrderInvoiceDraftPreviewAction } from "@/app/(app)/proyectos/[id]/facturas-proveedor/actions";
import { Button } from "@/components/ui/button";
import { OrderPaymentSummary } from "@/features/procurement/components/order-payment-summary";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { formatMoneyAmount, formatQtyDisplay, formatUnitPriceFromString } from "@/lib/format-money";
import { foldSearchText, toSearchableOptions } from "@/lib/searchable-options";
import { cn } from "@/lib/utils";
import { orderCombinationIssue, type ReceivedInvoiceLine, type SelectedInvoiceOrder, type SelectedQuantities } from "../lib/project-order-invoice";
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
    </> : <p className="text-sm text-muted-foreground">{supplierId
      ? `Este proveedor necesita al menos dos OC de la obra en ${currency} para consolidar.`
      : "Elegí el proveedor para ver sus órdenes."}</p>}
  </div>;
}

/** The supplier and ARS scope have already been applied by the invoice form. */
export function InvoiceOrderPicker({ projectId, orders, selected, onToggle, onRetry, onImport, imported }: {
  projectId: string;
  orders: POOption[];
  selected: SelectedInvoiceOrder[];
  onToggle: (id: string) => void;
  onRetry: (id: string) => void;
  onImport: () => void;
  imported: boolean;
}) {
  const [search, setSearch] = useState("");
  const query = foldSearchText(search);
  const checked = new Map(selected.map(item => [item.id, item]));
  const canSearch = orders.length > 5;
  const matches = !canSearch || !query ? orders : orders.filter(order =>
    foldSearchText(`${order.code} ${order.firstConcept ?? ""}`).includes(query));
  const hidden = selected.filter(item => !matches.some(order => order.id === item.id));
  const single = selected.length === 1 ? selected[0]?.preview : undefined;

  return <fieldset className="min-w-0 space-y-2">
    <legend className="sr-only">Órdenes de compra del proveedor</legend>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">Órdenes de compra</h3>
      <span role="status" className="text-xs text-muted-foreground">
        {selected.length === 0 ? "Marcá una o más" : selected.length === 1 ? "1 seleccionada" : `${selected.length} seleccionadas`}
      </span>
    </div>
    {canSearch && <div className="flex items-center gap-2">
      <Input type="search" value={search} onChange={event => setSearch(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
        aria-label="Buscar orden de compra" placeholder="Buscar por número o concepto…" />
      {search && <Button type="button" size="sm" variant="ghost" onClick={() => setSearch("")}>Ver todas</Button>}
    </div>}
    <div className="max-h-60 divide-y overflow-y-auto rounded-lg border">
      {!matches.length && <p className="p-3 text-sm text-muted-foreground">{orders.length ? "No hay coincidencias." : "No hay órdenes en ARS disponibles."}</p>}
      {matches.map(order => {
        const item = checked.get(order.id);
        return <label key={order.id} className={cn(
          "flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/40",
          item && "bg-sky-50 hover:bg-sky-100 dark:bg-sky-400/10 dark:hover:bg-sky-400/15",
        )}>
          <input type="checkbox" className="size-4 shrink-0 cursor-pointer accent-sky-600"
            checked={Boolean(item)} onChange={() => onToggle(order.id)} />
          <span className="flex min-w-0 flex-1 flex-col gap-x-3 sm:flex-row sm:items-center">
            <strong className="shrink-0 font-semibold">{order.code}</strong>
            {order.firstConcept && <span className="truncate text-muted-foreground" title={order.firstConcept}>{order.firstConcept}</span>}
            {order.balanceClosed && <span className="text-xs text-amber-700 dark:text-amber-300">Saldo cerrado · Obligaciones vigentes</span>}
          </span>
          {order.totalAmount && <span className="shrink-0 text-right text-sm font-medium tabular-nums">
            <span className="mr-1.5 hidden text-xs font-normal text-muted-foreground sm:inline">Total OC</span>
            <span className="block text-xs font-normal text-muted-foreground sm:hidden">Total OC</span>
            {formatMoneyAmount(order.totalAmount, order.currency)}
          </span>}
        </label>;
      })}
    </div>
    {hidden.length > 0 && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>También seleccionadas</span>
      {hidden.map(item => <Button key={item.id} type="button" size="sm" variant="outline" onClick={() => onToggle(item.id)}>
        Quitar {item.code}
      </Button>)}
    </div>}
    {selected.map(({ id, code, preview, error }) => {
      const issue = preview && selected.length > 1 ? orderCombinationIssue(preview) : null;
      if (error || issue) return <div key={id} role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 p-2 text-sm">
        <span>{code} · {error ?? issue}</span>
        {error && <Button type="button" size="sm" variant="outline" onClick={() => onRetry(id)}>Reintentar</Button>}
        <Button type="button" variant="outline" size="sm" onClick={() => onToggle(id)}>Quitar {code}</Button>
      </div>;
      if (!preview) return <p key={id} role="status" className="text-xs text-muted-foreground">Consultando {code}…</p>;
      return null;
    })}
    {selected.some(item => item.preview) && <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer py-1 hover:text-foreground">
        {single ? <>Pendiente de facturar sin IIBB <strong className="font-medium text-foreground">
          {formatMoneyAmount(single.summary.pendingToInvoice, single.currency)}
        </strong></> : "Ver facturación por orden"}
      </summary>
      {selected.map(({ id, code, preview }) => {
        if (!preview) return null;
        const { currency, summary } = preview;
        return <div key={id} className="flex flex-wrap gap-x-4 gap-y-1 py-1 tabular-nums">
          {!single && <strong className="w-full font-medium text-foreground">
            {code} · Pendiente sin IIBB {formatMoneyAmount(summary.pendingToInvoice, currency)}
          </strong>}
          <span>Recibido {formatMoneyAmount(summary.receivedAmount, currency)}</span>
          <span>Facturado {formatMoneyAmount(summary.invoicedAmount, currency)}</span>
          {summary.draftInvoiceCount > 0 && <span>En borrador {formatMoneyAmount(summary.draftReservedAmount, currency)}</span>}
          <OrderPaymentSummary billing={summary} projectId={projectId} />
        </div>;
      })}
    </details>}
    {single && single.summary.unlinkedInvoiceCount > 0 && (
      <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
        Hay facturas anteriores sin vínculo por renglón. Sus importes ya se descontaron del pendiente, pero las cantidades sugeridas pueden incluir unidades ya facturadas. Revisá los comprobantes antes de cargar los conceptos.
      </p>
    )}
    {single && (single.lines.length ? (
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onImport}>Traer líneas pendientes</Button>
        <span className="text-xs text-muted-foreground">{imported ? "Podés ajustar los conceptos de esta orden." : single.summary.unlinkedInvoiceCount ? "Revisá las cantidades antes de guardar." : "Reemplaza los conceptos por lo recibido que falta facturar."}</span>
      </div>
    ) : <p className="text-xs text-muted-foreground">{single.summary.hasReceivedQuantity
      ? "No hay cantidades pendientes para sugerir desde esta orden."
      : "La orden aún no tiene cantidades recibidas para facturar."}</p>)}
  </fieldset>;
}

export function ReceivedOrderLinePicker({ candidates, quantities, onChange }: {
  candidates: ReceivedInvoiceLine[];
  quantities: SelectedQuantities;
  onChange: (next: SelectedQuantities) => void;
}) {
  return <fieldset className="min-w-0 space-y-2">
    <legend className="text-sm font-semibold">Renglones recibidos</legend>
    <p className="text-xs text-muted-foreground">Desmarcá lo que no figura en la factura o ajustá la cantidad. Los precios netos se toman de cada orden.</p>
    <div className="divide-y rounded-lg border bg-card">
      {candidates.map(line => {
        const id = line.purchaseOrderLineId;
        const quantity = quantities[id];
        const included = quantity !== null;
        const label = `${line.code} · ${line.description}`;
        return <div key={id} className="flex flex-wrap items-center gap-2 p-3">
          <label className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm">
            <input type="checkbox" className="size-4 shrink-0 accent-sky-600" checked={included}
              aria-label={`Incluir ${label}`} onChange={event => onChange({ ...quantities, [id]: event.target.checked ? line.available : null })} />
            <span className="min-w-0 break-words">
              <span className="font-medium">{label}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                Disponible {formatQtyDisplay(line.available)} · Precio neto {formatUnitPriceFromString(line.unitPrice)}
              </span>
            </span>
          </label>
          {included && <div className="flex items-center gap-2">
            <Label htmlFor={`qty-${id}`} className="hidden text-xs text-muted-foreground sm:inline">Cantidad</Label>
            <DecimalInput id={`qty-${id}`} className="w-24 text-right sm:w-28" required precision={4} scale={4}
              aria-label={`Cantidad de ${label}`} value={quantity ?? line.available}
              onValueChange={value => onChange({ ...quantities, [id]: value })} />
          </div>}
        </div>;
      })}
    </div>
  </fieldset>;
}
