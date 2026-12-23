import { can } from "@bloqer/domain";
import { PurchaseRequestResourcesMenu } from "@/features/procurement/components/purchase-request-resources-menu";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { ListSectionSkeleton } from "@/components/ui/list-section-skeleton";
import { NewPurchaseRequestDialog } from "@/features/procurement";
import { PurchaseRequestListFilters } from "@/features/procurement/components/purchase-request-list-filters";
import { purchaseEntryBlock } from "@/features/procurement/lib/purchase-entry-access";
import { getNewRequestOptions } from "./new-request-options";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { getCurrentUser } from "@/lib/auth";
import {
  canEditPurchaseRequests,
  canViewProcurementProjectArea,
  getProjectShellInfo,
  getTenantModuleGate,
  canViewProjectCostControlReport,
  type ServiceContext,
  listPurchaseRequestsByProject,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";

const PR_STATUS_FILTERS = ["DRAFT", "SUBMITTED", "QUOTE_SELECTED", "COMPLETED", "CANCELLED"] as const;

type PrStatusFilter = (typeof PR_STATUS_FILTERS)[number];

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    status?: string;
    create?: string;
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

async function NewRequestAction({
  projectId,
  projectName,
  ctx,
  sp,
}: {
  projectId: string;
  projectName: string;
  ctx: ServiceContext & { companyId: string };
  sp: Awaited<PageProps["searchParams"]>;
}) {
  try {
    const options = await getNewRequestOptions(projectId, ctx);
    return (
      <NewPurchaseRequestDialog
        key={`${ctx.tenantId}:${ctx.companyId}:${projectId}:${ctx.actorUserId}`}
        projectId={projectId}
        projectName={projectName}
        {...options}
        defaultOpen={sp.create === "1"}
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
        prefillFrom={sp.from === "materiales" || sp.from === "mano-obra" || sp.from === "equipos" ? sp.from : undefined}
      />
    );
  } catch (error) {
    if (!(error instanceof ServiceError)) throw error;
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {error.code === "FORBIDDEN"
          ? "Revisá tus permisos para consultar las partidas de esta obra."
          : "No se pudo preparar la solicitud. Revisá la obra y sus partidas."}
      </p>
    );
  }
}

export default async function SolicitudesCompraPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id } = await params;
  const sp = await searchParams;
  const statusFilter = PR_STATUS_FILTERS.includes(sp.status as PrStatusFilter)
    ? (sp.status as PrStatusFilter)
    : undefined;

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

  let requests;
  try {
    requests = await listPurchaseRequestsByProject(id, ctx);
  } catch (err) {
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
    throw err;
  }

  const gate = await getTenantModuleGate(ctx);
  const showResources =
    gate.isEnabled("PROJECTS") &&
    gate.isEnabled("BUDGETS") &&
    (canViewProjectCostControlReport(ctx.roles) || can(ctx.roles, "VIEW", "PROJECTS"));
  const canEdit = canEditPurchaseRequests(current.tenantCtx.roles);
  const companyId = ctx.companyId ?? project.companyId;
  const blocked = purchaseEntryBlock(gate);
  const canCreate = canEdit && project.status === "ACTIVE" && Boolean(companyId) && !blocked;

  return (
    <PageShell variant="default" className="space-y-6">
      <ProjectPageHeader
        title="Solicitudes de compra"
        subtitle={project.name}
        actions={
          <div className="flex flex-wrap gap-2">
            {showResources && <PurchaseRequestResourcesMenu projectId={id} />}
            {canCreate && companyId && (
              <Suspense fallback={<Button disabled>Nueva solicitud</Button>}>
                <NewRequestAction projectId={id} projectName={project.name} ctx={{ ...ctx, companyId }} sp={sp} />
              </Suspense>
            )}
          </div>
        }
      />

      {canEdit && !canCreate && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {project.status !== "ACTIVE"
            ? "La obra está inactiva. Podés consultar las solicitudes existentes."
            : blocked ?? "Para crear una solicitud en esta obra compartida, ingresá con un acceso asociado a una empresa."}
        </p>
      )}
      <Suspense fallback={<ListSectionSkeleton />}>
        <PurchaseRequestListFilters
          requests={requests}
          projectId={id}
          initialStatus={statusFilter}
          showResources={showResources}
          canViewPrices={canViewProcurementProjectArea(ctx.roles)}
          canCreate={canCreate}
        />
      </Suspense>
    </PageShell>
  );
}
