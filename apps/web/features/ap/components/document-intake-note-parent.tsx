"use client";

import { useEffect, useState } from "react";
import type { DocumentIntakeView, SupplierInvoiceCaptureScope } from "@bloqer/services";
import type { DocumentIntakeFiscalReview } from "@bloqer/validators";
import { intakeNoteParentsAction } from "@/app/(app)/ingreso-documental/actions";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";

type Parent = NonNullable<DocumentIntakeView["reviewLabels"]["parent"]>;
type Page = NonNullable<Awaited<ReturnType<typeof intakeNoteParentsAction>>["data"]>;

export function IntakeNoteParent({ id, review, parent, onSelect, onChange, scope, onDenied }: {
  onDenied: () => void;
  scope: SupplierInvoiceCaptureScope;
  id: string; review: DocumentIntakeFiscalReview; parent: Parent | null; onSelect: (id: string) => void;
  onChange: (review: DocumentIntakeFiscalReview) => void;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const supplier = review.invoice.supplierContactId;
  const currency = review.currency;
  useEffect(() => {
    let active = true;
    setError(""); setResult(null);
    if (!supplier) return;
    const timer = setTimeout(() => {
      void intakeNoteParentsAction(id, { supplierContactId: supplier, currency, search, page }, scope).then(response => {
        if (!active) return;
        if (response.denied) { onDenied(); return; }
        if (response.data) setResult(response.data);
        else setError(response.error ?? "No se pudieron consultar las facturas.");
      }).catch(() => { if (active) setError("No se pudieron consultar las facturas."); });
    }, 150);
    return () => { active = false; clearTimeout(timer); };
  }, [id, supplier, currency, search, page, attempt, scope, onDenied]);
  if (!supplier) return <p className="text-sm">Elegí el proveedor para buscar la factura de origen.</p>;
  const options = (result?.rows ?? []).map(row => ({ value: row.id, label: row.code }));
  if (parent && !options.some(row => row.value === parent.id)) options.unshift({ value: parent.id, label: parent.code });
  const correction = review.consolidatedNote;
  const source = parent?.lines.find(line => line.id === correction?.sourceInvoiceLineId);
  return <section className="space-y-3 rounded-md border p-4" aria-label="Factura de origen">
    <Label htmlFor="intake-parent-search">Buscar por número de factura</Label>
    <Input id="intake-parent-search" value={search} maxLength={40} placeholder="FP-00001" onChange={e => { setSearch(e.target.value); setPage(1); }} />
    <Label htmlFor="intake-parent">Factura emitida del proveedor</Label>
    <SearchableCombobox id="intake-parent" value={review.parentInvoiceId ?? ""} options={options} onValueChange={onSelect} placeholder="Elegir factura" />
    {result && !result.rows.length ? <p className="text-sm">Sin facturas emitidas para este proveedor, ámbito y moneda.</p> : null}
    {error ? <p role="alert" className="text-sm">{error} <Button type="button" variant="ghost" onClick={() => setAttempt(value => value + 1)}>Reintentar</Button></p> : null}
    {page > 1 || result?.hasNext ? <div className="flex gap-2"><Button type="button" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</Button>
      <Button type="button" variant="outline" disabled={!result?.hasNext} onClick={() => setPage(page + 1)}>Siguiente</Button></div> : null}
    {correction && parent ? <>
      <Label htmlFor="intake-note-origin">Renglón de la factura consolidada</Label>
      <SearchableCombobox id="intake-note-origin" value={correction.sourceInvoiceLineId ?? ""} options={parent.lines.map((line, index) => ({
        value: line.id, label: `${index + 1}. ${line.description} · ${line.quantity} × ${line.unitPrice} ${currency}`,
      }))} onValueChange={sourceInvoiceLineId => onChange({ ...review, consolidatedNote: { ...correction, sourceInvoiceLineId } })} placeholder="Elegir renglón" />
      {source ? <p className="text-sm">Cantidad facturada {source.quantity} · Precio neto {source.unitPrice} {currency} · IVA {source.taxRate} %</p> : null}
      {review.documentKind === "CREDIT_NOTE" ? <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">Cantidad a acreditar<DecimalInput precision={4} value={correction.quantity}
          onValueChange={quantity => onChange({ ...review, consolidatedNote: { ...correction, quantity } })} /></label>
        <label className="space-y-1 text-sm">Percepción a acreditar ({currency})<DecimalInput value={correction.perception}
          onValueChange={perception => onChange({ ...review, consolidatedNote: { ...correction, perception } })} /></label>
      </div> : <label className="block space-y-1 text-sm">Diferencia de precio neto por unidad ({currency})<DecimalInput precision={4} value={correction.unitPriceDifference}
        onValueChange={unitPriceDifference => onChange({ ...review, consolidatedNote: { ...correction, unitPriceDifference } })} /></label>}
    </> : null}
  </section>;
}
