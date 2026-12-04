import Link from "next/link";
import { redirect } from "next/navigation";
import { getTenantModuleGate } from "@bloqer/services";
import { getCompanyReportAccess, hasAvailableReports } from "@bloqer/services/report-hub-access";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { TenantReportsHub } from "@/features/reports";
import { getCurrentUser } from "@/lib/auth";
import { canAccessScheduledReportsNav } from "@/lib/configuracion-subnav";

export default async function TenantReportesPage() {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  const gate = await getTenantModuleGate(ctx);
  const access = getCompanyReportAccess(ctx.roles, gate);
  if (!hasAvailableReports(access)) redirect("/dashboard");

  return (
    <PageShell variant="default" className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Reportes</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Reportes consolidados a nivel empresa, agrupados en financieros y operativos.
          </p>
        </div>
        {canAccessScheduledReportsNav(ctx.roles) ? (
          <Button asChild variant="outline">
            <Link href="/configuracion/reportes">Reportes programados</Link>
          </Button>
        ) : null}
      </div>

      <TenantReportsHub {...access} />
    </PageShell>
  );
}
