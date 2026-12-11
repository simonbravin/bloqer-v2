import Link from "next/link";
import { notFound } from "next/navigation";
import { resolveAuditActionLabel } from "@bloqer/domain";
import { getProjectChangeOrder } from "@bloqer/services";
import { isUuid } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DetailField, DetailFieldGrid } from "@/components/ui/detail-field-grid";
import { ChangeOrderActions } from "@/features/change-orders/components/change-order-actions";
import { changeOrderStatusLabels, type ChangeOrderTransition } from "@/features/change-orders/lib/change-order-view";
import { addendumStatusLabels, contractReference } from "@/features/contracts/lib/contract-view";
import { formatDateTime } from "@/lib/format";
import { formatMoneyAmount, formatQtyWithUnit, formatUnitPriceDisplay } from "@/lib/format-money";
import { handleProjectOperationPageError, projectOperationContext } from "@/lib/project-operation-context";
import { transitionChangeOrderAction } from "../actions";

export default async function ChangeOrderDetail({ params, searchParams }: {
  params: Promise<{ id: string; changeOrderId: string }>; searchParams: Promise<{ vista?: string }>;
}) {
  const { id, changeOrderId } = await params;
  if (!isUuid(id) || !isUuid(changeOrderId)) notFound();
  const ctx = await projectOperationContext();
  const order = await getProjectChangeOrder(id, changeOrderId, ctx).catch(handleProjectOperationPageError);
  const base = `/proyectos/${id}`;
  const list = base + "/ordenes-cambio";
  const back = (await searchParams).vista === "pendientes" ? list + "?vista=pendientes" : list;
  const contractPath = order.contract && `${base}/contratos/${order.contract.id}`;
  const title = `Orden de cambio ${changeOrderId.slice(-8).toUpperCase()}`;
  const actions: ChangeOrderTransition[] = [];
  if (order.canSubmit) actions.push("submit");
  if (order.canApprove) actions.push("approve");
  if (order.canReject) actions.push("reject");
  if (order.canRevise) actions.push("revise");
  if (order.canApply) actions.push("apply");
  if (order.canCancel) actions.push("cancel");
  return <PageShell breadcrumbLabel={title}>
    <ProjectPageHeader title={title} subtitle={<Badge role="status" variant="secondary">{changeOrderStatusLabels[order.status]}</Badge>}
      actions={<Button asChild variant="outline" className="min-h-11"><Link href={back}>Volver a órdenes de cambio</Link></Button>} />
    <section aria-label="Datos de la orden" className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <h2 className="text-lg font-semibold">Datos de la orden</h2>
      <DetailFieldGrid>
        <DetailField label="Descripción del cambio" fullWidth><span className="whitespace-pre-wrap">{order.description}</span></DetailField>
        <DetailField label="Impacto del cambio">{order.requiresAddendum ? "Contractual · requiere adenda" : "Interno de obra"}</DetailField>
        <DetailField label="Fecha de alta"><time dateTime={order.createdAt}>{formatDateTime(order.createdAt)}</time></DetailField>
        {order.sourceRfi && <DetailField label="Consulta técnica de origen"><Link href={`${base}/consultas-tecnicas/${order.sourceRfi.id}`}
          className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">{order.sourceRfi.subject}</Link></DetailField>}
        {contractPath && order.contract && <DetailField label="Contrato de la obra"><Link href={contractPath}
          className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">
          Contrato {contractReference(order.contract.id)} · {order.contract.clientName}</Link></DetailField>}
      </DetailFieldGrid>
      {order.submissionBlockReason && <p className="text-sm text-muted-foreground">{order.submissionBlockReason}</p>}
    </section>
    <section aria-label="Partidas y estimación" className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="text-lg font-semibold">Partidas y estimación</h2>
        <div className="min-w-0 sm:text-right"><p className="text-sm text-muted-foreground">Variación de costo estimada ({order.currency})</p>
          <p className="break-words text-xl font-semibold tabular-nums">{formatMoneyAmount(order.estimatedCostDelta, order.currency)}</p></div>
      </div>
      <ol className="divide-y border-t">{order.lines.map(line => <li key={line.costItemId} className="min-w-0 space-y-3 py-3">
        <h3 className="break-words font-semibold">{line.wbsCode} · {line.wbsName}</h3>
        <DetailFieldGrid columns={3}>
          <DetailField label="Cantidad base">{formatQtyWithUnit(line.baseQuantity, line.unit)}</DetailField>
          <DetailField label="Variación de cantidad">{formatQtyWithUnit(line.quantityDelta, line.unit)}</DetailField>
          <DetailField label="Cantidad resultante">{formatQtyWithUnit(line.afterQuantity, line.unit)}</DetailField>
          <DetailField label="Costo unitario estimado">{formatUnitPriceDisplay(line.estimatedUnitCost)} {order.currency}</DetailField>
          <DetailField label="Variación de costo">{formatMoneyAmount(line.estimatedCostDelta, order.currency)}</DetailField>
        </DetailFieldGrid>
      </li>)}</ol>
      <p className="text-sm text-muted-foreground">Esta estimación es operativa. El presupuesto y los movimientos de caja se gestionan por separado.</p>
    </section>
    {(order.canEdit || actions.length > 0) && <section aria-label="Acciones de la orden" className="flex flex-wrap gap-2">
      {order.canEdit && <Button asChild className="min-h-11" variant="outline"><Link href={`${list}/${order.id}/editar`}>Editar borrador</Link></Button>}
      <ChangeOrderActions version={order.version} actions={actions} sourceRfiId={order.sourceRfi?.id}
        saveAction={transitionChangeOrderAction.bind(null, id, changeOrderId)} />
    </section>}
    {order.requiresAddendum && contractPath && <section aria-label="Adendas vinculadas" className="min-w-0 space-y-3 rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Adendas vinculadas</h2>
        {order.canCreateAddendum && <Button asChild className="min-h-11"><Link href={`${contractPath}/adendas/nueva?ordenCambio=${order.id}`}>Preparar adenda</Link></Button>}
      </div>
      {order.addenda.length ? <ul className="divide-y">{order.addenda.map(addendum => <li key={addendum.id} className="flex flex-wrap items-center gap-2 py-1">
        <Link href={`${contractPath}#adenda-${addendum.id}`} className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">Adenda {contractReference(addendum.id)}</Link>
        <Badge variant="secondary">{addendumStatusLabels[addendum.status]}</Badge>
      </li>)}</ul> : order.status !== "APPROVED" && <p className="text-sm text-muted-foreground">Todavía no se vinculó una adenda.</p>}
      {order.status === "APPROVED" && !order.addenda.some(item => item.status !== "CANCELLED") &&
        <p className="text-sm text-muted-foreground">{order.canCreateAddendum
          ? "Para registrar la aplicación, prepará una adenda desde esta orden."
          : "Para registrar la aplicación se necesita una adenda vinculada que no esté cancelada."}</p>}
    </section>}
    <section aria-label="Historial de la orden" className="min-w-0 space-y-3 rounded-xl border bg-card p-4 sm:p-6">
      <h2 className="text-lg font-semibold">Historial de la orden</h2>
      <ol className="divide-y">{order.history.map((entry, index) => <li key={entry.createdAt + "-" + index} className="space-y-1 py-2 text-sm">
        <p className="font-medium">{resolveAuditActionLabel(entry.action)}</p>
        <p className="break-words text-muted-foreground">{entry.actorName ?? "Bloqer"} · <time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt)}</time></p>
        {entry.reason && <p className="whitespace-pre-wrap break-words">{entry.reason}</p>}
      </li>)}</ol>
    </section>
  </PageShell>;
}
