import { cookies } from "next/headers";
import { formatDate } from "@/lib/format";
import { formatMoneyAmount, isPositiveMoneyAmount } from "@/lib/format-money";
import Link from "next/link";
import { supplierAccountHref } from "@/features/ap/lib/supplier-account-links";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { DataTableSection } from "@/components/ui/data-table-section";
import {
  PayableFieldDetailView,
  PayableStatusBadge,
  PaymentTable,
  RegisterCompanyPaymentDialog,
} from "@/features/ap";
import type { PaymentListItem } from "@/features/ap";
import { getCurrentUser } from "@/lib/auth";
import { PageShell } from "@/components/layout/page-shell";
import {
  getCompanyPayableById,
  getSupplierInvoiceById,
  listPaymentsByPayable,
  listSelectableTreasuryAccounts,
  canRegisterApPayment,
  getTenantModuleGate,
  ServiceError,
} from "@bloqer/services";
import { Button } from "@/components/ui/button";
import { isPayablesFieldViewport, parseViewportHint, VIEWPORT_COOKIE } from "@/lib/viewport-hint-cookie";
import { DocumentClassBadge } from "@/features/finance/components/document-class-badge";

interface PageProps {
  params: Promise<{ payableId: string }>;
  searchParams: Promise<{ pagar?: string; paid?: string }>;
}

export default async function FinanzasPayableDetailPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { payableId } = await params;
  const { pagar, paid } = await searchParams;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let payable;
  let payments;
  try {
    const [payableResult, paymentsResult] = await Promise.all([
      getCompanyPayableById(payableId, ctx),
      listPaymentsByPayable(payableId, ctx),
    ]);
    payable = payableResult;
    payments = paymentsResult;
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN"))
      notFound();
    throw err;
  }

  const canPay =
    (await getTenantModuleGate(ctx)).isEnabled("TREASURY") &&
    canRegisterApPayment(ctx.roles) &&
    (payable.status === "OPEN" || payable.status === "PARTIAL" || payable.status === "OVERDUE");

  const hint = parseViewportHint((await cookies()).get(VIEWPORT_COOKIE)?.value);
  const loadField = isPayablesFieldViewport(hint);

  if (loadField) {
    let invoiceCode: string | null = null;
    try {
      const invoice = await getSupplierInvoiceById(payable.supplierInvoiceId, ctx);
      invoiceCode = invoice.code;
    } catch (err) {
      if (!(err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN"))) {
        throw err;
      }
    }
    return (
      <PageShell variant="detail" className="space-y-6" breadcrumbLabel={payable.supplierName}>
        <PayableFieldDetailView
          supplierName={payable.supplierName}
          companyName={payable.companyName}
          invoiceCode={invoiceCode}
          invoiceHref={`/finanzas/facturas-proveedor/${payable.supplierInvoiceId}`}
          projectName={null}
          issueDate={payable.issueDate}
          dueDate={payable.dueDate}
          currency={payable.currency}
          originalAmount={payable.originalAmount}
          paidAmount={payable.paidAmount}
          creditedAmount={payable.creditedAmount}
          advanceAppliedAmount={payable.advanceAppliedAmount}
          balanceDue={payable.balanceDue}
          status={payable.status}
          payments={payments.map((p) => ({
            id: p.id,
            paymentDate: p.paymentDate,
            amount: p.amount,
            currency: p.currency,
            accountName: p.accountName,
            reference: p.reference ?? null,
            status: p.status,
            href: `/finanzas/pagos-proveedor/${p.id}`,
          }))}
          canPay={canPay}
          payHref={canPay ? `/finanzas/cuentas-por-pagar/${payableId}/pagar` : null}
          paidBanner={paid === "1"}
        />
        <Button asChild variant="outline" size="sm" className="min-h-11 md:min-h-9"><Link href={supplierAccountHref(null, payable)}>Cuenta corriente</Link></Button>
      </PageShell>
    );
  }

  /** Only load treasury accounts when the dialog can actually open — avoid 404 if TREASURY is gated. */
  let activeAccounts: { id: string; name: string; currency: string }[] = [];
  if (canPay) {
    try {
      const accountsResult = await listSelectableTreasuryAccounts(ctx);
      activeAccounts = accountsResult
        .filter(
          (a) =>
            a.status === "ACTIVE" &&
            a.currency === payable.currency && (!a.companyId || a.companyId === payable.companyId),
        )
        .map((a) => ({
          id: a.id,
          name: a.name,
          currency: a.currency,
        }));
    } catch (err) {
      if (!(err instanceof ServiceError && err.code === "FORBIDDEN")) throw err;
      // Detail remains usable; dialog will show empty-accounts messaging.
    }
  }

  const paymentItems: PaymentListItem[] = payments.map((p) => ({
    id: p.id,
    paymentDate: p.paymentDate,
    amount: p.amount,
    currency: p.currency,
    status: p.status,
    accountName: p.accountName,
    supplierInvoiceId: p.supplierInvoiceId,
  }));

  const openPagarDeepLink = pagar === "1";
  const blockedByStatus = payable.status === "PAID" || payable.status === "CANCELLED";

  return (
    <PageShell variant="detail" className="space-y-6" breadcrumbLabel={payable.supplierName}>
      <div className="flex items-center gap-4">
        <h1 className="text-2xl font-bold tracking-tight">Cuenta por pagar (empresa)</h1>
        {payable.classLabel ? (
          <DocumentClassBadge
            classLabel={payable.classLabel}
            classFamily={payable.classFamily}
          />
        ) : null}
        <PayableStatusBadge status={payable.status} />
      </div>

      <div className="rounded-lg border bg-card p-6 space-y-4">
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-muted-foreground">Proveedor</p>
            <p className="font-medium">{payable.supplierName}</p>
            <p className="text-sm text-muted-foreground">{payable.companyName}</p>
            <Link className="inline-flex min-h-9 items-center text-sm text-primary underline" href={supplierAccountHref(null, payable)}>Ver cuenta corriente</Link>
          </div>
          <div>
            <p className="text-muted-foreground">Moneda</p>
            <p className="font-medium">{payable.currency}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Emisión</p>
            <p className="font-medium">{formatDate(payable.issueDate)}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Vencimiento</p>
            <p className="font-medium">{formatDate(payable.dueDate)}</p>
          </div>
        </div>

        <hr />

        <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <div>
            <p className="text-muted-foreground">Total original</p>
            <p className="font-medium tabular-nums">
              {formatMoneyAmount(payable.originalAmount, payable.currency)}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Pagado</p>
            <p className="font-medium tabular-nums">
              {formatMoneyAmount(payable.paidAmount, payable.currency)}
            </p>
          </div>
          {isPositiveMoneyAmount(payable.advanceAppliedAmount) ? (
            <div>
              <p className="text-muted-foreground">Anticipo aplicado</p>
              <p className="font-medium tabular-nums">
                {formatMoneyAmount(payable.advanceAppliedAmount, payable.currency)}
              </p>
            </div>
          ) : null}
          {Number(payable.creditedAmount) > 0 ? (
            <div>
              <p className="text-muted-foreground">Créditos NC</p>
              <p className="font-medium tabular-nums">
                {formatMoneyAmount(payable.creditedAmount, payable.currency)}
              </p>
            </div>
          ) : null}
          <div>
            <p className="text-muted-foreground font-semibold">Saldo pendiente</p>
            <p className="font-semibold tabular-nums">
              {formatMoneyAmount(payable.balanceDue, payable.currency)}
            </p>
          </div>
        </div>

        <Button asChild variant="outline">
          <Link href={`/finanzas/facturas-proveedor/${payable.supplierInvoiceId}`}>
            Ver factura →
          </Link>
        </Button>
      </div>

      {canPay ? (
        <div className="flex justify-end">
          <Suspense fallback={<Button disabled>Registrar pago</Button>}>
            <RegisterCompanyPaymentDialog
              key={JSON.stringify([ctx.tenantId, ctx.actorUserId, ctx.companyId, payable.companyId, payableId])}
              paymentContext={{ tenantId: ctx.tenantId, actorUserId: ctx.actorUserId, activeCompanyId: ctx.companyId, companyId: payable.companyId }}
              payableId={payableId}
              supplierName={payable.supplierName}
              payableBalance={payable.balanceDue}
              payableCurrency={payable.currency}
              accounts={activeAccounts}
              defaultOpen={openPagarDeepLink}
            />
          </Suspense>
        </div>
      ) : openPagarDeepLink && blockedByStatus ? (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
          Esta cuenta por pagar está en estado{" "}
          <strong>{payable.status === "PAID" ? "pagada" : "cancelada"}</strong> y no admite nuevos
          pagos.
        </p>
      ) : payable.status === "OPEN" ||
        payable.status === "PARTIAL" ||
        payable.status === "OVERDUE" ? (
        <p className="text-right text-sm text-muted-foreground">
          El pago lo registra finanzas o tesorería (elige la cuenta bancaria).
        </p>
      ) : null}

      <DataTableSection title="Pagos registrados">
        <PaymentTable payments={paymentItems} hrefPrefix="/finanzas/pagos-proveedor" />
      </DataTableSection>
    </PageShell>
  );
}
