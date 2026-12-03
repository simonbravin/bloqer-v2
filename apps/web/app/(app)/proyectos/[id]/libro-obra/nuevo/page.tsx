import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import {
  canMutateJobsiteLogAsContributor,
  getJobsiteLogFormPickList,
  getProjectOperationalMutationBlockReason,
  getProjectShellInfo,
  getWbsIncrementalProgressSnapshot,
  hasLegacyPhysicalPctOverflow,
  listProjectWbsItemsForLog,
  ServiceError,
} from "@bloqer/services";
import { RecoverableJobsiteLog } from "@/features/jobsite-log/components/recoverable-jobsite-log";
import { jobsiteDraftScope } from "@/features/jobsite-log/lib/jobsite-log-tab-draft";
import { getStockBalancePreviewAction, createJobsiteLogAction } from "../actions";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function NuevoParteObraPage({ params }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id: projectId } = await params;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let shell: Awaited<ReturnType<typeof getProjectShellInfo>>;
  try {
    shell = await getProjectShellInfo(projectId, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  if (getProjectOperationalMutationBlockReason(shell.status) || !canMutateJobsiteLogAsContributor(ctx.roles)) {
    redirect(`/proyectos/${projectId}/libro-obra`);
  }

  let wbsRaw: Awaited<ReturnType<typeof listProjectWbsItemsForLog>>;
  let pickList: Awaited<ReturnType<typeof getJobsiteLogFormPickList>>;
  let wbsProgressSnapshot: Awaited<ReturnType<typeof getWbsIncrementalProgressSnapshot>>;
  try {
    [wbsRaw, pickList, wbsProgressSnapshot] = await Promise.all([
      listProjectWbsItemsForLog(projectId, ctx),
      getJobsiteLogFormPickList(projectId, ctx),
      getWbsIncrementalProgressSnapshot(projectId, ctx),
    ]);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const companyId = pickList.companyId || current.tenantCtx.companyId || "";
  const draftScope = jobsiteDraftScope(ctx.tenantId, ctx.actorUserId, companyId, projectId);

  return (
    <PageShell variant="default" className="space-y-6" breadcrumbLabel="Nuevo parte">
      <ProjectPageHeader
        title="Nuevo parte de obra"
        subtitle="Capturá el día de obra y la evidencia fotográfica."
      />
      <RecoverableJobsiteLog
        key={draftScope}
        draftScope={draftScope}
        projectId={projectId}
        companyId={companyId}
        wbsOptions={wbsRaw.map((n) => ({
          id: n.id,
          code: n.code,
          name: n.name,
          unit: n.costItem?.unit ?? "",
          budgetQty: n.costItem?.quantity?.toString(),
        }))}
        contactOptions={pickList.contactOptions}
        productOptions={pickList.productOptions}
        warehouseOptions={pickList.warehouseOptions}
        subcontractOptions={pickList.subcontractOptions.map((s) => ({
          id: s.id,
          code: `SC-${String(s.number).padStart(3, "0")}`,
          title: s.title,
        }))}
        wbsProgressSnapshot={wbsProgressSnapshot}
        legacyPhysicalPctWarning={hasLegacyPhysicalPctOverflow(wbsProgressSnapshot)}
        inventoryModuleEnabled={pickList.inventoryModuleEnabled}
        stockPreviewAction={getStockBalancePreviewAction}
        action={createJobsiteLogAction}
      />
    </PageShell>
  );
}
