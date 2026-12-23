import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  canRegisterApPayment,
  canViewCompanyAp,
  getProjectShellInfo,
  getSupplierAdvanceStatement,
  getTenantModuleGate,
  listSupplierAdvanceOrders,
  listSelectableTreasuryAccounts,
  ServiceError,
} from "@bloqer/services";
import { toIsoDateInTimeZone } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { SupplierAdvanceForm, SupplierAdvanceWorkspace } from "@/features/ap/components/supplier-advance-form";
import { SupplierAdvanceStatement } from "@/features/ap/components/supplier-advance-statement";
import { parsePage } from "@/lib/parse-page";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export default async function ProjectSupplierAdvancesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ oc?: string; page?: string; anticipo?: string }>;
}) {
  const [ctx, { id }, query] = await Promise.all([buildTenantServiceContext(), params, searchParams]);
  if (!ctx) redirect("/login");
  if (Object.values(query).some((value) => Array.isArray(value))) notFound();
  try {
    const [project, statement, gate] = await Promise.all([
      getProjectShellInfo(id, ctx),
      getSupplierAdvanceStatement(ctx, {
        projectId: id,
        advanceId: query.anticipo,
        page: query.anticipo ? 1 : parsePage(query.page),
      }),
      getTenantModuleGate(ctx),
    ]);
    const canOperate =
      project.status === "ACTIVE" &&
      gate.isEnabled("PROCUREMENT") &&
      gate.isEnabled("TREASURY") &&
      canRegisterApPayment(ctx.roles);
    const [orders, accounts] =
      canOperate && !query.anticipo
        ? await Promise.all([listSupplierAdvanceOrders(id, ctx), listSelectableTreasuryAccounts(ctx)])
        : [[], []];
    const scopedAccounts = accounts.filter((a) => !a.companyId || orders.some((o) => o.companyId === a.companyId));
    const today = toIsoDateInTimeZone();
    const actor = { tenantId: ctx.tenantId, actorUserId: ctx.actorUserId, activeCompanyId: ctx.companyId, projectId: id };
    return (
      <SupplierAdvanceWorkspace key={JSON.stringify(actor)}>
        <PageShell variant="default" className="space-y-6">
          <ProjectPageHeader
            title="Anticipos a proveedores"
            subtitle={project.name}
            actions={
              <>
                <Link
                  href={`/proyectos/${id}/cuentas-por-pagar/proveedores`}
                  className="inline-flex min-h-11 items-center text-sm underline"
                >
                  Cuenta corriente
                </Link>
                {canViewCompanyAp(ctx.roles) && (
                  <Link
                    href="/finanzas/anticipos-proveedor"
                    className="inline-flex min-h-11 items-center text-sm underline"
                  >
                    Anticipos de todas las obras
                  </Link>
                )}
              </>
            }
          />
          {query.anticipo && (
            <Link
              className="inline-flex min-h-11 items-center text-sm underline"
              href={`/proyectos/${id}/anticipos-proveedor`}
            >
              Ver todos los anticipos de la obra
            </Link>
          )}
          {canOperate && !query.anticipo && (
            <section className="space-y-2">
              <h2 className="font-semibold">Entregar un anticipo sin factura</h2>
              <SupplierAdvanceForm
                key={query.oc ?? "new"}
                actor={actor}
                options={{ kind: "register", orders, accounts: scopedAccounts, initialOrderId: query.oc }}
                today={today}
              />
            </section>
          )}
          <SupplierAdvanceStatement
            focused={Boolean(query.anticipo)}
            actor={actor}
            statement={statement}
            canOperate={canOperate}
            today={today}
          />
        </PageShell>
      </SupplierAdvanceWorkspace>
    );
  } catch (error) {
    if (error instanceof ServiceError && ["NOT_FOUND", "FORBIDDEN"].includes(error.code)) notFound();
    if (error instanceof ServiceError && error.code === "CONFLICT") {
      return (
        <PageShell variant="default" className="space-y-4">
          <h1 className="text-xl font-semibold">Anticipos a proveedores</h1>
          <p role="alert">
            Hay datos incompatibles en los anticipos. Revisá la obra, la empresa y la orden de origen antes de
            continuar.
          </p>
        </PageShell>
      );
    }
    throw error;
  }
}
