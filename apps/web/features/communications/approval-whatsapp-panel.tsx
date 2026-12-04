"use client";

import { useRef, useState } from "react";
import type { getApprovalWhatsApp, getApprovalWhatsAppReview, inspectApprovalWhatsAppTemplate } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { discardApprovalWhatsAppAction, inspectApprovalWhatsAppAction, loadApprovalWhatsAppAction, prepareApprovalWhatsAppAction, reviewApprovalWhatsAppAction, sendApprovalWhatsAppAction } from "@/app/(app)/proyectos/[id]/ordenes-compra/[poId]/whatsapp/aprobacion/actions";
import { WhatsAppAttemptStatus } from "./whatsapp-attempt-status";

type State = Awaited<ReturnType<typeof getApprovalWhatsApp>>;
type Review = Awaited<ReturnType<typeof getApprovalWhatsAppReview>>;
type Template = Awaited<ReturnType<typeof inspectApprovalWhatsAppTemplate>>;

export function ApprovalWhatsAppPanel({ projectId, purchaseOrderId, initial, initialReview }: { projectId: string; purchaseOrderId: string; initial: State; initialReview: Review | null }) {
  const [state, setState] = useState(initial), [review, setReview] = useState(initialReview);
  const [recipientId, setRecipientId] = useState(""), [name, setName] = useState(""), [language, setLanguage] = useState("es_AR");
  const [template, setTemplate] = useState<Template | null>(null), [values, setValues] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const pending = useRef(false), requestKey = useRef<string | null>(null);
  const recipient = state.recipients.find(row => row.recipientId === recipientId);
  function resetTemplate() { setTemplate(null); requestKey.current = null; setConfirmed(false); }
  async function run(work: () => Promise<void>) {
    if (pending.current) return; pending.current = true; setBusy(true); setError(null);
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo completar. Actualizá el seguimiento antes de volver a confirmar."); }
    finally { pending.current = false; setBusy(false); }
  }
  async function reload(page = state.page, recipientPage = state.recipientPage) {
    const result = await loadApprovalWhatsAppAction(projectId, purchaseOrderId, page, recipientPage);
    if (!result.ok) throw new Error(result.error); setState(result.data);
  }
  function showReview(next: Review | null) {
    setReview(next); setConfirmed(false);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("delivery", next.id); else url.searchParams.delete("delivery");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }
  async function openReview(id: string) {
    const result = await reviewApprovalWhatsAppAction(projectId, purchaseOrderId, id);
    if (!result.ok) throw new Error(result.error); showReview(result.data);
  }
  const latest = review?.attempts[0];
  const editable = review && !review.cancelled && latest && ["PREPARED", "REJECTED"].includes(latest.status) && !latest.busy;
  return <div className="mt-6 space-y-6" data-testid="approval-whatsapp-panel" aria-busy={busy}>
    <p className="text-sm text-muted-foreground">Este aviso se envía únicamente al confirmar. El enlace exige iniciar sesión; recibirlo o leerlo no aprueba la compra.</p>
    {state.unavailable && <div role="status" className="rounded-lg border bg-muted/30 p-4 text-sm"><p>{state.unavailable}</p><a className="mt-2 inline-block underline" href={`/configuracion/whatsapp?empresa=${state.companyId}`}>Configuración de WhatsApp</a></div>}
    {error && <p role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive">{error}</p>}
    {busy && <p role="status" className="text-sm">Procesando…</p>}
    {review ? <section aria-label="Revisión del aviso" className="space-y-4 rounded-lg border p-4">
      <h2 className="text-lg font-semibold">Revisar aviso de aprobación</h2>
      <p className="break-all text-sm">Destinatario: <strong>+{review.phoneNumber}</strong></p>
      <p className="break-all text-sm text-muted-foreground">Plantilla: {review.templateName} · {review.language}</p>
      <div className="whitespace-pre-wrap break-words rounded-md bg-muted/30 p-3 text-sm">{review.body ?? "La vista previa no está disponible para este aviso anterior."}{review.footer && <p className="mt-3 text-muted-foreground">{review.footer}</p>}</div>
      {review.actionUrl && <div className="space-y-1 text-sm"><p>Botón: {review.buttonText}</p><a className="block break-all underline" href={review.actionUrl} target="_blank" rel="noopener noreferrer">{review.actionUrl}</a><p className="text-muted-foreground">Abre la OC en Bloqer con los permisos del usuario que inicie sesión.</p></div>}
      {review.cancelled && <p role="status">Aviso cancelado. No se enviará.</p>}
      {review.attempts.map(a => <WhatsAppAttemptStatus key={a.id} attempt={a} />)}
      {latest && ["UNKNOWN", "DISPATCHING"].includes(latest.status) && <p role="status" className="text-sm">El aviso puede haber sido aceptado. Actualizá el seguimiento; no se permite reenviarlo sin un rechazo confirmado.</p>}
      {editable && review.body && !state.unavailable && <div className="space-y-3 border-t pt-4">
        <label className="flex min-h-11 items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} />Revisé el destinatario, el mensaje y el enlace y confirmo este aviso.</label>
        <Button type="button" className="min-h-11" disabled={busy || !confirmed} onClick={() => void run(async () => {
          setConfirmed(false);
          const result = await sendApprovalWhatsAppAction(projectId, purchaseOrderId, review.id, latest.id, true);
          if (!result.ok) throw new Error(result.error); showReview(result.data); await reload(1);
        })}>{latest.status === "REJECTED" ? "Confirmar reintento del aviso" : "Confirmar aviso por WhatsApp"}</Button>
      </div>}
      <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => { await openReview(review.id); await reload(); })}>Actualizar seguimiento</Button>
        {editable && <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => {
          const result = await discardApprovalWhatsAppAction(projectId, purchaseOrderId, review.id, latest.id);
          if (!result.ok) throw new Error(result.error); showReview(result.data); await reload();
        })}>Descartar aviso sin enviar</Button>}
        <Button type="button" variant="ghost" disabled={busy} onClick={() => { showReview(null); resetTemplate(); }}>Volver al historial</Button>
      </div>
    </section> : !state.unavailable && <section aria-label="Preparar aviso" className="space-y-4 rounded-lg border p-4">
      <h2 className="text-lg font-semibold">Preparar aviso de aprobación</h2>
      <p className="text-sm text-muted-foreground">Se muestran destinatarios de la notificación vigente que pueden aprobar y tienen consentimiento de WhatsApp. Si ya existe un aviso, se abre el mismo para evitar duplicados.</p>
      <div className="space-y-2"><Label htmlFor="wa-approver">Aprobador</Label><select id="wa-approver" className="min-h-11 w-full min-w-0 rounded-md border bg-background px-3 text-sm" value={recipientId} disabled={busy} onChange={e => { setRecipientId(e.target.value); resetTemplate(); }}>
        <option value="">Elegí un aprobador</option>{state.recipients.map(row => <option key={row.recipientId} value={row.recipientId}>{row.name} · +{row.phoneNumber}</option>)}
      </select></div>
      {!state.recipients.length && <p role="status" className="text-sm">No hay aprobadores con consentimiento y acceso vigente en esta página. Revisá las otras páginas o la configuración de WhatsApp.</p>}
      <nav aria-label="Páginas de aprobadores" className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={busy || state.recipientPage <= 1} onClick={() => void run(async () => { setRecipientId(""); resetTemplate(); await reload(state.page, state.recipientPage - 1); })}>Aprobadores anteriores</Button>
        <span className="text-sm">Página {state.recipientPage}</span><Button type="button" variant="outline" disabled={busy || !state.recipientHasMore} onClick={() => void run(async () => { setRecipientId(""); resetTemplate(); await reload(state.page, state.recipientPage + 1); })}>Más aprobadores</Button>
      </nav>
      <details className="rounded-md border p-3 text-sm"><summary className="cursor-pointer font-medium">Plantilla requerida en Meta</summary><p className="mt-2">Cuerpo con variables numeradas, pie opcional y un botón URL. Sin encabezado ni otros botones.</p><p className="mt-2 break-all">URL del botón: {state.templateUrl}</p></details>
      <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="wa-approval-template">Nombre de plantilla</Label><Input id="wa-approval-template" value={name} maxLength={512} disabled={busy} onChange={e => { setName(e.target.value); resetTemplate(); }} /></div>
        <div className="space-y-2"><Label htmlFor="wa-approval-language">Idioma de plantilla</Label><Input id="wa-approval-language" value={language} maxLength={6} disabled={busy} onChange={e => { setLanguage(e.target.value); resetTemplate(); }} /></div></div>
      <Button type="button" variant="outline" disabled={busy || !recipient || !name || !language} onClick={() => void run(async () => {
        if (!recipient) return;
        const result = await inspectApprovalWhatsAppAction(projectId, purchaseOrderId, { recipientId: recipient.recipientId, notificationId: recipient.notificationId, name: name.trim(), language: language.trim() });
        if (!result.ok) throw new Error(result.error); setTemplate(result.data); setValues(Array(result.data.template.parameterCount).fill("")); requestKey.current = null;
      })}>Consultar plantilla aprobada</Button>
      {template && <div className="space-y-3"><p className="whitespace-pre-wrap break-words rounded-md bg-muted/30 p-3 text-sm">{template.template.body}</p>
        {values.map((value, index) => <div key={index} className="space-y-2"><Label htmlFor={`wa-approval-var-${index}`}>Variable {index + 1}</Label><Input id={`wa-approval-var-${index}`} value={value} maxLength={4096} disabled={busy} onChange={e => { setValues(old => old.map((v, i) => i === index ? e.target.value : v)); requestKey.current = null; }} /></div>)}
        <Button type="button" disabled={busy || !recipient || values.some(v => !v.trim())} onClick={() => void run(async () => {
          if (!recipient) return; requestKey.current ??= crypto.randomUUID();
          const result = await prepareApprovalWhatsAppAction(projectId, purchaseOrderId, { requestKey: requestKey.current, recipientId: recipient.recipientId, notificationId: recipient.notificationId,
            name: template.template.name, language: template.template.language, templateHash: template.templateHash, bodyParameters: values });
          if (!result.ok) throw new Error(result.error); showReview(result.data); await reload(1);
        })}>Preparar aviso y revisar</Button><p className="text-xs text-muted-foreground">Todavía no se envía. La siguiente pantalla muestra el mensaje y enlace exactos.</p>
      </div>}
    </section>}
    <section aria-label="Historial de avisos" className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Historial de avisos de aprobación</h2><Button type="button" variant="outline" disabled={busy} onClick={() => void run(() => reload())}>Actualizar historial</Button></div>
      {!state.history.length && <p className="text-sm text-muted-foreground">Todavía no hay avisos de aprobación por WhatsApp.</p>}
      {state.history.map(row => <article key={row.id} className="space-y-2 rounded-lg border p-4 text-sm"><p className="break-words">{row.recipientName} · +{row.phoneNumber}</p><p>{new Date(row.createdAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}</p><p className="break-all">{row.templateName}</p>
        {row.cancelled ? <p>Cancelado</p> : row.attempts[0] && <WhatsAppAttemptStatus attempt={row.attempts[0]} />}
        <Button type="button" variant="outline" disabled={busy} onClick={() => void run(() => openReview(row.id))}>Revisar aviso</Button>
      </article>)}
      <nav aria-label="Páginas del historial de avisos" className="flex flex-wrap items-center gap-3"><Button type="button" variant="outline" disabled={busy || state.page <= 1} onClick={() => void run(() => reload(state.page - 1))}>Anteriores</Button><span className="text-sm">Página {state.page}</span><Button type="button" variant="outline" disabled={busy || !state.hasMore} onClick={() => void run(() => reload(state.page + 1))}>Más avisos</Button></nav>
    </section>
  </div>;
}
