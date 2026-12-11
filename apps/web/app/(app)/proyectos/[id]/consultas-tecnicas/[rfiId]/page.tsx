import Link from "next/link";
import { notFound } from "next/navigation";
import { getProjectRfi } from "@bloqer/services";
import { resolveAuditActionLabel } from "@bloqer/domain";
import { isUuid } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DetailField, DetailFieldGrid } from "@/components/ui/detail-field-grid";
import { changeOrderStatusLabels } from "@/features/change-orders/lib/change-order-view";
import { RfiActions } from "@/features/rfis/components/rfi-actions";
import { RfiAttachments } from "@/features/rfis/components/rfi-attachments";
import { handleRfiPageError, rfiContext, rfiStatusLabels, rfiViews } from "@/features/rfis/lib/rfi-view";
import { formatDateTime, formatDbDate } from "@/lib/format";
import { changeRfiStateAction } from "../actions";

export default async function ProjectRfiPage({ params, searchParams }: {
  params: Promise<{ id: string; rfiId: string }>; searchParams: Promise<{ vista?: string }>;
}) {
  const { id: projectId, rfiId } = await params;
  if (!isUuid(projectId) || !isUuid(rfiId)) notFound();
  const ctx = await rfiContext();
  const item = await getProjectRfi(projectId, rfiId, ctx).catch(handleRfiPageError);
  const base = `/proyectos/${projectId}/consultas-tecnicas`;
  const { vista } = await searchParams;
  const view = rfiViews.find(item => item.key === vista)?.key ?? "todas";
  const back = view === "todas" ? base : base + "?vista=" + view;
  return <PageShell breadcrumbLabel={item.subject}>
    <ProjectPageHeader title={item.subject} subtitle={<span className="inline-flex flex-wrap items-center gap-2">
      <Badge role="status" aria-atomic="true" variant="secondary">{rfiStatusLabels[item.status]}</Badge>
      {item.isOverdue && <Badge variant="destructive">Vencida</Badge>}
    </span>} actions={<Button asChild variant="outline" className="min-h-11"><Link href={back}>Volver a consultas</Link></Button>} />
    <Card><CardContent className="space-y-5 p-4 sm:p-6">
      <DetailFieldGrid columns={3}>
        <DetailField label="Creada por">{item.raisedByName}<time className="block text-sm font-normal text-muted-foreground" dateTime={item.createdAt}>{formatDateTime(item.createdAt)}</time></DetailField>
        <DetailField label="Destinatario">{item.raisedToName}</DetailField>
        {item.dueDate && <DetailField label="Vencimiento"><time dateTime={item.dueDate}>{formatDbDate(item.dueDate)}</time>
          {item.responseDays !== null && <span className="block text-sm font-normal text-muted-foreground">
            Plazo al enviar · {item.responseDays} {item.responseDays === 1 ? "día corrido" : "días corridos"}
          </span>}
        </DetailField>}
        {item.priority && <DetailField label="Prioridad">{item.priority}</DetailField>}
      </DetailFieldGrid>
      <section className="space-y-2 border-t pt-4"><h2 className="font-semibold">Pregunta</h2>
        <p className="whitespace-pre-wrap break-words">{item.description}</p></section>
      {item.response && <section className="space-y-2 border-t pt-4"><h2 className="font-semibold">Respuesta</h2>
        <p className="whitespace-pre-wrap break-words">{item.response}</p></section>}
      {item.closureWithoutResponseReason && <section className="space-y-2 border-t pt-4">
        <h2 className="font-semibold">Motivo del cierre sin respuesta</h2>
        <p className="whitespace-pre-wrap break-words">{item.closureWithoutResponseReason}</p></section>}
      {(item.canEditDraft || item.canSubmit || item.canAnswer || item.canClose || item.canCancel) && (
        <div className="border-t pt-4"><RfiActions version={item.version} detailPath={`${base}/${rfiId}`} status={item.status}
          responseDays={item.responseDays} canEdit={item.canEditDraft} canSubmit={item.canSubmit} canAnswer={item.canAnswer}
          canClose={item.canClose} canCancel={item.canCancel} changeAction={changeRfiStateAction.bind(null, projectId, rfiId)} /></div>
      )}
    </CardContent></Card>
    {(item.canCreateChangeOrder || item.changeOrders.length > 0) && <section aria-label="Órdenes de cambio vinculadas"
      className="space-y-3 rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Órdenes de cambio vinculadas</h2>
        {item.canCreateChangeOrder && <Button asChild className="min-h-11" variant="outline"><Link href={`/proyectos/${projectId}/ordenes-cambio/nueva?consulta=${rfiId}`}>Preparar orden de cambio</Link></Button>}
      </div>
      {item.changeOrders.length > 0 && <ul className="divide-y">{item.changeOrders.map(order => <li key={order.id} className="flex flex-wrap items-center gap-2 py-1">
        <Link className="inline-flex min-h-11 max-w-full items-center break-words font-medium text-primary underline underline-offset-4"
          href={`/proyectos/${projectId}/ordenes-cambio/${order.id}`}><span className="min-w-0 break-words">{order.description}</span></Link>
        <Badge variant="secondary">{changeOrderStatusLabels[order.status]}</Badge>
      </li>)}</ul>}
    </section>}
    <RfiAttachments projectId={projectId} rfiId={rfiId} ctx={ctx} canUpload={item.canAttach} />
    <section aria-labelledby="rfi-history" className="rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="rfi-history" className="text-lg font-semibold">Historial</h2>
        <Button asChild variant="outline" className="min-h-11"><a href={`/api/reports/proyectos/${projectId}/consultas-tecnicas/${rfiId}/export`}>Exportar historial</a></Button>
      </div>
      <ol className="mt-3 divide-y">{item.history.map((entry, index) => (
        <li key={`${entry.createdAt}-${index}`} className="py-2 text-sm">
          <p className="font-medium">{resolveAuditActionLabel(entry.action)}</p>
          <p className="break-words text-muted-foreground">{entry.actorName ?? "Bloqer"} · <time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt)}</time></p>
        </li>
      ))}</ol>
    </section>
  </PageShell>;
}
