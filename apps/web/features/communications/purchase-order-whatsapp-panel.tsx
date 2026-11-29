"use client";

import { useRef, useState } from "react";
import type { getPurchaseOrderWhatsApp, getPurchaseOrderWhatsAppReview, inspectPurchaseOrderWhatsAppTemplate } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { inspectOrderWhatsAppAction, loadOrderWhatsAppAction, prepareOrderWhatsAppAction, reviewOrderWhatsAppAction, sendOrderWhatsAppAction } from "@/app/(app)/proyectos/[id]/ordenes-compra/[poId]/whatsapp/actions";

type State = Awaited<ReturnType<typeof getPurchaseOrderWhatsApp>>;
type Review = Awaited<ReturnType<typeof getPurchaseOrderWhatsAppReview>>;
type Template = Awaited<ReturnType<typeof inspectPurchaseOrderWhatsAppTemplate>>;
const labels: Record<string, string> = { PREPARED: "Preparado · sin enviar", DISPATCHING: "En proceso · verificar resultado", ACCEPTED: "Aceptado por Meta", REJECTED: "Rechazado por Meta", UNKNOWN: "Resultado incierto · requiere revisión", sent: "Enviado", delivered: "Entregado", read: "Leído" };
function AttemptStatus({ attempt }: { attempt: Review["attempts"][number] }) {
  return <div className="space-y-1 text-sm"><Badge variant="outline">Intento {attempt.number} · {labels[attempt.status]}</Badge>
    {attempt.progress && <p>{labels[attempt.progress]}</p>}
    {attempt.sentAt && <p>Enviado: {new Date(attempt.sentAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}</p>}
    {attempt.deliveredAt && <p>Entregado: {new Date(attempt.deliveredAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}</p>}
    {attempt.readAt && <p>Leído: {new Date(attempt.readAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}</p>}
    {attempt.failedAt && <p className="text-destructive">Meta informó un fallo. {attempt.requiresReview ? "También hay evidencia de avance; requiere revisión." : "Revisá el resultado con el administrador."}</p>}
    {attempt.errorCode && <p className="break-all text-muted-foreground">Referencia del resultado: {attempt.errorCode}</p>}
  </div>;
}

export function PurchaseOrderWhatsAppPanel({ projectId, purchaseOrderId, initial, initialReview }: { projectId: string; purchaseOrderId: string; initial: State; initialReview: Review | null }) {
  const [state, setState] = useState(initial), [review, setReview] = useState(initialReview);
  const [name, setName] = useState(""), [language, setLanguage] = useState("es_AR"), [template, setTemplate] = useState<Template | null>(null);
  const [values, setValues] = useState<string[]>([]), [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const requestKey = useRef<string | null>(null), pending = useRef(false);
  async function run(work: () => Promise<void>) {
    if (pending.current) return; pending.current = true; setBusy(true); setError(null);
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo completar. Actualizá el seguimiento antes de volver a confirmar."); }
    finally { pending.current = false; setBusy(false); }
  }
  async function reload(page = state.page) {
    const result = await loadOrderWhatsAppAction(projectId, purchaseOrderId, page);
    if (!result.ok) throw new Error(result.error); setState(result.data);
  }
  function showReview(next: Review | null) {
    setReview(next); setConfirmed(false);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("delivery", next.id); else url.searchParams.delete("delivery");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }
  async function openReview(id: string) {
    const result = await reviewOrderWhatsAppAction(projectId, purchaseOrderId, id);
    if (!result.ok) throw new Error(result.error); showReview(result.data);
  }
  const latest = review?.attempts[0];
  const canSend = review && !review.cancelled && review.body !== null && latest && ["PREPARED", "REJECTED"].includes(latest.status) && !latest.busy && !state.unavailable;
  return <div className="mt-6 space-y-6" data-testid="order-whatsapp-panel" aria-busy={busy}>
    <p className="text-sm text-muted-foreground">El envío y la lectura no confirman la OC, la recepción de mercadería ni el pago.</p>
    {state.unavailable && <div role="status" className="rounded-lg border bg-muted/30 p-4 text-sm"><p>{state.unavailable}</p><a className="mt-2 inline-block underline" href={`/configuracion/whatsapp?empresa=${state.companyId}`}>Configuración de WhatsApp</a></div>}
    {error && <p role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive">{error}</p>}
    {busy && <p role="status" className="text-sm">Procesando…</p>}
    {review ? <section aria-label="Revisión de la entrega" className="space-y-4 rounded-lg border p-4">
      <h2 className="text-lg font-semibold">Revisar entrega</h2>
      <p className="break-all text-sm">Destinatario: <strong>+{review.phoneNumber}</strong></p>
      <p className="break-all text-sm text-muted-foreground">Plantilla: {review.templateName} · {review.language}</p>
      <div className="whitespace-pre-wrap break-words rounded-md bg-muted/30 p-3 text-sm">{review.body ?? "La vista previa no está disponible para esta entrega anterior."}{review.footer && <p className="mt-3 text-muted-foreground">{review.footer}</p>}</div>
      {review.documentId && <Button asChild variant="outline" className="min-h-11"><a href={`/api/documents/${review.documentId}/download?disposition=inline`} target="_blank" rel="noopener noreferrer">Ver PDF guardado</a></Button>}
      <p className="break-all text-xs text-muted-foreground">{review.filename}</p>
      {review.cancelled && <p role="status">Entrega cancelada por cambios en la operación o en el acceso.</p>}
      {review.attempts.map(a => <AttemptStatus key={a.id} attempt={a} />)}
      {latest && ["UNKNOWN", "DISPATCHING"].includes(latest.status) && <p role="status" className="text-sm">No vuelvas a enviarlo: Meta podría haberlo aceptado. Actualizá el seguimiento y pedí al administrador que revise los estados pendientes.</p>}
      {canSend && <div className="space-y-3 border-t pt-4">
        <label className="flex min-h-11 items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} />Revisé el destinatario, el mensaje y el PDF y confirmo este envío.</label>
        <Button type="button" className="min-h-11" disabled={busy || !confirmed} onClick={() => void run(async () => {
          setConfirmed(false);
          const result = await sendOrderWhatsAppAction(projectId, purchaseOrderId, review.id, latest.id, true);
          if (!result.ok) throw new Error(result.error); showReview(result.data); await reload(1);
        })}>{latest.status === "REJECTED" ? "Confirmar reintento" : "Confirmar envío por WhatsApp"}</Button>
      </div>}
      <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => { await openReview(review.id); await reload(); })}>Actualizar seguimiento</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => { showReview(null); requestKey.current = null; setTemplate(null); }}>Volver al historial</Button></div>
    </section> : !state.unavailable && <section aria-label="Preparar entrega" className="space-y-4 rounded-lg border p-4">
      <h2 className="text-lg font-semibold">Preparar entrega</h2>
      <p className="text-sm">Proveedor de esta OC · +{state.recipient?.phoneNumber}</p>
      <p className="text-sm text-muted-foreground">Consultá el historial antes de preparar otra entrega. Indicá una plantilla aprobada en Meta con encabezado Documento, variables numeradas y sin botones.</p>
      <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="wa-template">Nombre de plantilla</Label><Input id="wa-template" value={name} maxLength={512} disabled={busy} onChange={e => { setName(e.target.value); setTemplate(null); requestKey.current = null; }} /></div>
        <div className="space-y-2"><Label htmlFor="wa-language">Idioma de plantilla</Label><Input id="wa-language" value={language} maxLength={6} disabled={busy} onChange={e => { setLanguage(e.target.value); setTemplate(null); requestKey.current = null; }} /></div></div>
      <Button type="button" variant="outline" disabled={busy || !name || !language} onClick={() => void run(async () => {
        const result = await inspectOrderWhatsAppAction(projectId, purchaseOrderId, name.trim(), language.trim());
        if (!result.ok) throw new Error(result.error); setTemplate(result.data); setValues(Array(result.data.template.parameterCount).fill("")); requestKey.current = null;
      })}>Consultar plantilla aprobada</Button>
      {template && <div className="space-y-3">
        <p className="whitespace-pre-wrap break-words rounded-md bg-muted/30 p-3 text-sm">{template.template.body}</p>
        {template.template.footer && <p className="text-sm text-muted-foreground">{template.template.footer}</p>}
        {values.map((value, index) => <div key={index} className="space-y-2"><Label htmlFor={`wa-var-${index}`}>Variable {index + 1}</Label><Input id={`wa-var-${index}`} value={value} maxLength={4096} disabled={busy} onChange={e => { setValues(old => old.map((v, i) => i === index ? e.target.value : v)); requestKey.current = null; }} /></div>)}
        <Button type="button" disabled={busy || values.some(v => !v.trim())} onClick={() => void run(async () => {
          if (!state.recipient) return; requestKey.current ??= crypto.randomUUID();
          const result = await prepareOrderWhatsAppAction(projectId, purchaseOrderId, { requestKey: requestKey.current, recipientId: state.recipient.id, name: template.template.name, language: template.template.language, templateHash: template.templateHash, bodyParameters: values });
          if (!result.ok) throw new Error(result.error); showReview(result.data); await reload(1);
        })}>Preparar PDF y revisar</Button>
        <p className="text-xs text-muted-foreground">Se guarda una copia privada. El mensaje se envía recién al confirmarlo en la revisión.</p>
      </div>}
    </section>}
    <section aria-label="Historial de WhatsApp" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Historial de esta OC</h2><Button type="button" variant="outline" disabled={busy} onClick={() => void run(() => reload())}>Actualizar historial</Button></div>
      {!state.history.length && <p className="text-sm text-muted-foreground">Todavía no hay entregas por WhatsApp.</p>}
      {state.history.map(row => <article key={row.id} className="space-y-2 rounded-lg border p-4 text-sm">
        <p>+{row.phoneNumber} · {new Date(row.createdAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}</p><p className="break-all">{row.templateName}</p>
        {row.cancelled ? <p>Cancelada</p> : row.attempts[0] && <AttemptStatus attempt={row.attempts[0]} />}
        <Button type="button" variant="outline" disabled={busy} onClick={() => void run(() => openReview(row.id))}>Revisar entrega</Button>
      </article>)}
      <nav aria-label="Páginas del historial de esta OC" className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={busy || state.page <= 1} onClick={() => void run(() => reload(state.page - 1))}>Anteriores</Button><span className="text-sm">Página {state.page}</span>
        <Button type="button" variant="outline" disabled={busy || !state.hasMore} onClick={() => void run(() => reload(state.page + 1))}>Más entregas</Button>
      </nav>
    </section>
  </div>;
}
