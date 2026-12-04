import Link from "next/link";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import type { ScheduleItemStatus } from "@bloqer/database";
import { can } from "@bloqer/domain";
import {
  getProjectScheduleFieldWorkspace,
  getProjectScheduleWorkspace,
  getProjectShellInfo,
  getTenantModuleGate,
  parseScheduleFieldFilter,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { ScheduleWorkspace } from "@/features/schedule";
import { ScheduleFieldExperience } from "@/features/schedule/components/schedule-field-experience";
import { ScheduleReportReview } from "@/features/schedule/components/schedule-report-review";
import {
  progressScopeQuery,
  scheduleProgressReportScope,
} from "@/features/project-progress/lib/progress-scope-query";
import { budgetFilterOptionLabel } from "@/features/budgets/components/budget-status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  isScheduleFieldViewport,
  parseViewportHint,
  VIEWPORT_COOKIE,
} from "@/lib/viewport-hint-cookie";

import { planningReadError } from "@/features/cost-control/lib/planning-read-error";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    budgetId?: string;
    delayedOnly?: string;
    status?: string;
    type?: string;
    field?: string;
    dateFrom?: string;
    dateTo?: string;
    currency?: string;
  }>;
}

export default async function ProyectoCronogramaPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id: projectId } = await params;
  const sp = await searchParams;

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  try {
    await getProjectShellInfo(projectId, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN"))
      notFound();
    throw err;
  }

  const hint = parseViewportHint((await cookies()).get(VIEWPORT_COOKIE)?.value);
  const gate = await getTenantModuleGate(ctx);
  const reportPath = `/proyectos/${projectId}/reportes/avances`;
  const reportFilters = scheduleProgressReportScope(sp);
  const canReview = gate.isEnabled("PROJECTS") && gate.isEnabled("BUDGETS") &&
    (can(ctx.roles, "VIEW", "PROJECTS") || can(ctx.roles, "VIEW", "BUDGETS"));
  function progressReportAction(visibleBudgetId?: string | null) {
    if (!canReview) return undefined;
    const scope = visibleBudgetId ? scheduleProgressReportScope(sp, visibleBudgetId) : reportFilters;
    return (
      <Button variant="outline" size="sm" asChild>
        <Link href={`${reportPath}?${progressScopeQuery(scope)}`}>Reporte de avances</Link>
      </Button>
    );
  }
  function withReportCut(children: ReactNode) {
    if (!sp.dateTo || !canReview) return children;
    return (
      <ScheduleReportReview
        projectId={projectId}
        filters={reportFilters}
        ctx={ctx}
        reportHref={`${reportPath}?${progressScopeQuery(reportFilters)}`}
      >
        {children}
      </ScheduleReportReview>
    );
  }
  const loadField = isScheduleFieldViewport(hint);

  if (loadField) {
    const started = Date.now();
    let field;
    try {
      field = await getProjectScheduleFieldWorkspace(projectId, ctx);
    } catch (err) {
      if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
      return <PageShell className="space-y-6"><ProjectPageHeader title="Cronograma" />{planningReadError(err, `/proyectos/${projectId}/cronograma`)}</PageShell>;
    }
    const queryMs = Date.now() - started;
    return (
      <PageShell variant="default" className="space-y-6">
        <ProjectPageHeader
          title="Cronograma"
          subtitle="Tareas de la obra"
          actions={progressReportAction()}
        />
        {withReportCut(<ScheduleFieldExperience projectId={projectId} workspace={field} queryMs={queryMs} />)}
      </PageShell>
    );
  }

  let result;
  const started = Date.now();
  try {
    const statusValues = ["PLANNED", "IN_PROGRESS", "BLOCKED", "COMPLETED", "CANCELLED"] as const;
    const status = statusValues.includes(sp.status as ScheduleItemStatus)
      ? (sp.status as ScheduleItemStatus)
      : undefined;
    const itemType = sp.type === "TASK" || sp.type === "MILESTONE" ? sp.type : undefined;
    const fieldFilter = parseScheduleFieldFilter(sp.field);

    result = await getProjectScheduleWorkspace(
      projectId,
      {
        budgetId: sp.budgetId,
        delayedOnly: fieldFilter ? false : sp.delayedOnly === "1",
        status: fieldFilter ? undefined : status,
        itemType: fieldFilter ? undefined : itemType,
      },
      ctx,
    );
  } catch (err) {
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
    return <PageShell className="space-y-6"><ProjectPageHeader title="Cronograma" />{planningReadError(err, `/proyectos/${projectId}/cronograma`)}</PageShell>;
  }
  const queryMs = Date.now() - started;

  return (
    <PageShell variant="default" className="space-y-6">
      <ProjectPageHeader
        title="Cronograma"
        actions={progressReportAction(result.type === "WORKSPACE" ? result.budgetId : null)}
        subtitle={
          result.type === "WORKSPACE"
            ? result.budgetName ? `Presupuesto base: ${result.budgetName}` : "Planificación independiente · Sin presupuesto base"
            : "Planificación temporal de la obra"
        }
      />

      {result.type === "NO_APPROVED_BUDGETS" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Sin presupuesto aprobado</CardTitle>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href={`/proyectos/${projectId}/presupuestos`}>Ir a Presupuesto</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {result.type === "BUDGET_SELECTION_REQUIRED" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Elegí presupuesto base</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {result.availableBudgets.map((b) => (
              <Button key={b.id} variant="outline" asChild>
                <Link href={`/proyectos/${projectId}/cronograma?${progressScopeQuery({
                  dateFrom: sp.dateTo ? sp.dateFrom : undefined, dateTo: sp.dateTo, budgetId: b.id,
                })}`}>
                  {budgetFilterOptionLabel(b)}
                </Link>
              </Button>
            ))}
          </CardContent>
        </Card>
      )}

      {result.type === "WORKSPACE" && withReportCut(
        <ScheduleWorkspace projectId={projectId} workspace={result} queryMs={queryMs} />
      )}
    </PageShell>
  );
}
