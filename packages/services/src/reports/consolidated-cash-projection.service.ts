import { Prisma, prisma } from "@bloqer/database";
import { addCalendarDays, calendarPartsInTimeZone, formatCalendarDate, resolveDisplayTimeZone } from "@bloqer/utils";
import { canViewCompanyAp } from "../ap/ap-access";
import { canViewCompanyAr } from "../ar/ar-access";
import { canViewCompanyFinanceHub, canViewCompanyTreasury } from "../finance/finance-access";
import { serializeMoneyDecimal, toMoneyDecimal } from "../finance/money-decimal";
import { computeObligationBalanceDue, normalizeObligationBalanceDue } from "../finance/obligation-balance";
import { ACTIVE_OBLIGATION_STATUSES } from "../finance/obligation-status";
import { currentProjectAccessWhere, hasTenantWideProjectAccess } from "../security/access";
import type { TenantModuleSectionExcludedWarning } from "../tenant-modules/tenant-module-report-warnings";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { BALANCE_AFFECTING_MOVEMENT_STATUSES } from "../treasury/balance-affecting-statuses";
import { getAccountBalancesForAccounts } from "../treasury/balance.service";
import { ServiceError, type ServiceContext } from "../types";
import { monthLabel, projectionBucketKey } from "./report-month";
import { readUnbilledCertifications, type UnbilledCertificationProjection } from "./unbilled-certifications";

type ProjectedFlows = {
  expectedInflows: string | null;
  expectedOutflows: string | null;
  receivableOpenCount: number | null;
  payableOpenCount: number | null;
};

export type ConsolidatedCashProjectionRow = ProjectedFlows & {
  currency: string;
  cashBalance: string | null;
  projectedBalance: string | null;
  office: ProjectedFlows;
  projects: ProjectedFlows | null;
  buckets: Array<ProjectedFlows & {
    periodKey: string;
    periodLabel: string;
    projectedBalance: string | null;
  }>;
};

export type ConsolidatedCashProjectionReport = {
  dateFrom: string;
  dateTo: string;
  timeZone: string;
  scope: {
    obligationCompanyId: string | null;
    projectsRestrictedByMembership: boolean;
    treasuryTenantWide: true;
    cashIncludesFutureMovements: boolean;
  };
  rows: ConsolidatedCashProjectionRow[];
  unbilled: UnbilledCertificationProjection | null;
  warnings: string[];
  sectionsExcluded: TenantModuleSectionExcludedWarning[];
};

const zero = new Prisma.Decimal(0);
const emptyFlows = () => ({ inflows: zero, outflows: zero, receivableCount: 0, payableCount: 0 });
type Flows = ReturnType<typeof emptyFlows>;

function emptyCurrency() {
  return {
    cash: zero, office: emptyFlows(), projects: emptyFlows(), total: emptyFlows(),
    months: new Map<string, Flows>(),
  };
}

type Obligation = {
  projectId: string | null;
  currency: string;
  dueDate: Date;
  originalAmount: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  creditedAmount: Prisma.Decimal;
  advanceAppliedAmount?: Prisma.Decimal;
};

const obligationSelect = {
  projectId: true, currency: true, dueDate: true, originalAmount: true, paidAmount: true, creditedAmount: true,
} as const;

/**
 * D-168. The ledger and open obligations must come from the same snapshot:
 * a collection concurrent with this read cannot appear both in cash and in AR.
 * The existing office-only projection keeps its original scope and formula.
 */
export async function getConsolidatedCashProjectionReport(
  ctx: ServiceContext,
): Promise<ConsolidatedCashProjectionReport> {
  if (!canViewCompanyFinanceHub(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver la proyección consolidada de caja.");
  }

  const snapshot = await prisma.$transaction(async (tx) => {
    const gate = await getTenantModuleGate(ctx, tx);
    const sectionsExcluded: TenantModuleSectionExcludedWarning[] = [];
    const warnings: string[] = [];
    function available(
      module: "AR" | "AP" | "TREASURY" | "PROJECTS", section: string, permitted: boolean, warning: string,
    ) {
      const enabled = gate.isEnabled(module);
      if (enabled && permitted) return true;
      sectionsExcluded.push({ module, section, reason: enabled ? "MISSING_PERMISSION" : "TENANT_MODULE_DISABLED" });
      warnings.push(warning);
      return false;
    }
    const treasury = available("TREASURY", "cash_balance", canViewCompanyTreasury(ctx.roles), "Saldo de Tesorería no disponible.");
    const ar = available("AR", "expected_collections", canViewCompanyAr(ctx.roles), "Cuentas por cobrar no disponibles.");
    const ap = available("AP", "expected_payments", canViewCompanyAp(ctx.roles), "Cuentas por pagar no disponibles.");
    if (!treasury && !ar && !ap) throw new ServiceError("FORBIDDEN", "Sin fuentes disponibles para la proyección de caja.");
    // Corporate AR/AP capabilities include the corresponding project permission.
    const projects = available("PROJECTS", "project_obligations", true, "Vencimientos de obra no disponibles.");
    const tenantId = ctx.tenantId;
    const tenant = await tx.tenant.findUnique({
      where: { id: tenantId }, select: { timezone: true, projectAccessMode: true },
    });
    if (!tenant) throw new ServiceError("NOT_FOUND", "Organización no encontrada.");
    const timeZone = resolveDisplayTimeZone(tenant.timezone);
    const today = calendarPartsInTimeZone(new Date(), timeZone);
    const dateFrom = formatCalendarDate(today);
    const dateTo = formatCalendarDate(addCalendarDays(today, 90));
    const projectsRestrictedByMembership = tenant.projectAccessMode === "MEMBERSHIP_SCOPED"
      && !hasTenantWideProjectAccess(ctx.roles);

    // Match getTreasurySummaryByTenant. Project cash is a view of the ledger, never an extra opening balance.
    const accounts = treasury ? await tx.treasuryAccount.findMany({
      where: { tenantId, status: "ACTIVE", OR: [{ companyId: null }, { company: { tenantId } }] },
      select: { id: true, currency: true, openingBalance: true },
    }) : [];
    const balances = await getAccountBalancesForAccounts(accounts, tenantId, undefined, tx);
    // Use exactly the ledger scope above, including dates beyond the projection horizon.
    const cashIncludesFutureMovements = accounts.length > 0 && Boolean(await tx.accountMovement.findFirst({
      where: {
        tenantId,
        accountId: { in: accounts.map(account => account.id) },
        status: { in: [...BALANCE_AFFECTING_MOVEMENT_STATUSES] },
        movementDate: { gt: new Date(dateFrom) },
      },
      select: { id: true },
    }));
    if (cashIncludesFutureMovements) {
      warnings.unshift("El saldo inicial incluye movimientos confirmados o conciliados con fecha futura. Verificá cuánto dinero tenés disponible hoy antes de programar pagos.");
    }
    const where = {
      tenantId, company: { tenantId },
      ...(ctx.companyId ? { companyId: ctx.companyId } : {}), // AR/AP companyId NOT NULL
      ...(projects
        ? { OR: [{ projectId: null }, { project: { is: currentProjectAccessWhere(ctx) } }] }
        : { projectId: null }),
      status: { in: [...ACTIVE_OBLIGATION_STATUSES] },
      dueDate: { lte: new Date(dateTo) },
    };
    const receivables = ar ? await tx.receivable.findMany({ where, select: obligationSelect }) : [];
    const payables = ap ? await tx.payable.findMany({
      where, select: { ...obligationSelect, advanceAppliedAmount: true },
    }) : [];
    const unbilled = await readUnbilledCertifications(tx, ctx, gate);
    return {
      unbilled,
      dateFrom, dateTo, timeZone, projectsRestrictedByMembership, sectionsExcluded, warnings,
      ar, ap, treasury, projects, accounts, balances, receivables, payables, cashIncludesFutureMovements,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  const { dateFrom, dateTo, timeZone, projectsRestrictedByMembership, sectionsExcluded, warnings, ar, ap, treasury, projects } = snapshot;
  if (treasury) warnings.push("El saldo inicial incluye las cuentas activas de toda la organización, una sola vez.");
  if (ctx.companyId) warnings.push("Los vencimientos corresponden solo a la empresa activa.");
  if (projects && projectsRestrictedByMembership) warnings.push("La proyección es parcial. Solo incluye las obras asignadas.");
  if (sectionsExcluded.length) warnings.push("Faltan fuentes para calcular el saldo consolidado.");

  const byCurrency = new Map<string, ReturnType<typeof emptyCurrency>>();
  function ensure(currency: string) {
    const row = byCurrency.get(currency) ?? emptyCurrency();
    byCurrency.set(currency, row);
    return row;
  }
  for (const account of snapshot.accounts) {
    const row = ensure(account.currency);
    row.cash = row.cash.plus(toMoneyDecimal(snapshot.balances.get(account.id)!));
  }
  function addObligation(obligation: Obligation, isReceivable: boolean) {
    const month = projectionBucketKey(obligation.dueDate, dateFrom, dateTo);
    if (!month) return;
    const amount = normalizeObligationBalanceDue(computeObligationBalanceDue(
      obligation.originalAmount, obligation.paidAmount, obligation.creditedAmount, obligation.advanceAppliedAmount,
    ));
    if (amount.lte(0)) return;
    const row = ensure(obligation.currency);
    const bucket = row.months.get(month) ?? emptyFlows();
    row.months.set(month, bucket);
    for (const flows of [bucket, row.total, obligation.projectId === null ? row.office : row.projects]) {
      if (isReceivable) {
        flows.inflows = flows.inflows.plus(amount);
        flows.receivableCount++;
      } else {
        flows.outflows = flows.outflows.plus(amount);
        flows.payableCount++;
      }
    }
  }
  for (const item of snapshot.receivables) addObligation(item, true);
  for (const item of snapshot.payables) addObligation(item, false);

  const amounts = (flows: Flows): ProjectedFlows => ({
    expectedInflows: ar ? serializeMoneyDecimal(flows.inflows) : null,
    expectedOutflows: ap ? serializeMoneyDecimal(flows.outflows) : null,
    receivableOpenCount: ar ? flows.receivableCount : null,
    payableOpenCount: ap ? flows.payableCount : null,
  });
  const rows = [...byCurrency.keys()].sort((a, b) => a === "ARS" ? -1 : b === "ARS" ? 1 : a.localeCompare(b))
    .map((currency) => {
      const row = byCurrency.get(currency)!;
      let balance = row.cash;
      const projected = () => sectionsExcluded.length === 0 ? serializeMoneyDecimal(balance) : null;
      const buckets = [...row.months.keys()].sort().map((periodKey) => {
        const flows = row.months.get(periodKey)!;
        balance = balance.plus(flows.inflows).minus(flows.outflows);
        return { periodKey, periodLabel: monthLabel(periodKey), ...amounts(flows), projectedBalance: projected() };
      });
      return {
        currency, cashBalance: treasury ? serializeMoneyDecimal(row.cash) : null, ...amounts(row.total),
        projectedBalance: projected(), office: amounts(row.office), projects: projects ? amounts(row.projects) : null,
        buckets,
      };
    });
  return {
    dateFrom, dateTo, timeZone, rows, warnings, sectionsExcluded,
    unbilled: snapshot.unbilled,
    scope: {
      obligationCompanyId: ctx.companyId, projectsRestrictedByMembership, treasuryTenantWide: true,
      cashIncludesFutureMovements: snapshot.cashIncludesFutureMovements,
    },
  };
}
