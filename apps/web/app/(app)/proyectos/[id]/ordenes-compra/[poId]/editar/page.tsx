import { notFound, redirect } from "next/navigation";
import { can } from "@bloqer/domain";
import { procurementDocumentReview } from "@bloqer/validators";
import { PurchaseOrderEditForm } from "@/features/procurement";
import type { SupplierOption, ProductOption } from "@/features/procurement";
import { getCurrentUser } from "@/lib/auth";
import { purchaseEntryBlock } from "@/features/procurement/lib/purchase-entry-access";
import { PageShell } from "@/components/layout/page-shell";
import { toContactPickerOption } from "@/lib/searchable-options";
import {
  canEditPurchaseOrders,
  getProjectShellInfo,
  getPurchaseOrderById,
  getCompanyProcurementSettingsForProject,
  getTenantModuleGate,
  listProcurementWbsOptions,
  listProcurementSuppliers,
  listProducts,
  ServiceError,
} from "@bloqer/services";

interface PageProps {
  params: Promise<{ id: string; poId: string }>;
}

export default async function EditarOrdenCompraPage({ params }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id, poId } = await params;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let order, project;
  try {
    [order, project] = await Promise.all([getPurchaseOrderById(poId, ctx), getProjectShellInfo(id, ctx)]);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  if (order.projectId !== id ||
    (ctx.companyId != null && ctx.companyId !== order.companyId) ||
    (project.companyId != null && project.companyId !== order.companyId)) notFound();

  if (project.status !== "ACTIVE" || order.status !== "DRAFT" || !canEditPurchaseOrders(ctx.roles)) {
    redirect(`/proyectos/${id}/ordenes-compra/${poId}`);
  }

  const orderCtx = { ...ctx, companyId: order.companyId };
  const gate = await getTenantModuleGate(orderCtx);
  if (purchaseEntryBlock(gate)) redirect(`/proyectos/${id}/ordenes-compra/${poId}`);
  const [suppliersResult, wbsOptions, productsResult, settings] = await Promise.all([
    listProcurementSuppliers(id, orderCtx),
    listProcurementWbsOptions(id, orderCtx),
    gate.isEnabled("INVENTORY") && can(ctx.roles, "VIEW", "INVENTORY")
      ? listProducts({ status: "ACTIVE" }, orderCtx)
      : { data: [] },
    getCompanyProcurementSettingsForProject(id, orderCtx),
  ]);
  const products = productsResult.data.filter((product) => product.companyId == null || product.companyId === order.companyId);

  const suppliers: SupplierOption[] = suppliersResult.map(toContactPickerOption);

  const productOptions: ProductOption[] = products.map((p) => ({
    id: p.id,
    sku: p.sku,
    name: p.name,
    unit: p.unit,
  }));

  const allowEmergency = settings.allowEmergencyDirectPo &&
    current.tenantCtx.roles.some((r) => r === "OWNER" || r === "ADMIN");
  const varianceSettings = {
    varianceSoftAlertPct: settings.varianceSoftAlertPct,
    varianceExtraApprovalPct: settings.varianceExtraApprovalPct,
  };

  return (
    <PageShell variant="default" className="space-y-6" breadcrumbLabel={order.code}>
      <div className="flex items-center gap-4">
        <h1 className="text-2xl font-bold tracking-tight">Editar {order.code}</h1>
      </div>

      <PurchaseOrderEditForm
        key={`${order.id}:${order.updatedAt.toISOString()}`}
        review={procurementDocumentReview(order)}
        projectId={id}
        order={order}
        suppliers={suppliers}
        wbsOptions={wbsOptions}
        productOptions={productOptions}
        allowEmergencyDirectPo={allowEmergency}
        varianceSettings={varianceSettings}
      />
    </PageShell>
  );
}
