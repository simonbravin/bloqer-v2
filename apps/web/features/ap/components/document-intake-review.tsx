"use client";

import { useAiQuotaCooldown } from "@/lib/use-ai-quota-cooldown";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { InvoiceReadPreview as SupplierInvoiceDocumentPreview } from "@bloqer/services";
import type { DocumentIntakeView, SupplierInvoiceCaptureScope } from "@bloqer/services";
import { americasCurrencyCodeSchema, intakeCurrency, intakeDocumentKind, intakeHasOrderAllocations,
  type DocumentIntakeReview, type DocumentIntakeFiscalReview } from "@bloqer/validators";
import { DEFAULT_IIBB_PERCEPTION_RATE_PCT, FISCAL_DOCUMENT_KIND_LABELS } from "@bloqer/domain";
import { CurrencySelect } from "@/components/ui/currency-select";
import { reportInvalidDecimalInputs } from "@/components/ui/decimal-input";
import { ManualFxField } from "@/features/finance/components/manual-fx-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { InvoiceLetterSelect } from "@/features/finance/components/invoice-letter-fields";
import { InvoiceLinesEditor, type InvoiceLine, type InvoiceWbsOption } from "./invoice-lines-editor";
import type { SupplierOption, POOption } from "./supplier-invoice-form";
import { saveIntakeReviewAction, getIntakeAction, finalizeIntakeAction, intakeOriginalAction,
  intakeMatchesAction, discardIntakeAction, intakeNoteParentAction } from "@/app/(app)/ingreso-documental/actions";
import { unwrapIntakeResult, uploadIntakeFile, intakeInvoiceHref } from "../lib/document-intake-client";
import { readIntakeOriginal, takeIntakeProposal } from "../lib/document-intake-preview";
import { SupplierFiscalReferenceFields } from "./supplier-fiscal-reference-fields";
import { InvoiceSupplierChoice } from "./invoice-supplier-choice";
import { invoiceSupplierChoice, mapSupplierInvoiceDocumentPrefill } from "../lib/supplier-invoice-document-prefill";
import { getSupplierInvoiceDocumentReview } from "../lib/supplier-invoice-document-review";
import { DocumentIntakeSummary } from "./document-intake-summary";
import { DocumentIntakeMatches } from "./document-intake-matches";
import { IntakeNoteParent } from "./document-intake-note-parent";
import { DocumentIntakeOrderLinks } from "./document-intake-order-links";
import { getIntakeOrderReview, withIntakeOrderLines, withoutIntakeOrder } from "../lib/document-intake-orders";

type Matches = NonNullable<Awaited<ReturnType<typeof intakeMatchesAction>>["data"]>;
function emptyReview(): DocumentIntakeFiscalReview {
  return { version: 3, documentKind: "INVOICE", currency: "ARS", fxRate: "1", parentInvoiceId: null,
    invoice: { supplierContactId: "", issueDate: "", dueDate: "", invoiceLetter: null,
    pricesIncludeTax: false, iibbPerceptionRate: DEFAULT_IIBB_PERCEPTION_RATE_PCT, purchaseOrderId: null, notes: "",
    lines: [{ description: "", quantity: "1", unitPrice: "", taxRate: "21", discountPct: "0", costType: "MATERIAL" }] },
    fiscalReference: { text: "", issuerCuit: "", pointOfSale: "", voucherNumber: "", confirmed: false } };
}

function asFiscal(review: DocumentIntakeReview): DocumentIntakeFiscalReview {
  return review.version === 3 ? review : { ...review, version: 3, currency: "ARS", fxRate: "1", documentKind: "INVOICE", parentInvoiceId: null };
}

export function DocumentIntakeReviewForm({ initial, suppliers, poOptions, wbsOptions, aiEnabled, sourcesAvailable, scope, children }: {
  children: ReactNode;
  scope: SupplierInvoiceCaptureScope;
  sourcesAvailable: boolean;
  initial: DocumentIntakeView; suppliers: SupplierOption[]; poOptions: POOption[]; wbsOptions: InvoiceWbsOption[]; aiEnabled: boolean;
}) {
  const quota = useAiQuotaCooldown();
  const [item, setItem] = useState(initial);
  const [parent, setParent] = useState(initial.reviewLabels.parent);
  const [review, setReview] = useState<DocumentIntakeReview>(() => initial.review ?? emptyReview());
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [matches, setMatches] = useState<Matches | null>(null);
  const [applied, setApplied] = useState<SupplierInvoiceDocumentPreview | null>(null);
  const [proposal, setProposal] = useState<SupplierInvoiceDocumentPreview | null>(null);
  const proposalVersion = useRef(initial.reviewVersion);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [confirmedReview, setConfirmedReview] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const dirty = JSON.stringify(review) !== JSON.stringify(item.review ?? emptyReview());
  const canManageOriginal = item.canEdit && !item.discardedAt && !item.resultInvoiceId;
  const editable = canManageOriginal && sourcesAvailable;
  const fiscal = asFiscal(review);
  const currency = intakeCurrency(review);
  const isNote = intakeDocumentKind(review) !== "INVOICE";
  const eligibleOrders = poOptions.filter(po => po.currency === currency && po.supplierContactId === review.invoice.supplierContactId);
  const codes = { ...item.reviewLabels.orderCodes, ...Object.fromEntries(eligibleOrders.map(po => [po.id, po.code])) };
  const orderAmounts = intakeHasOrderAllocations(review) ? getIntakeOrderReview(review, codes) : null;
  const incompleteSplit = orderAmounts !== null && !orderAmounts.ready;
  const amountsPending = getSupplierInvoiceDocumentReview({ ...review.invoice, supplierContactId: review.invoice.supplierContactId ?? "",
    requireLetter: true, requireWbs: Boolean(item.projectId) }).amountsPending;
  const identity = JSON.stringify(scope);
  const denyAccess = useCallback(() => {
    abort.current?.abort();
    setOriginalUrl(null);
    setDenied(true);
    takeIntakeProposal(initial.id, initial.reviewVersion, identity);
  }, [initial.id, initial.reviewVersion, identity]);
  useEffect(() => {
    if (!originalUrl) return;
    // Drop the private link before its five-minute signature expires.
    const timer = window.setTimeout(() => setOriginalUrl(null), 240_000);
    return () => window.clearTimeout(timer);
  }, [originalUrl]);
  useEffect(() => {
    // The inbox hands off a proposal only once. Reconnecting the same effect
    // must not erase a review that is already open.
    const pending = takeIntakeProposal(initial.id, initial.reviewVersion, identity);
    if (pending || initial.reviewVersion !== proposalVersion.current) setProposal(pending);
    proposalVersion.current = initial.reviewVersion;
    return () => abort.current?.abort();
  }, [initial.id, initial.reviewVersion, identity]);
  useEffect(() => {
    if (denied || (!dirty && !busy)) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy, denied]);

  if (denied) return <div className="space-y-3">
    <p role="alert">Este ingreso ya no está disponible con tu acceso actual. Volvé a abrirlo desde la bandeja.</p>
    <Button asChild variant="outline"><Link href="/ingreso-documental">Volver a la bandeja</Link></Button>
  </div>;

  function change(next: DocumentIntakeReview) {
    setReview(next); setConfirmedReview(false); setMatches(null); setMessage(null);
  }
  function invoiceChange(patch: Partial<DocumentIntakeReview["invoice"]>) {
    const changedLetter = patch.invoiceLetter !== undefined && patch.invoiceLetter !== review.invoice.invoiceLetter;
    const next = { ...review, invoice: { ...review.invoice, ...patch },
      fiscalReference: changedLetter ? { ...review.fiscalReference, confirmed: false } : review.fiscalReference };
    change(intakeHasOrderAllocations(next) && patch.lines ? withIntakeOrderLines(next, patch.lines) : next);
  }
  function resetLinks(patch: Partial<Pick<DocumentIntakeFiscalReview, "documentKind" | "currency" | "fxRate">>, supplierContactId = review.invoice.supplierContactId) {
    setParent(null);
    change({ ...fiscal, ...patch, parentInvoiceId: null, consolidatedNote: undefined, orderAllocations: undefined,
      fiscalReference: { ...review.fiscalReference, confirmed: false }, invoice: { ...review.invoice, supplierContactId, purchaseOrderId: null,
        lines: (review.invoice.lines.length ? review.invoice.lines : emptyReview().invoice.lines).map(withoutIntakeOrder) } });
  }
  async function selectParent(id: string) {
    const chosen = unwrapIntakeResult(await intakeNoteParentAction(item.id, id, scope));
    if (chosen.supplierContactId !== review.invoice.supplierContactId || chosen.currency !== currency) throw new Error("La factura ya no corresponde al ingreso.");
    if (review.invoice.invoiceLetter && review.invoice.invoiceLetter !== chosen.invoiceLetter) throw new Error("Las letras de la factura y la nota difieren. Revisá el original y elegí la factura correspondiente.");
    const editableLines = review.invoice.lines.length ? review.invoice.lines : emptyReview().invoice.lines;
    const zeroTax = chosen.invoiceLetter === "C" || chosen.invoiceLetter === "E";
    if (zeroTax && editableLines.some(line => line.unitPrice && (review.invoice.pricesIncludeTax || (line.taxRate && !/^0(?:\.0+)?$/.test(line.taxRate))))) {
      throw new Error("La factura de origen es C/E. Revisá el IVA ingresado en la nota.");
    }
    setParent(chosen);
    change({ ...fiscal, parentInvoiceId: chosen.id, fiscalReference: { ...review.fiscalReference, confirmed: false },
      consolidatedNote: chosen.consolidated ? { sourceInvoiceLineId: null, quantity: "", perception: "", unitPriceDifference: "" } : undefined,
      invoice: { ...review.invoice, invoiceLetter: chosen.invoiceLetter, ...(chosen.consolidated ? { lines: [], iibbPerceptionRate: "0", pricesIncludeTax: false } :
        { lines: zeroTax ? editableLines.map(line => ({ ...line, taxRate: "0" })) : editableLines,
          pricesIncludeTax: zeroTax ? false : review.invoice.pricesIncludeTax }) } });
  }
  function selectOrder(value: string) {
    const current = intakeHasOrderAllocations(review) ? "__multiple__" : review.invoice.purchaseOrderId ?? "__none__";
    if (current === value) return;
    const lines = review.invoice.lines.map(withoutIntakeOrder);
    if (value === "__multiple__") change(withIntakeOrderLines(review, lines));
    else change({ ...(review.version === 3 ? { ...review, orderAllocations: undefined } : { version: 1 as const }), invoice: { ...review.invoice, purchaseOrderId: value === "__none__" ? null : value, lines },
      fiscalReference: review.fiscalReference });
  }
  function editLines(lines: InvoiceLine[]) {
    const previous = new Map(intakeHasOrderAllocations(review) ? review.invoice.lines.map(line => [line.purchaseOrderLineId, line]) : []);
    invoiceChange({ lines: lines.map(({ description, quantity, unitPrice, taxRate, discountPct, wbsNodeId, purchaseOrderLineId, costAnalysisLineId, costType }) => {
      const row = { description, quantity, unitPrice, taxRate, discountPct, wbsNodeId, purchaseOrderLineId, costAnalysisLineId, costType };
      if (!intakeHasOrderAllocations(review)) return row;
      const origin = purchaseOrderLineId && previous.get(purchaseOrderLineId);
      return origin && origin.costType === costType ? { ...row, purchaseOrderId: origin.purchaseOrderId } : withoutIntakeOrder(row);
    }) });
  }
  async function run(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true); setError(null); setMessage(null); setOriginalUrl(null);
    try { await work(); }
    catch (err) {
      if (err && typeof err === "object" && (("denied" in err && err.denied === true)
        || ("status" in err && (err.status === 401 || err.status === 403 || err.status === 404)))) denyAccess();
      else setError(err instanceof Error ? err.message : "No se pudo completar la operación");
    }
    finally { running.current = false; setBusy(false); }
  }
  async function mutation<T>(request: Promise<{ data?: T; error?: string; uncertain?: boolean; denied?: boolean }>) {
    // A lost response may follow a commit. Use the same recovery path as a
    // server-reported uncertain result, without exposing transport internals.
    const response = await request.catch(() => ({
      error: "No se pudo confirmar la respuesta. Recuperá el ingreso antes de repetir la operación.",
      uncertain: true,
    }));
    if (response.uncertain) setUncertain(true);
    return unwrapIntakeResult<T>(response);
  }
  async function save() {
    if (uncertain) return;
    const saved = await mutation(saveIntakeReviewAction({ id: item.id, expectedVersion: item.reviewVersion, review }, scope));
    setItem(saved); setReview(saved.review ?? review); setMessage("Revisión guardada. Podés retomarla desde otro dispositivo.");
    const checked = await intakeMatchesAction(item.id, review, scope);
    if (checked.denied) { denyAccess(); return; }
    if (checked.data) setMatches(checked.data);
    else setError(checked.error ?? "Revisión guardada; no se pudo comprobar coincidencias. Volvé a comprobarlas antes de crear el borrador.");
    return saved;
  }
  async function recover() {
    const fresh = unwrapIntakeResult(await getIntakeAction(item.id, scope));
    setApplied(null); setProposal(null);
    setItem(fresh); setParent(fresh.reviewLabels.parent); setReview(fresh.review ?? emptyReview()); setUncertain(false); setConfirmedReview(false); setMatches(null);
    setMessage(fresh.resultInvoiceId ? "El borrador ya estaba creado. Abrí el comprobante existente." : "Se recuperó la última revisión guardada.");
  }
  async function createDraft() {
    if (!confirmedReview || dirty || !item.review || uncertain || incompleteSplit) return;
    const result = await mutation(finalizeIntakeAction({ id: item.id, expectedVersion: item.reviewVersion }, scope));
    setItem({ ...item, resultInvoiceId: result.invoiceId, resultKind: fiscal.documentKind, resultCurrency: currency, finalizedAt: new Date().toISOString(), canEdit: false });
    setMatches(result.warnings);
    setMessage(result.replayed ? "Se recuperó el borrador existente." : "Borrador creado. No se emitió ni se registró un pago.");
  }
  async function read() {
    if (quota.isBlocked()) return;
    const controller = new AbortController(); abort.current = controller;
    try { const next = await readIntakeOriginal(item.id, item.reviewVersion, scope, controller.signal, quota.onResponse); setProposal(next); }
    finally { abort.current = null; }
  }
  function choosePayee(supplierContactId: string) {
    if (supplierContactId === review.invoice.supplierContactId) return;
    if (intakeHasOrderAllocations(review) && !isNote) invoiceChange({ supplierContactId, purchaseOrderId: null, lines: review.invoice.lines.map(withoutIntakeOrder) });
    else resetLinks({}, supplierContactId);
  }
  function applyProposal() {
    if (!proposal) return;
    const values = mapSupplierInvoiceDocumentPrefill(proposal, true);
    const proposedCurrency = americasCurrencyCodeSchema.safeParse(proposal.currency);
    if (!values || !proposedCurrency.success || !proposal.documentKind || proposal.documentKind === "OTHER") { setError("Esta lectura requiere carga manual. Revisá las observaciones."); return; }
    const { automatic } = invoiceSupplierChoice(proposal, suppliers, review.invoice.supplierContactId ?? "");
    setApplied(proposal);
    setParent(null);
    change({ version: 3, currency: proposedCurrency.data, documentKind: proposal.documentKind, parentInvoiceId: null,
      fxRate: proposedCurrency.data === "ARS" ? "1" : "", invoice: { ...review.invoice, ...values, pricesIncludeTax: values.pricesIncludeTax ?? false,
      supplierContactId: automatic?.id ?? "", purchaseOrderId: null }, fiscalReference: { text: proposal.fiscalReference?.slice(0, 160) ?? "",
        issuerCuit: proposal.supplierTaxId?.slice(0, 32) ?? "", pointOfSale: "", voucherNumber: "", confirmed: false } });
    setProposal(null); setMessage("Propuesta aplicada sin guardar. Revisá el proveedor, el tratamiento de IVA y la referencia fiscal.");
  }
  return <div className="space-y-5">
    {children}
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={busy} onClick={() => void run(recover)}>Recuperar última revisión guardada</Button>
      {item.source?.verified ? <Button variant="outline" disabled={busy} onClick={() => void run(async () => {
        setOriginalUrl(unwrapIntakeResult(await intakeOriginalAction(item.id, scope)).url);
      })}>Consultar original</Button> : null}
      {aiEnabled && editable && item.source?.verified ? <Button variant="outline" disabled={quota.blocked || busy || uncertain} onClick={() => void run(read)}>Leer comprobante</Button> : null}
      {abort.current && item.source?.verified ? <Button variant="outline" onClick={() => abort.current?.abort()}>Cancelar lectura</Button> : null}
    </div>
    {originalUrl ? <a className="inline-flex min-h-11 items-center text-sm text-primary underline" href={originalUrl} target="_blank" rel="noopener noreferrer">Ver o descargar original (otra pestaña)</a> : null}
    {error ? <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm">{error}</p> : null}
    {message ? <p role="status" className="rounded-md border bg-muted/20 p-3 text-sm">{message}</p> : null}
    {uncertain ? <p role="alert" className="text-sm">La respuesta no se confirmó. Recuperá este mismo ingreso antes de continuar; no inicies otra carga.</p> : null}
    {item.resultInvoiceId ? <Button asChild><Link href={intakeInvoiceHref(item.resultInvoiceId, item.projectId)}>{item.resultKind && item.resultKind !== "INVOICE" ? "Abrir nota existente" : "Abrir factura existente"}</Link></Button> : null}
    {canManageOriginal && !sourcesAvailable ? <p role="status" className="rounded-md border bg-muted/20 p-3 text-sm">
      Podés consultar la revisión guardada. Para editar los datos necesitás acceso a Directorio{item.projectId ? ", Compras, Proyectos y Presupuestos" : ""}.
    </p> : null}
    {canManageOriginal && item.source && !item.source.verified ? <div className="space-y-2 rounded-lg border p-4">
      <Label htmlFor="intake-original">Volvé a seleccionar el mismo original: {item.source.originalFileName}</Label>
      <Input id="intake-original" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" disabled={busy || uncertain} onChange={event => {
        const file = event.target.files?.[0]; event.target.value = "";
        if (file) void run(async () => {
          const controller = new AbortController();
          abort.current = controller;
          try { setItem(await uploadIntakeFile(item.id, file, setProgress, scope, controller.signal)); }
          finally { abort.current = null; }
        });
      }} />
      {progress !== null ? <progress className="w-full" value={progress} max={100} aria-label="Subida del original" /> : null}
      <p className="text-xs text-muted-foreground">Los archivos que todavía no se subieron deben seleccionarse nuevamente. El servidor comprueba que coincidan con el original del ingreso.</p>
    </div> : null}
    {proposal && editable ? <section className="space-y-3 rounded-lg border bg-muted/20 p-4" aria-label="Propuesta de lectura">
      <h2 className="font-semibold">Lectura pendiente de revisión</h2>
      <p className="text-sm">Proveedor: {proposal.supplierName ?? "No identificado"} · Referencia: {proposal.fiscalReference ?? "No identificada"}</p>
      <InvoiceSupplierChoice preview={proposal} suppliers={suppliers} selected={review.invoice.supplierContactId ?? ""} />
      <ul className="list-disc space-y-1 pl-5 text-sm">{[...proposal.blockingReasons, ...proposal.reviewReasons, ...proposal.warnings].map((reason, i) => <li key={i}>{reason}</li>)}</ul>
      <p className="text-xs text-muted-foreground">Aplicar reemplaza los campos locales del formulario. No guarda la revisión ni crea la factura.</p>
      <Button type="button" disabled={busy || uncertain || !proposal.canApply} onClick={applyProposal}>Aplicar propuesta para revisar</Button>
    </section> : null}
    {editable ? <form noValidate ref={formRef} className="space-y-5" onSubmit={event => { event.preventDefault(); if (reportInvalidDecimalInputs(formRef.current)) void run(async () => { await save(); }); }}>
      <fieldset disabled={busy || uncertain} className="min-w-0 space-y-5">
        {applied && !isNote && <InvoiceSupplierChoice preview={applied} suppliers={suppliers} selected={review.invoice.supplierContactId ?? ""} onSelect={choosePayee} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="intake-kind">Tipo de comprobante</Label>
            <SearchableCombobox id="intake-kind" value={fiscal.documentKind} options={Object.entries(FISCAL_DOCUMENT_KIND_LABELS).map(([value, label]) => ({ value, label }))}
              onValueChange={value => { if (value === "INVOICE" || value === "CREDIT_NOTE" || value === "DEBIT_NOTE") resetLinks({ documentKind: value }); }} /></div>
          <div className="space-y-2"><Label htmlFor="intake-currency">Moneda del comprobante</Label><CurrencySelect id="intake-currency" value={currency}
            onValueChange={value => { const next = americasCurrencyCodeSchema.parse(value); if (next !== currency) resetLinks({ currency: next, fxRate: next === "ARS" ? "1" : "" }); }} /></div>
          <ManualFxField id="intake-fx" currency={currency} value={fiscal.fxRate} onValueChange={fxRate => change({ ...fiscal, fxRate })} />
          <div className="space-y-2"><Label htmlFor="intake-payee">Proveedor o empleado</Label><SearchableCombobox id="intake-payee" options={suppliers.map(s => ({ value: s.id, label: s.label, searchValue: s.searchValue }))}
            value={review.invoice.supplierContactId ?? ""} onValueChange={choosePayee} placeholder="Seleccionar contacto" /></div>
          <InvoiceLetterSelect id="intake-invoice-letter" value={review.invoice.invoiceLetter} onValueChange={invoiceLetter => invoiceChange({ invoiceLetter, ...(invoiceLetter === "C" || invoiceLetter === "E" ? { pricesIncludeTax: false, lines: review.invoice.lines.map(line => ({ ...line, taxRate: "0" })) } : {}) })} />
          <label className="space-y-2 text-sm font-medium">Fecha de emisión<Input type="date" value={review.invoice.issueDate} onChange={e => invoiceChange({ issueDate: e.target.value })} /></label>
          <label className="space-y-2 text-sm font-medium">Vencimiento<Input type="date" value={review.invoice.dueDate} onChange={e => invoiceChange({ dueDate: e.target.value })} /></label>
        </div>
        {isNote ? <IntakeNoteParent key={`${review.invoice.supplierContactId}-${currency}`} id={item.id} scope={scope} review={fiscal} parent={parent} onChange={change} onDenied={denyAccess} onSelect={id => void run(() => selectParent(id))} /> : null}
        {item.projectId && !isNote ? <div className="space-y-2"><Label htmlFor="intake-order">Orden de compra (opcional)</Label><SearchableCombobox id="intake-order"
          options={[{ value: "__none__", label: "Costo directo, sin OC" }, { value: "__multiple__", label: "Contra varias OC" },
            ...eligibleOrders.map(po => ({ value: po.id, label: po.balanceClosed ? `${po.code} · Saldo cerrado; obligaciones vigentes` : po.code }))]}
          value={intakeHasOrderAllocations(review) ? "__multiple__" : review.invoice.purchaseOrderId ?? "__none__"} onValueChange={selectOrder} /></div> : null}
        {!fiscal.consolidatedNote ? <><label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" disabled={review.invoice.invoiceLetter === "C" || review.invoice.invoiceLetter === "E"} checked={review.invoice.pricesIncludeTax} onChange={e => invoiceChange({ pricesIncludeTax: e.target.checked })} />Los precios incluyen IVA</label>
        <InvoiceLinesEditor lines={review.invoice.lines} onChange={editLines}
          requireWbs={Boolean(item.projectId)} wbsOptions={wbsOptions} pricesIncludeTax={review.invoice.pricesIncludeTax}
          iibbPerceptionRate={review.invoice.iibbPerceptionRate} onIibbPerceptionRateChange={iibbPerceptionRate => invoiceChange({ iibbPerceptionRate })} amountsPending={amountsPending} documentReview /></> : null}
        {item.projectId && intakeHasOrderAllocations(review) && orderAmounts ? <DocumentIntakeOrderLinks key={review.invoice.supplierContactId}
          projectId={item.projectId} review={review} orders={eligibleOrders} codes={codes} amounts={orderAmounts} onChange={change} /> : null}
        <section className="space-y-3 rounded-lg border p-4" aria-label="Referencia del proveedor">
          <h2 className="font-semibold">Referencia del comprobante del proveedor</h2>
          <p className="text-xs text-muted-foreground">Es opcional y distinta del número interno de Bloqer. Revisala contra el original; no es una validación fiscal oficial.</p>
          <SupplierFiscalReferenceFields value={review.fiscalReference} onChange={fiscalReference => change({ ...review, fiscalReference })} />
          <Button type="button" variant="outline" onClick={() => void run(async () => { setMatches(unwrapIntakeResult(await intakeMatchesAction(item.id, review, scope))); })}>Comprobar coincidencias</Button>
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
    {matches && <DocumentIntakeMatches result={matches} hrefFor={intakeInvoiceHref} />}
    {item.canEdit ? <Button variant="outline" disabled={busy || uncertain} onClick={() => void run(async () => {
      setItem(await mutation(discardIntakeAction({ id: item.id, expectedVersion: item.reviewVersion }, !item.discardedAt, scope)));
      setConfirmedReview(false);
      setMatches(null);
    })}>{item.discardedAt ? "Reabrir ingreso" : "Descartar ingreso"}</Button> : null}
  </div>;
}
