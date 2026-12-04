import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import {
  getProjectShellInfo,
  getTenantModuleGate,
  ServiceError,
  canManageScheduledReports,
} from "@bloqer/services";
import { getProjectReportAccess, hasAvailableReports } from "@bloqer/services/report-hub-access";
import { ReportsHub } from "@/features/reports";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Button } from "@/components/ui/button";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function ProjectReportesPage({ params }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id: projectId } = await params;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  try {
    await getProjectShellInfo(projectId, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const gate = await getTenantModuleGate(ctx);
  const access = getProjectReportAccess(ctx.roles, gate);

  return (
    <PageShell variant="default" className="space-y-6">
      <ProjectPageHeader
        title="Reportes del proyecto"
        subtitle="Agrupados en financieros (caja, cobros, margen) y operativos (costos, compras y avance)."
      />

      {!hasAvailableReports(access) ? (
        <div className="rounded-lg border bg-card p-8 text-center space-y-3">
          <p className="font-semibold">Sin reportes disponibles</p>
          <p className="text-sm text-muted-foreground">
            Consultá con la administración de tu empresa qué reportes podés ver en esta obra.
          </p>
          <Button variant="outline" size="sm" asChild>
            <Link href="/dashboard">Volver al inicio</Link>
          </Button>
        </div>
      ) : (
        <>
          {canManageScheduledReports(ctx) ? (
            <div className="flex justify-end">
              <Button variant="outline" size="sm" asChild>
                <Link href={`/proyectos/${projectId}/reportes/programados`}>
                  Envíos programados por email
                </Link>
              </Button>
            </div>
          ) : null}
          <ReportsHub projectId={projectId} {...access} />
        </>
      )}
    </PageShell>
  );
}
