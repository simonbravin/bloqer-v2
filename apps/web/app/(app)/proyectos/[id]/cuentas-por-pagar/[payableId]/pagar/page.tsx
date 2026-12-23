import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { PaymentForm } from "@/features/ap";
import { getCurrentUser } from "@/lib/auth";
import { PageShell } from "@/components/layout/page-shell";
import { getProjectShellInfo, getPayableById, listSelectableTreasuryAccounts, getTenantModuleGate, canRegisterApPayment, ServiceError } from "@bloqer/services";
import { isPayablesFieldViewport, parseViewportHint, VIEWPORT_COOKIE } from "@/lib/viewport-hint-cookie";

interface PageProps {
  params: Promise<{ id: string; payableId: string }>;
}

export default async function PagarPage({ params }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id, payableId } = await params;
  if (!canRegisterApPayment(current.tenantCtx.roles)) {
    redirect(`/proyectos/${id}/cuentas-por-pagar/${payableId}`);
  }

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  if (!(await getTenantModuleGate(ctx)).isEnabled("TREASURY")) redirect(`/proyectos/${id}/cuentas-por-pagar/${payableId}`);
  let payable;
  let allAccounts;
  try {
    const [payableResult, accountsResult, project] = await Promise.all([
      getPayableById(payableId, ctx, id),
      listSelectableTreasuryAccounts(ctx),
      getProjectShellInfo(id, ctx),
    ]);
    if (project.status !== "ACTIVE") redirect(`/proyectos/${id}/cuentas-por-pagar/${payableId}`);
    payable = payableResult;
    allAccounts = accountsResult;
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const activeAccounts = allAccounts
    .filter(
      (a) =>
        a.status === "ACTIVE" && a.currency === payable.currency && (!a.companyId || a.companyId === payable.companyId),
    )
    .map((a) => ({ id: a.id, name: a.name, currency: a.currency }));

  const isBlocked = payable.status === "PAID" || payable.status === "CANCELLED";
  const hint = parseViewportHint((await cookies()).get(VIEWPORT_COOKIE)?.value);
  const fieldMode = isPayablesFieldViewport(hint);
  const detailHref = `/proyectos/${id}/cuentas-por-pagar/${payableId}`;

  return (
    <PageShell
      variant="form"
      className="space-y-6"
      breadcrumbSegmentLabels={{ [payableId]: payable.supplierName }}
    >
      <div className="space-y-1 [overflow-wrap:anywhere]">
        <h1 className="text-2xl font-bold tracking-tight">Registrar pago</h1>
        <p className="font-medium">{payable.supplierName} · {payable.supplierInvoiceCode ?? "Cuenta por pagar"}</p>
        <p className="text-sm text-muted-foreground">{[payable.companyName, payable.currency].filter(Boolean).join(" · ")}</p>
      </div>

      <p className="text-sm text-muted-foreground">
        Elegí la cuenta de tesorería de la empresa. El débito se registra al confirmar el pago.
      </p>

      {isBlocked ? (
        <div className="rounded-lg border bg-card p-6">
          <p className="text-sm text-muted-foreground">
            Esta cuenta por pagar está en estado{" "}
            <strong>{payable.status === "PAID" ? "pagada" : "cancelada"}</strong> y no admite nuevos
            pagos.{" "}
            <Link
              href={`/proyectos/${id}/cuentas-por-pagar/${payableId}`}
              className="underline underline-offset-2"
            >
              Ver detalle
            </Link>
          </p>
        </div>
      ) : (
        <PaymentForm
          projectId={id}
          key={JSON.stringify([ctx.tenantId, ctx.actorUserId, ctx.companyId, payable.companyId, id, payableId])}
          paymentContext={{ tenantId: ctx.tenantId, actorUserId: ctx.actorUserId, activeCompanyId: ctx.companyId, companyId: payable.companyId }}
          payableId={payableId}
          payableBalance={payable.balanceDue}
          payableCurrency={payable.currency}
          accounts={activeAccounts}
          fieldMode={fieldMode}
          supplierName={payable.supplierName}
          successHref={fieldMode ? `${detailHref}?paid=1` : undefined}
        />
      )}
    </PageShell>
  );
}
