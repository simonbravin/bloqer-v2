import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { canEditPurchaseRequests, getProjectShellInfo, getTenantModuleGate, ServiceError } from "@bloqer/services";
import { purchaseEntryBlock } from "@/features/procurement/lib/purchase-entry-access";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { PurchaseRequestCreateComposer } from "@/features/procurement/components/purchase-request-create-composer";
import { PROCUREMENT_FORM_PAGE_CLASS } from "@/features/procurement/lib/procurement-form-layout";
import { getNewRequestOptions } from "../new-request-options";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    wbsNodeId?: string;
    description?: string;
    quantity?: string;
    productId?: string;
    costAnalysisLineId?: string;
    unit?: string;
    costType?: string;
    from?: string;
  }>;
}

export default async function NuevaSolicitudCompraPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");
  if (!canEditPurchaseRequests(current.tenantCtx.roles)) redirect("/dashboard");

  const { id } = await params;
  const sp = await searchParams;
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
    if (err instanceof ServiceError && err.code === "NOT_FOUND") notFound();
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
    throw err;
  }

  const companyId = ctx.companyId ?? project.companyId;
  if (!companyId || project.status !== "ACTIVE") redirect(`/proyectos/${id}/solicitudes-compra`);
  const gate = await getTenantModuleGate(ctx);
  if (!gate.isEnabled("PROCUREMENT")) notFound();
  const blocked = purchaseEntryBlock(gate);
  let options;
  try {
    options = blocked ? null : await getNewRequestOptions(id, { ...ctx, companyId });
  } catch (err) {
    if (err instanceof ServiceError && err.code === "NOT_FOUND") notFound();
    if (!(err instanceof ServiceError && err.code === "FORBIDDEN")) throw err;
  }
  if (!options) {
    return (
      <PageShell variant="default" className="space-y-4" breadcrumbLabel="Nueva solicitud">
        <ProjectPageHeader title="Nueva solicitud de compra" subtitle={project.name} />
        <p role="status" className="text-sm text-muted-foreground">
          {blocked ?? "Revisá tus permisos para consultar las partidas de esta obra."}
        </p>
        <Link className="inline-flex min-h-11 items-center text-sm underline" href={`/proyectos/${id}/solicitudes-compra`}>
          Ver solicitudes
        </Link>
      </PageShell>
    );
  }
  const { companyName, wbsOptions, draftActor } = options;

  return (
    <PageShell variant="default" className="space-y-6" breadcrumbLabel="Nueva solicitud">
      <ProjectPageHeader title="Nueva solicitud de compra" subtitle={`${companyName} · ${project.name}`} />
      <div className={PROCUREMENT_FORM_PAGE_CLASS}>
        <PurchaseRequestCreateComposer
          key={`${ctx.tenantId}:${companyId}:${id}:${ctx.actorUserId}`}
          projectId={id}
          draftActor={draftActor}
          companyId={companyId}
          wbsOptions={wbsOptions}
          initialLine={{
            wbsNodeId: sp.wbsNodeId,
            description: sp.description,
            quantity: sp.quantity,
            productId: sp.productId,
            costAnalysisLineId: sp.costAnalysisLineId,
            unit: sp.unit,
            costType:
              sp.costType === "MATERIAL" ||
              sp.costType === "LABOR" ||
              sp.costType === "EQUIPMENT" ||
              sp.costType === "SUBCONTRACT" ||
              sp.costType === "OTHER"
                ? sp.costType
                : undefined,
          }}
          prefilledFromMaterials={sp.from === "materiales" || sp.from === "mano-obra" || sp.from === "equipos"}
          prefillFrom={
            sp.from === "materiales" || sp.from === "mano-obra" || sp.from === "equipos" ? sp.from : undefined
          }
        />
      </div>
    </PageShell>
  );
}
