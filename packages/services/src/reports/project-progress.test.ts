import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import {
  Prisma,
  prisma,
  readProjectProgressEvidence,
  progressProjectWhere,
  type ProjectProgressEvidence,
} from "@bloqer/database";

import { ServiceError, type ServiceContext } from "../types";
import { getCertificationEvolutionReport } from "./certification-evolution.service";
import {
  aggregateProjectProgressCoverage,
  projectProgressCostsAt,
  projectProgressPlanPct,
  resolveProjectProgressPhysical,
} from "./project-progress-pure";
import {
  getProjectProgressReport,
  parseProjectProgressFilters,
  projectProgressCostEvents,
  projectProgressSourceAccess,
} from "./project-progress.service";

const d = (value: string | number) => new Prisma.Decimal(value);
const ctx: ServiceContext = {
  actorUserId: "actor",
  tenantId: "tenant",
  companyId: "company",
  roles: ["OWNER"],
};
const none = {
  jobsite: false,
  schedule: false,
  certifications: false,
  ar: false,
  costs: false,
  procurement: false,
  subcontracts: false,
};
const emptyEvidence = (): ProjectProgressEvidence => ({
  nodes: [],
  logs: [],
  scheduleItems: [],
  certifications: [],
  invoices: [],
  hasDirectSales: false,
  orders: [],
  subcontracts: [],
  subCerts: [],
  supplierInvoices: [],
  payments: [],
});

const restorations: (() => void)[] = [];
function replaceMethod(target: object, key: string, replacement: (...args: unknown[]) => unknown) {
  const record = target as Record<string, unknown>;
  const original = record[key];
  record[key] = replacement;
  restorations.push(() => {
    record[key] = original;
  });
}
afterEach(() => {
  for (const restore of restorations.splice(0).reverse()) restore();
});

describe("project progress physical evidence", () => {
  it("prefers incremental physical percentages without adding quantity progress", () => {
    const value = resolveProjectProgressPhysical(
      [
        { date: "2026-06-02", pct: "12", qty: "1" },
        { date: "2026-07-02", pct: "18", qty: "1" },
        { date: "2026-09-01", pct: "40", qty: "1" },
      ],
      "100",
      "2026-08-01",
    );
    assert.equal(value.pct?.toFixed(4), "30.0000");
    assert.equal(value.qty.toFixed(4), "2.0000");
  });
  it("uses quantities only if no explicit percentage was recorded, and distinguishes no data from explicit zero", () => {
    assert.equal(resolveProjectProgressPhysical([], "100", "2026-10-01").pct, null);
    assert.equal(
      resolveProjectProgressPhysical(
        [{ date: "2026-09-01", pct: null, qty: "30" }],
        "100",
        "2026-10-01",
      ).pct?.toFixed(4),
      "30.0000",
    );
    assert.equal(
      resolveProjectProgressPhysical(
        [{ date: "2026-09-01", pct: "0", qty: "0" }],
        "100",
        "2026-10-01",
      ).pct?.toFixed(4),
      "0.0000",
    );
  });
  it("does not validate legacy percentages even when they sum to less than 100", () => {
    const value = resolveProjectProgressPhysical(
      [{ date: "2026-05-31", pct: "20", qty: "0" }],
      "100",
      "2026-10-01",
    );
    assert.equal(value.pct, null);
    assert.equal(value.hasLegacy, true);
    assert.equal(value.sourcePct?.toFixed(4), "20.0000");
  });
  it("preserves out-of-scope evidence and does not clamp it into a validated measurement", () => {
    const value = resolveProjectProgressPhysical(
      [{ date: "2026-06-01", pct: "120", qty: "5" }],
      "100",
      "2026-10-01",
    );
    assert.equal(value.pct, null);
    assert.equal(value.invalid, true);
    assert.equal(value.sourcePct?.toFixed(4), "120.0000");
  });
  it("keeps the entire contractual scope in the denominator until missing measurements arrive", () => {
    const partial = aggregateProjectProgressCoverage([
      { cost: "60000", pct: d(50) },
      { cost: "40000", pct: null },
    ]);
    assert.equal(partial.observedPct, "30.0000");
    assert.equal(partial.coveragePct, "60.0000");
    assert.equal(partial.pct, null);
    const complete = aggregateProjectProgressCoverage([
      { cost: "60000", pct: d(50) },
      { cost: "40000", pct: d(0) },
    ]);
    assert.equal(complete.pct, "30.0000");
    assert.equal(complete.coveragePct, "100.0000");
  });
  it("does not turn absence of any evidence into 0% and includes zero-cost anomalies in validity", () => {
    assert.equal(aggregateProjectProgressCoverage([{ cost: "100", pct: null }]).observedPct, null);
    const value = aggregateProjectProgressCoverage([
      { cost: "100", pct: d(30) },
      { cost: "0", pct: null, hasLegacy: true },
    ]);
    assert.equal(value.observedPct, "30.0000");
    assert.equal(value.zeroCostCount, 1);
    assert.equal(value.totalCount, 2);
    assert.equal(value.pct, null);
  });
  it("does not validate a missing cost base or invent a percent for an all-zero budget", () => {
    for (const missingBase of [null, "-1"]) {
      const result = aggregateProjectProgressCoverage([
        { cost: missingBase, pct: d(40) },
        { cost: "10", pct: d(30) },
      ]);
      assert.equal(result.pct, null);
      assert.equal(result.observedPct, null);
      assert.equal(result.coveragePct, null);
      assert.equal(result.coveredCount, 2);
    }
    assert.equal(aggregateProjectProgressCoverage([{ cost: "0", pct: d(30) }]).pct, null);
  });
  it("uses the same cost weights for plan and physical", () => {
    const p = projectProgressPlanPct("2026-06-01", "2026-07-01", "2026-06-16");
    assert.equal(p?.toFixed(4), "50.0000");
    assert.equal(
      aggregateProjectProgressCoverage([
        { cost: "60", pct: p },
        { cost: "40", pct: d(25) },
      ]).pct,
      "40.0000",
    );
    assert.equal(projectProgressPlanPct("2026-07-01", "2026-06-01", "2026-06-16"), null);
    assert.equal(
      projectProgressPlanPct("2026-06-01", "2026-06-01", "2026-06-01")?.toFixed(4),
      "100.0000",
    );
  });
});

describe("project progress cost layers", () => {
  it("consumes the commitment once and keeps cash separate at every cut", () => {
    const events = [
      { wbsNodeId: "a", date: "2026-06-01", committed: d(10000) },
      { wbsNodeId: "a", date: "2026-07-01", accrued: d(4000), accruedLinked: d(4000) },
      { wbsNodeId: "a", date: "2026-08-01", paid: d(2000) },
      { wbsNodeId: "a", date: "2026-09-01", accrued: d(-1000), accruedLinked: d(-1000) },
    ];
    const beforePayment = projectProgressCostsAt(events, "2026-07-31").get("a")!;
    assert.equal(beforePayment.exposure.toFixed(2), "10000.00");
    assert.equal(beforePayment.paid.toFixed(2), "0.00");
    const final = projectProgressCostsAt(events, "2026-10-01").get("a")!;
    assert.equal(final.accrued.toFixed(2), "3000.00");
    assert.equal(final.exposure.toFixed(2), "10000.00");
    assert.equal(final.paid.toFixed(2), "2000.00");
  });
  it("reads subcontract commitment from its contract date, and excludes foreign/unallocated amounts", () => {
    const data = emptyEvidence();
    data.subcontracts.push({
      id: "sub",
      currency: "ARS",
      contractDate: new Date("2026-08-01"),
      lines: [{ id: "sl", wbsNodeId: "a", lineTotal: d(5000) }],
    });
    data.orders.push({
    closures: [],
      id: "foreign",
      currency: "USD",
      issueDate: new Date("2026-06-01"),
      lines: [{ id: "fl", wbsNodeId: "a", lineSubtotal: d(100) }],
    });
    data.orders.push({
    closures: [],
      id: "unallocated",
      currency: "ARS",
      issueDate: new Date("2026-06-01"),
      lines: [{ id: "ul", wbsNodeId: null, lineSubtotal: d(1000) }],
    });
    const result = projectProgressCostEvents(data, new Set(["a"]), "ARS");
    assert.equal(result.foreignCount, 1);
    assert.equal(result.unallocatedCount, 1);
    assert.equal(projectProgressCostsAt(result.events, "2026-07-31").size, 0);
    assert.equal(
      projectProgressCostsAt(result.events, "2026-08-01").get("a")?.exposure.toFixed(2),
      "5000.00",
    );
  });
  it("does not offset an over-accrued purchase order against another open order on the same WBS", () => {
    const result = projectProgressCostsAt(
      [
        { wbsNodeId: "a", date: "2026-06-01", commitmentId: "po-a", committed: d(100) },
        { wbsNodeId: "a", date: "2026-06-01", commitmentId: "po-b", committed: d(100) },
        {
          wbsNodeId: "a",
          date: "2026-07-01",
          commitmentId: "po-a",
          accrued: d(150),
          accruedLinked: d(150),
        },
      ],
      "2026-08-01",
    ).get("a")!;
    assert.equal(result.exposure.toFixed(2), "250.00");
  });
});

function installReportFixture(shared = false) {
  const budgetId = "a0000000-0000-4000-8000-000000000001";
  const data = emptyEvidence();
  data.nodes.push({
    id: "a",
    code: "1",
    name: "Estructura",
    budgetId,
    costItem: {
      budgetId,
      unit: "m2",
      quantity: d(100),
      totalCostDirect: d(60000),
      totalSalePrice: d(100000),
      unitSalePrice: d(1000),
    },
  });
  data.nodes.push({
    id: "b",
    code: "2",
    name: "Terminación",
    budgetId,
    costItem: {
      budgetId,
      unit: "m2",
      quantity: d(100),
      totalCostDirect: d(40000),
      totalSalePrice: d(100000),
      unitSalePrice: d(1000),
    },
  });
  data.logs.push({
    id: "log",
    logDate: new Date("2026-07-01"),
    status: "APPROVED",
    progress: [{ wbsNodeId: "a", physicalPct: d(50), quantityCompleted: d(50) }],
  });
  data.certifications.push({
    id: "cert",
    budgetId,
    companyId: "company",
    contractSheetId: null,
    number: 1,
    status: "APPROVED",
    issueDate: new Date("2026-07-02"),
    periodEnd: new Date("2026-06-30"),
    totalAmount: d(40000),
    lines: [{ wbsNodeId: "a", contractItem: null, currentQty: d(40), periodAmount: d(40000) }],
    salesInvoices: [{ id: "inv" }],
  });
  data.certifications.push({
    id: "future-cert",
    budgetId,
    companyId: "company",
    contractSheetId: null,
    number: 2,
    status: "ISSUED",
    issueDate: new Date("2026-09-01"),
    periodEnd: new Date("2026-08-31"),
    totalAmount: d(10000),
    lines: [{ wbsNodeId: "a", contractItem: null, currentQty: d(10), periodAmount: d(10000) }],
    salesInvoices: [],
  });
  data.invoices.push({
    id: "inv",
    tenantId: "tenant",
    companyId: "company",
    projectId: "project",
    clientContactId: "client",
    issueDate: new Date("2026-07-02"),
    dueDate: new Date("2026-08-01"),
    currency: "ARS",
    totalAmount: d(48400),
    receivable: {
      tenantId: "tenant", companyId: "company", projectId: "project", clientContactId: "client",
      currency: "ARS",
      originalAmount: d(48400),
      status: "PARTIAL",
      collections: [
        { amount: d(10000), collectionDate: new Date("2026-08-15"), currency: "ARS",
          companyId: "company", clientContactId: "client", salesInvoiceId: "inv" },
        { amount: d(5000), collectionDate: new Date("2026-09-01"), currency: "ARS",
          companyId: "company", clientContactId: "client", salesInvoiceId: "inv" },
      ],
      creditApplications: [
        { amount: d(4840), companyId: "company", creditNoteSalesInvoice: {
          issueDate: new Date("2026-08-20"), tenantId: "tenant", companyId: "company", projectId: "project",
          clientContactId: "client", currency: "ARS", documentKind: "CREDIT_NOTE", referencedSalesInvoiceId: "inv",
        } },
      ],
    },
  });
  replaceMethod(prisma.project, "findUnique", async () => ({
    id: "project",
    tenantId: "tenant",
    companyId: shared ? null : "company",
    status: "ACTIVE",
    country: "AR",
  }));
  replaceMethod(prisma.tenant, "findUnique", async () => ({ projectAccessMode: "TENANT_WIDE" }));
  const originalSheets = () => data.certifications.some((row) => row.contractSheetId)
    ? [{ id: "original" }]
    : [];
  replaceMethod(prisma.project, "findFirst", async () => ({
    name: "Proyecto de prueba",
    certificationMode: null,
    contractSheets: originalSheets(),
    certifications: data.certifications,
  }));
  replaceMethod(prisma.tenantModuleSetting, "findMany", async () => []);
  replaceMethod(prisma.contractSheet, "findMany", async () => []);
  replaceMethod(prisma.budget, "findMany", async () => [
    {
      id: budgetId,
      name: "Principal",
      companyId: "company",
      status: "APPROVED",
      currency: "ARS",
      totalSalePrice: d(200000),
      parentBudgetId: null,
      versionNumber: 1,
      contractSheets: originalSheets(),
    },
  ]);
  replaceMethod(prisma.salesInvoice, "findFirst", async () =>
    data.hasDirectSales ? { id: "direct-invoice" } : null,
  );
  const sources = [
    [prisma.wbsNode, data.nodes],
    [prisma.jobsiteLog, data.logs],
    [prisma.scheduleItem, data.scheduleItems],
    [prisma.certification, data.certifications],
    [prisma.salesInvoice, data.invoices],
    [prisma.purchaseOrder, data.orders],
    [prisma.subcontract, data.subcontracts],
    [prisma.subcontractCertification, data.subCerts],
    [prisma.supplierInvoice, data.supplierInvoices],
    [prisma.payment, data.payments],
  ] as const;
  for (const [model, rows] of sources) replaceMethod(model, "findMany", async () => rows);
  return data;
}

function contractualReportFixture() {
  const data = installReportFixture();
  const budgetId = data.nodes[0]!.budgetId;
  const sheet = (id: string, date: string, amount: number) => ({
    id, budgetId, effectiveDate: new Date(date), amount: d(amount),
  });
  const changes = [
    sheet("second", "2026-08-01", 125000),
    sheet("first", "2026-08-01", 120000),
  ].map((value) => ({
    effectiveDate: value.effectiveDate, afterAmount: value.amount,
    contractSheet: value as ReturnType<typeof sheet> | null,
  }));
  const origin = {
    ...sheet("original", "2026-05-01", 100000),
    tenantId: "tenant", projectId: "project", companyId: "company",
    project: { clientContactId: "client" },
    contract: {
      type: "CLIENT", currency: "ARS", clientContactId: "client",
      baseAmount: d(100000), startDate: new Date("2026-05-01"), addenda: changes,
    },
  };
  replaceMethod(prisma.company, "findFirst", async () => ({ id: "company" }));
  replaceMethod(prisma.userMembership, "findMany", async () => [
    { userId: ctx.actorUserId, roles: ctx.roles, companyId: "company" },
  ]);
  replaceMethod(prisma.contractSheet, "findMany", async (input) => {
    const query = input as Prisma.ContractSheetFindManyArgs;
    assert.equal(query.where?.tenantId, "tenant");
    assert.equal(query.where?.projectId, "project");
    assert.equal(query.where?.companyId, "company");
    assert.equal(query.where?.addendumId, null);
    if (query.select?.contract) {
      const contract = query.select.contract as { select: { addenda: Prisma.AddendumFindManyArgs } };
      const addenda = contract.select.addenda;
      assert.deepEqual(addenda.orderBy, [{ effectiveDate: "desc" }, { signedSequence: "desc" }]);
      assert.equal(addenda.where?.status, "SIGNED");
      assert.deepEqual(addenda.where?.amountDelta, { not: 0 });
    }
    return [origin];
  });
  replaceMethod(prisma.contractSheetItem, "findMany", async (input) => {
    const where = (input as Prisma.ContractSheetItemFindManyArgs).where!;
    assert.equal(where.tenantId, "tenant");
    return [{
      id: "item-" + where.sheetId, code: "01.10", name: "Partida contractual",
      amount: d(where.sheetId === "original" ? 100000 : 125000),
    }];
  });
  for (const cert of data.certifications) {
    cert.contractSheetId = cert.number === 1 ? "original" : "second";
    const line = cert.lines[0]!;
    line.wbsNodeId = null;
    line.contractItem = { tenantId: "tenant", sheetId: cert.contractSheetId };
  }
  replaceMethod(prisma.certification, "findMany", async () => data.certifications.map((cert) => ({
    ...cert,
    periodStart: new Date(cert.periodEnd.toISOString().slice(0, 7) + "-01"),
    salesInvoices: [],
    lines: cert.lines.map((line) => ({
      ...line,
      physicalPct: d(10),
      contractItem: line.contractItem ? { ...line.contractItem, code: "01.10" } : null,
    })),
  })));
  return { origin, data };
}

describe("contractual certification reports", () => {
  it("excludes zero totals from billing tasks but keeps a one-cent approved certificate", async () => {
    const { data } = contractualReportFixture();
    const cert = data.certifications[0]!;
    for (const amount of ["0.00", "0.01"]) {
      cert.totalAmount = d(amount);
      cert.lines[0]!.periodAmount = d(amount);
      const report = await getProjectProgressReport("project", { dateTo: "2026-07-31" }, ctx);
      assert.equal(report.type, "REPORT");
      assert.equal(report.pending.some((p) => p.id === "invoice-cert"), amount === "0.01");
      assert.equal(report.series.at(-1)?.certified, amount);
    }
  });

  it("R-012 preserves amounts across versions by textual code and uses the last signed change on the cut", async () => {
    contractualReportFixture();
    const early = await getCertificationEvolutionReport("project", { dateTo: "2026-07-31" }, ctx);
    assert.equal(early.type, "REPORT");
    assert.equal(early.contractSheetId, "original");
    assert.equal(early.budgetTotalSale, "100000.00");
    assert.equal(early.vsBudget[0]?.certifiedCumulative, "40000.00");
    assert.equal(early.vsBudget[0]?.pendingCertify, "60000.00");
    const late = await getCertificationEvolutionReport("project", { dateTo: "2026-08-31" }, ctx);
    assert.equal(late.type, "REPORT");
    assert.equal(late.source, "CONTRACT_SHEET");
    assert.equal(late.contractSheetId, "second");
    assert.equal(late.budgetTotalSale, "125000.00");
    assert.deepEqual(late.vsBudget, [{
      source: "CONTRACT_SHEET", wbsNodeId: null, contractItemId: "item-second", wbsCode: "01.10",
      wbsName: "Partida contractual", budgetSale: "125000.00", certifiedCumulative: "50000.00",
      pendingCertify: "75000.00", certifiedPct: "40.00",
    }]);
    assert.deepEqual(late.progressSeries.map((p) => p.economicPct), ["40.00", "40.00"]);
    const lastMonth = await getCertificationEvolutionReport("project", {
      dateFrom: "2026-08-01", dateTo: "2026-08-31",
    }, ctx);
    assert.equal(lastMonth.type, "REPORT");
    assert.equal(lastMonth.monthlySeries[0]?.certifiedAmount, "10000.00");
    assert.equal(lastMonth.progressSeries[0]?.economicPct, "40.00");
  });

  it("R-002 retains the operational cost and approved physical evidence without attributing contract amounts to EDT", async () => {
    contractualReportFixture();
    const report = await getProjectProgressReport("project", { dateTo: "2026-08-31" }, ctx);
    assert.equal(report.type, "REPORT");
    assert.equal(report.availableBudgets[0]?.certificationSource, "CONTRACT_SHEET");
    assert.equal(report.availableBudgets[0]?.contractSheetId, "second");
    assert.equal(report.financial.budgetCost, "100000.00");
    assert.equal(report.financial.budgetSale, "125000.00");
    assert.equal(report.financial.certified, "40000.00");
    assert.equal(report.financial.certifiedPct, "32.0000");
    assert.equal(report.financial.collected, "10000.00");
    assert.equal(report.physical.observedPct, "30.0000");
    assert.ok(report.rows.every((row) => row.certifiedQty === null && row.certifiedAmount === null &&
      row.pendingCertifyQty === null && row.pendingCertifyAmount === null && row.budgetSale === null));
    assert.ok(!report.pending.some((p) => p.kind === "CERTIFICATION_PENDING"));
    assert.match(report.warnings.join(" "), /planilla contractual/);
  });

  it("keeps the signed amount but omits obsolete items while a changed sheet is pending", async () => {
    const { origin, data } = contractualReportFixture();
    data.certifications.pop();
    origin.contract.addenda[0]!.contractSheet = null;
    const report = await getCertificationEvolutionReport("project", { dateTo: "2026-08-31" }, ctx);
    assert.equal(report.type, "REPORT");
    assert.equal(report.budgetTotalSale, "125000.00");
    assert.equal(report.contractSheetId, null);
    assert.deepEqual(report.vsBudget, []);
    assert.match(report.warnings.join(" "), /Falta publicar/);
  });

  it("combines an existing operational scope with a separate awarded scope exactly once each", async () => {
    const { data, origin } = contractualReportFixture();
    const operational = "a0000000-0000-4000-8000-000000000002";
    const base = { status: "APPROVED", companyId: "company", currency: "ARS", versionNumber: 1 };
    replaceMethod(prisma.budget, "findMany", async () => [
      { ...base, id: origin.budgetId, name: "Principal", parentBudgetId: null },
      { ...base, id: operational, name: "Adicional", parentBudgetId: origin.budgetId },
    ]);
    data.nodes.push({
      ...data.nodes[0]!, id: "extra", budgetId: operational,
      costItem: { ...data.nodes[0]!.costItem!, budgetId: operational },
    });
    data.certifications.push({
      ...data.certifications[0]!, id: "extra-cert", budgetId: operational, contractSheetId: null,
      lines: [{ wbsNodeId: "extra", currentQty: d(40), periodAmount: d(40000), contractItem: null }],
    });
    const report = await getProjectProgressReport("project", { dateTo: "2026-08-31" }, ctx);
    assert.equal(report.type, "REPORT");
    assert.equal(report.financial.budgetSale, "225000.00");
    assert.equal(report.financial.budgetCost, "160000.00");
    assert.equal(report.financial.certified, "80000.00");
    assert.equal(report.rows.find((r) => r.wbsNodeId === "extra")?.certifiedAmount, "40000.00");
    assert.equal(report.rows.find((r) => r.wbsNodeId === "a")?.certifiedAmount, null);
  });

  it("keeps the awarded sale even if a missing operational cost prevents a cost baseline", async () => {
    const { data } = contractualReportFixture();
    data.nodes[0]!.costItem = null;
    const report = await getProjectProgressReport("project", { dateTo: "2026-08-31" }, ctx);
    assert.equal(report.type, "REPORT");
    assert.equal(report.financial.budgetSale, "125000.00");
    assert.equal(report.financial.certifiedPct, "32.0000");
    assert.equal(report.financial.budgetCost, null);
  });

  it("rejects a line belonging to another version in both reports", async () => {
    const { data } = contractualReportFixture();
    data.certifications[0]!.lines[0]!.contractItem!.sheetId = "second";
    const conflict = (error: unknown) => error instanceof ServiceError && error.code === "CONFLICT";
    await assert.rejects(getProjectProgressReport("project", {}, ctx), conflict);
    await assert.rejects(getCertificationEvolutionReport("project", {}, ctx), conflict);
  });

  it("does not fall back to operational sales or disclose contract details without a live contract permission", async () => {
    contractualReportFixture();
    replaceMethod(prisma.userMembership, "findMany", async () => []);
    const report = await getProjectProgressReport("project", { dateTo: "2026-08-31" }, ctx);
    assert.equal(report.type, "REPORT");
    assert.equal(report.financial.budgetSale, null);
    assert.equal(report.financial.certifiedPct, null);
    assert.equal(report.availableBudgets[0]?.contractSheetId, undefined);
    assert.ok(!report.pending.some((p) => p.kind === "CERTIFICATION_PENDING"));
    await assert.rejects(getCertificationEvolutionReport("project", {}, ctx),
      (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN");
  });
});

function supplierInvoiceFixture(
  overrides: Partial<ProjectProgressEvidence["supplierInvoices"][number]>,
): ProjectProgressEvidence["supplierInvoices"][number] {
  return {
    id: "supplier-invoice",
    tenantId: "tenant",
    companyId: "company",
    projectId: "project",
    status: "ISSUED",
    issueDate: new Date("2026-07-01"),
    currency: "ARS",
    documentKind: "INVOICE",
    totalAmount: d(100),
    purchaseOrderId: null,
    subcontractCertificationId: null,
    lines: [],
    purchaseOrder: null,
    subcontractCertification: null,
    referencedSupplierInvoice: null,
    ...overrides,
  };
}

describe("project progress complete service cuts", () => {
  it("does not invalidate a selected budget because of ambiguous note lines outside its scope", () => {
    const data = emptyEvidence();
    const poLines = [
      { id: "po-a", wbsNodeId: "a", lineSubtotal: d(100), lineTotal: d(100) },
      { id: "po-b1", wbsNodeId: "b", lineSubtotal: d(50), lineTotal: d(50) },
      { id: "po-b2", wbsNodeId: "b", lineSubtotal: d(50), lineTotal: d(50) },
    ];
    const parent = supplierInvoiceFixture({
      id: "parent",
      purchaseOrderId: "po",
      purchaseOrder: { lines: poLines },
      lines: poLines.map((line) => ({
        wbsNodeId: line.wbsNodeId,
        lineSubtotal: line.lineSubtotal,
        lineTotal: line.lineTotal,
        purchaseOrderLineId: line.id,
        purchaseOrderLine: { wbsNodeId: line.wbsNodeId },
      })),
    });
    const note = supplierInvoiceFixture({
      id: "note",
      documentKind: "CREDIT_NOTE",
      issueDate: new Date("2026-08-01"),
      referencedSupplierInvoice: parent,
      lines: ["a", "b"].map((wbsNodeId) => ({
        wbsNodeId,
        lineSubtotal: d(10),
        lineTotal: d(10),
        purchaseOrderLineId: null,
        purchaseOrderLine: null,
      })),
    });
    data.supplierInvoices.push(parent, note);
    const costs = projectProgressCostEvents(data, new Set(["a"]), "ARS");
    assert.equal(costs.incompleteCount, 0);
    assert.ok(costs.events.every((event) => event.wbsNodeId === "a"));
  });
  it("attributes a supplier debit note to its parent's open commitment", async () => {
    const fixture = installReportFixture();
    fixture.orders.push({
    closures: [],
      id: "po",
      currency: "ARS",
      issueDate: new Date("2026-06-01"),
      lines: [{ id: "po-line", wbsNodeId: "a", lineSubtotal: d(100) }],
    });
    const parent = supplierInvoiceFixture({
      id: "parent",
      purchaseOrderId: "po",
      totalAmount: d(80),
      purchaseOrder: {
        lines: [{ id: "po-line", wbsNodeId: "a", lineSubtotal: d(100), lineTotal: d(100) }],
      },
      lines: [
        {
          wbsNodeId: "a",
          lineSubtotal: d(80),
          lineTotal: d(80),
          purchaseOrderLineId: "po-line",
          purchaseOrderLine: { wbsNodeId: "a" },
        },
      ],
    });
    fixture.supplierInvoices.push(
      parent,
      supplierInvoiceFixture({
        id: "debit",
        documentKind: "DEBIT_NOTE",
        issueDate: new Date("2026-08-01"),
        totalAmount: d(20),
        referencedSupplierInvoice: parent,
        lines: [
          {
            wbsNodeId: "a",
            lineSubtotal: d(20),
            lineTotal: d(20),
            purchaseOrderLineId: null,
            purchaseOrderLine: null,
          },
        ],
      }),
    );
    const report = await getProjectProgressReport(
      "project",
      { dateFrom: "2026-07-01", dateTo: "2026-08-31" },
      ctx,
    );
    if (report.type !== "REPORT") return assert.fail("Expected a report");
    assert.equal(report.financial.costAccrued, "100.00");
    assert.equal(report.financial.costExposure, "100.00");
  });

  it("preserves comparable earlier cost cuts when a later document uses a foreign currency", async () => {
    const fixture = installReportFixture();
    fixture.orders.push(
      {
    closures: [],
        id: "native",
        currency: "ARS",
        issueDate: new Date("2026-06-01"),
        lines: [{ id: "native-line", wbsNodeId: "a", lineSubtotal: d(100) }],
      },
      {
        closures: [],
        id: "foreign",
        currency: "USD",
        issueDate: new Date("2026-08-10"),
        lines: [{ id: "foreign-line", wbsNodeId: "a", lineSubtotal: d(20) }],
      },
    );
    const report = await getProjectProgressReport(
      "project",
      { dateFrom: "2026-07-01", dateTo: "2026-08-31" },
      ctx,
    );
    if (report.type !== "REPORT") return assert.fail("Expected a report");
    assert.equal(report.financial.costExposure, null);
    assert.equal(report.series[0]!.costExposure, "100.00");
    assert.equal(report.opening.costExposure, "100.00");
  });

  it("does not invalidate earlier AR cuts because of a later foreign-currency collection", async () => {
    const fixture = installReportFixture();
    fixture.invoices[0]!.receivable!.collections.push({
      amount: d(1),
      collectionDate: new Date("2026-08-20"),
      currency: "USD",
      companyId: "company", clientContactId: "client", salesInvoiceId: "inv",
    });
    const report = await getProjectProgressReport(
      "project",
      { dateFrom: "2026-07-01", dateTo: "2026-08-31" },
      ctx,
    );
    if (report.type !== "REPORT") return assert.fail("Expected a report");
    assert.equal(report.financial.invoiced, null);
    assert.equal(report.series[0]!.invoiced, "48400.00");
    assert.equal(report.series[0]!.collected, "0.00");
  });

  it("keeps invoiced amounts but does not infer settlement from an invoice with a foreign receivable", async () => {
    const fixture = installReportFixture(true);
    fixture.invoices[0]!.receivable!.companyId = "other-company";
    const report = await getProjectProgressReport("project", { dateTo: "2026-08-31" }, ctx);
    if (report.type !== "REPORT") return assert.fail("Expected a report");
    assert.equal(report.financial.invoiced, "48400.00");
    assert.equal(report.financial.collected, null);
    assert.equal(report.financial.receivableBalance, null);
    assert.equal(report.financial.overdueBalance, null);
    assert.equal(report.sourceDates.collections, null);
    assert.match(report.warnings.join(" "), /relación con la factura no se pudo comprobar/);
  });

  it("only invalidates settlement cuts that include a collection or credit from a conflicting invoice", async () => {
    const fixture = installReportFixture();
    const receivable = fixture.invoices[0]!.receivable!;
    receivable.collections[0]!.salesInvoiceId = "different-invoice";
    receivable.creditApplications[0]!.creditNoteSalesInvoice.referencedSalesInvoiceId = "different-invoice";
    const report = await getProjectProgressReport(
      "project", { dateFrom: "2026-07-01", dateTo: "2026-08-31" }, ctx,
    );
    if (report.type !== "REPORT") return assert.fail("Expected a report");
    assert.equal(report.series[0]!.collected, "0.00");
    assert.equal(report.financial.invoiced, "48400.00");
    assert.equal(report.financial.collected, null);
    assert.equal(report.financial.receivableBalance, null);
  });

  it("does not publish partial budget totals or global budget ratios when a CostItem is missing", async () => {
    const fixture = installReportFixture();
    fixture.nodes[1]!.costItem = null;
    const report = await getProjectProgressReport(
      "project",
      { dateFrom: "2026-08-01", dateTo: "2026-08-31" },
      ctx,
    );
    assert.equal(report.type, "REPORT");
    if (report.type !== "REPORT") return;
    assert.equal(report.financial.budgetCost, null);
    assert.equal(report.financial.budgetSale, null);
    assert.equal(report.financial.certifiedPct, null);
    assert.equal(report.financial.costAccruedPct, null);
    assert.equal(report.financial.costExposurePct, null);
    assert.equal(report.financial.costPaidPct, null);
    assert.equal(report.financial.certified, "40000.00");
    assert.equal(report.financial.collected, "10000.00");
    assert.equal(report.financial.costAccrued, "0.00");
    assert.equal(report.rows[1]!.budgetQty, null);
    assert.equal(report.physical.observedPct, null);
    assert.match(report.warnings.join(" "), /Base presupuestaria incompleta/);
  });
  it("preserves opening accumulations and credits, excludes future cash, and prevents re-certifying a future active certificate", async () => {
    installReportFixture();
    const report = await getProjectProgressReport(
      "project",
      { dateFrom: "2026-08-01", dateTo: "2026-08-31" },
      ctx,
    );
    assert.equal(report.type, "REPORT");
    if (report.type !== "REPORT") return;
    assert.equal(report.physical.observedPct, "30.0000");
    assert.equal(report.physical.coveragePct, "60.0000");
    assert.equal(report.physical.pct, null);
    assert.equal(report.opening.certified, "40000.00");
    assert.equal(report.series[0]?.certified, "40000.00");
    assert.equal(report.opening.collected, "0.00");
    assert.equal(report.financial.collected, "10000.00");
    assert.equal(report.financial.receivableBalance, "33560.00");
    assert.equal(report.financial.overdueBalance, "33560.00");
    assert.equal(report.rows[0]?.certifiedQty, "40.0000");
    assert.equal(report.rows[0]?.pendingCertifyQty, "0.0000");
    assert.equal(
      report.pending.some((p) => p.id === "approve-future-cert"),
      false,
    );
  });
  it("keeps shared projects visible and marks AR unavailable rather than returning a partial mixed-currency zero", async () => {
    const fixture = installReportFixture(true);
    fixture.invoices[0]!.currency = "USD";
    const report = await getProjectProgressReport(
      "project",
      { dateFrom: "2026-08-01", dateTo: "2026-08-31" },
      ctx,
    );
    assert.equal(report.type, "REPORT");
    if (report.type !== "REPORT") return;
    assert.equal(report.financial.invoiced, null);
    assert.equal(report.financial.collectionPct, null);
    assert.match(report.warnings.join(" "), /otra moneda/);
  });
  it("puts documented cost overruns before routine remaining work", async () => {
    const fixture = installReportFixture();
    fixture.orders.push({
    closures: [],
      id: "overrun",
      currency: "ARS",
      issueDate: new Date("2026-07-01"),
      lines: [{ id: "overrun-line", wbsNodeId: "a", lineSubtotal: d(70000) }],
    });
    const report = await getProjectProgressReport(
      "project",
      { dateFrom: "2026-08-01", dateTo: "2026-08-31" },
      ctx,
    );
    assert.equal(report.type, "REPORT");
    if (report.type !== "REPORT") return;
    assert.equal(report.pending[0]?.kind, "COST_OVERRUN");
    assert.equal(report.pending[0]?.amount, "10000.00");
    assert.ok(report.notes.some((note) => note.includes("Cronograma completo actual")));
  });
  it("restores the parent's open OC commitment when a supplier credit note has no direct OC links", async () => {
    const fixture = installReportFixture();
    fixture.orders.push({
    closures: [],
      id: "po",
      currency: "ARS",
      issueDate: new Date("2026-06-01"),
      lines: [{ id: "po-line", wbsNodeId: "a", lineSubtotal: d(100) }],
    });
    const parent = supplierInvoiceFixture({
      id: "parent",
      purchaseOrderId: "po",
      purchaseOrder: {
        lines: [{ id: "po-line", wbsNodeId: "a", lineSubtotal: d(100), lineTotal: d(121) }],
      },
      lines: [
        {
          wbsNodeId: "a",
          lineSubtotal: d(100),
          lineTotal: d(121),
          purchaseOrderLineId: "po-line",
          purchaseOrderLine: { wbsNodeId: "a" },
        },
      ],
    });
    fixture.supplierInvoices.push(
      parent,
      supplierInvoiceFixture({
        id: "note",
        documentKind: "CREDIT_NOTE",
        issueDate: new Date("2026-08-01"),
        totalAmount: d(20),
        referencedSupplierInvoice: parent,
        lines: [
          {
            wbsNodeId: "a",
            lineSubtotal: d(20),
            lineTotal: d(20),
            purchaseOrderLineId: null,
            purchaseOrderLine: null,
          },
        ],
      }),
    );
    const report = await getProjectProgressReport(
      "project",
      { dateFrom: "2026-08-01", dateTo: "2026-08-31" },
      ctx,
    );
    assert.equal(report.type, "REPORT");
    if (report.type !== "REPORT") return;
    assert.equal(report.financial.costAccrued, "80.00");
    assert.equal(report.financial.costExposure, "100.00");
    assert.equal(report.opening.costAccrued, "100.00");
    assert.equal(report.opening.costExposure, "100.00");
    assert.deepEqual(report.sourceDates, {
      jobsite: "2026-07-01",
      certifications: "2026-07-02",
      invoices: "2026-07-02",
      collections: "2026-08-15",
      costs: "2026-08-01",
    });
  });
  it("marks exposure incomplete when a credit note cannot identify which parent commitment line to reverse", async () => {
    const fixture = installReportFixture();
    fixture.orders.push({
    closures: [],
      id: "po",
      currency: "ARS",
      issueDate: new Date("2026-06-01"),
      lines: [
        { id: "po-a", wbsNodeId: "a", lineSubtotal: d(50) },
        { id: "po-b", wbsNodeId: "a", lineSubtotal: d(50) },
      ],
    });
    const parent = supplierInvoiceFixture({
      id: "parent",
      purchaseOrderId: "po",
      purchaseOrder: {
        lines: [
          { id: "po-a", wbsNodeId: "a", lineSubtotal: d(50), lineTotal: d(50) },
          { id: "po-b", wbsNodeId: "a", lineSubtotal: d(50), lineTotal: d(50) },
        ],
      },
      lines: [
        {
          wbsNodeId: "a",
          lineSubtotal: d(50),
          lineTotal: d(50),
          purchaseOrderLineId: "po-a",
          purchaseOrderLine: { wbsNodeId: "a" },
        },
        {
          wbsNodeId: "a",
          lineSubtotal: d(50),
          lineTotal: d(50),
          purchaseOrderLineId: "po-b",
          purchaseOrderLine: { wbsNodeId: "a" },
        },
      ],
    });
    fixture.supplierInvoices.push(
      parent,
      supplierInvoiceFixture({
        id: "note",
        documentKind: "CREDIT_NOTE",
        issueDate: new Date("2026-08-01"),
        totalAmount: d(20),
        referencedSupplierInvoice: parent,
        lines: [
          {
            wbsNodeId: "a",
            lineSubtotal: d(20),
            lineTotal: d(20),
            purchaseOrderLineId: null,
            purchaseOrderLine: null,
          },
        ],
      }),
    );
    const report = await getProjectProgressReport(
      "project",
      { dateFrom: "2026-08-01", dateTo: "2026-08-31" },
      ctx,
    );
    assert.equal(report.type, "REPORT");
    if (report.type !== "REPORT") return;
    assert.equal(report.financial.costAccrued, "80.00");
    assert.equal(report.financial.costExposure, null);
    assert.match(report.warnings.join(" "), /vínculo inequívoco/);
    assert.equal(report.opening.costExposure, "100.00");
  });
});

describe("project progress access, filters and scoped reads", () => {
  it("rejects a cost item belonging to another budget before reporting its values", async () => {
    const fixture = installReportFixture();
    fixture.nodes[0]!.costItem!.budgetId = "another-budget";

    await assert.rejects(
      () => getProjectProgressReport("project", { dateTo: "2026-08-31" }, ctx),
      (error: unknown) => error instanceof ServiceError && error.code === "CONFLICT",
    );
  });

  it("ignores stale plan dates and duration from a task whose children were cancelled", async () => {
    const fixture = installReportFixture();
    const task = {
      id: "former-container",
      parentId: null,
      name: "Contenedor anterior",
      type: "TASK" as const,
      status: "PLANNED" as const,
      progressPct: d(0),
      startDate: new Date("2026-05-01"),
      endDate: new Date("2026-06-01"),
      durationDays: 31,
      blockReason: null,
      wbsLinks: [{ wbsNodeId: "a" }],
    };
    fixture.scheduleItems.push(
      task,
      { ...task, id: "cancelled-child", parentId: task.id, status: "CANCELLED" },
      {
        ...task,
        id: "active-leaf",
        status: "COMPLETED",
        progressPct: d(100),
        durationDays: 1,
        wbsLinks: [{ wbsNodeId: "b" }],
      },
    );

    const report = await getProjectProgressReport("project", { dateTo: "2026-08-31" }, ctx);
    if (report.type !== "REPORT") return assert.fail("Expected a report");
    assert.equal(report.rows[0]!.planPct, null);
    assert.equal(report.rows[0]!.scheduleTask, null);
    assert.equal(report.rows[0]!.variancePp, null);
    assert.equal(report.rows[1]!.planPct, "100.0000");
    assert.equal(report.rows[1]!.scheduleTask?.id, "active-leaf");
    assert.equal(report.plan.pct, null);
    assert.equal(report.schedule.progressPct, "50.0000");
    assert.equal(report.schedule.delayedTasks, 0);
    assert.ok(!report.pending.some((pending) => pending.kind === "SCHEDULE_DELAYED"));
  });

  it("links direct sales without including them in the contractual AR totals or disclosing them without access", async () => {
    const fixture = installReportFixture();
    fixture.hasDirectSales = true;
    const filters = { dateTo: "2026-08-31" };

    const report = await getProjectProgressReport("project", filters, ctx);
    if (report.type !== "REPORT") return assert.fail("Expected a report");
    assert.equal(report.excludedDirectSalesHref, "/proyectos/project/facturas");
    assert.match(report.warnings.join(" "), /venta directa/);
    assert.equal(report.financial.invoiced, "48400.00");

    const restricted = await getProjectProgressReport("project", filters, {
      ...ctx,
      roles: ["PROJECT_VIEWER"],
    });
    if (restricted.type !== "REPORT") return assert.fail("Expected a report");
    assert.equal(restricted.excludedDirectSalesHref, null);
    assert.doesNotMatch(restricted.warnings.join(" "), /venta directa/);
    assert.equal(restricted.financial.invoiced, null);
  });

  it("links remaining physical work to the log if scheduling is disabled", async () => {
    installReportFixture();
    replaceMethod(prisma.tenantModuleSetting, "findMany", async () => [
      { moduleKey: "SCHEDULE", isEnabled: false },
    ]);

    const report = await getProjectProgressReport("project", { dateTo: "2026-08-31" }, ctx);
    if (report.type !== "REPORT") return assert.fail("Expected a report");
    assert.equal(report.sourceAccess.schedule, false);
    assert.equal(report.plan.coveragePct, null);
    assert.equal(report.plan.missingCount, 0);
    assert.equal(
      report.pending.find((item) => item.kind === "PHYSICAL_REMAINING")?.href,
      "/proyectos/project/libro-obra",
    );
    assert.ok(
      !report.warnings.some((warning) => warning.startsWith("Referencia del plan incompleta")),
    );
  });

  it("does not report missing measurements or zero coverage when the book is disabled", async () => {
    installReportFixture();
    replaceMethod(prisma.tenantModuleSetting, "findMany", async () => [
      { moduleKey: "JOBSITE_LOG", isEnabled: false },
    ]);

    const report = await getProjectProgressReport("project", { dateTo: "2026-08-31" }, ctx);
    if (report.type !== "REPORT") return assert.fail("Expected a report");
    assert.equal(report.sourceAccess.jobsite, false);
    assert.equal(report.physical.coveragePct, null);
    assert.equal(report.physical.missingCount, 0);
    assert.equal(report.physical.totalCount, 2);
    assert.ok(report.series.every((point) => point.physicalCoveragePct === null));
  });

  it("discloses excluded cost sources when procurement and subcontracts are disabled", async () => {
    installReportFixture();
    replaceMethod(prisma.tenantModuleSetting, "findMany", async () => [
      { moduleKey: "PROCUREMENT", isEnabled: false },
      { moduleKey: "SUBCONTRACTS", isEnabled: false },
    ]);
    const report = await getProjectProgressReport(
      "project",
      { dateFrom: "2026-08-01", dateTo: "2026-08-31" },
      ctx,
    );
    if (report.type !== "REPORT") return assert.fail("Expected a report");
    assert.ok(report.sectionsExcluded.some((section) => section.startsWith("Compras:")));
    assert.ok(report.sectionsExcluded.some((section) => section.startsWith("Subcontratos:")));
    assert.match(report.warnings.join(" "), /únicamente las fuentes habilitadas/);
  });
  it("rejects users without project or budget access before any I/O", async () => {
    await assert.rejects(
      () => getProjectProgressReport("project", {}, { ...ctx, roles: [] }),
      (e: unknown) => e instanceof ServiceError && e.code === "FORBIDDEN",
    );
  });
  it("does not grant AR or cost sources from project-view access", () => {
    const access = projectProgressSourceAccess({ ...ctx, roles: ["PROJECT_VIEWER"] }, () => true);
    assert.equal(access.ar, false);
    assert.equal(access.costs, false);
    assert.equal(access.jobsite, true);
    assert.deepEqual(
      projectProgressSourceAccess(ctx, () => false),
      none,
    );
  });
  it("rejects invalid dates, reversed intervals, future cuts and invalid budget IDs", () => {
    for (const raw of [
      { dateTo: "2026-02-31" },
      { dateFrom: "2026-02-02", dateTo: "2026-02-01" },
      { dateTo: "2999-01-01" },
      { budgetId: "other-budget" },
      { dateFrom: "2000-01-01", dateTo: "2026-01-01" },
    ]) {
      assert.throws(
        () => parseProjectProgressFilters(raw),
        (e: unknown) => e instanceof ServiceError && e.code === "VALIDATION",
      );
    }
    assert.deepEqual(
      parseProjectProgressFilters({ dateFrom: "2010-01-01", dateTo: "2019-12-31" }),
      { dateFrom: "2010-01-01", dateTo: "2019-12-31" },
    );
  });
  it("rejects cross-tenant projects before loading report sources", async () => {
    replaceMethod(prisma.project, "findUnique", async () => ({
      id: "project",
      tenantId: "other",
      companyId: "company",
      status: "ACTIVE",
      country: "AR",
    }));
    await assert.rejects(
      () => getProjectProgressReport("project", {}, ctx),
      (e: unknown) => e instanceof ServiceError && e.code === "FORBIDDEN",
    );
  });
  it("rejects a company mismatch even when a user can see the project", async () => {
    replaceMethod(prisma.project, "findUnique", async () => ({
      id: "project",
      tenantId: "tenant",
      companyId: "other",
      status: "ACTIVE",
      country: "AR",
    }));
    replaceMethod(prisma.tenant, "findUnique", async () => ({ projectAccessMode: "TENANT_WIDE" }));
    await assert.rejects(
      () => getProjectProgressReport("project", {}, ctx),
      (e: unknown) => e instanceof ServiceError && e.code === "FORBIDDEN",
    );
  });
  it("scopes each source by tenant, project and company, and applies execution and payment cutoffs", async () => {
    const captured: Record<string, unknown>[] = [];
    for (const model of [
      prisma.wbsNode,
      prisma.jobsiteLog,
      prisma.scheduleItem,
      prisma.certification,
      prisma.salesInvoice,
      prisma.purchaseOrder,
      prisma.subcontract,
      prisma.subcontractCertification,
      prisma.supplierInvoice,
      prisma.payment,
    ]) {
      replaceMethod(model, "findMany", async (args: unknown) => {
        captured.push(args as Record<string, unknown>);
        return [];
      });
    }
    let directSalesArgs: unknown;
    replaceMethod(prisma.salesInvoice, "findFirst", async (args: unknown) => {
      directSalesArgs = args;
      return null;
    });
    const cut = new Date("2026-08-31T23:59:59.999Z");
    await readProjectProgressEvidence(
      { tenantId: "tenant", projectId: "project", companyId: null, activeCompanyId: "company" },
      ["budget"],
      cut,
      {
        jobsite: true,
        schedule: true,
        certifications: true,
        ar: true,
        costs: true,
        procurement: true,
        subcontracts: true,
      },
    );
    assert.equal(captured.length, 10);
    assert.deepEqual(directSalesArgs, {
      where: {
        tenantId: "tenant",
        projectId: "project",
        project: { companyId: null },
        companyId: "company",
        status: "ISSUED",
        documentKind: "INVOICE",
        certificationId: null,
        issueDate: { lte: cut },
      },
      select: { id: true },
    });
    assert.equal((captured[4]!.where as { companyId?: string }).companyId, "company");
    assert.equal((captured[5]!.where as { companyId?: string }).companyId, "company");
    assert.ok(
      !(
        captured[3]!.select as { salesInvoices: { where: object } }
      ).salesInvoices.where.hasOwnProperty("issueDate"),
    );
    for (const args of captured) {
      const serialized = JSON.stringify(args);
      assert.match(serialized, /tenant/);
      assert.match(serialized, /project/);
      assert.match(serialized, /company/);
    }
    assert.ok(
      captured.some((args) => JSON.stringify(args).includes('"contractDate":{"lte":"2026-08-31')),
    );
    assert.ok(
      captured.some((args) => JSON.stringify(args).includes('"paymentDate":{"lte":"2026-08-31')),
    );
    assert.deepEqual(
      progressProjectWhere({ tenantId: "tenant", projectId: "project", companyId: "company" }),
      { tenantId: "tenant", projectId: "project", project: { companyId: "company" } },
    );
  });
  it("does not query sources whose section is disabled or forbidden", async () => {
    replaceMethod(prisma.wbsNode, "findMany", async () => []);
    let forbiddenCalls = 0;
    replaceMethod(prisma.salesInvoice, "findMany", async () => {
      forbiddenCalls++;
      throw new Error("must not query AR");
    });
    replaceMethod(prisma.salesInvoice, "findFirst", async () => {
      forbiddenCalls++;
      throw new Error("must not query direct sales without AR access");
    });
    const result = await readProjectProgressEvidence(
      { tenantId: "tenant", projectId: "project", companyId: "company" },
      ["budget"],
      new Date(),
      none,
    );
    assert.equal(forbiddenCalls, 0);
    assert.deepEqual(result.invoices, []);
    assert.equal(result.hasDirectSales, false);
    assert.deepEqual(result.payments, []);
  });

  it("blocks invoice links when certification is visible without AR", async () => {
    replaceMethod(prisma.wbsNode, "findMany", async () => []);
    let certificationArgs: unknown;
    replaceMethod(prisma.certification, "findMany", async (args) => {
      certificationArgs = args;
      return [];
    });
    await readProjectProgressEvidence(
      { tenantId: "tenant", projectId: "project", companyId: "company" },
      ["budget"],
      new Date(),
      { ...none, certifications: true },
    );
    assert.deepEqual(
      (certificationArgs as { select: { salesInvoices: { where: object } } }).select.salesInvoices.where,
      { id: { in: [] } },
    );
  });
});


it("D-155 applies closure and reopening at their product-calendar dates without rewriting original commitment", () => {
  const data = emptyEvidence();
  const snapshot = { version: 1, original: { subtotal: "1000.00", taxAmount: "0.00", totalAmount: "1000.00" }, retained: { subtotal: "600.00", taxAmount: "0.00", totalAmount: "600.00" }, released: { subtotal: "400.00", taxAmount: "0.00", totalAmount: "400.00" } };
  data.orders.push({ id: "po", currency: "ARS", issueDate: new Date("2026-11-01"), lines: [{ id: "line", wbsNodeId: "a", lineSubtotal: d(1000) }], closures: [{ closedAt: new Date("2026-11-11T01:00:00Z"), reopenedAt: new Date("2026-11-16T01:00:00Z"), lines: [{ purchaseOrderLineId: "line", amountsSnapshot: snapshot }] }] });
  const { events } = projectProgressCostEvents(data, new Set(["a"]), "ARS");
  assert.equal(projectProgressCostsAt(events, "2026-11-09").get("a")!.committed.toFixed(2), "1000.00");
  assert.equal(projectProgressCostsAt(events, "2026-11-10").get("a")!.committed.toFixed(2), "600.00");
  assert.equal(projectProgressCostsAt(events, "2026-11-15").get("a")!.committed.toFixed(2), "1000.00");
});
