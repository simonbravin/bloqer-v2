import { notFound } from "next/navigation";
import { getChangeOrderOptions, getProjectChangeOrder } from "@bloqer/services";
import { isUuid } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Card, CardContent } from "@/components/ui/card";
import { ChangeOrderForm } from "@/features/change-orders/components/change-order-form";
import { handleProjectOperationPageError, projectOperationContext } from "@/lib/project-operation-context";
import { updateChangeOrderAction } from "../../actions";

export default async function EditChangeOrderPage({ params }: { params: Promise<{ id: string; changeOrderId: string }> }) {
  const { id, changeOrderId } = await params;
  if (!isUuid(id) || !isUuid(changeOrderId)) notFound();
  const ctx = await projectOperationContext();
  const order = await getProjectChangeOrder(id, changeOrderId, ctx).catch(handleProjectOperationPageError);
  if (!order.canEdit) notFound();
  const options = await getChangeOrderOptions(id, ctx, { changeOrderId }).catch(handleProjectOperationPageError);
  const title = `Orden de cambio ${changeOrderId.slice(-8).toUpperCase()}`;
  return <PageShell breadcrumbSegmentLabels={{ [changeOrderId]: title }}>
    <ProjectPageHeader title="Editar orden de cambio" subtitle={title} />
    <Card className="max-w-3xl"><CardContent className="p-4 sm:p-6">
      <ChangeOrderForm projectId={id} options={options} existing={order} saveAction={updateChangeOrderAction.bind(null, id, changeOrderId)} />
    </CardContent></Card>
  </PageShell>;
}
