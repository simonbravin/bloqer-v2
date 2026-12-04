import Link from "next/link";
import { redirect } from "next/navigation";
import { can } from "@bloqer/domain";
import { canViewCompanyAp, canViewCompanyAr, canViewProjectProfitabilityReport, getTenantModuleGate } from "@bloqer/services";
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
  const canProjects = gate.isEnabled("PROJECTS") && can(ctx.roles, "VIEW", "PROJECTS");
  const canAr = gate.isEnabled("AR") && canViewCompanyAr(ctx.roles);
  const canAp = gate.isEnabled("AP") && canViewCompanyAp(ctx.roles);
  const canTreasury = gate.isEnabled("TREASURY") && can(ctx.roles, "VIEW", "TREASURY");
  const canInventory = gate.isEnabled("INVENTORY") && can(ctx.roles, "VIEW", "INVENTORY");
  const canProcurement =
    gate.isEnabled("PROCUREMENT") && can(ctx.roles, "VIEW", "PROJECTS");
  const canOverhead = gate.isEnabled("PROJECTS") && canAp;
  const canProfitability = gate.isEnabled("PROJECTS") && gate.isEnabled("BUDGETS")
    && canViewProjectProfitabilityReport(ctx.roles);

  const hasAny =
    canProjects || canAr || canAp || canTreasury || canInventory || canProcurement || canOverhead || canProfitability;
  if (!hasAny) redirect("/dashboard");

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

      <TenantReportsHub
        canProjects={canProjects}
        canAr={canAr}
        canAp={canAp}
        canTreasury={canTreasury}
        canInventory={canInventory}
        canProcurement={canProcurement}
        canOverhead={canOverhead}
        canProfitability={canProfitability}
      />
    </PageShell>
  );
}
