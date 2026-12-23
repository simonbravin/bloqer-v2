import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { canEditPurchaseOrders, getProjectShellInfo, getTenantModuleGate, ServiceError } from "@bloqer/services";
import { purchaseEntryBlock } from "@/features/procurement/lib/purchase-entry-access";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { PurchaseOrderForm } from "@/features/procurement";
import { getCurrentUser } from "@/lib/auth";
import { getNewOrderOptions } from "../new-order-options";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function NuevaOrdenCompraPage({ params }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");
  if (!canEditPurchaseOrders(current.tenantCtx.roles)) redirect("/dashboard");

  const { id } = await params;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let project;
  try {
    project = await getProjectShellInfo(id, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  const companyId = ctx.companyId ?? project.companyId;
  if (project.status !== "ACTIVE" || !companyId) redirect(`/proyectos/${id}/ordenes-compra`);
  const gate = await getTenantModuleGate(ctx);
  if (!gate.isEnabled("PROCUREMENT")) notFound();
  const blocked = purchaseEntryBlock(gate);
  let options;
  try {
    options = blocked ? null : await getNewOrderOptions(id, { ...ctx, companyId }, gate);
  } catch (err) {
    if (err instanceof ServiceError && err.code === "NOT_FOUND") notFound();
    if (!(err instanceof ServiceError && err.code === "FORBIDDEN")) throw err;
  }
  if (!options) {
    return (
      <PageShell variant="default" className="space-y-4" breadcrumbLabel="Nueva OC">
        <ProjectPageHeader title="Nueva orden de compra" subtitle={project.name} />
        <p role="status" className="text-sm text-muted-foreground">
          {blocked ?? "Revisá tus permisos para consultar proveedores y partidas de esta obra."}
        </p>
        <Link className="inline-flex min-h-11 items-center text-sm underline" href={`/proyectos/${id}/ordenes-compra`}>
          Ver órdenes de compra
        </Link>
      </PageShell>
    );
  }
  const scope = `${ctx.tenantId}:${companyId}:${id}:${ctx.actorUserId}`;

  return (
    <PageShell variant="default" breadcrumbLabel="Nueva OC">
      <div className="mx-auto w-full min-w-0 max-w-5xl space-y-4">
        <ProjectPageHeader
          title="Nueva orden de compra"
          subtitle={`${options.companyName} · ${project.name}`}
        />
        <PurchaseOrderForm key={scope} projectId={id} {...options} />
      </div>
    </PageShell>
  );
}
