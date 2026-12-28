import { Prisma } from "@bloqer/database";
import { resolveDisplayTimeZone, toIsoDateInTimeZone } from "@bloqer/utils";
import type { UnbilledCertificationProjection } from "../reports/unbilled-certifications";
import type { TenantModuleSectionExcludedWarning } from "../tenant-modules/tenant-module-report-warnings";
import { ACTIVE_OBLIGATION_STATUSES } from "../finance/obligation-status";
import { canViewArProjectArea } from "../ar/ar-access";
import { canViewApProjectArea } from "../ap/ap-access";
import { computeObligationBalanceDue, normalizeObligationBalanceDue } from "../finance/obligation-balance";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import type { ServiceContext } from "../types";
import { withProjectCashSnapshot, type ProjectCashSnapshot } from "./project-cash-snapshot";
import { computeDelayedReceivables, computeProjectedCapital, MAX_COLLECTION_DELAY_DAYS, parseCollectionDelayDays } from "./project-cash-position-projection-pure";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d!;
}

export function resolveProjectionAsOfDate(value: string | undefined, today = toIsoDateInTimeZone()): string {
  if (value && isValidIsoDate(value)) return value;
  return today;
}

export type ProjectCashPositionProjectionFilters = {
  asOfDate?: string;
  currency?: string;
  collectionDelayDays?: string | number;
};

export type ProjectCashPositionProjectionCurrency = {
  currency: string;
  collectionsReceived: string;
  paymentsMade: string;
  receivablesDue: string;
  payablesDue: string;
  projectedCapital: string;
  receivableOpenCount: number;
  payableOpenCount: number;
  scenario: {
    receivablesDue: string;
    projectedCapital: string;
    capitalDifference: string;
    deferredReceivables: string;
    deferredReceivableCount: number;
  } | null;
};

export type ProjectCashPositionProjectionContext = {
  type: "CONTEXT";
  today: string;
  timeZone: string;
  receivablesAvailable: boolean;
  payablesAvailable: boolean;
  maxCollectionDelayDays: number;
};

export type ProjectCashPositionProjectionReport = {
  type: "REPORT";
  projectId: string;
  asOfDate: string;
  unbilled: UnbilledCertificationProjection | null;
  currencies: ProjectCashPositionProjectionCurrency[];
  warnings: string[];
  sectionsExcluded: TenantModuleSectionExcludedWarning[];
  context: ProjectCashPositionProjectionContext;
  collectionDelayDays: number | null;
  scenarioError: string | null;
};

const OPEN_OBLIGATION = ACTIVE_OBLIGATION_STATUSES;

export function readProjectionContext({ ctx, gate, timezone }: ProjectCashSnapshot): ProjectCashPositionProjectionContext {
  const timeZone = resolveDisplayTimeZone(timezone);
  return {
    type: "CONTEXT", today: toIsoDateInTimeZone(new Date(), timeZone), timeZone,
    receivablesAvailable: gate.isEnabled("AR") && canViewArProjectArea(ctx.roles),
    payablesAvailable: gate.isEnabled("AP") && canViewApProjectArea(ctx.roles),
    maxCollectionDelayDays: MAX_COLLECTION_DELAY_DAYS,
  };
}

/** Calendar and source availability for the collapsed panel; no financial rows are read. */
export async function getProjectCashPositionProjectionContext(projectId: string, ctx: ServiceContext) {
  return withProjectCashSnapshot(projectId, ctx, async (snapshot) => readProjectionContext(snapshot));
}

/**
 * Proyección puntual de caja del proyecto a una fecha:
 * cobros/pagos confirmados hasta la fecha + saldos abiertos actuales con vencimiento ≤ fecha.
 */
export async function getProjectCashPositionProjection(
  projectId: string,
  filters: ProjectCashPositionProjectionFilters,
  ctx: ServiceContext,
): Promise<ProjectCashPositionProjectionReport> {
  return withProjectCashSnapshot(projectId, ctx, (snapshot) => readProjectCashPosition(snapshot, filters));
}

export async function readProjectCashPosition(
  snapshot: ProjectCashSnapshot,
  filters: ProjectCashPositionProjectionFilters,
): Promise<ProjectCashPositionProjectionReport> {
  const { gate, ctx, tx } = snapshot;
  const projectId = snapshot.project.id;
  const context = readProjectionContext(snapshot);
  const includeAr = context.receivablesAvailable;
  const includeAp = context.payablesAvailable;

  const warnings: string[] = [
    "Capital proyectado = cobros confirmados − egresos netos a proveedores + saldo CxC actual − saldo CxP actual. Los egresos incluyen pagos y anticipos entregados, descontando las devoluciones. Los saldos consideran vencimientos hasta la fecha elegida.",
  ];
  const sectionsExcluded: TenantModuleSectionExcludedWarning[] = [];

  if (!includeAr) {
    sectionsExcluded.push({
      module: "AR",
      section: "collections_and_receivables",
      reason: gate.isEnabled("AR") ? "MISSING_PERMISSION" : "TENANT_MODULE_DISABLED",
    });
    warnings.push("Cuentas por cobrar no disponible. La proyección incluye solo las fuentes visibles.");
  }
  if (!includeAp) {
    sectionsExcluded.push({
      module: "AP",
      section: "payments_and_payables",
      reason: gate.isEnabled("AP") ? "MISSING_PERMISSION" : "TENANT_MODULE_DISABLED",
    });
    warnings.push("Cuentas por pagar no disponible. La proyección incluye solo las fuentes visibles.");
  }

  const asOfDate = resolveProjectionAsOfDate(filters.asOfDate, context.today);
  const asOf = new Date(asOfDate);
  let collectionDelayDays: number | null = null;
  let scenarioError: string | null = null;
  try {
    collectionDelayDays = parseCollectionDelayDays(filters.collectionDelayDays);
    if (collectionDelayDays !== null) {
      if (!includeAr) throw new Error("La comparación requiere acceso a Cuentas por cobrar.");
      if (filters.asOfDate && !isValidIsoDate(filters.asOfDate)) throw new Error("Elegí una fecha de proyección válida para comparar.");
      if (asOfDate < context.today) throw new Error("La comparación requiere una fecha de proyección de hoy o posterior.");
    }
  } catch (error) {
    collectionDelayDays = null;
    scenarioError = error instanceof Error ? error.message : "No se pudo aplicar el escenario.";
  }

  const [collections, payments, receivables, payables, netAdvances, unbilled] = await Promise.all([
    includeAr
      ? tx.collection.findMany({
          where: {
            tenantId: ctx.tenantId,
            projectId,
            ...(ctx.companyId ? { companyId: ctx.companyId } : {}), // companyId NOT NULL
            status: "CONFIRMED",
            collectionDate: { lte: asOf },
            ...(filters.currency ? { currency: filters.currency } : {}),
          },
          select: { currency: true, amount: true },
        })
      : Promise.resolve([]),
    includeAp
      ? tx.payment.findMany({
          where: {
            tenantId: ctx.tenantId,
            projectId,
            ...(ctx.companyId ? { companyId: ctx.companyId } : {}), // companyId NOT NULL
            status: "CONFIRMED",
            paymentDate: { lte: asOf },
            ...(filters.currency ? { currency: filters.currency } : {}),
          },
          select: { currency: true, amount: true },
        })
      : Promise.resolve([]),
    includeAr
      ? tx.receivable.findMany({
          where: {
            tenantId: ctx.tenantId,
            projectId,
            ...(ctx.companyId ? { companyId: ctx.companyId } : {}), // companyId NOT NULL
            status: { in: [...OPEN_OBLIGATION] },
            dueDate: { lte: asOf },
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
            dueDate: { lte: asOf },
            ...(filters.currency ? { currency: filters.currency } : {}),
          },
          select: {
            currency: true,
            originalAmount: true,
            paidAmount: true,
            creditedAmount: true,
            advanceAppliedAmount: true,
          },
        })
      : Promise.resolve([]),
    includeAp ? tx.$queryRaw<Array<{ currency: string; amount: Prisma.Decimal }>>`
      SELECT m.currency, SUM(CASE WHEN m.type = 'OUTFLOW' THEN m.amount ELSE -m.amount END) AS amount
      FROM account_movements m
      JOIN supplier_advances a ON a.id = m."sourceId" AND a."tenantId" = m."tenantId"
        AND a."projectId" = m."projectId" AND a."companyId" = m."companyId"
        AND a."accountId" = m."accountId" AND a.currency = m.currency
      JOIN purchase_orders o ON o.id = a."purchaseOrderId" AND o."tenantId" = a."tenantId"
        AND o."companyId" = a."companyId" AND o."projectId" = a."projectId"
        AND o."supplierContactId" = a."supplierContactId" AND o.currency = a.currency
      JOIN treasury_accounts t ON t.id = m."accountId" AND t."tenantId" = m."tenantId"
        AND (t."companyId" IS NULL OR t."companyId" = m."companyId") AND t.currency = m.currency
      WHERE m."sourceType" = 'SUPPLIER_ADVANCE' AND m.type IN ('INFLOW','OUTFLOW')
        AND m.status IN ('CONFIRMED','RECONCILED') AND m."movementDate" <= CAST(${asOfDate} AS date)
        AND m."tenantId" = ${ctx.tenantId} AND m."projectId" = ${projectId}
        AND (CAST(${ctx.companyId ?? null} AS text) IS NULL OR m."companyId" = ${ctx.companyId ?? null})
        AND (CAST(${filters.currency ?? null} AS text) IS NULL OR m.currency = ${filters.currency ?? null})
      GROUP BY m.currency
    ` : Promise.resolve([]),
    snapshot.unbilled(filters.currency),
  ]);

  const advanceByCurrency = new Map(netAdvances.map(row => [row.currency, row.amount]));
  const currencies = new Set<string>([
    ...collections.map((c) => c.currency),
    ...payments.map((p) => p.currency),
    ...receivables.map((r) => r.currency),
    ...payables.map((p) => p.currency),
    ...advanceByCurrency.keys(),
  ]);

  const currencyRows: ProjectCashPositionProjectionCurrency[] = [];

  for (const cur of currencies) {
    const collectionsReceived = collections
      .filter((c) => c.currency === cur)
      .reduce((s, c) => s.plus(c.amount), new Prisma.Decimal(0));

    const paymentsMade = payments
      .filter((p) => p.currency === cur)
      .reduce((s, p) => s.plus(p.amount), advanceByCurrency.get(cur) ?? new Prisma.Decimal(0));

    let receivablesDue = new Prisma.Decimal(0);
    let receivableOpenCount = 0;
    for (const r of receivables.filter((x) => x.currency === cur)) {
      const balance = normalizeObligationBalanceDue(computeObligationBalanceDue(r.originalAmount, r.paidAmount, r.creditedAmount));
      if (balance.lessThanOrEqualTo(0)) continue;
      receivablesDue = receivablesDue.plus(balance);
      receivableOpenCount += 1;
    }

    let payablesDue = new Prisma.Decimal(0);
    let payableOpenCount = 0;
    for (const p of payables.filter((x) => x.currency === cur)) {
      const balance = normalizeObligationBalanceDue(computeObligationBalanceDue(p.originalAmount, p.paidAmount, p.creditedAmount, p.advanceAppliedAmount));
      if (balance.lessThanOrEqualTo(0)) continue;
      payablesDue = payablesDue.plus(balance);
      payableOpenCount += 1;
    }

    const projectedCapital = computeProjectedCapital(
      collectionsReceived,
      paymentsMade,
      receivablesDue,
      payablesDue,
    );
    const delayed = collectionDelayDays === null ? null : computeDelayedReceivables(
      receivables.filter((row) => row.currency === cur), asOfDate, context.today, collectionDelayDays,
    );
    const scenarioCapital = delayed === null ? null : computeProjectedCapital(
      collectionsReceived, paymentsMade, delayed.included, payablesDue,
    );

    currencyRows.push({
      currency: cur,
      collectionsReceived: serializeMoneyDecimal(collectionsReceived),
      paymentsMade: serializeMoneyDecimal(paymentsMade),
      receivablesDue: serializeMoneyDecimal(receivablesDue),
      payablesDue: serializeMoneyDecimal(payablesDue),
      projectedCapital: serializeMoneyDecimal(projectedCapital),
      receivableOpenCount,
      payableOpenCount,
      scenario: delayed && scenarioCapital ? {
        receivablesDue: serializeMoneyDecimal(delayed.included),
        projectedCapital: serializeMoneyDecimal(scenarioCapital),
        capitalDifference: serializeMoneyDecimal(scenarioCapital.minus(projectedCapital)),
        deferredReceivables: serializeMoneyDecimal(delayed.deferred),
        deferredReceivableCount: delayed.deferredCount,
      } : null,
    });
  }

  currencyRows.sort((a, b) =>
    a.currency === "ARS" ? -1 : b.currency === "ARS" ? 1 : a.currency.localeCompare(b.currency),
  );

  if (currencyRows.length === 0) {
    const cur = filters.currency ?? "ARS";
    currencyRows.push({
      currency: cur,
      collectionsReceived: "0.00",
      paymentsMade: "0.00",
      receivablesDue: "0.00",
      payablesDue: "0.00",
      projectedCapital: "0.00",
      receivableOpenCount: 0,
      payableOpenCount: 0,
      scenario: collectionDelayDays === null ? null : {
        receivablesDue: "0.00", projectedCapital: "0.00", capitalDifference: "0.00",
        deferredReceivables: "0.00", deferredReceivableCount: 0,
      },
    });
  }

  return {
    type: "REPORT",
    projectId,
    asOfDate,
    unbilled,
    currencies: currencyRows,
    warnings,
    sectionsExcluded,
    context,
    collectionDelayDays,
    scenarioError,
  };
}
