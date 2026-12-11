import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { CollectionForm } from "@/features/collections";
import { getCurrentUser } from "@/lib/auth";
import { PageShell } from "@/components/layout/page-shell";
import { can } from "@bloqer/domain";
import { getProjectShellInfo, getReceivableById, getTenantModuleGate, listSelectableTreasuryAccounts, ServiceError } from "@bloqer/services";
import { isReceivablesFieldViewport, parseViewportHint, VIEWPORT_COOKIE } from "@/lib/viewport-hint-cookie";

interface PageProps {
  params: Promise<{ id: string; receivableId: string }>;
}

export default async function CobrarReceivablePage({ params }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id, receivableId } = await params;
  if (!can(current.tenantCtx.roles, "EDIT", "AR")) {
    redirect(`/proyectos/${id}/cuentas-por-cobrar/${receivableId}`);
  }

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let receivable;
  let allAccounts;
  try {
    const [project, gate] = await Promise.all([getProjectShellInfo(id, ctx), getTenantModuleGate(ctx)]);
    if (project.status !== "ACTIVE" || !gate.isEnabled("TREASURY")) {
      redirect(`/proyectos/${id}/cuentas-por-cobrar/${receivableId}`);
    }
    const [receivableResult, accountsResult] = await Promise.all([
      getReceivableById(receivableId, ctx, id),
      listSelectableTreasuryAccounts(ctx),
    ]);
    receivable = receivableResult;
    allAccounts = accountsResult;
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const activeAccounts = allAccounts
    .filter((a) => a.status === "ACTIVE" && (!a.companyId || a.companyId === receivable.companyId))
    .map((a) => ({ id: a.id, name: a.name, currency: a.currency }));

  const isBlocked = receivable.status === "PAID" || receivable.status === "CANCELLED";
  const hint = parseViewportHint((await cookies()).get(VIEWPORT_COOKIE)?.value);
  const fieldMode = isReceivablesFieldViewport(hint);
  const detailHref = `/proyectos/${id}/cuentas-por-cobrar/${receivableId}`;

  return (
    <PageShell
      variant="default"
      className="space-y-6"
      breadcrumbSegmentLabels={{ [receivableId]: receivable.clientName }}
    >
      <div className="flex items-center gap-4">
        <h1 className="text-2xl font-bold tracking-tight">Registrar cobro</h1>
      </div>

      {isBlocked ? (
        <div className="rounded-lg border bg-card p-6">
          <p className="text-sm text-muted-foreground">
            Esta cuenta por cobrar está en estado{" "}
            <strong>{receivable.status === "PAID" ? "saldada" : "cancelada"}</strong> y no admite
            nuevos cobros.{" "}
            <Link
              href={`/proyectos/${id}/cuentas-por-cobrar/${receivableId}`}
              className="underline underline-offset-2"
            >
              Ver detalle
            </Link>
          </p>
        </div>
      ) : (
        <CollectionForm
          projectId={id}
          receivableId={receivableId}
          receivableBalance={receivable.balanceDue}
          receivableCurrency={receivable.currency}
          accounts={activeAccounts}
          fieldMode={fieldMode}
          clientName={receivable.clientName}
          successHref={fieldMode ? `${detailHref}?collected=1` : undefined}
        />
      )}
    </PageShell>
  );
}
