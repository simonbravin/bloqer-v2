import { Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getProjectChangeOrders } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ListEmptyState } from "@/components/ui/list-empty-state";
import { changeOrderStatusLabels } from "@/features/change-orders/lib/change-order-view";
import { formatDateTime } from "@/lib/format";
import { formatMoneyAmount } from "@/lib/format-money";
import { handleProjectOperationPageError, projectOperationContext } from "@/lib/project-operation-context";
import { isProjectIdSegment } from "@/lib/project-route";

export default async function ProjectChangeOrders({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ vista?: string }>;
}) {
  const { id } = await params;
  if (!isProjectIdSegment(id)) notFound();
  const ctx = await projectOperationContext();
  const workspace = await getProjectChangeOrders(id, ctx).catch(handleProjectOperationPageError);
  const pending = (await searchParams).vista === "pendientes";
  const rows = pending ? workspace.rows.filter(row => row.status === "SUBMITTED") : workspace.rows;
  const base = `/proyectos/${id}/ordenes-cambio`;
  return <PageShell>
    <ProjectPageHeader title="Órdenes de cambio" actions={workspace.canCreate &&
      <Button asChild className="min-h-11"><Link href={base + "/nueva"}><Plus aria-hidden />Nueva orden de cambio</Link></Button>} />
    <nav aria-label="Bandejas de órdenes de cambio" className="flex flex-wrap gap-2">
      <Button asChild variant={pending ? "ghost" : "default"} className="min-h-11">
        <Link href={base} aria-current={pending ? undefined : "page"}>Todas</Link></Button>
      <Button asChild variant={pending ? "default" : "ghost"} className="min-h-11">
        <Link href={base + "?vista=pendientes"} aria-current={pending ? "page" : undefined}>Pendientes de aprobación</Link></Button>
    </nav>
    {rows.length === 0 ? <ListEmptyState title={pending ? "No hay órdenes pendientes de aprobación." : "Todavía no hay órdenes de cambio en esta obra."} /> :
      <ul className="divide-y rounded-xl border bg-card">{rows.map(row => (
        <li key={row.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <div className="min-w-0 flex-1 basis-56">
            <Link className="inline-flex min-h-11 max-w-full items-center font-medium text-primary underline-offset-4 hover:underline"
              href={`${base}/${row.id}${pending ? "?vista=pendientes" : ""}`}><span className="line-clamp-2 break-words">{row.description}</span></Link>
            <p className="text-sm text-muted-foreground"><time dateTime={row.createdAt}>{formatDateTime(row.createdAt)}</time></p>
          </div>
          <div className="min-w-0 space-y-1 py-1 text-sm sm:text-right"><Badge variant="secondary">{changeOrderStatusLabels[row.status]}</Badge>
            <p>Costo estimado · <strong className="break-words font-medium">{formatMoneyAmount(row.estimatedCostDelta, row.currency)}</strong></p></div>
        </li>
      ))}</ul>}
  </PageShell>;
}
