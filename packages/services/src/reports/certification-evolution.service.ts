import { Prisma, prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { compareDecimal } from "@bloqer/utils";
import { companyScopeFilter } from "../company-scope";
import { assertBudgetCostGraph } from "../budget/budget-cost-graph";
import { readCertificationMode } from "../certification/certification-mode";
import { assertBudgetCurrency } from "../cost-control/comparison-currency";
import { ServiceContext, ServiceError } from "../types";
import { requireProjectAccess } from "../security/access";
import { computeObligationBalanceDue } from "../finance/obligation-balance";
import { hasOpenObligationBalance, isObligationOverdue } from "../finance/obligation-date";
import { certificationInvoiceStatusSelect, deriveCertificationInvoiceStatus } from "../ar/certification-invoice-status";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { pickPrincipalContractualBudget } from "../budget/pick-principal-budget";
import { sortByWbsCode } from "../budget/wbs-code-rules";
import { assertTenantModuleEnabledWithGate, getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import type { TenantModuleSectionExcludedWarning } from "../tenant-modules/tenant-module-report-warnings";
import { certificationWeightedPhysicalPct } from "./certification-physical-pct";
import { defaultReportDateRange, inDateRange, monthKey, monthLabel, parseFilterDate } from "./report-month";
import {
  assertReportCertificationSource,
  contractVersionAt,
  readReportContractBases,
} from "./project-progress-contract-sheets";
import { validateResourceVarianceDates } from "../resources/resource-variance-filters";

export type CertificationReportFilters = {
  budgetId?: string;
  dateFrom?: string;
  dateTo?: string;
};

export type CertificationEvolutionPoint = {
  periodKey: string;
  periodLabel: string;
  certifiedAmount: string;
  invoicedAmount: string | null;
  collectedAmount: string | null;
};

export type CertificationProgressPoint = {
  periodKey: string;
  periodLabel: string;
  economicPct: string;
  financialPct: string | null;
  physicalPct: string;
};

export type CertificationDerivedPaymentStatus =
  | "NOT_INVOICED"
  | "UNPAID"
  | "PARTIAL"
  | "PAID"
  | "OVERDUE";

export type CertificationPortfolioRow = {
  certificationId: string;
  contractSheetId: string | null;
  number: number;
  code: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  totalAmount: string;
  invoicedAmount: string | null;
  collectedAmount: string | null;
  paymentStatus: CertificationDerivedPaymentStatus | null;
};

export type CertificationVsBudgetRow = {
  source: "BUDGET" | "CONTRACT_SHEET";
  wbsNodeId: string | null;
  contractItemId: string | null;
  /** Display fields retained for existing exports, including the textual contract code. */
  wbsCode: string;
  wbsName: string;
  budgetSale: string;
  certifiedCumulative: string;
  certifiedPct: string | null;
  pendingCertify: string;
};

export type CertificationEvolutionReport = {
  type: "REPORT";
  source: "BUDGET" | "CONTRACT_SHEET";
  contractSheetId: string | null;
  projectId: string;
  budgetId: string;
  budgetName: string;
  budgetStatus: string;
  budgetTotalSale: string;
  currency: string;
  arAvailable: boolean;
  monthlySeries: CertificationEvolutionPoint[];
  progressSeries: CertificationProgressPoint[];
  portfolio: CertificationPortfolioRow[];
  vsBudget: CertificationVsBudgetRow[];
  pendingCount: number;
  warnings: string[];
  sectionsExcluded: TenantModuleSectionExcludedWarning[];
};

export type CertificationReportEmpty = {
  type: "NO_APPROVED_BUDGETS";
};

export type CertificationReportResult = CertificationEvolutionReport | CertificationReportEmpty;

function derivePaymentStatus(state: {
  invoiceCount: number;
  unavailable: boolean;
  settled: boolean;
  overdue: boolean;
  hasApplied: boolean;
}): CertificationDerivedPaymentStatus | null {
  if (state.unavailable) return null;
  if (state.invoiceCount === 0) return "NOT_INVOICED";
  if (state.overdue) return "OVERDUE";
  if (state.settled) return "PAID";
  if (state.hasApplied) return "PARTIAL";
  return "UNPAID";
}

async function resolveBudget(
  projectId: string,
  budgetId: string | undefined,
  ctx: ServiceContext,
  official: boolean,
) {
  const budgets = await prisma.budget.findMany({
    where: { projectId, tenantId: ctx.tenantId, ...companyScopeFilter(ctx), status: { in: ["APPROVED", "CLOSED"] } },
    select: {
      id: true,
      name: true,
      status: true,
      companyId: true,
      currency: true,
      totalSalePrice: true,
      versionNumber: true,
      parentBudgetId: true,
      contractSheets: official && !budgetId ? {
        where: {
          tenantId: ctx.tenantId, projectId, addendumId: null,
          ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
        },
        select: { id: true },
        take: 1,
      } : false,
    },
  });
  if (budgets.length === 0) return null;
  if (budgetId) return budgets.find((b) => b.id === budgetId) ?? null;
  if (official) {
    const linked = budgets.filter((b) => b.contractSheets.length);
    if (linked.length) return pickPrincipalContractualBudget(linked);
  }
  return pickPrincipalContractualBudget(budgets);
}

export async function getCertificationEvolutionReport(
  projectId: string,
  filters: CertificationReportFilters,
  ctx: ServiceContext,
): Promise<CertificationReportResult> {
  if (!can(ctx.roles, "VIEW", "CERTIFICATIONS")) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver reportes de certificaciones");
  }

  validateResourceVarianceDates(filters);
  const project = await requireProjectAccess(projectId, ctx);
  const companyId = project.companyId ?? ctx.companyId;
  const scopeCtx = { ...ctx, companyId };
  const scope = { tenantId: ctx.tenantId, projectId, ...(companyId ? { companyId } : {}) };
  const gate = await getTenantModuleGate(ctx);
  assertTenantModuleEnabledWithGate(gate, "CERTIFICATIONS");
  assertTenantModuleEnabledWithGate(gate, "BUDGETS");

  const mode = await readCertificationMode(prisma, projectId, scopeCtx);
  const budget = await resolveBudget(projectId, filters.budgetId, scopeCtx, mode.mode === "OFFICIAL");
  if (!budget) return { type: "NO_APPROVED_BUDGETS" };
  const warnings: string[] = [];
  const sectionsExcluded: TenantModuleSectionExcludedWarning[] = [];
  const basis = (await readReportContractBases(projectId, [budget], scopeCtx)).get(budget.id);
  if (mode.mode === "OFFICIAL" && !basis) {
    throw new ServiceError("CONFLICT", "Este presupuesto no tiene planilla oficial. Elegí el presupuesto vinculado al contrato o publicá su planilla en Certificaciones de cliente.");
  }
  if (mode.mixed) warnings.push("La obra tiene antecedentes de ambas modalidades. Revisá el historial con Administración.");
  if (basis && !basis.versions) {
    throw new ServiceError("FORBIDDEN", "Se requiere acceso a Contratos para consultar la planilla contractual.");
  }
  const cut = filters.dateTo ?? defaultReportDateRange().dateTo;
  const version = basis && contractVersionAt(basis, cut);
  if (!basis) await assertBudgetCostGraph(budget.id);
  else if (!version) warnings.push("El contrato aún no está vigente al corte. No hay venta ni partidas aplicables.");
  else if (!version.sheetId) warnings.push(
    "La adenda firmada tiene un nuevo monto vigente. Falta publicar su planilla para comparar las partidas.",
  );
  else warnings.push("La comparación usa las partidas de la planilla contractual vigente al corte.");
  const source = basis ? "CONTRACT_SHEET" as const : "BUDGET" as const;
  const dateTo = basis ? cut : filters.dateTo;

  const arAvailable = gate.isEnabled("AR") && can(ctx.roles, "VIEW", "AR");
  if (!gate.isEnabled("AR")) {
    sectionsExcluded.push({
      module: "AR",
      section: "Facturado y cobrado",
      reason: "TENANT_MODULE_DISABLED",
    });
  }
  if (!arAvailable) warnings.push("Facturación, cobranza y estado de cobro no disponibles para este reporte.");
  const certWhere = {
    tenantId: ctx.tenantId, projectId, budgetId: budget.id,
    ...companyScopeFilter({ ...scopeCtx, companyId: budget.companyId ?? companyId }),
    status: { in: ["ISSUED", "APPROVED"] as Array<"ISSUED" | "APPROVED"> },
  };
  const invoiceWhere = { ...scope, status: "ISSUED" as const, documentKind: "INVOICE" as const };

  const budgetTotalSale = basis ? version?.amount ?? new Prisma.Decimal(0) : budget.totalSalePrice;

  const certifications = await prisma.certification.findMany({
        where: certWhere,
        select: {
          id: true,
          companyId: true,
          contractSheetId: true,
          number: true,
          periodStart: true,
          periodEnd: true,
          status: true,
          totalAmount: true,
          salesInvoices: {
            where: arAvailable ? invoiceWhere : { id: { in: [] } },
            select: {
              ...certificationInvoiceStatusSelect,
              issueDate: true,
              receivable: {
                select: {
                  ...certificationInvoiceStatusSelect.receivable.select,
                  dueDate: true,
                  collections: {
                    where: { ...scope, status: "CONFIRMED" },
                    select: { amount: true, currency: true, companyId: true, salesInvoiceId: true, collectionDate: true },
                  },
                },
              },
              creditDebitNotes: {
                ...certificationInvoiceStatusSelect.creditDebitNotes,
                select: {
                  ...certificationInvoiceStatusSelect.creditDebitNotes.select,
                  receivable: { select: { ...certificationInvoiceStatusSelect.receivable.select, dueDate: true } },
                },
              },
            },
          },
          lines: {
            select: {
              wbsNodeId: true,
              periodAmount: true,
              physicalPct: true,
              wbsNode: { select: { budgetId: true, type: true } },
              contractItem: { select: { tenantId: true, sheetId: true, code: true } },
            },
          },
        },
        orderBy: { number: "asc" },
      });
  for (const cert of certifications) {
    assertReportCertificationSource(cert, basis, ctx.tenantId);
    if (!basis && cert.lines.some((line) => line.wbsNode?.budgetId !== budget.id || line.wbsNode.type !== "ITEM"))
      throw new ServiceError("CONFLICT", "La partida certificada no pertenece al presupuesto.");
  }

  const invoiceRows = certifications.flatMap((cert) => cert.salesInvoices.filter((invoice) =>
    (cert.companyId === null || invoice.companyId === cert.companyId) &&
    (budget.companyId === null || invoice.companyId === budget.companyId),
  ));
  const invoices = invoiceRows.map((invoice) => {
    assertBudgetCurrency(budget.currency, invoice.currency);
    const ar = invoice.receivable;
    const receivable = ar?.tenantId === ctx.tenantId && ar.companyId === invoice.companyId &&
      ar.projectId === projectId && ar.currency === invoice.currency ? ar : null;
    const collections = receivable?.collections.filter((collection) =>
      collection.companyId === invoice.companyId && collection.salesInvoiceId === invoice.id,
    ) ?? [];
    for (const collection of collections) assertBudgetCurrency(budget.currency, collection.currency);
    return { ...invoice, receivable, collections };
  });
  const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));
  const collections = invoices.flatMap((invoice) => invoice.collections);

  const monthlyMap = new Map<
    string,
    { certified: Prisma.Decimal; invoiced: Prisma.Decimal; collected: Prisma.Decimal }
  >();

  function ensureMonth(key: string) {
    if (!monthlyMap.has(key)) {
      monthlyMap.set(key, {
        certified: new Prisma.Decimal(0),
        invoiced: new Prisma.Decimal(0),
        collected: new Prisma.Decimal(0),
      });
    }
    return monthlyMap.get(key)!;
  }

  for (const cert of certifications) {
    const end = cert.periodEnd;
    if (!inDateRange(end, filters.dateFrom, dateTo)) continue;
    const key = monthKey(end);
    ensureMonth(key).certified = ensureMonth(key).certified.add(cert.totalAmount);
  }

  for (const inv of invoices) {
    if (!inDateRange(inv.issueDate, filters.dateFrom, dateTo)) continue;
    const key = monthKey(inv.issueDate);
    ensureMonth(key).invoiced = ensureMonth(key).invoiced.add(inv.totalAmount);
  }

  for (const coll of collections) {
    if (!inDateRange(coll.collectionDate, filters.dateFrom, dateTo)) continue;
    const key = monthKey(coll.collectionDate);
    ensureMonth(key).collected = ensureMonth(key).collected.add(coll.amount);
  }

  const monthlySeries: CertificationEvolutionPoint[] = [...monthlyMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([periodKey, v]) => ({
      periodKey,
      periodLabel: monthLabel(periodKey),
      certifiedAmount: v.certified.toFixed(2),
      invoicedAmount: arAvailable ? v.invoiced.toFixed(2) : null,
      collectedAmount: arAvailable ? v.collected.toFixed(2) : null,
    }));

  let cumCertified = new Prisma.Decimal(0);
  let cumCollected = new Prisma.Decimal(0);
  let physicalWeighted = new Prisma.Decimal(0);
  let physicalWeight = new Prisma.Decimal(0);

  function includePhysical(cert: (typeof certifications)[number]) {
    for (const line of cert.lines) {
      if (line.periodAmount.isZero()) continue;
      physicalWeighted = physicalWeighted.add(line.physicalPct.mul(line.periodAmount));
      physicalWeight = physicalWeight.add(line.periodAmount);
    }
  }

  // Changing the visible window must not reset the contract's certified or collected amounts.
  if (basis && filters.dateFrom) {
    const start = parseFilterDate(filters.dateFrom, false);
    for (const cert of certifications) {
      if (cert.periodEnd >= start) continue;
      cumCertified = cumCertified.add(cert.totalAmount);
      includePhysical(cert);
    }
    for (const collection of collections) {
      if (collection.collectionDate < start) cumCollected = cumCollected.add(collection.amount);
    }
  }

  const progressSeries: CertificationProgressPoint[] = monthlySeries.map((p) => {
    cumCertified = cumCertified.add(p.certifiedAmount);
    if (p.collectedAmount !== null) cumCollected = cumCollected.add(p.collectedAmount);

    const certsInMonth = certifications.filter(
      (c) =>
        monthKey(c.periodEnd) === p.periodKey &&
        inDateRange(c.periodEnd, filters.dateFrom, dateTo),
    );
    for (const cert of certsInMonth) includePhysical(cert);

    const sale = basis
      ? basis.versions?.find((v) => v.effectiveDate <= cut && v.effectiveDate.slice(0, 7) <= p.periodKey)?.amount
      : budgetTotalSale;
    const economicPct = !sale || sale.isZero()
      ? "0.00"
      : cumCertified.div(sale).times(100).toFixed(2);
    const financialPct = !arAvailable ? null : !sale || sale.isZero()
      ? "0.00" : cumCollected.div(sale).times(100).toFixed(2);
    const physicalPct = certificationWeightedPhysicalPct(
      physicalWeighted.toString(),
      physicalWeight.toString(),
    );

    return {
      periodKey: p.periodKey,
      periodLabel: p.periodLabel,
      economicPct,
      financialPct,
      physicalPct,
    };
  });

  const portfolio: CertificationPortfolioRow[] = certifications.map((cert) => {
    let invoiced = new Prisma.Decimal(0);
    let collected = new Prisma.Decimal(0);
    const payment = { invoiceCount: 0, unavailable: false, settled: true, overdue: false, hasApplied: false };

    for (const source of cert.salesInvoices) {
      const inv = invoiceById.get(source.id);
      if (!inv) continue;
      payment.invoiceCount += 1;
      invoiced = invoiced.add(inv.totalAmount);
      for (const c of inv.collections) {
        collected = collected.add(c.amount);
      }

      // The series retains the original invoice basis. Portfolio settlement follows the
      // same obligations (including issued debit notes) as the certificate detail.
      const status = deriveCertificationInvoiceStatus(inv);
      if (!status.collectionStatusAvailable) {
        payment.unavailable = true;
        continue;
      }
      payment.settled &&= status.isSettled;
      for (const ar of [inv.receivable, ...inv.creditDebitNotes.map((note) => note.receivable)]) {
        if (!ar) continue;
        payment.hasApplied ||= ar.paidAmount.greaterThan(0) || ar.creditedAmount.greaterThan(0);
        const balance = computeObligationBalanceDue(ar.originalAmount, ar.paidAmount, ar.creditedAmount);
        payment.overdue ||= hasOpenObligationBalance(balance) && isObligationOverdue(ar.dueDate);
      }
    }

    return {
      certificationId: cert.id,
      contractSheetId: cert.contractSheetId,
      number: cert.number,
      code: `CERT-${String(cert.number).padStart(3, "0")}`,
      periodStart: cert.periodStart.toISOString().slice(0, 10),
      periodEnd: cert.periodEnd.toISOString().slice(0, 10),
      status: cert.status,
      totalAmount: serializeMoneyDecimal(cert.totalAmount),
      invoicedAmount: arAvailable ? invoiced.toFixed(2) : null,
      collectedAmount: arAvailable ? collected.toFixed(2) : null,
      paymentStatus: arAvailable ? derivePaymentStatus(payment) : null,
    };
  });

  const certifiedByItem = new Map<string, Prisma.Decimal>();
  for (const cert of certifications) {
    if (basis && !inDateRange(cert.periodEnd, undefined, cut)) continue;
    for (const line of cert.lines) {
      // Contract item IDs change with every version. Codes are stable within the contract.
      const key = line.contractItem?.code ?? line.wbsNodeId!;
      const prev = certifiedByItem.get(key) ?? new Prisma.Decimal(0);
      certifiedByItem.set(key, prev.add(line.periodAmount));
    }
  }

  const items = basis
    ? version?.sheetId
      ? await prisma.contractSheetItem.findMany({
          where: { tenantId: ctx.tenantId, sheetId: version.sheetId },
          select: { id: true, code: true, name: true, amount: true },
          orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        })
      : []
    : sortByWbsCode(await prisma.wbsNode.findMany({
        where: { budgetId: budget.id, type: "ITEM" },
        select: { id: true, code: true, name: true, costItem: { select: { totalSalePrice: true } } },
      })).map((node) => ({ ...node, amount: node.costItem?.totalSalePrice ?? new Prisma.Decimal(0) }));

  const vsBudget: CertificationVsBudgetRow[] = items.map((item) => {
    const sale = item.amount;
    const key = basis ? item.code : item.id;
    const certified = certifiedByItem.get(key) ?? new Prisma.Decimal(0);
    certifiedByItem.delete(key);
    const pending = sale.minus(certified);
    const pct = sale.isZero() ? null : certified.div(sale).times(100).toFixed(2);
    return {
      source,
      wbsNodeId: basis ? null : item.id,
      contractItemId: basis ? item.id : null,
      wbsCode: item.code,
      wbsName: item.name,
      budgetSale: serializeMoneyDecimal(sale),
      certifiedCumulative: serializeMoneyDecimal(certified),
      certifiedPct: pct,
      pendingCertify: pending.greaterThan(0) ? serializeMoneyDecimal(pending) : "0.00",
    };
  });
  if (version?.sheetId) {
    if (certifiedByItem.size) throw new ServiceError("CONFLICT", "La planilla no conserva las partidas certificadas.");
    const difference = items.reduce((delta, item) => delta.minus(item.amount), budgetTotalSale);
    if (!difference.isZero()) warnings.push(
      `Hay una diferencia de ${serializeMoneyDecimal(difference)} ${budget.currency} entre el contrato y sus partidas. Revisá el redondeo.`,
    );
  }

  const pendingCount = vsBudget.filter((r) => compareDecimal(r.pendingCertify, basis ? "0" : "0.01") > 0).length;

  return {
    type: "REPORT",
    source,
    contractSheetId: version?.sheetId ?? null,
    projectId,
    budgetId: budget.id,
    budgetName: budget.name,
    budgetStatus: budget.status,
    budgetTotalSale: serializeMoneyDecimal(budgetTotalSale),
    currency: budget.currency,
    arAvailable,
    monthlySeries,
    progressSeries,
    portfolio,
    vsBudget,
    pendingCount,
    warnings,
    sectionsExcluded,
  };
}
