import Link from "next/link";
import { notFound } from "next/navigation";
import { getChangeOrderOptions, ServiceError } from "@bloqer/services";
import { isUuid } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ListEmptyState } from "@/components/ui/list-empty-state";
import { ChangeOrderForm } from "@/features/change-orders/components/change-order-form";
import { handleProjectOperationPageError, projectOperationContext } from "@/lib/project-operation-context";
import { createChangeOrderAction } from "../actions";

export default async function NewChangeOrderPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ consulta?: string }>;
}) {
  const { id } = await params;
  const { consulta } = await searchParams;
  if (!isUuid(id) || (consulta !== undefined && !isUuid(consulta))) notFound();
  const ctx = await projectOperationContext();
  const project = `/proyectos/${id}`;
  const options = await getChangeOrderOptions(id, ctx, consulta ? { sourceRfiId: consulta } : undefined).catch((error: unknown) => {
    if (error instanceof ServiceError && error.code === "CONFLICT") return { unavailable: error.message };
    return handleProjectOperationPageError(error);
  });
  if ("unavailable" in options) return <PageShell breadcrumbLabel="Nueva orden de cambio">
    <ProjectPageHeader title="Nueva orden de cambio" />
    <ListEmptyState title={options.unavailable} action={<Button asChild variant="outline" className="min-h-11">
      <Link href={project + "/ordenes-cambio"}>Volver a órdenes de cambio</Link></Button>} />
  </PageShell>;
  if (!options.canCreate || (consulta && !options.rfis.some(rfi => rfi.id === consulta))) notFound();
  return <PageShell breadcrumbLabel="Nueva orden de cambio">
    <ProjectPageHeader title="Nueva orden de cambio" />
    {options.rfis.length === 0 ? <ListEmptyState title="No hay consultas técnicas disponibles para respaldar la orden."
      description="La consulta de origen debe estar enviada, respondida o cerrada en esta obra."
      action={options.canViewRfis && <Button asChild variant="outline" className="min-h-11"><Link href={project + "/consultas-tecnicas"}>Ir a consultas técnicas</Link></Button>} /> :
      options.items.length === 0 ? <ListEmptyState title="El presupuesto vigente de la obra necesita al menos una partida."
        action={<Button asChild variant="outline" className="min-h-11"><Link href={project + "/presupuestos"}>Ver presupuesto</Link></Button>} /> :
    <Card className="max-w-3xl"><CardContent className="p-4 sm:p-6">
      <ChangeOrderForm key={id + "/" + (consulta ?? "")} projectId={id} initialSource={consulta} options={options} saveAction={createChangeOrderAction.bind(null, id)} />
    </CardContent></Card>}
  </PageShell>;
}
