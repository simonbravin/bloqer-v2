"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, ChevronDown } from "lucide-react";
import type { InvoiceChatDestination, InvoiceChatReading, InvoiceReadPreview } from "@bloqer/services";
import type { DocumentIntakeFiscalReview } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { reportInvalidDecimalInputs } from "@/components/ui/decimal-input";
import { Input } from "@/components/ui/input";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { DocumentIntakeMatches } from "@/features/ap/components/document-intake-matches";
import { InvoiceLinesEditor, type InvoiceWbsOption } from "@/features/ap/components/invoice-lines-editor";
import { InvoiceSupplierChoice } from "@/features/ap/components/invoice-supplier-choice";
import { SupplierFiscalReferenceFields } from "@/features/ap/components/supplier-fiscal-reference-fields";
import type { SupplierOption } from "@/features/ap/components/supplier-invoice-form";
import { intakeInvoiceHref, intakeSourceFromFile, putIntakeOriginal } from "@/features/ap/lib/document-intake-client";
import { invoiceIntakePrefill } from "@/features/ap/lib/supplier-invoice-document-prefill";
import { getSupplierInvoiceDocumentReview } from "@/features/ap/lib/supplier-invoice-document-review";
import { invoiceOffline } from "@/features/ap/lib/use-invoice-connection";
import { InvoiceLetterSelect } from "@/features/finance/components/invoice-letter-fields";
import { formatMoneyAmount } from "@/lib/format-money";
import { startReservedUpload } from "../lib/invoice-chat-delivery";
import { confirmInvoiceAction, recoverInvoiceChatAction, reviewInvoiceAction, startInvoiceUploadAction } from "../invoice-actions";

type Props = {
  destination: InvoiceChatDestination; suppliers: SupplierOption[]; wbsOptions: InvoiceWbsOption[];
  preview: InvoiceReadPreview; reading: InvoiceChatReading | null; file: File; url: string; disabled: boolean;
  resume?: { id: string; version: number; review: DocumentIntakeFiscalReview | null };
  reserve: () => Promise<undefined | (() => Promise<void>)>;
  onReadAgain: () => void;
  onNavigate: () => void; onDeny: () => void; onBusy: (busy: boolean) => void; onSaved: () => void; onDone: () => void;
};
type ReviewResult = NonNullable<Awaited<ReturnType<typeof reviewInvoiceAction>>["data"]>;
type Confirmation = Extract<ReviewResult, { totals: unknown }>;

function amount(raw: string) {
  return formatMoneyAmount(raw, "ARS");
}

export function InvoiceChatReview(props: Props) {
  const [initial] = useState(() => props.resume?.review ?? invoiceIntakePrefill(props.preview, props.suppliers));
  if (!initial) return <p role="alert">Esta lectura requiere revisión manual. Volvé a Facturas de proveedor.</p>;
  return <Editor {...props} initial={initial} />;
}

function Editor({ destination, suppliers, wbsOptions, file, url, initial, preview, reading, disabled,
  onDeny, onNavigate, onBusy, onSaved, onDone, resume, reserve, onReadAgain }: Props & { initial: DocumentIntakeFiscalReview }) {
  const router = useRouter();
  const { scope } = destination;
  const [review, setReview] = useState(initial);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [buyerReviewed, setBuyerReviewed] = useState(false);
  const [version, setVersion] = useState(resume?.version ?? 0);
  const [id, setId] = useState(resume?.id);
  const [finalWarnings, setFinalWarnings] = useState<Confirmation["warnings"] | null>(null);
  const [retrySave, setRetrySave] = useState<boolean | null>(null);
  const [invoiceId, setInvoiceId] = useState<string>();
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const live = useRef(true);
  const focus = useRef<HTMLHeadingElement>(null);
  const { invoice } = review;
  const direct = review.documentKind === "INVOICE" && review.currency === "ARS";
  const complete = getSupplierInvoiceDocumentReview({ ...invoice, supplierContactId: invoice.supplierContactId ?? "",
    requireLetter: true, requireWbs: Boolean(scope.projectId) });
  const locked = Boolean(progress) || disabled || retrySave !== null;
  const handoff = Boolean(scope.activeCompanyId);
  const fullHref = id && handoff ? "/ingreso-documental/" + id : null;
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { focus.current?.focus(); }, [confirmation, invoiceId]);

  function edit(patch: Partial<typeof invoice>) {
    setReview({ ...review, invoice: { ...invoice, ...patch },
      fiscalReference: "invoiceLetter" in patch || "supplierContactId" in patch
        ? { ...review.fiscalReference, confirmed: false } : review.fiscalReference });
    setConfirmation(undefined);
    setError("");
  }

  function checked<T>(result: { data?: T; error?: string; denied?: boolean }) {
    if (result.denied) onDeny();
    if (!result.data) throw new Error(result.error ?? "No se pudo comprobar el resultado.");
    return result.data;
  }

  async function run(work: () => Promise<void>) {
    if (busy.current || disabled || invoiceOffline() || !reading) return;
    busy.current = true;
    onBusy(true); setError("");
    try { await work(); }
    catch (err) {
      if (live.current) setError(err instanceof Error && !(err instanceof TypeError) ? err.message :
        "Se interrumpió la conexión. Reintentá sobre este mismo ingreso.");
    } finally {
      busy.current = false;
      if (live.current) { onBusy(false); setProgress(""); }
    }
  }

  async function save(fullReview: boolean) {
    if (!reading || (reading.buyer === "review" && !buyerReviewed) || (!fullReview && (!direct || complete.pending.length)) || !reportInvalidDecimalInputs(form.current)) return;
    setProgress("Preparando el original…");
    const source = await intakeSourceFromFile(file);
    if (!live.current) return;
    const started = await startReservedUpload(reserve, () => startInvoiceUploadAction(scope, reading, source, buyerReviewed), () => live.current);
    if (!started || !live.current) return;
    const start = checked(started);
    setId(start.id);
    if (start.upload) await putIntakeOriginal(start.upload, file, pct => setProgress("Subiendo original · " + pct + "%"));
    if (!live.current) return;
    setProgress("Verificando el comprobante…");
    // Until we know if this revision committed, retry the exact payload and version.
    setRetrySave(fullReview);
    const response = await reviewInvoiceAction(scope, reading, { id: start.id, expectedVersion: version, review, fullReview, buyerReviewed });
    if (!live.current) return;
    if (!response.uncertain) setRetrySave(null);
    const result = checked(response);
    if (!live.current) return;
    onSaved();
    setVersion(result.version);
    if (result.confirmation) setConfirmation(result);
    else { onNavigate(); router.push("/ingreso-documental/" + result.id); }
  }

  async function confirm() {
    if (!reading || !confirmation || !confirmation.confirmation) return;
    setProgress("Comprobando el borrador…");
    setUncertain(true);
    const result = await confirmInvoiceAction(scope, reading, confirmation.confirmation);
    if (!live.current) return;
    if (result.denied) onDeny();
    if (result.data) {
      setFinalWarnings(result.data.warnings);
      setInvoiceId(result.data.invoiceId);
      setUncertain(false);
      onDone();
      router.refresh();
    } else {
      if (!result.uncertain) setUncertain(false);
      setError(result.error);
    }
  }

  async function recover() {
    if (!reading) return;
    setProgress("Buscando el resultado…");
    const result = await recoverInvoiceChatAction(scope, { key: reading.key });
    if (!live.current) return;
    if (result.denied) { onDeny(); return; }
    if (result.data?.invoiceId) {
      setInvoiceId(result.data.invoiceId);
      setUncertain(false);
      onDone();
      router.refresh();
      return;
    }
    if (result.data) setId(result.data.id);
    setError(result.error ?? "No se encontró una factura creada para este ingreso. Continuá en la misma revisión.");
  }

  const feedback = <>
    {retrySave !== null && !progress && <div className="space-y-2 rounded-lg border p-3">
      <p>Falta comprobar si se guardó la revisión. Reintentá sin modificar los datos.</p>
      <Button disabled={disabled} variant="outline" onClick={() => void run(() => save(retrySave))}>Reintentar la misma revisión</Button>
    </div>}
    {progress && <p role="status" className="text-sm text-muted-foreground">{progress}</p>}
    {error && <div role="alert" className="space-y-2 rounded-lg border border-destructive/40 p-3">
      <p>{error}</p>
      {reading && <Button type="button" variant="outline" disabled={disabled || !!progress} onClick={() => void run(recover)}>Comprobar si ya se creó</Button>}
      {reading && !progress && !uncertain && retrySave === null && <Button type="button" variant="outline" disabled={disabled}
        onClick={() => { if (window.confirm("Se perderán los cambios que no hayas guardado. ¿Volver a la lectura del original?")) onReadAgain(); }}>
        Volver al original
      </Button>}
      {fullHref && <Link href={fullHref} onClick={onNavigate} className="text-primary underline">Recuperar este ingreso</Link>}
    </div>}
  </>;

  if (invoiceId) return <div className="space-y-4 rounded-xl border bg-muted/20 p-5">
    <h3 ref={focus} tabIndex={-1} className="flex items-center gap-2 text-base font-semibold"><CheckCircle2 className="size-5 text-emerald-600" />Borrador disponible</h3>
    <p>El comprobante quedó vinculado al original. Esta carga no emitió la factura ni registró pagos.</p>
    {finalWarnings ? <DocumentIntakeMatches result={finalWarnings} hrefFor={intakeInvoiceHref} onNavigate={onNavigate} />
      : <p className="text-xs text-muted-foreground">Al recuperar el comprobante no se volvieron a comprobar las coincidencias.</p>}
    <Button asChild><Link href={intakeInvoiceHref(invoiceId, scope.projectId)} onClick={onNavigate}>Abrir borrador</Link></Button>
  </div>;
  if (confirmation) {
    const { totals, warnings } = confirmation;
    return <div className="space-y-4">
      <div className="space-y-3 rounded-xl border bg-muted/20 p-4">
        <h3 tabIndex={-1} ref={focus} className="font-semibold">Revisá antes de confirmar</h3>
        <p className="text-base font-medium [overflow-wrap:anywhere]">{confirmation.supplierName}</p>
        <p className="break-words">Factura {invoice.invoiceLetter} · {review.fiscalReference.text || "Sin referencia"} · Sin OC</p>
        <p className="text-xs text-muted-foreground">Emisión {invoice.issueDate.split("-").reverse().join("/")} · Vencimiento {invoice.dueDate.split("-").reverse().join("/")}</p>
        <dl className="grid grid-cols-2 gap-2 border-t pt-3 tabular-nums">
          <dt>Neto</dt><dd className="text-right">{amount(totals.subtotal)}</dd>
          <dt>IVA</dt><dd className="text-right">{amount(totals.tax)}</dd>
          <dt>IIBB</dt><dd className="text-right">{amount(totals.iibb)}</dd>
          <dt className="font-semibold">Total ARS</dt><dd className="text-right font-semibold">{amount(totals.total)}</dd>
        </dl>
        {preview.total != null && <p className="text-xs">Total leído en el original · {amount(preview.total)}</p>}
        {url && <a className="inline-block text-primary underline" href={url} target="_blank" rel="noopener noreferrer">Volver a ver el original</a>}
      </div>
      <DocumentIntakeMatches result={warnings} hrefFor={intakeInvoiceHref} onNavigate={onNavigate} />
      <p>El original y la revisión ya están guardados. Falta crear el borrador.</p>
      {!handoff && <p>Si cerrás el chat, volvé a elegir el mismo archivo en esta obra para retomar la revisión.</p>}
      {feedback}
      <Button className="min-h-11 w-full" disabled={locked} onClick={() => void run(confirm)}>
        {uncertain && !progress ? "Reintentar la misma confirmación" : "Confirmar y crear borrador"}</Button>
      <div className="flex flex-wrap gap-3">
        <Button variant="outline" disabled={locked || uncertain} onClick={() => { setConfirmation(undefined); setError(""); }}>Corregir datos</Button>
        {fullHref && <Link className="inline-flex min-h-11 items-center text-primary underline" href={fullHref} onClick={onNavigate}>Ver revisión completa</Link>}
      </div>
    </div>;
  }

  return <div ref={form} className="min-w-0 space-y-4">
    {resume && <p role="status" className="text-sm">Retomaste el mismo ingreso. Revisá los datos antes de seguir.</p>}
    {!reading && <p className="rounded-lg border bg-muted/30 p-3">Ejemplo local · Podés editarlo para probar la carga. No se guarda.</p>}
    <section className="space-y-2 rounded-xl border bg-muted/25 p-4">
      <p className="text-xs text-muted-foreground">{direct ? "Factura en pesos · Sin OC" : "Requiere revisión completa"}</p>
      <h3 className="font-semibold [overflow-wrap:anywhere]" ref={focus} tabIndex={-1}>{preview.supplierName || "Proveedor por identificar"}</h3>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="break-all">{preview.invoiceLetter} {preview.fiscalReference || "Sin referencia"}</span>
        <span className="text-lg font-semibold tabular-nums">{preview.total && preview.currency ? formatMoneyAmount(preview.total, preview.currency) : "Total por revisar"}</span>
      </div>
      {reading?.buyer === "match" && <p className="text-xs">El CUIT del comprador coincide con la empresa.</p>}
      {reading?.buyer === "review" && <div className="rounded-md border bg-background px-3 pt-3">
        <p className="text-xs">No se pudo verificar el CUIT del comprador.</p>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={buyerReviewed} disabled={Boolean(progress) || retrySave !== null} onChange={e => setBuyerReviewed(e.target.checked)} />
          Verifiqué que la factura corresponde a {destination.companyName}
        </label>
      </div>}
      {!!preview.warnings.length && <ul className="list-disc space-y-1 pl-5 text-xs">
        {preview.warnings.map(warning => <li key={warning}>{warning}</li>)}
      </ul>}
      {!!preview.reviewReasons.length && <details>
        <summary className="cursor-pointer py-2 font-medium">Observaciones de la lectura ({preview.reviewReasons.length})</summary>
        <ul className="list-disc space-y-1 pl-5 text-xs">{preview.reviewReasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
      </details>}
      {stagedOriginal(id, url)}
    </section>
    <fieldset disabled={Boolean(progress) || retrySave !== null} className="min-w-0 space-y-4">
      <div className="space-y-2">
        <label htmlFor="chat-supplier" className="font-medium">Proveedor</label>
        <SearchableCombobox id="chat-supplier" placeholder="Elegir del Directorio" value={invoice.supplierContactId ?? ""}
          options={suppliers.map(s => ({ value: s.id, label: s.label, searchValue: s.searchValue }))}
          onValueChange={supplierContactId => edit({ supplierContactId })} />
        <InvoiceSupplierChoice preview={preview} suppliers={suppliers} selected={invoice.supplierContactId ?? ""}
          onSelect={supplierContactId => edit({ supplierContactId })} />
      </div>
      {direct && <>
        <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="col-span-2 min-w-0 sm:col-span-1"><InvoiceLetterSelect id="chat-letter" value={invoice.invoiceLetter}
            onValueChange={invoiceLetter => edit({ invoiceLetter, ...(invoiceLetter === "C" || invoiceLetter === "E" ?
              { pricesIncludeTax: false, lines: invoice.lines.map(line => ({ ...line, taxRate: "0" })) } : {}) })} /></div>
          <label className="min-w-0 space-y-2 font-medium">Emisión<Input type="date" value={invoice.issueDate}
            onChange={e => edit({ issueDate: e.target.value })} /></label>
          <label className="min-w-0 space-y-2 font-medium">Vencimiento<Input type="date" value={invoice.dueDate}
            onChange={e => edit({ dueDate: e.target.value })} /></label>
        </div>
        <details className="rounded-lg border px-3">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-medium"><ChevronDown aria-hidden className="size-4" />Referencia fiscal {review.fiscalReference.confirmed ? "· Confirmada" : "· Opcional"}</summary>
          <SupplierFiscalReferenceFields value={review.fiscalReference} onChange={fiscalReference => setReview({ ...review, fiscalReference })} />
        </details>
        <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={invoice.pricesIncludeTax}
          disabled={invoice.invoiceLetter === "C" || invoice.invoiceLetter === "E"}
          onChange={e => edit({ pricesIncludeTax: e.target.checked })} />Los precios incluyen IVA</label>
        <InvoiceLinesEditor lines={invoice.lines} requireWbs={Boolean(scope.projectId)} wbsOptions={wbsOptions} compact documentReview
          amountsPending={complete.amountsPending} pricesIncludeTax={invoice.pricesIncludeTax} iibbPerceptionRate={invoice.iibbPerceptionRate}
          onIibbPerceptionRateChange={value => edit({ iibbPerceptionRate: value })}
          onChange={lines => edit({ lines: lines.map(({ description, quantity, unitPrice, taxRate, discountPct, wbsNodeId, costType }) =>
            ({ description, quantity, unitPrice, taxRate, discountPct, wbsNodeId, costType })) })} />
        {!!complete.pending.length && <ul className="list-disc space-y-1 pl-5 text-xs">{complete.pending.map(({ label }) => <li key={label}>{label}</li>)}</ul>}
      </>}
    </fieldset>
    {feedback}
    {reading && <p className="text-xs leading-5 text-muted-foreground">Al continuar, guardás el original y esta revisión en Ingreso documental. Podrán verlos quienes tengan acceso a este destino. Todavía no se crea una factura.</p>}
    {direct && <Button type="button" className="min-h-11 w-full" disabled={locked || !reading || (reading.buyer === "review" && !buyerReviewed) || !!complete.pending.length}
      onClick={() => void run(() => save(false))}>Guardar revisión y continuar <ArrowRight className="size-4" /></Button>}
    {handoff && reading && <Button type="button" className="min-h-11 w-full whitespace-normal" variant="outline" disabled={locked || (reading.buyer === "review" && !buyerReviewed)}
      onClick={() => void run(() => save(true))}>{direct && scope.projectId ? "Continuar con una o varias OC" : "Continuar en revisión completa"}</Button>}
    {!direct && !handoff && <p>Para continuar con este comprobante, abrí Ingreso documental desde la empresa correspondiente.</p>}
  </div>;
}

function stagedOriginal(id: string | undefined, url: string) {
  return id && url ? <a className="inline-block text-primary underline" href={url} target="_blank" rel="noopener noreferrer">Ver original</a> : null;
}
