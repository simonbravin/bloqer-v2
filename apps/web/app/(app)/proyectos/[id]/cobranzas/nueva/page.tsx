import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CollectionForm } from "@/features/collections";
import { getCurrentUser } from "@/lib/auth";
import { PageShell } from "@/components/layout/page-shell";
import { can } from "@bloqer/domain";
import {
  getProjectShellInfo,
  getTenantModuleGate,
  listCollectibleReceivablesByProject,
  listSelectableTreasuryAccounts,
  ServiceError,
} from "@bloqer/services";
import { Button } from "@/components/ui/button";
import { formatMoneyAmount } from "@/lib/format-money";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ receivableId?: string | string[] }>;
}

export default async function NuevaCobranzaPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id } = await params;
  if (!can(current.tenantCtx.roles, "EDIT", "AR")) {
    redirect(`/proyectos/${id}/cobranzas`);
  }

  const { receivableId: preSelectedId } = await searchParams;

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let openReceivables;
  let allAccounts;
  try {
    const [project, gate] = await Promise.all([getProjectShellInfo(id, ctx), getTenantModuleGate(ctx)]);
    if (project.status !== "ACTIVE" || !gate.isEnabled("TREASURY")) redirect(`/proyectos/${id}/cobranzas`);
    const [receivablesResult, accountsResult] = await Promise.all([
      listCollectibleReceivablesByProject(id, ctx),
      listSelectableTreasuryAccounts(ctx),
    ]);
    openReceivables = receivablesResult;
    allAccounts = accountsResult;
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const selected = preSelectedId === undefined
    ? openReceivables[0]
    : openReceivables.find((item) => item.id === preSelectedId);
  const activeAccounts = allAccounts
    .filter((a) => a.status === "ACTIVE" && (!a.companyId || a.companyId === selected?.companyId))
    .map((a) => ({ id: a.id, name: a.name, currency: a.currency }));

  return (
    <PageShell variant="default" className="space-y-6">
      <div className="flex items-center gap-4">
        <h1 className="text-2xl font-bold tracking-tight">Nueva cobranza</h1>
      </div>

      {openReceivables.length === 0 ? (
        <div className="rounded-lg border bg-card p-6">
          <p className="text-sm text-muted-foreground">
            No hay cuentas por cobrar pendientes en este proyecto.{" "}
            <Link
              href={`/proyectos/${id}/cuentas-por-cobrar`}
              className="underline underline-offset-2"
            >
              Ver cuentas por cobrar
            </Link>
          </p>
        </div>
      ) : (
        <>
          {!selected && (
            <p role="alert" className="text-sm text-destructive">
              La cuenta indicada no está en la lista de pendientes de esta obra. Elegí una cuenta o{" "}
              <Link className="underline" href={`/proyectos/${id}/cuentas-por-cobrar`}>revisá Cuentas por cobrar</Link>.
            </p>
          )}
          {(openReceivables.length > 1 || !selected) && (
            <div className="rounded-lg border bg-card px-6 py-4">
              <p className="mb-2 text-sm font-medium">Seleccionar cuenta por cobrar</p>
              <div className="flex flex-wrap gap-2">
                {openReceivables.map((r) => (
                  <Button
                    key={r.id}
                    variant={selected?.id === r.id ? "default" : "outline"}
                    size="sm"
                    className="h-auto max-w-full whitespace-normal break-words py-2"
                    asChild
                  >
                    <Link href={`/proyectos/${id}/cobranzas/nueva?receivableId=${r.id}`} aria-current={selected?.id === r.id ? "true" : undefined}>
                      {r.salesInvoiceCode} · {r.clientName} · {formatMoneyAmount(r.balanceDue, r.currency)}
                    </Link>
                  </Button>
                ))}
              </div>
            </div>
          )}

          {selected && (
            <div className="space-y-3">
              <p className="break-words text-sm font-medium">{selected.salesInvoiceCode} · {selected.clientName}</p>
              <CollectionForm
                key={selected.id}
                projectId={id}
                receivableId={selected.id}
                receivableBalance={selected.balanceDue}
                receivableCurrency={selected.currency}
                accounts={activeAccounts}
              />
            </div>
          )}
        </>
      )}
    </PageShell>
  );
}
