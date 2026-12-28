import { Prisma } from "@bloqer/database";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { computeObligationBalanceDue, normalizeObligationBalanceDue } from "../finance/obligation-balance";
import {
  readProjectCashFlow,
  resolveProjectCashFlowDateRange,
  type ProjectCashFlowFilters,
} from "../project-cash-flow/project-cash-flow.service";
import {
  readProjectCashPosition,
  readProjectionContext,
  type ProjectCashPositionProjectionFilters,
} from "../project-cash-flow/project-cash-position-projection.service";
import { withProjectCashSnapshot, type ProjectCashSnapshot } from "../project-cash-flow/project-cash-snapshot";
import type { TenantModuleSectionExcludedWarning } from "../tenant-modules/tenant-module-report-warnings";
import type { ServiceContext } from "../types";
import { ACTIVE_OBLIGATION_STATUSES } from "../finance/obligation-status";
import { canViewArProjectArea } from "../ar/ar-access";
import { canViewApProjectArea } from "../ap/ap-access";
import { monthLabel, parseFilterDate, projectionBucketKey, projectionHorizon } from "./report-month";
import type { UnbilledCertificationProjection } from "./unbilled-certifications";

export type CashProjectionFilters = {
  dateFrom?: string;
  dateTo?: string;
  currency?: string;
};

export type CashProjectionBucket = {
  periodKey: string;
  periodLabel: string;
  expectedInflows: string;
  expectedOutflows: string;
  netExpected: string;
};

export type CashProjectionCurrency = {
  currency: string;
  totalExpectedInflows: string;
  totalExpectedOutflows: string;
  netExpected: string;
  buckets: CashProjectionBucket[];
  receivableOpenCount: number;
  payableOpenCount: number;
};

export type CashProjectionReport = {
  type: "REPORT";
  projectId: string;
  dateFrom: string;
  dateTo: string;
  currencies: CashProjectionCurrency[];
  unbilled: UnbilledCertificationProjection | null;
  warnings: string[];
  sectionsExcluded: TenantModuleSectionExcludedWarning[];
};

const OPEN_OBLIGATION = ACTIVE_OBLIGATION_STATUSES;

/** The UI presents actual money and both projections together. A single snapshot
 * prevents a payment from appearing simultaneously in cash and an old open debt. */
export async function getProjectCashFlowSnapshot(
  projectId: string,
  cashFilters: ProjectCashFlowFilters,
  projectionFilters: CashProjectionFilters,
  ctx: ServiceContext,
  positionFilters?: ProjectCashPositionProjectionFilters,
) {
  return withProjectCashSnapshot(projectId, ctx, async (snapshot) => {
    const [report, projection, positionResult] = await Promise.all([
      readProjectCashFlow(snapshot, cashFilters),
      readProjectCashProjection(snapshot, projectionFilters),
      positionFilters ? readProjectCashPosition(snapshot, positionFilters) : readProjectionContext(snapshot),
    ]);
    return { report, projection, positionResult };
  });
}

export async function getProjectCashProjectionReport(
  projectId: string,
  filters: CashProjectionFilters,
  ctx: ServiceContext,
): Promise<CashProjectionReport> {
  return withProjectCashSnapshot(projectId, ctx, (snapshot) => readProjectCashProjection(snapshot, filters));
}

export async function readProjectCashProjection(
  snapshot: ProjectCashSnapshot,
  filters: CashProjectionFilters,
): Promise<CashProjectionReport> {
  const { gate, ctx, tx } = snapshot;
  const projectId = snapshot.project.id;
  const includeAr = gate.isEnabled("AR") && canViewArProjectArea(ctx.roles);
  const includeAp = gate.isEnabled("AP") && canViewApProjectArea(ctx.roles);

  const warnings: string[] = [];
  const sectionsExcluded: TenantModuleSectionExcludedWarning[] = [];
  if (!includeAr) {
    sectionsExcluded.push({
      module: "AR",
      section: "expected_collections",
      reason: gate.isEnabled("AR") ? "MISSING_PERMISSION" : "TENANT_MODULE_DISABLED",
    });
    warnings.push("Cuentas por cobrar no disponible. La proyección incluye solo las fuentes visibles.");
  }
  if (!includeAp) {
    sectionsExcluded.push({
      module: "AP",
      section: "expected_payments",
      reason: gate.isEnabled("AP") ? "MISSING_PERMISSION" : "TENANT_MODULE_DISABLED",
    });
    warnings.push("Cuentas por pagar no disponible. La proyección incluye solo las fuentes visibles.");
  }

  const range =
    filters.dateFrom || filters.dateTo
      ? resolveProjectCashFlowDateRange(filters)
      : projectionHorizon(90);

  warnings.push(
    "Proyección basada en saldos pendientes de AR/AP con vencimiento hasta el fin del horizonte (incluye vencidas); no incluye OC abiertas (R-006).",
  );
  const dueDate = { lte: parseFilterDate(range.dateTo, true) };

  const [receivables, payables, unbilled] = await Promise.all([
    includeAr
      ? tx.receivable.findMany({
          where: {
            tenantId: ctx.tenantId,
            projectId,
            ...(ctx.companyId ? { companyId: ctx.companyId } : {}), // companyId NOT NULL
            status: { in: [...OPEN_OBLIGATION] },
            dueDate,
            ...(filters.currency ? { currency: filters.currency } : {}),
          },
          select: {
            currency: true,
            dueDate: true,
            originalAmount: true,
            paidAmount: true,
            creditedAmount: true,
          },
        })
      : Promise.resolve([]),
    includeAp
      ? tx.payable.findMany({
          where: {
            tenantId: ctx.tenantId,
            projectId,
            ...(ctx.companyId ? { companyId: ctx.companyId } : {}), // companyId NOT NULL
            status: { in: [...OPEN_OBLIGATION] },
            dueDate,
            ...(filters.currency ? { currency: filters.currency } : {}),
          },
          select: {
            currency: true,
            dueDate: true,
            originalAmount: true,
            paidAmount: true,
            creditedAmount: true,
            advanceAppliedAmount: true,
          },
        })
      : Promise.resolve([]),
    snapshot.unbilled(filters.currency),
  ]);

  const currencies = new Set<string>([
    ...receivables.map((r) => r.currency),
    ...payables.map((p) => p.currency),
  ]);

  const currencyRows: CashProjectionCurrency[] = [];

  for (const cur of currencies) {
    const bucketMap = new Map<string, { in: Prisma.Decimal; out: Prisma.Decimal }>();

    function ensure(key: string) {
      if (!bucketMap.has(key)) bucketMap.set(key, { in: new Prisma.Decimal(0), out: new Prisma.Decimal(0) });
      return bucketMap.get(key)!;
    }

    let recvCount = 0;
    for (const r of receivables.filter((x) => x.currency === cur)) {
      const balance = normalizeObligationBalanceDue(computeObligationBalanceDue(r.originalAmount, r.paidAmount, r.creditedAmount));
      if (balance.lessThanOrEqualTo(0)) continue;
      const key = projectionBucketKey(r.dueDate, range.dateFrom, range.dateTo);
      if (!key) continue;
      recvCount += 1;
      ensure(key).in = ensure(key).in.plus(balance);
    }

    let payCount = 0;
    for (const p of payables.filter((x) => x.currency === cur)) {
      const balance = normalizeObligationBalanceDue(computeObligationBalanceDue(p.originalAmount, p.paidAmount, p.creditedAmount, p.advanceAppliedAmount));
      if (balance.lessThanOrEqualTo(0)) continue;
      const key = projectionBucketKey(p.dueDate, range.dateFrom, range.dateTo);
      if (!key) continue;
      payCount += 1;
      ensure(key).out = ensure(key).out.plus(balance);
    }

    let totalIn = new Prisma.Decimal(0);
    let totalOut = new Prisma.Decimal(0);
    const buckets: CashProjectionBucket[] = Array.from(bucketMap.keys())
      .sort()
      .map((key) => {
        const { in: inf, out } = bucketMap.get(key)!;
        totalIn = totalIn.plus(inf);
        totalOut = totalOut.plus(out);
        const net = inf.minus(out);
        return {
          periodKey: key,
          periodLabel: monthLabel(key),
          expectedInflows: serializeMoneyDecimal(inf),
          expectedOutflows: serializeMoneyDecimal(out),
          netExpected: serializeMoneyDecimal(net),
        };
      });

    currencyRows.push({
      currency: cur,
      totalExpectedInflows: serializeMoneyDecimal(totalIn),
      totalExpectedOutflows: serializeMoneyDecimal(totalOut),
      netExpected: serializeMoneyDecimal(totalIn.minus(totalOut)),
      buckets,
      receivableOpenCount: recvCount,
      payableOpenCount: payCount,
    });
  }

  currencyRows.sort((a, b) =>
    a.currency === "ARS" ? -1 : b.currency === "ARS" ? 1 : a.currency.localeCompare(b.currency),
  );

  return {
    type: "REPORT",
    projectId,
    dateFrom: range.dateFrom,
    dateTo: range.dateTo,
    currencies: currencyRows,
    unbilled,
    warnings,
    sectionsExcluded,
  };
}
