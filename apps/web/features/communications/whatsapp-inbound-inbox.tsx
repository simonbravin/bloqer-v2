import type { listWhatsAppInboundMessages, listWhatsAppInboundLinkCandidates } from "@bloqer/services";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { WhatsAppForm, WhatsAppSubmit } from "./whatsapp-submit";
import {
  whatsappInboundHref,
  whatsappInboundReviewFilter,
  whatsappInboundReviewLabels,
  type WhatsAppInboundQuery,
} from "./whatsapp-inbound-query";

type Inbox = Awaited<ReturnType<typeof listWhatsAppInboundMessages>>;
type Candidates = Awaited<ReturnType<typeof listWhatsAppInboundLinkCandidates>>;

function dateLabel(value: string): string {
  return new Date(value).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" });
}

function orderLabel(number: number | null): string {
  return number === null ? "Envío de WhatsApp" : `OC-${String(number).padStart(3, "0")}`;
}

/** Server-rendered: provider text is always a React text node, never HTML or an
 * automatic link. No data from the inbox is sent to an AI or a media downloader. */
export function WhatsAppInboundInbox({ data, path, query, companyId, companyName, allowManagement, candidates, action }: {
  data: Inbox;
  path: string;
  query: WhatsAppInboundQuery;
  companyId?: string;
  companyName?: string;
  allowManagement: boolean;
  candidates: Candidates | null;
  action: (form: FormData) => Promise<string>;
}) {
  const reviewFilter = whatsappInboundReviewFilter(query.revision);
  const canManage = allowManagement && data.canManage;
  const href = (changes: Record<string, string | undefined> = {}) => whatsappInboundHref(path, {
    empresa: companyId, page: String(data.page), revision: reviewFilter,
    reconcileAfter: query.reconcileAfter, ...changes,
  });
  const formScope = <>
    {companyId && <input type="hidden" name="empresa" value={companyId} />}
    <input type="hidden" name="page" value={data.page} />
    <input type="hidden" name="revision" value={reviewFilter ?? ""} />
    <input type="hidden" name="reconcileAfter" value={query.reconcileAfter ?? ""} />
  </>;
  return <div className="space-y-5" data-testid="whatsapp-inbound-inbox">
    {companyName && <p className="text-sm text-muted-foreground">Empresa: {companyName}</p>}
    {query.notice && <p role="status" className="text-sm text-green-700 dark:text-green-400">{query.notice}</p>}
    {query.actionError && <p role="alert" className="text-sm text-destructive">{query.actionError}</p>}
    <div className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground space-y-1">
      <p>Las respuestas se conservan para revisión interna. Marcar una respuesta como revisada o descartada no confirma ni modifica la OC.</p>
      <p>La baja por “BAJA” o “STOP” se registra al recibir el mensaje. Revisar o descartar una respuesta no revierte esa baja.</p>
    </div>
    <div className="flex flex-wrap items-end justify-between gap-4">
      <form method="get" action={path} className="flex flex-wrap items-end gap-3">
        {companyId && <input type="hidden" name="empresa" value={companyId} />}
        <div className="space-y-1">
          <Label htmlFor="whatsapp-inbound-review">Revisión</Label>
          <select id="whatsapp-inbound-review" name="revision" defaultValue={reviewFilter ?? ""} className="flex h-10 rounded-md border bg-background px-3 text-sm">
            <option value="">Todas</option>
            <option value="PENDING_REVIEW">Por revisar</option>
            <option value="REVIEWED">Revisadas</option>
            <option value="DISMISSED">Descartadas</option>
          </select>
        </div>
        <Button type="submit" variant="outline">Aplicar filtro</Button>
      </form>
      {canManage && <WhatsAppForm action={action}>
        {formScope}<input type="hidden" name="action" value="reconcile" />
        <WhatsAppSubmit>{query.reconcileAfter ? "Continuar asociación" : "Asociar respuestas pendientes"}</WhatsAppSubmit>
      </WhatsAppForm>}
    </div>
    {canManage && <p className="text-xs text-muted-foreground">
      La asociación revisa hasta 100 respuestas por lote usando el envío citado y el remitente comprobado. No reenvía mensajes ni vuelve a aplicar bajas.
      {query.reconcileAfter && <> <a className="underline" href={href({ reconcileAfter: undefined })}>Reiniciar asociación</a>.</>}
    </p>}
    <p className="text-sm text-muted-foreground">{data.total} respuestas{reviewFilter ? ` · ${whatsappInboundReviewLabels[reviewFilter]}` : ""}</p>
    {data.items.length === 0 ? <div className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
      {reviewFilter ? "No hay respuestas con este estado de revisión." : "Todavía no hay respuestas recibidas."}
      <p className="mt-2">Esta bandeja está preparada para cuando se conecte el número de WhatsApp. El historial se conserva si el canal se desconecta.</p>
    </div> : <ul className="space-y-4" aria-label="Respuestas recibidas">
      {data.items.map(item => {
        const selected = canManage && query.linkFor === item.id;
        return <li key={item.id} className="min-w-0 rounded-lg border bg-card p-4 space-y-4" data-message-id={item.id}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <p className="font-medium break-all">{item.senderPhoneNumber ? `+${item.senderPhoneNumber}` : "Remitente sin teléfono compartido"}</p>
              {!item.senderPhoneNumber && item.senderBusinessScopedUserId && <p className="text-xs text-muted-foreground break-all">Identificador del remitente: {item.senderBusinessScopedUserId}</p>}
              <p className="text-xs text-muted-foreground">Enviada: <time dateTime={item.occurredAt}>{dateLabel(item.occurredAt)}</time></p>
              <p className="text-xs text-muted-foreground">Recibida: <time dateTime={item.receivedAt}>{dateLabel(item.receivedAt)}</time></p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge variant={item.reviewStatus === "PENDING_REVIEW" ? "secondary" : "outline"}>{whatsappInboundReviewLabels[item.reviewStatus]}</Badge>
              {item.optOutAppliedAt && <Badge variant="outline">Baja registrada</Badge>}
            </div>
          </div>
          {item.textBody !== null
            ? <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm" data-testid="inbound-text">{item.textBody}</p>
            : <div className="rounded-md bg-muted/40 p-3 text-sm"><p>Tipo de mensaje: <span className="font-medium">{item.messageType}</span></p><p className="mt-1 text-muted-foreground">Contenido no disponible en Bloqer. Revisalo en WhatsApp.</p></div>}
          <div className="text-sm">
            {item.deliveryId ? <p>Vinculada a {item.projectId && item.purchaseOrderId
              ? <a className="underline" href={`/proyectos/${item.projectId}/ordenes-compra/${item.purchaseOrderId}/whatsapp/respuestas`}>{orderLabel(item.orderNumber)}</a>
              : "un envío de esta empresa"}.</p> : <p className="text-muted-foreground">Sin envío vinculado. Requiere asociación por un administrador.</p>}
            {item.reviewedAt && <p className="mt-1 text-xs text-muted-foreground">Última revisión: <time dateTime={item.reviewedAt}>{dateLabel(item.reviewedAt)}</time></p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {(["REVIEWED", "DISMISSED", "PENDING_REVIEW"] as const).filter(status => status !== item.reviewStatus).map(status => <WhatsAppForm key={status} action={action}>
              {formScope}
              <input type="hidden" name="action" value="review" /><input type="hidden" name="messageId" value={item.id} />
              <input type="hidden" name="expectedUpdatedAt" value={item.updatedAt} /><input type="hidden" name="status" value={status} />
              <WhatsAppSubmit>{status === "REVIEWED" ? "Marcar revisada" : status === "DISMISSED" ? "Descartar" : "Volver a por revisar"}</WhatsAppSubmit>
            </WhatsAppForm>)}
            {canManage && <Button asChild variant="ghost"><a href={href({ linkFor: selected ? undefined : item.id })}>{selected ? "Cerrar selección de envío" : "Elegir envío"}</a></Button>}
          </div>
          {selected && candidates && <section className="rounded-md border bg-muted/20 p-3 space-y-3" aria-label="Vincular respuesta a un envío">
            <p className="text-sm text-muted-foreground">Sólo aparecen envíos anteriores del mismo destinatario y conexión. Cambiar el vínculo vuelve a dejar la respuesta por revisar.</p>
            {candidates.items.length ? <WhatsAppForm action={action} className="space-y-3">
              {formScope}
              <input type="hidden" name="action" value="link" /><input type="hidden" name="messageId" value={item.id} />
              <input type="hidden" name="expectedUpdatedAt" value={item.updatedAt} /><input type="hidden" name="linkFor" value={item.id} />
              <input type="hidden" name="linkPage" value={candidates.page} />
              <div className="space-y-1"><Label htmlFor={`inbound-delivery-${item.id}`}>Envío para vincular</Label>
                <select id={`inbound-delivery-${item.id}`} name="deliveryId" required defaultValue="" className="flex h-10 w-full max-w-full rounded-md border bg-background px-3 text-sm">
                  <option value="">Elegí un envío</option>
                  {candidates.items.map(candidate => <option key={candidate.id} value={candidate.id}>{orderLabel(candidate.orderNumber)} · {dateLabel(candidate.createdAt)}</option>)}
                </select>
              </div>
              <WhatsAppSubmit>Vincular respuesta</WhatsAppSubmit>
            </WhatsAppForm> : <p className="text-sm">No hay envíos anteriores compatibles con este remitente.</p>}
            <nav aria-label="Páginas de envíos para vincular" className="flex flex-wrap items-center gap-4 text-sm">
              {candidates.page > 1 && <a className="underline" href={href({ linkFor: item.id, linkPage: String(candidates.page - 1) })}>Envíos anteriores</a>}
              <span>Página {candidates.page}</span>
              {candidates.hasMore && <a className="underline" href={href({ linkFor: item.id, linkPage: String(candidates.page + 1) })}>Más envíos</a>}
            </nav>
          </section>}
        </li>;
      })}
    </ul>}
    <nav aria-label="Páginas de respuestas de WhatsApp" className="flex flex-wrap items-center gap-4 text-sm">
      {data.page > 1 && <a className="underline" href={href({ page: String(data.page - 1) })}>Respuestas anteriores</a>}
      <span>Página {data.page}</span>
      {data.hasMore && <a className="underline" href={href({ page: String(data.page + 1) })}>Más respuestas</a>}
    </nav>
  </div>;
}
