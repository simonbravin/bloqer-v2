"use client";

import { useAiQuotaCooldown } from "@/lib/use-ai-quota-cooldown";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { SupplierInvoiceDocumentPreview } from "@bloqer/ai";
import type { DocumentIntakeView } from "@bloqer/services";
import type { DocumentIntakeReview } from "@bloqer/validators";
import { DEFAULT_IIBB_PERCEPTION_RATE_PCT } from "@bloqer/domain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { InvoiceLetterSelect } from "@/features/finance/components/invoice-letter-fields";
import { InvoiceLinesEditor, type InvoiceLine, type InvoiceWbsOption } from "./invoice-lines-editor";
import type { SupplierOption, POOption } from "./supplier-invoice-form";
import { saveIntakeReviewAction, getIntakeAction, finalizeIntakeAction, intakeOriginalAction,
  intakeMatchesAction, discardIntakeAction } from "@/app/(app)/ingreso-documental/actions";
import { unwrapIntakeResult, uploadIntakeFile, intakeInvoiceHref } from "../lib/document-intake-client";
import { readIntakeOriginal, takeIntakeProposal } from "../lib/document-intake-preview";
import { SupplierFiscalReferenceFields } from "./supplier-fiscal-reference-fields";
import { mapSupplierInvoiceDocumentPrefill } from "../lib/supplier-invoice-document-prefill";
import { DocumentIntakeSummary } from "./document-intake-summary";
import { DocumentIntakeOrderLinks } from "./document-intake-order-links";
import { getIntakeOrderReview, withIntakeOrderLines, withoutIntakeOrder } from "../lib/document-intake-orders";

type Matches = NonNullable<Awaited<ReturnType<typeof intakeMatchesAction>>["data"]>;
function emptyReview(): DocumentIntakeReview {
  return { version: 1, invoice: { supplierContactId: "", issueDate: "", dueDate: "", invoiceLetter: null,
    pricesIncludeTax: false, iibbPerceptionRate: DEFAULT_IIBB_PERCEPTION_RATE_PCT, purchaseOrderId: null, notes: "",
    lines: [{ description: "", quantity: "1", unitPrice: "", taxRate: "21", discountPct: "0", costType: "MATERIAL" }] },
    fiscalReference: { text: "", issuerCuit: "", pointOfSale: "", voucherNumber: "", confirmed: false } };
}

export function DocumentIntakeReviewForm({ initial, suppliers, poOptions, wbsOptions, aiEnabled }: {
  initial: DocumentIntakeView; suppliers: SupplierOption[]; poOptions: POOption[]; wbsOptions: InvoiceWbsOption[]; aiEnabled: boolean;
}) {
  const quota = useAiQuotaCooldown();
  const [item, setItem] = useState(initial);
  const [review, setReview] = useState<DocumentIntakeReview>(() => initial.review ?? emptyReview());
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [matches, setMatches] = useState<Matches | null>(null);
  const [proposal, setProposal] = useState<SupplierInvoiceDocumentPreview | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [confirmedReview, setConfirmedReview] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const dirty = JSON.stringify(review) !== JSON.stringify(item.review ?? emptyReview());
  const editable = item.canEdit && !item.discardedAt && !item.resultInvoiceId;
  const eligibleOrders = poOptions.filter(po => po.currency === "ARS" && po.supplierContactId === review.invoice.supplierContactId);
  const codes = { ...item.reviewLabels.orderCodes, ...Object.fromEntries(eligibleOrders.map(po => [po.id, po.code])) };
  const orderAmounts = review.version === 2 ? getIntakeOrderReview(review, codes) : null;
  const incompleteSplit = orderAmounts !== null && !orderAmounts.ready;
  useEffect(() => {
    setProposal(takeIntakeProposal(initial.id, initial.reviewVersion));
    return () => abort.current?.abort();
  }, [initial.id, initial.reviewVersion]);
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  function change(next: DocumentIntakeReview) {
    setReview(next); setConfirmedReview(false); setMatches(null); setMessage(null);
  }
  function invoiceChange(patch: Partial<DocumentIntakeReview["invoice"]>) {
    const changedLetter = patch.invoiceLetter !== undefined && patch.invoiceLetter !== review.invoice.invoiceLetter;
    const next = { ...review, invoice: { ...review.invoice, ...patch },
      fiscalReference: changedLetter ? { ...review.fiscalReference, confirmed: false } : review.fiscalReference };
    change(next.version === 2 && patch.lines ? withIntakeOrderLines(next, patch.lines) : next);
  }
  function selectOrder(value: string) {
    const current = review.version === 2 ? "__multiple__" : review.invoice.purchaseOrderId ?? "__none__";
    if (current === value) return;
    const lines = review.invoice.lines.map(withoutIntakeOrder);
    if (value === "__multiple__") change(withIntakeOrderLines(review, lines));
    else change({ version: 1, invoice: { ...review.invoice, purchaseOrderId: value === "__none__" ? null : value, lines },
      fiscalReference: review.fiscalReference });
  }
  function editLines(lines: InvoiceLine[]) {
    const previous = new Map(review.version === 2 ? review.invoice.lines.map(line => [line.purchaseOrderLineId, line]) : []);
    invoiceChange({ lines: lines.map(({ description, quantity, unitPrice, taxRate, discountPct, wbsNodeId, purchaseOrderLineId, costAnalysisLineId, costType }) => {
      const row = { description, quantity, unitPrice, taxRate, discountPct, wbsNodeId, purchaseOrderLineId, costAnalysisLineId, costType };
      if (review.version !== 2) return row;
      const origin = purchaseOrderLineId && previous.get(purchaseOrderLineId);
      return origin && origin.costType === costType ? { ...row, purchaseOrderId: origin.purchaseOrderId } : withoutIntakeOrder(row);
    }) });
  }
  async function run(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true); setError(null); setMessage(null);
    try { await work(); }
    catch (err) { setError(err instanceof Error ? err.message : "No se pudo completar la operación"); }
    finally { running.current = false; setBusy(false); }
  }
  async function save() {
    const response = await saveIntakeReviewAction({ id: item.id, expectedVersion: item.reviewVersion, review });
    if (response.uncertain) setUncertain(true);
    const saved = unwrapIntakeResult(response);
    setItem(saved); setReview(saved.review ?? review); setMessage("Revisión guardada. Podés retomarla desde otro dispositivo.");
    const checked = await intakeMatchesAction(item.id, review);
    if (checked.data) setMatches(checked.data);
    else setError(checked.error ?? "Revisión guardada; no se pudo comprobar coincidencias. Volvé a comprobarlas antes de crear el borrador.");
    return saved;
  }
  async function recover() {
    const fresh = unwrapIntakeResult(await getIntakeAction(item.id));
    setItem(fresh); setReview(fresh.review ?? emptyReview()); setUncertain(false); setConfirmedReview(false); setMatches(null);
    setMessage(fresh.resultInvoiceId ? "El borrador ya estaba creado. Abrí la factura existente." : "Se recuperó la última revisión guardada.");
  }
  async function createDraft() {
    if (!confirmedReview || dirty || !item.review || uncertain || incompleteSplit) return;
    const response = await finalizeIntakeAction({ id: item.id, expectedVersion: item.reviewVersion });
    if (response.uncertain) setUncertain(true);
    const result = unwrapIntakeResult(response);
    setItem({ ...item, resultInvoiceId: result.invoiceId, finalizedAt: new Date().toISOString(), canEdit: false });
    if (result.warnings) setMatches(result.warnings);
    setMessage(result.replayed ? "Se recuperó el borrador existente." : "Borrador creado. No se emitió ni se registró un pago.");
  }
  async function read() {
    if (quota.isBlocked()) return;
    const controller = new AbortController(); abort.current = controller;
    try { const next = await readIntakeOriginal(item.id, item.reviewVersion, item.projectId, controller.signal, quota.onResponse); setProposal(next); }
    finally { abort.current = null; }
  }
  function applyProposal() {
    if (!proposal) return;
    const values = mapSupplierInvoiceDocumentPrefill(proposal);
    if (!values) { setError("Esta lectura requiere carga manual. Revisá las observaciones."); return; }
    change({ ...review, ...(review.version === 2 ? { orderAllocations: [] } : {}), invoice: { ...review.invoice, ...values, pricesIncludeTax: values.pricesIncludeTax ?? false,
      supplierContactId: "", purchaseOrderId: null }, fiscalReference: { text: proposal.fiscalReference?.slice(0, 160) ?? "",
        issuerCuit: proposal.supplierTaxId?.slice(0, 32) ?? "", pointOfSale: "", voucherNumber: "", confirmed: false } });
    setProposal(null); setMessage("Propuesta aplicada sin guardar. Revisá los datos, el tratamiento de IVA y completá proveedor y referencia fiscal.");
  }
  return <div className="space-y-5">
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={busy} onClick={() => void run(recover)}>Recuperar última revisión guardada</Button>
      {item.source?.verified ? <Button variant="outline" disabled={busy} onClick={() => void run(async () => {
        setOriginalUrl(unwrapIntakeResult(await intakeOriginalAction(item.id)).url);
      })}>Consultar original</Button> : null}
      {aiEnabled && editable && item.source?.verified ? <Button variant="outline" disabled={quota.blocked || busy || uncertain} onClick={() => void run(read)}>Leer comprobante</Button> : null}
      {abort.current ? <Button variant="outline" onClick={() => abort.current?.abort()}>Cancelar lectura</Button> : null}
    </div>
    {originalUrl ? <a className="inline-flex min-h-11 items-center text-sm text-primary underline" href={originalUrl} target="_blank" rel="noopener noreferrer">Ver o descargar original (otra pestaña)</a> : null}
    {error ? <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm">{error}</p> : null}
    {message ? <p role="status" className="rounded-md border bg-muted/20 p-3 text-sm">{message}</p> : null}
    {uncertain ? <p role="alert" className="text-sm">La respuesta no se confirmó. Recuperá este mismo ingreso antes de continuar; no inicies otra carga.</p> : null}
    {item.resultInvoiceId ? <Button asChild><Link href={intakeInvoiceHref(item.resultInvoiceId, item.projectId)}>Abrir factura existente</Link></Button> : null}
    {editable && item.source && !item.source.verified ? <div className="space-y-2 rounded-lg border p-4">
      <Label htmlFor="intake-original">Volvé a seleccionar el mismo original: {item.source.originalFileName}</Label>
      <Input id="intake-original" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" disabled={busy || uncertain} onChange={event => {
        const file = event.target.files?.[0]; event.target.value = "";
        if (file) void run(async () => { const fresh = await uploadIntakeFile(item.id, file, setProgress); setItem(fresh); });
      }} />
      {progress !== null ? <progress className="w-full" value={progress} max={100} aria-label="Subida del original" /> : null}
      <p className="text-xs text-muted-foreground">Los archivos que todavía no se subieron deben seleccionarse nuevamente. El servidor comprueba que coincidan con el original del ingreso.</p>
    </div> : null}
    {proposal && editable ? <section className="space-y-3 rounded-lg border bg-muted/20 p-4" aria-label="Propuesta de lectura">
      <h2 className="font-semibold">Lectura pendiente de revisión</h2>
      <p className="text-sm">Proveedor: {proposal.supplierName ?? "No identificado"} · Referencia: {proposal.fiscalReference ?? "No identificada"}</p>
      <ul className="list-disc space-y-1 pl-5 text-sm">{[...proposal.blockingReasons, ...proposal.reviewReasons].map((reason, i) => <li key={i}>{reason}</li>)}</ul>
      <p className="text-xs text-muted-foreground">Aplicar reemplaza los campos locales del formulario. No guarda la revisión ni crea la factura.</p>
      <Button type="button" disabled={busy || !proposal.canApply} onClick={applyProposal}>Aplicar propuesta para revisar</Button>
    </section> : null}
    {editable ? <form noValidate ref={formRef} className="space-y-5" onSubmit={event => { event.preventDefault(); void run(async () => { await save(); }); }}>
      <fieldset disabled={busy || uncertain} className="min-w-0 space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="intake-payee">Proveedor o empleado</Label><SearchableCombobox id="intake-payee" options={suppliers.map(s => ({ value: s.id, label: s.label, searchValue: s.searchValue }))}
            value={review.invoice.supplierContactId ?? ""} onValueChange={supplierContactId => {
              if (supplierContactId !== review.invoice.supplierContactId) invoiceChange({
                supplierContactId, purchaseOrderId: null, lines: review.invoice.lines.map(withoutIntakeOrder),
              });
            }} placeholder="Seleccionar contacto" /></div>
          <InvoiceLetterSelect id="intake-invoice-letter" value={review.invoice.invoiceLetter} onValueChange={invoiceLetter => invoiceChange({ invoiceLetter, ...(invoiceLetter === "C" || invoiceLetter === "E" ? { pricesIncludeTax: false, lines: review.invoice.lines.map(line => ({ ...line, taxRate: "0" })) } : {}) })} />
          <label className="space-y-2 text-sm font-medium">Fecha de emisión<Input type="date" value={review.invoice.issueDate} onChange={e => invoiceChange({ issueDate: e.target.value })} /></label>
          <label className="space-y-2 text-sm font-medium">Vencimiento<Input type="date" value={review.invoice.dueDate} onChange={e => invoiceChange({ dueDate: e.target.value })} /></label>
        </div>
        {item.projectId ? <div className="space-y-2"><Label htmlFor="intake-order">Orden de compra (opcional)</Label><SearchableCombobox id="intake-order"
          options={[{ value: "__none__", label: "Costo directo, sin OC" }, { value: "__multiple__", label: "Contra varias OC" },
            ...eligibleOrders.map(po => ({ value: po.id, label: po.balanceClosed ? `${po.code} · Saldo cerrado; obligaciones vigentes` : po.code }))]}
          value={review.version === 2 ? "__multiple__" : review.invoice.purchaseOrderId ?? "__none__"} onValueChange={selectOrder} /></div> : null}
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={review.invoice.pricesIncludeTax} onChange={e => invoiceChange({ pricesIncludeTax: e.target.checked })} />Los precios incluyen IVA</label>
        <InvoiceLinesEditor lines={review.invoice.lines} onChange={editLines}
          requireWbs={Boolean(item.projectId)} wbsOptions={wbsOptions} pricesIncludeTax={review.invoice.pricesIncludeTax}
          iibbPerceptionRate={review.invoice.iibbPerceptionRate} onIibbPerceptionRateChange={iibbPerceptionRate => invoiceChange({ iibbPerceptionRate })} documentReview />
        {item.projectId && review.version === 2 && orderAmounts ? <DocumentIntakeOrderLinks key={review.invoice.supplierContactId}
          projectId={item.projectId} review={review} orders={eligibleOrders} codes={codes} amounts={orderAmounts} onChange={change} /> : null}
        <section className="space-y-3 rounded-lg border p-4" aria-label="Referencia del proveedor">
          <h2 className="font-semibold">Referencia del comprobante del proveedor</h2>
          <p className="text-xs text-muted-foreground">Es opcional y distinta del número interno de Bloqer. Revisala contra el original; no es una validación fiscal oficial.</p>
          <SupplierFiscalReferenceFields value={review.fiscalReference} onChange={fiscalReference => change({ ...review, fiscalReference })} />
          <Button type="button" variant="outline" onClick={() => void run(async () => { setMatches(unwrapIntakeResult(await intakeMatchesAction(item.id, review))); })}>Comprobar coincidencias</Button>
        </section>
        <label className="block space-y-2 text-sm">Notas<Input value={review.invoice.notes} maxLength={16000} onChange={e => invoiceChange({ notes: e.target.value })} /></label>
        <div className="flex flex-wrap items-center gap-3"><Button type="submit">Guardar revisión</Button><span className="text-xs text-muted-foreground">{dirty ? "Tenés cambios sin guardar" : item.review ? "Revisión guardada" : "Todavía no guardaste una revisión"}</span></div>
      </fieldset>
      <div className="space-y-3 rounded-lg border p-4">
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={confirmedReview} disabled={busy || dirty || !item.review || uncertain || incompleteSplit}
          onChange={e => setConfirmedReview(e.target.checked)} />Revisé los datos guardados y quiero crear el borrador</label>
        <Button type="button" disabled={busy || dirty || !confirmedReview || uncertain || incompleteSplit || Boolean(item.source && !item.source.verified)} onClick={() => void run(createDraft)}>Crear borrador</Button>
      </div>
    </form> : <DocumentIntakeSummary item={item} />}
    {matches ? <section className="space-y-2 rounded-lg border p-4 text-sm" aria-label="Coincidencias">
      <p className="text-muted-foreground">{matches.scopeNotice}</p>
      {!matches.referenceChecked ? <p>Referencia incompleta o sin confirmar: no se pudo comprobar coincidencia fiscal.</p> : !matches.matches.length ? <p>No se encontraron coincidencias en las referencias disponibles.</p> : null}
      {matches.sameFile ? <p>Ya se cargó este mismo archivo.</p> : null}
      {matches.issuerMismatch ? <p>El CUIT del original difiere del contacto seleccionado. Revisá el proveedor.</p> : null}
      {matches.matches.map(match => <p key={match.id}>{match.status === "CANCELLED" ? "Antecedente anulado" : "Posible duplicado"}: <Link className="text-primary underline" href={intakeInvoiceHref(match.id, match.projectId)}>FP-{String(match.number).padStart(5, "0")}</Link></p>)}
      <p className="text-xs text-muted-foreground">Estos avisos no bloquean el alta ni fusionan facturas.</p>
    </section> : null}
    {item.canEdit ? <Button variant="outline" disabled={busy || uncertain} onClick={() => void run(async () => {
      setItem(unwrapIntakeResult(await discardIntakeAction({ id: item.id, expectedVersion: item.reviewVersion }, !item.discardedAt)));
    })}>{item.discardedAt ? "Reabrir ingreso" : "Descartar ingreso"}</Button> : null}
  </div>;
}
