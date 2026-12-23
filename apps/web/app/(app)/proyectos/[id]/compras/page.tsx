import { redirect, notFound } from "next/navigation";
import { Suspense } from "react";
import { can } from "@bloqer/domain";
import {
  canEditPurchaseOrders,
  canEditPurchaseReceipts,
  canEditPurchaseRequests,
  canViewProjectCostControlReport,
  canViewSubcontractsArea,
  getProjectProcurementFollowUp,
  getProjectProcurementHub,
  getProjectShellInfo,
  getTenantModuleGate,
  ServiceError,
  type ServiceContext,
} from "@bloqer/services";
import { canChooseProjectInvoiceSources } from "@/features/ap/lib/project-invoice-sources";
import { purchaseEntryBlock } from "@/features/procurement/lib/purchase-entry-access";
import { ProcurementDashboard } from "@/features/procurement/components/procurement-dashboard";
import { ProcurementFollowUpPanel } from "@/features/procurement/components/procurement-follow-up";
import { dashboardQuery } from "@/features/procurement/lib/procurement-dashboard";
import { getCurrentUser } from "@/lib/auth";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ vista?: string; ocPage?: string }>;
}

async function ProcurementFollowUp({ projectId, ctx, page, awaitingReceipt }: {
  projectId: string; ctx: ServiceContext; page: number; awaitingReceipt: boolean;
}) {
  const data = await getProjectProcurementFollowUp(projectId, ctx, page, awaitingReceipt);
  return <ProcurementFollowUpPanel projectId={projectId} data={data} awaitingReceipt={awaitingReceipt} />;
}

export default async function ProyectoComprasHubPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id: projectId } = await params;
  const { view, page, selection } = dashboardQuery(await searchParams);
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let project;
  try {
    project = await getProjectShellInfo(projectId, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  let hub;
  try {
    hub = await getProjectProcurementHub(projectId, ctx, selection);
  } catch (err) {
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
    throw err;
  }

  const projectActive = project.status === "ACTIVE";
  const gate = await getTenantModuleGate(ctx);
  const blocked = purchaseEntryBlock(gate);
  const wantsSc = projectActive && canEditPurchaseRequests(ctx.roles);
  const wantsOc = projectActive && hub.canViewOrders && canEditPurchaseOrders(ctx.roles);
  const canCreateSc = wantsSc && !blocked;
  const canCreateOc = wantsOc && !blocked;
  const showInvoices = gate.isEnabled("AP") && can(ctx.roles, "VIEW", "AP");
  const canCreateInvoice = projectActive && !!(ctx.companyId ?? project.companyId) && showInvoices &&
    can(ctx.roles, "EDIT", "AP") && canChooseProjectInvoiceSources(ctx.roles, gate);
  const canReceive = projectActive && hub.canViewOrders && canEditPurchaseReceipts(ctx.roles);
  const showMateriales =
    gate.isEnabled("PROJECTS") &&
    gate.isEnabled("BUDGETS") &&
    (canViewProjectCostControlReport(ctx.roles) || can(ctx.roles, "VIEW", "PROJECTS"));
  const showProcurementAnalysis = hub.canViewOrders && gate.isEnabled("BUDGETS") && canViewProjectCostControlReport(ctx.roles);

  return (
    <ProcurementDashboard
      hub={hub}
      view={view}
      canCreateSc={canCreateSc}
      canCreateOc={canCreateOc}
      entryBlock={wantsSc || wantsOc ? blocked : null}
      canReceive={canReceive}
      showInvoices={showInvoices}
      canCreateInvoice={canCreateInvoice}
      showMateriales={showMateriales}
      showProcurementAnalysis={showProcurementAnalysis}
      showSubcontracts={gate.isEnabled("SUBCONTRACTS") && canViewSubcontractsArea(ctx.roles)}
    >
      {hub.canViewOrders && !selection && (
        <Suspense
          key={`${view ?? "all"}-${page}`}
          fallback={<p role="status" className="rounded-lg border p-4 text-sm text-muted-foreground">Consultando recepción y facturación de las órdenes…</p>}
        >
          <ProcurementFollowUp projectId={projectId} ctx={ctx} page={page} awaitingReceipt={view === "por-recibir"} />
        </Suspense>
      )}
    </ProcurementDashboard>
  );
}
