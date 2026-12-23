import Link from "next/link";
import { Button } from "@/components/ui/button";
import { supplierAccountHref } from "@/features/ap/lib/supplier-account-links";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { Pagination } from "@/components/ui/pagination";
import { ListViewToggle } from "@/components/ui/list-view-toggle";
import { ListSectionSkeleton } from "@/components/ui/list-section-skeleton";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { AgingFilters, AgingSummaryCards, AgingTable } from "@/features/aging";
import {
  PayableListSection,
  PayablesFieldExperience,
  SupplierInvoiceListSection,
  PaymentListSection,
  type PayableListItem,
  type SupplierInvoiceListItem,
  type PaymentListItem,
} from "@/features/ap";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import {
  getPayableAgingReport,
  getProjectShellInfo,
  listPayablesByProject,
  listPayablesFieldBoard,
  listPaymentsByProject,
  listSupplierInvoicesByProject,
  parseAgingFilters,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { parsePage } from "@/lib/parse-page";
import { isPayablesFieldViewport, parseViewportHint, VIEWPORT_COOKIE } from "@/lib/viewport-hint-cookie";

const PAGE_SIZE = 20;
const RELATED_PAGE_SIZE = 5;

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    field?: string;
    fieldPage?: string;
    page?: string;
    search?: string;
    currency?: string;
    bucket?: string;
    asOfDate?: string;
    contactId?: string;
    includePaid?: string;
  }>;
}

export default async function CuentasPorPagarPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id } = await params;
  const sp = await searchParams;
  const page = parsePage(sp.page);
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  try {
    await getProjectShellInfo(id, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
    throw err;
  }

  const hint = parseViewportHint((await cookies()).get(VIEWPORT_COOKIE)?.value);
  const loadField = isPayablesFieldViewport(hint);

  if (loadField) {
    const started = Date.now();
    let board;
    try {
      board = await listPayablesFieldBoard(ctx, { projectId: id }, {
        field: sp.field, search: sp.search, page: parsePage(sp.fieldPage),
      });
    } catch (err) {
      if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
      if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect(`/proyectos/${id}`);
      throw err;
    }
    const queryMs = Date.now() - started;
    return (
      <PageShell variant="default" className="space-y-6">
        <ProjectPageHeader
          title="Cuentas por pagar"
          subtitle={`${board.total} ${board.total === 1 ? "cuenta" : "cuentas"}`}
          actions={<Button asChild variant="outline" size="sm" className="min-h-11"><Link href={supplierAccountHref(id)}>Cuenta corriente</Link></Button>}
        />
        <PayablesFieldExperience
          board={board}
          hrefPrefix={`/proyectos/${id}/cuentas-por-pagar`}
          queryMs={queryMs}
        />
      </PageShell>
    );
  }

  let payablesResult;
  let agingReport;
  try {
    [payablesResult, agingReport] = await Promise.all([
      listPayablesByProject(id, ctx, { page, pageSize: PAGE_SIZE }),
      getPayableAgingReport(parseAgingFilters({ ...sp, projectId: id }), ctx),
    ]);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect(`/proyectos/${id}`);
    throw err;
  }

  const [supplierInvoicesRes, paymentsRes] = await Promise.allSettled([
    listSupplierInvoicesByProject(id, ctx, { page: 1, pageSize: RELATED_PAGE_SIZE }),
    listPaymentsByProject(id, ctx, { page: 1, pageSize: RELATED_PAGE_SIZE }),
  ]);

  const supplierInvoicesResult =
    supplierInvoicesRes.status === "fulfilled" ? supplierInvoicesRes.value : { data: [], total: 0 };
  const paymentsResult = paymentsRes.status === "fulfilled" ? paymentsRes.value : { data: [], total: 0 };

  const payables = payablesResult.data;
  const payablesTotal = payablesResult.total;

  const items: PayableListItem[] = payables.map((p) => ({
    id: p.id,
    supplierName: p.supplierName,
    companyName: ctx.companyId ? undefined : p.companyName,
    supplierInvoiceId: p.supplierInvoiceId,
    supplierInvoiceCode: p.supplierInvoiceCode,
    dueDate: p.dueDate,
    status: p.status,
    originalAmount: p.originalAmount,
    paidAmount: p.paidAmount,
    balanceDue: p.balanceDue,
    currency: p.currency,
    classLabel: p.classLabel,
    classFamily: p.classFamily,
  }));
  const supplierInvoices: SupplierInvoiceListItem[] = supplierInvoicesResult.data.map((inv) => ({
    id: inv.id,
    code: inv.code,
    companyName: ctx.companyId ? undefined : inv.companyName,
    supplierName: inv.supplierName,
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    totalAmount: inv.totalAmount,
    currency: inv.currency,
    status: inv.status,
    invoiceLetter: inv.invoiceLetter,
    documentKind: inv.documentKind,
    classLabel: inv.classLabel,
    classFamily: inv.classFamily,
  }));
  const payments: PaymentListItem[] = paymentsResult.data.map((p) => ({
    id: p.id,
    paymentDate: p.paymentDate,
    amount: p.amount,
    currency: p.currency,
    status: p.status,
    accountName: p.accountName,
    supplierInvoiceId: p.supplierInvoiceId,
  }));

  return (
    <PageShell variant="default" className="space-y-6">
      <div className="space-y-6" data-testid="payables-desktop-view">
      <ProjectPageHeader
        title="Cuentas por pagar"
        subtitle={`${payablesTotal} ${payablesTotal === 1 ? "cuenta" : "cuentas"}`}
        actions={
          <>
          <Button asChild variant="outline" size="sm" className="min-h-11 md:min-h-9"><Link href={supplierAccountHref(id)}>Cuenta corriente</Link></Button>
          <Suspense fallback={null}>
            <ListViewToggle storageKey={`cuentas-por-pagar-${id}`} />
          </Suspense>
          </>
        }
      />

      <p className="text-xs text-muted-foreground">Saldos actuales · vencimientos al {formatDate(agingReport.asOfDate)}</p>

      <h2 className="text-lg font-semibold">Antigüedad de saldos</h2>
      <p className="text-xs text-muted-foreground">Estos filtros se aplican al resumen y detalle de antigüedad. El listado de cuentas y las transacciones recientes conservan su alcance.</p>
      <AgingFilters supplierMode />
      <AgingSummaryCards report={agingReport} currency={sp.currency} />
      <AgingTable report={agingReport} payableBase={`/proyectos/${id}`} />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Transacciones relacionadas</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Facturas recientes de proveedor</h3>
            {supplierInvoicesRes.status === "rejected" ? <p role="status" className="text-sm text-muted-foreground">No se pudieron consultar las facturas recientes. El resumen de cuentas sigue disponible.</p> : null}
            {supplierInvoicesRes.status === "fulfilled" ? <Suspense fallback={<ListSectionSkeleton />}>
              <SupplierInvoiceListSection
                invoices={supplierInvoices}
                hrefPrefix={`/proyectos/${id}/facturas-proveedor`}
              />
            </Suspense> : null}
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-medium">Pagos recientes</h3>
            {paymentsRes.status === "rejected" ? <p role="status" className="text-sm text-muted-foreground">No se pudieron consultar los pagos recientes. El resumen de cuentas sigue disponible.</p> : null}
            {paymentsRes.status === "fulfilled" ? <Suspense fallback={<ListSectionSkeleton />}>
              <PaymentListSection payments={payments} hrefPrefix={`/proyectos/${id}/pagos`} />
            </Suspense> : null}
          </div>
        </CardContent>
      </Card>

      <Suspense fallback={<ListSectionSkeleton />}>
        <PayableListSection
          payables={items}
          hrefPrefix={`/proyectos/${id}/cuentas-por-pagar`}
          supplierInvoiceHrefPrefix={`/proyectos/${id}/facturas-proveedor`}
        />
      </Suspense>

      <Suspense fallback={null}>
        <Pagination page={page} pageSize={PAGE_SIZE} total={payablesTotal} />
      </Suspense>
      </div>
    </PageShell>
  );
}
