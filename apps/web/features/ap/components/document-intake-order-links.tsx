"use client";

import { useState } from "react";
import type { DocumentIntakeOrderReview } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { formatQtyDisplay, formatUnitPriceFromString } from "@/lib/format-money";
import { withoutIntakeOrder, withIntakeOrderLines, type getIntakeOrderReview } from "../lib/document-intake-orders";
import type { ReceivedInvoiceLine } from "../lib/project-order-invoice";
import { InvoiceOrderShareFields } from "./invoice-order-share-fields";
import { ReceivedOrderOptions } from "./received-order-line-picker";
import type { POOption } from "./supplier-invoice-form";

export function DocumentIntakeOrderLinks({ projectId, review, orders, codes, amounts, onChange }: {
  projectId: string; review: DocumentIntakeOrderReview; orders: POOption[]; codes: Record<string, string>;
  amounts: ReturnType<typeof getIntakeOrderReview>; onChange: (review: DocumentIntakeOrderReview) => void;
}) {
  const { invoice } = review;
  const [selectedTarget, setTarget] = useState("");
  const nextUnlinked = invoice.lines.findIndex(line => !line.purchaseOrderLineId);
  const fallback = nextUnlinked < 0 ? "new" : String(nextUnlinked);
  const target = selectedTarget === "new" || (selectedTarget && invoice.lines[Number(selectedTarget)]) ? selectedTarget : fallback;

  function attach(origin: ReceivedInvoiceLine) {
    const index = target === "new" ? invoice.lines.length : Number(target);
    const current = invoice.lines[index];
    const hasEnteredValues = current && (current.description.trim() || current.unitPrice.trim() ||
      (current.quantity !== "" && current.quantity !== "1") || (current.discountPct !== "" && current.discountPct !== "0") ||
      (current.taxRate !== "" && current.taxRate !== (invoice.invoiceLetter === "C" || invoice.invoiceLetter === "E" ? "0" : "21")));
    const fiscalLine = hasEnteredValues ? current : {
      description: origin.description, quantity: origin.quantity, unitPrice: invoice.pricesIncludeTax ? "" : origin.unitPrice,
      taxRate: invoice.invoiceLetter === "C" || invoice.invoiceLetter === "E" ? "0" : origin.taxRate, discountPct: origin.discountPct,
    };
    const lines = [...invoice.lines];
    lines[index] = { ...fiscalLine, purchaseOrderId: origin.purchaseOrderId, purchaseOrderLineId: origin.purchaseOrderLineId,
      wbsNodeId: origin.wbsNodeId, costAnalysisLineId: origin.costAnalysisLineId, costType: origin.costType };
    setTarget("");
    onChange(withIntakeOrderLines(review, lines));
  }

  return <section className="space-y-4 rounded-lg border p-4" aria-label="Vínculos con órdenes de compra">
    <h2 className="font-semibold">Vincular renglones del comprobante</h2>
    <label className="grid gap-2 text-sm font-medium">Renglón del comprobante
      <select className="min-h-11 w-full rounded-md border bg-background px-3" value={target} onChange={e => setTarget(e.target.value)}>
        {invoice.lines.map((line, index) => <option key={index} value={index}>{index + 1} · {line.description || "Renglón vacío"}</option>)}
        <option value="new">Agregar renglón desde una OC</option>
      </select>
    </label>
    <p className="text-sm text-muted-foreground">Elegí la recepción que corresponde al renglón. Si ya cargaste sus importes, se conservan. Para un renglón vacío se proponen los valores de la OC.</p>
    <ReceivedOrderOptions projectId={projectId} supplierId={invoice.supplierContactId ?? ""} orders={orders} currency={review.version === 3 ? review.currency : "ARS"}>
      {origin => <div key={origin.purchaseOrderLineId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm">
        <span>{origin.description} · Disponible {formatQtyDisplay(origin.available)} · Precio neto {formatUnitPriceFromString(origin.unitPrice)}</span>
        <Button type="button" size="sm" variant="outline" disabled={invoice.lines.some(line => line.purchaseOrderLineId === origin.purchaseOrderLineId)}
          aria-label={`Vincular ${origin.description} de ${origin.code}`} onClick={() => attach(origin)}>Vincular</Button>
      </div>}
    </ReceivedOrderOptions>
    <ul className="space-y-1 text-sm">{invoice.lines.map((line, index) => <li key={index} className="flex items-center justify-between gap-2">
      <span>Renglón {index + 1} · {line.purchaseOrderId ? codes[line.purchaseOrderId] ?? "Orden no disponible" : "Pendiente de vincular"}</span>
      {line.purchaseOrderLineId && <Button type="button" variant="ghost" size="sm" aria-label={`Desvincular renglón ${index + 1}`}
        onClick={() => onChange(withIntakeOrderLines(review, invoice.lines.map((row, i) => i === index ? withoutIntakeOrder(row) : row)))}>Desvincular</Button>}
    </li>)}</ul>
    {amounts.totals && amounts.totals.origins.length >= 2 ? <InvoiceOrderShareFields origins={amounts.totals.origins}
      header={amounts.totals.iibbPerceptionAmount} currency={review.version === 3 ? review.currency : "ARS"} values={amounts.values} onChange={values => onChange({
        ...review, orderAllocations: review.orderAllocations.map(row => ({ ...row, perceptionAmount: (values[row.purchaseOrderId] ?? "").replace(",", ".") })),
      })} /> : <p className="text-sm text-muted-foreground">Completá los importes y vinculá cada renglón con una recepción de al menos dos OC para repartir la percepción.</p>}
  </section>;
}
