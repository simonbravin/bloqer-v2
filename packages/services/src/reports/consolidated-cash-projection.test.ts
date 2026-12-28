import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Prisma, prisma } from "@bloqer/database";
import { ServiceError, type ServiceContext } from "../types";
import { getConsolidatedCashProjectionReport } from "./consolidated-cash-projection.service";

const ctx: ServiceContext = {
  tenantId: "tenant", companyId: "company", actorUserId: "actor", roles: ["FINANCE"],
};
const decimal = (value: string) => new Prisma.Decimal(value);

function fixture(t: TestContext) {
  // In the tenant it's still January. The inclusive horizon ends May 1.
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-02-01T01:30:00Z") });
  const disabled = new Set<string>();
  const reads: string[] = [];
  const ledger = { hasFutureMovement: false };
  const row = (projectId: string | null, amount: string, dueDate: string, currency = "ARS") => ({
    currency, projectId, dueDate: new Date(dueDate), originalAmount: decimal(amount),
    paidAmount: decimal("0"), creditedAmount: decimal("0"),
  });
  const customer = { ...row("work", "120", "2025-12-30"), creditedAmount: decimal("20") };
  const debt = (source: "AR" | "AP") => async ({ where }: { where: Prisma.ReceivableWhereInput }) => {
    reads.push(source);
    assert.equal(where.tenantId, "tenant");
    assert.equal(where.companyId, "company");
    assert.deepEqual(where.status, { in: ["OPEN", "PARTIAL", "OVERDUE"] });
    assert.deepEqual(where.dueDate, { lte: new Date("2026-05-01") });
    if (disabled.has("PROJECTS")) {
      assert.equal(where.projectId, null);
      assert.equal(where.OR, undefined);
      return [row(null, "3", "2026-04-01")];
    }
    assert.deepEqual(where.OR?.[0], { projectId: null });
    assert.match(JSON.stringify(where.OR?.[1]), /"userId":"actor"/);
    assert.match(JSON.stringify(where.OR?.[1]), /"companyId":null/);
    if (source === "AR") {
      return [
        customer, row(null, "5.13", "2026-05-01"), row("work", "80", "2026-05-02"),
        row(null, "0.009", "2026-03-12"), row("work", "0.01", "2026-02-12", "USD"),
      ];
    }
    return [
      { ...row("work", "40", "2026-02-03"), paidAmount: decimal("2.30"),
        creditedAmount: decimal("3.10"), advanceAppliedAmount: decimal("24.60") },
      row(null, "8", "2026-03-02"), row("work", "50", "2026-02-15", "USD"),
    ];
  };
  const tx = {
    tenantModuleSetting: { findMany: async () => [...disabled].map(moduleKey => ({ moduleKey, isEnabled: false })) },
    tenant: { findUnique: async () => ({ timezone: "America/Argentina/Buenos_Aires", projectAccessMode: "MEMBERSHIP_SCOPED" }) },
    treasuryAccount: { findMany: async ({ where }: { where: Prisma.TreasuryAccountWhereInput }) => {
      reads.push("TREASURY");
      assert.equal(where.tenantId, "tenant");
      assert.equal(where.status, "ACTIVE");
      assert.equal(where.companyId, undefined);
      return [{ id: "bank", currency: "ARS", openingBalance: decimal("1000") }];
    } },
    accountMovement: { groupBy: async ({ by }: { by: string[] }) => by.length === 1
      ? [{ accountId: "bank" }]
      : [{ accountId: "bank", type: "INFLOW", _sum: { amount: decimal("1000").plus(customer.paidAmount) } }],
      findFirst: async ({ where }: { where: Prisma.AccountMovementWhereInput }) => {
        assert.deepEqual(where, {
          tenantId: "tenant", accountId: { in: ["bank"] }, status: { in: ["CONFIRMED", "RECONCILED"] },
          movementDate: { gt: new Date("2026-01-31") },
        });
        return ledger.hasFutureMovement ? { id: "future" } : null;
      },
    },
    receivable: { findMany: debt("AR") }, payable: { findMany: debt("AP") },
    certification: { findMany: async () => { reads.push("CERTIFICATIONS"); return []; } },
  };
  const original = prisma.$transaction;
  t.after(() => { prisma.$transaction = original; });
  prisma.$transaction = (async (run: (db: Prisma.TransactionClient) => Promise<unknown>, options: object) => {
    assert.deepEqual(options, { isolationLevel: "RepeatableRead" });
    return run(tx as unknown as Prisma.TransactionClient);
  }) as typeof prisma.$transaction;
  return { disabled, reads, customer, ledger };
}

test("one bank balance plus net dues by currency, with overdue in the first month and an inclusive horizon", async t => {
  fixture(t);
  const report = await getConsolidatedCashProjectionReport(ctx);
  assert.equal(report.dateFrom, "2026-01-31");
  assert.equal(report.dateTo, "2026-05-01");
  assert.equal(report.scope.projectsRestrictedByMembership, true);
  assert.deepEqual(report.unbilled, { currencies: [], items: [] });
  assert.deepEqual(report.rows.map(r => r.currency), ["ARS", "USD"]);
  const [ars, usd] = report.rows;
  assert.equal(ars!.cashBalance, "1000.00");
  assert.equal(ars!.expectedInflows, "105.13");
  assert.equal(ars!.expectedOutflows, "18.00");
  assert.equal(ars!.office.expectedOutflows, "8.00");
  assert.equal(ars!.projects?.expectedOutflows, "10.00");
  assert.equal(ars!.receivableOpenCount, 2);
  assert.equal(ars!.payableOpenCount, 2);
  assert.deepEqual(ars!.buckets.map(b => [b.periodKey, b.projectedBalance]), [
    ["2026-01", "1100.00"], ["2026-02", "1090.00"], ["2026-03", "1082.00"], ["2026-05", "1087.13"],
  ]);
  assert.equal(ars!.projectedBalance, "1087.13");
  assert.equal(usd!.projectedBalance, "-49.99");
});

test("a collection moves from outstanding AR to actual treasury only once", async t => {
  const { customer } = fixture(t);
  for (const [paid, due, cash] of [["0", "100.00", "1000.00"], ["40", "60.00", "1040.00"], ["100", "0.00", "1100.00"]] as const) {
    customer.paidAmount = decimal(paid);
    const [ars] = (await getConsolidatedCashProjectionReport(ctx)).rows;
    assert.equal(ars!.cashBalance, cash);
    assert.equal(ars!.projects?.expectedInflows, due);
    assert.equal(ars!.projectedBalance, "1087.13");
  }
});

test("a future ledger date in the tenant calendar adds a warning without recalculating balances", async t => {
  const { ledger } = fixture(t);
  const before = await getConsolidatedCashProjectionReport(ctx);
  assert.equal(before.scope.cashIncludesFutureMovements, false);
  assert.doesNotMatch(before.warnings.join(" "), /fecha futura/);
  ledger.hasFutureMovement = true;
  const after = await getConsolidatedCashProjectionReport(ctx);
  assert.equal(after.scope.cashIncludesFutureMovements, true);
  assert.match(after.warnings.join(" "), /fecha futura/);
  assert.deepEqual(after.rows, before.rows);
});

test("unavailable sources are not queried and do not become financial zeros", async t => {
  const { disabled, reads } = fixture(t);
  disabled.add("AR");
  const report = await getConsolidatedCashProjectionReport({ ...ctx, roles: ["VIEWER"] });
  assert.deepEqual(reads, ["AP"]);
  assert.equal(report.unbilled, null);
  assert.deepEqual(report.sectionsExcluded.map(e => [e.module, e.reason]), [
    ["TREASURY", "MISSING_PERMISSION"], ["AR", "TENANT_MODULE_DISABLED"],
  ]);
  assert.equal(report.rows[0]!.cashBalance, null);
  assert.equal(report.rows[0]!.expectedInflows, null);
  assert.equal(report.rows[0]!.projectedBalance, null);
  assert.ok(report.rows[0]!.buckets.every(b => b.projectedBalance === null));
  disabled.add("AP");
  await assert.rejects(getConsolidatedCashProjectionReport({ ...ctx, roles: ["VIEWER"] }), ServiceError);
  await assert.rejects(getConsolidatedCashProjectionReport({ ...ctx, roles: ["PROJECT_FINANCE"] }), ServiceError);
  assert.deepEqual(reads, ["AP"]);
});

test("disabling certifications hides only the backlog and preserves cash and open obligations", async t => {
  const { disabled, reads } = fixture(t);
  const before = await getConsolidatedCashProjectionReport(ctx);
  disabled.add("CERTIFICATIONS");
  reads.length = 0;
  const after = await getConsolidatedCashProjectionReport(ctx);
  assert.equal(after.unbilled, null);
  assert.ok(!reads.includes("CERTIFICATIONS"));
  assert.deepEqual(after.rows, before.rows);
  assert.deepEqual(after.sectionsExcluded, []);
});

test("disabled project module restricts both obligation queries to office rows", async t => {
  const { disabled, reads } = fixture(t);
  disabled.add("PROJECTS");
  const report = await getConsolidatedCashProjectionReport(ctx);
  assert.equal(report.rows[0]!.projects, null);
  assert.equal(report.unbilled, null);
  assert.ok(!reads.includes("CERTIFICATIONS"));
  assert.equal(report.rows[0]!.office.expectedInflows, "3.00");
  assert.equal(report.rows[0]!.projectedBalance, null);
  assert.equal(report.sectionsExcluded[0]?.module, "PROJECTS");
});
