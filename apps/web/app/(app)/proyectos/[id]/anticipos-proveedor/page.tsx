import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { canRegisterApPayment, canViewCompanyAp, getProjectShellInfo, getSupplierAdvanceStatement, getTenantModuleGate,
  listLinkablePurchaseOrders, listSelectableTreasuryAccounts, ServiceError } from "@bloqer/services";
import { toIsoDateInTimeZone } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { SupplierAdvanceForm } from "@/features/ap/components/supplier-advance-form";
import { SupplierAdvanceStatement } from "@/features/ap/components/supplier-advance-statement";
import { parsePage } from "@/lib/parse-page";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export default async function ProjectSupplierAdvancesPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ oc?: string; page?: string }> }) {
  const [ctx, { id }, query] = await Promise.all([buildTenantServiceContext(), params, searchParams]);
  if (!ctx) redirect("/login");
  try {
    const [project, statement, gate] = await Promise.all([getProjectShellInfo(id, ctx),
      getSupplierAdvanceStatement(ctx, { projectId: id, page: parsePage(query.page) }), getTenantModuleGate(ctx)]);
    const canOperate = project.status === "ACTIVE" && gate.isEnabled("PROCUREMENT") && gate.isEnabled("TREASURY") && canRegisterApPayment(ctx.roles);
    const [orders, accounts] = canOperate ? await Promise.all([listLinkablePurchaseOrders(id, ctx), listSelectableTreasuryAccounts(ctx)]) : [[], []];
    const scopedAccounts = accounts.filter(a => !a.companyId || orders.some(o => o.companyId === a.companyId));
    const today = toIsoDateInTimeZone();
    return <PageShell variant="default" className="space-y-6">
      <ProjectPageHeader title="Anticipos a proveedores" subtitle={project.name} actions={canViewCompanyAp(ctx.roles) ?
        <Link href="/finanzas/anticipos-proveedor" className="text-sm underline">Estado de cuenta por proveedor</Link> : undefined} />
      {canOperate && <section className="space-y-2"><h2 className="font-semibold">Entregar un anticipo sin factura</h2>
        <SupplierAdvanceForm projectId={id} options={{ kind: "register", orders, accounts: scopedAccounts, initialOrderId: query.oc }} today={today}/></section>}
      <SupplierAdvanceStatement statement={statement} canOperate={canOperate} today={today} />
    </PageShell>;
  } catch (error) {
    if (error instanceof ServiceError && ["NOT_FOUND", "FORBIDDEN"].includes(error.code)) notFound();
    throw error;
  }
}
