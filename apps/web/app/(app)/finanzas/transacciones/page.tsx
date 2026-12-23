import Link from "next/link";
import { parsePage } from "@/lib/parse-page";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Pagination } from "@/components/ui/pagination";
import { isStorageConfigured } from "@bloqer/config";
import { NewTransactionDialog } from "@/features/finance/components/new-transaction-dialog";
import { LIST_AP_DIRECT_PAYEES, toApPayeeOption } from "@/features/ap/lib/ap-payee-options";
import { toContactPickerOption } from "@/lib/searchable-options";
import { ReportExportActions } from "@/features/reports";
import { MovementFilters, MovementLedgerTable } from "@/features/treasury-reports";
import { PageShell } from "@/components/layout/page-shell";
import { getCurrentUser } from "@/lib/auth";
import { can } from "@bloqer/domain";
import {
  canViewCompanyAp,
  DEFAULT_CASH_DATE_RANGE_DAYS,
  DEFAULT_PAGE_SIZE,
  defaultDateRangeDays,
  getAccountMovementReport,
  getCompanyFiscalContext,
  getTenantModuleGate,
  listAllContacts,
  listProjects,
  listTreasuryAccounts,
  parseMovementReportFilters,
  resolvePagination,
  ServiceError,
  type MovementReportRow,
  canEditCompanyAp,
  canEditCompanyAr,
} from "@bloqer/services";

interface PageProps {
  searchParams: Promise<{
    tab?: string;
    view?: string;
    page?: string;
    status?: string;
    from?: string;
    to?: string;
    dateFrom?: string;
    dateTo?: string;
    accountId?: string;
    type?: string;
    sourceType?: string;
    currency?: string;
    includeInternalTransfers?: string;
    scope?: string;
    projectId?: string;
    register?: string;
    sort?: string;
    dir?: string;
    class?: string;
    corporateApPayments?: string;
  }>;
}

function wantsRegisterAp(sp: Awaited<PageProps["searchParams"]>): boolean {
  return sp.register === "ap";
}

/** Strip transfer-only filters that do not apply to Finanzas → Transacciones. */
function sanitizeFinanceMovementSp(sp: Awaited<PageProps["searchParams"]>) {
  const type =
    sp.type === "TRANSFER_IN" || sp.type === "TRANSFER_OUT" ? undefined : sp.type;
  const sourceType = sp.sourceType === "INTERNAL_TRANSFER" ? undefined : sp.sourceType;
  return { ...sp, type, sourceType };
}

function movementExportParams(sp: Awaited<PageProps["searchParams"]>): Record<string, string | undefined> {
  const clean = sanitizeFinanceMovementSp(sp);
  const params: Record<string, string | undefined> = {
    accountId: clean.accountId,
    dateFrom: clean.dateFrom,
    dateTo: clean.dateTo,
    type: clean.type,
    sourceType: clean.sourceType,
    currency: clean.currency,
    scope: clean.scope,
    projectId: clean.projectId,
    class: clean.class,
    corporateApPayments: clean.corporateApPayments,
    // Operational ledger never includes bank↔bank internal transfers.
    includeInternalTransfers: "false",
  };
  if (!params.accountId && (!params.dateFrom || !params.dateTo)) {
    const defaults = defaultDateRangeDays(DEFAULT_CASH_DATE_RANGE_DAYS);
    params.dateFrom = params.dateFrom ?? defaults.dateFrom;
    params.dateTo = params.dateTo ?? defaults.dateTo;
  }
  return params;
}

function buildMovementFilters(
  sp: Awaited<PageProps["searchParams"]>,
  page: number,
): Parameters<typeof getAccountMovementReport>[0] {
  const clean = sanitizeFinanceMovementSp(sp);
  const parsed = parseMovementReportFilters(clean);
  const defaults = defaultDateRangeDays(DEFAULT_CASH_DATE_RANGE_DAYS);
  return {
    ...parsed,
    includeInternalTransfers: false,
    dateFrom: clean.dateFrom || defaults.dateFrom,
    dateTo: clean.dateTo || defaults.dateTo,
    sortDir: clean.dir === "asc" ? "asc" : "desc",
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  };
}

export default async function FinanzasTransaccionesPage({ searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const sp = await searchParams;
  const { page } = resolvePagination({ page: parsePage(sp.page), pageSize: DEFAULT_PAGE_SIZE });

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  const gate = await getTenantModuleGate(ctx);
  const treasuryModuleOn = gate.isEnabled("TREASURY");
  const canTreasury = treasuryModuleOn && can(ctx.roles, "VIEW", "TREASURY");
  const canAp = gate.isEnabled("AP") && canViewCompanyAp(ctx.roles);
  const canViewProjects = gate.isEnabled("PROJECTS") && can(ctx.roles, "VIEW", "PROJECTS");
  const canEditAr = gate.isEnabled("AR") && canEditCompanyAr(ctx.roles);
  const canViewAr = gate.isEnabled("AR") && can(ctx.roles, "VIEW", "AR");

  if (!canTreasury && !canAp && !canViewAr) redirect("/dashboard");

  if (sp.tab || sp.view || sp.status || sp.from || sp.to) {
    const canonical = new URLSearchParams();
    for (const [key, value] of Object.entries(sp)) {
      if (!value) continue;
      if (key === "tab" || key === "view" || key === "status" || key === "from" || key === "to") continue;
      canonical.set(key, value);
    }
    redirect(`/finanzas/transacciones?${canonical.toString()}`);
  }

  const canEditAp = gate.isEnabled("AP") && canEditCompanyAp(ctx.roles);
  const canEditTreasury = treasuryModuleOn && can(ctx.roles, "EDIT", "TREASURY");

  let suppliersForDialog: {
    id: string;
    label: string;
    country?: string;
    ivaCondition?: string | null;
  }[] = [];
  let clientsForDialog: {
    id: string;
    label: string;
    country?: string;
    ivaCondition?: string | null;
  }[] = [];
  let treasuryAccountsForDialog: { id: string; label: string; currency: string }[] = [];
  let projectOptions: { id: string; name: string }[] = [];
  let companyCountry: string | null = null;
  let companyIvaCondition: string | null = null;
  try {
    const fiscal = await getCompanyFiscalContext(ctx);
    if (fiscal) {
      companyCountry = fiscal.country;
      companyIvaCondition = fiscal.ivaCondition;
    }
  } catch { /* defaults */ }

  if (canEditAp) {
    try {
      const payees = await listAllContacts(LIST_AP_DIRECT_PAYEES, ctx);
      suppliersForDialog = payees.map(toApPayeeOption);
    } catch (err) {
      if (!(err instanceof ServiceError && err.code === "FORBIDDEN")) throw err;
    }
  }

  if (canEditTreasury || canEditAr) {
    try {
      const clients = await listAllContacts({ role: "CLIENT", status: "ACTIVE" }, ctx);
      clientsForDialog = clients.map(toContactPickerOption);
    } catch (err) {
      if (!(err instanceof ServiceError && err.code === "FORBIDDEN")) throw err;
    }
  }

  if (canEditTreasury) {
    try {
      const accountsResult = await listTreasuryAccounts(ctx, { page: 1, pageSize: 200 });
      treasuryAccountsForDialog = accountsResult.data
        .filter(
          (a) =>
            a.status === "ACTIVE" &&
            (!ctx.companyId || !a.companyId || a.companyId === ctx.companyId),
        )
        .map((a) => ({ id: a.id, label: a.name, currency: a.currency }));
    } catch {
      // omit accounts on failure
    }
  }

  if (canViewProjects) {
    try {
      const projectsResult = await listProjects(
        { status: "ACTIVE", page: 1, pageSize: 200 },
        ctx,
      );
      projectOptions = projectsResult.data.map((p) => ({ id: p.id, name: p.name }));
    } catch {
      // omit project filter options
    }
  }

  let movementTotal = 0;
  let movementRows: MovementReportRow[] = [];

  if (canTreasury) {
    try {
      const result = await getAccountMovementReport(buildMovementFilters(sp, page), ctx);
      movementRows = result.rows;
      movementTotal = result.total;
    } catch (err) {
      if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
      throw err;
    }
  }

  return (
    <PageShell variant="default" className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Transacciones</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(canEditAp || canEditTreasury || canEditAr) && (
            <Suspense fallback={null}>
              <NewTransactionDialog
                suppliers={suppliersForDialog}
                clients={clientsForDialog}
                companyCountry={companyCountry}
                companyIvaCondition={companyIvaCondition}
                treasuryAccounts={treasuryAccountsForDialog}
                canAp={canEditAp}
                canTreasury={canEditTreasury}
                canAr={canEditAr}
                defaultOpen={wantsRegisterAp(sp)}
                storageConfigured={isStorageConfigured()}
              />
            </Suspense>
          )}
          {canTreasury ? (
            <ReportExportActions
              exportPath="/api/reports/finanzas/transacciones.csv"
              params={movementExportParams(sp)}
              pdf
            />
          ) : null}
        </div>
      </div>

      {canTreasury ? (
        <>
          <div className="rounded-lg border bg-card p-4">
            <Suspense>
              <MovementFilters variant="finance" projects={projectOptions} />
            </Suspense>
          </div>

          <div className="text-sm text-muted-foreground">
            {movementTotal} movimiento{movementTotal !== 1 ? "s" : ""} encontrado{movementTotal !== 1 ? "s" : ""}.
          </div>

          <MovementLedgerTable
            rows={movementRows}
            showRunningBalance={false}
            showProjectColumn
            canLinkProjects={canViewProjects}
            canEditAccounting={false}
            showFinanceEmptyHelp
          />

          <Suspense fallback={null}>
            <Pagination page={page} pageSize={DEFAULT_PAGE_SIZE} total={movementTotal} />
          </Suspense>
        </>
      ) : (
        <div className="rounded-lg border bg-card px-6 py-8 text-center text-sm text-muted-foreground space-y-3">
          <p>Sin permiso para ver movimientos de caja.</p>
          {canAp ? (
            <p className="flex flex-wrap justify-center gap-3">
              <Link href="/finanzas/cuentas-por-pagar" className="underline underline-offset-2 text-foreground">
                Cuentas por pagar
              </Link>
              <Link
                href="/finanzas/facturas-proveedor?status=DRAFT"
                className="underline underline-offset-2 text-foreground"
              >
                Facturas borrador
              </Link>
            </p>
          ) : null}
        </div>
      )}
    </PageShell>
  );
}
