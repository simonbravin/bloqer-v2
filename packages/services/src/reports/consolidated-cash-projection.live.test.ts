import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { prisma } from "@bloqer/database";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import type { ServiceContext } from "../types";
import { getConsolidatedCashProjectionReport } from "./consolidated-cash-projection.service";

describe("D-168 consolidated liquidity in isolated SQL", {
  skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false,
}, () => {
  const tenantId = randomUUID(), foreignTenant = randomUUID(), companyId = randomUUID(), companyB = randomUUID();
  const tenantIds = [tenantId, foreignTenant];
  const shared = randomUUID(), hidden = randomUUID(), contact = randomUUID(), actorUserId = randomUUID();
  const accountId = randomUUID();
  const ctx: ServiceContext = { tenantId, companyId, actorUserId, roles: ["FINANCE"] };
  let verified = false;
  before(async () => {
    await assertAuditDatabaseIdentity(prisma);
    verified = true;
    await prisma.$transaction(async tx => {
      await tx.tenant.createMany({ data: tenantIds.map(id => ({
        id, name: "Audit cash", slug: `cash-${id}`, projectAccessMode: "MEMBERSHIP_SCOPED" as const,
      })) });
      await tx.company.createMany({ data: [
        { id: companyId, tenantId, name: "Office A" }, { id: companyB, tenantId, name: "Office B" },
      ] });
      await tx.user.create({ data: { id: actorUserId, email: `cash-${actorUserId}@example.test` } });
      await tx.userMembership.create({ data: { userId: actorUserId, tenantId, companyId, roles: ctx.roles } });
      await tx.contact.create({ data: { id: contact, tenantId, legalName: "Audit contact" } });
      await tx.project.createMany({ data: [
        { id: shared, tenantId, companyId: null, code: "A", name: "Shared", clientContactId: contact },
        { id: hidden, tenantId, companyId, code: "B", name: "Hidden", clientContactId: contact },
      ] });
      await tx.projectMembership.create({ data: { tenantId, projectId: shared, userId: actorUserId } });
      await tx.treasuryAccount.createMany({ data: [
        { id: accountId, tenantId, companyId: null, name: "Shared", type: "BANK", openingBalance: "10" },
        { tenantId, companyId: companyB, name: "B", type: "BANK", openingBalance: "5" },
        { tenantId: foreignTenant, name: "Foreign", type: "BANK", openingBalance: "9999" },
      ] });
      const date = new Date("2026-01-03");
      await tx.accountMovement.createMany({ data: [
        { tenantId, accountId, currency: "ARS", movementDate: date, type: "INFLOW", sourceType: "OPENING_BALANCE",
          amount: "10", description: "Opening", status: "CONFIRMED" },
        { tenantId, accountId, currency: "ARS", movementDate: date, type: "INFLOW", sourceType: "MANUAL_ADJUSTMENT",
          amount: "3", description: "Adjustment", status: "RECONCILED" },
      ] });
      const common = { tenantId, currency: "ARS", issueDate: date, dueDate: date };
      let number = 0;
      for (const [projectId, company, amount] of [
        [null, companyId, "12"], [shared, companyId, "100"], [hidden, companyId, "700"], [shared, companyB, "800"],
      ] as const) {
        const scope = { ...common, projectId, companyId: company };
        const sale = { ...scope, clientContactId: contact };
        const purchase = { ...scope, supplierContactId: contact };
        const header = { number: ++number, subtotal: amount, totalAmount: amount, status: "ISSUED" as const };
        const salesInvoice = await tx.salesInvoice.create({ data: { ...sale, ...header, invoiceLetter: "C" } });
        const supplierInvoice = await tx.supplierInvoice.create({ data: { ...purchase, ...header } });
        await tx.receivable.create({ data: {
          ...sale, salesInvoiceId: salesInvoice.id, originalAmount: amount, paidAmount: "5", creditedAmount: "1", status: "PARTIAL",
        } });
        await tx.payable.create({ data: {
          ...purchase, supplierInvoiceId: supplierInvoice.id, originalAmount: amount,
          paidAmount: "2", creditedAmount: "3", advanceAppliedAmount: "4", status: "PARTIAL",
        } });
      }
    }, { timeout: 30_000 });
  });
  after(async () => {
    if (!verified) return;
    try {
      await prisma.$transaction(async tx => {
        const where = { tenantId: { in: tenantIds } };
        await tx.accountMovement.deleteMany({ where });
        await tx.treasuryAccount.deleteMany({ where });
        await tx.payable.deleteMany({ where });
        await tx.receivable.deleteMany({ where });
        await tx.supplierInvoice.deleteMany({ where });
        await tx.salesInvoice.deleteMany({ where });
        await tx.projectMembership.deleteMany({ where });
        await tx.project.deleteMany({ where });
        await tx.contact.deleteMany({ where });
        await tx.userMembership.deleteMany({ where });
        await tx.company.deleteMany({ where });
        await tx.tenant.deleteMany({ where: { id: { in: tenantIds } } });
        await tx.user.deleteMany({ where: { id: actorUserId } });
      }, { timeout: 30_000 });
    } finally {
      await prisma.$disconnect();
    }
  });

  it("includes office and visible shared-project obligations, never duplicating tenant cash", async () => {
    const report = await getConsolidatedCashProjectionReport(ctx);
    assert.equal(report.scope.projectsRestrictedByMembership, true);
    assert.equal(report.rows.length, 1);
    const row = report.rows[0]!;
    assert.equal(row.cashBalance, "18.00");
    assert.equal(row.office.expectedInflows, "6.00");
    assert.equal(row.office.expectedOutflows, "3.00");
    assert.equal(row.projects?.expectedInflows, "94.00");
    assert.equal(row.projects?.expectedOutflows, "91.00");
    assert.equal(row.expectedInflows, "100.00");
    assert.equal(row.expectedOutflows, "94.00");
    assert.equal(row.projectedBalance, "24.00");
  });

  it("warns for future postings even beyond 90 days, preserving ledger balances and excluding cancellations", async () => {
    const baseline = await getConsolidatedCashProjectionReport(ctx);
    const id = randomUUID();
    const afterHorizon = new Date(baseline.dateTo);
    afterHorizon.setUTCDate(afterHorizon.getUTCDate() + 30);
    await prisma.accountMovement.create({ data: {
      id, tenantId, accountId, currency: "ARS", movementDate: new Date(baseline.dateFrom),
      type: "INFLOW", sourceType: "MANUAL_ADJUSTMENT", amount: "20", description: "Date boundary", status: "CONFIRMED",
    } });
    try {
      const today = await getConsolidatedCashProjectionReport(ctx);
      assert.equal(today.scope.cashIncludesFutureMovements, false);
      assert.doesNotMatch(today.warnings.join(" "), /fecha futura/);
      for (const status of ["CONFIRMED", "RECONCILED"] as const) {
        await prisma.accountMovement.update({ where: { id }, data: { movementDate: afterHorizon, status } });
        const future = await getConsolidatedCashProjectionReport(ctx);
        assert.equal(future.scope.cashIncludesFutureMovements, true);
        assert.match(future.warnings.join(" "), /fecha futura/);
        assert.equal(future.rows[0]!.cashBalance, "38.00");
        assert.equal(future.rows[0]!.projectedBalance, "44.00");
        assert.deepEqual(future.rows, today.rows);
      }
      await prisma.accountMovement.update({ where: { id }, data: { status: "CANCELLED" } });
      const cancelled = await getConsolidatedCashProjectionReport(ctx);
      assert.equal(cancelled.scope.cashIncludesFutureMovements, false);
      assert.doesNotMatch(cancelled.warnings.join(" "), /fecha futura/);
      assert.deepEqual(cancelled.rows, baseline.rows);
    } finally {
      await prisma.accountMovement.delete({ where: { id } });
    }
  });

  it("revoking project access immediately removes its open balances, keeping the original treasury scope", async () => {
    await prisma.projectMembership.deleteMany({ where: { tenantId, projectId: shared, userId: actorUserId } });
    try {
      const [row] = (await getConsolidatedCashProjectionReport(ctx)).rows;
      assert.equal(row!.projects?.receivableOpenCount, 0);
      assert.equal(row!.projects?.payableOpenCount, 0);
      assert.equal(row!.cashBalance, "18.00");
      assert.equal(row!.projectedBalance, "21.00");
    } finally {
      await prisma.projectMembership.create({ data: { tenantId, projectId: shared, userId: actorUserId } });
    }
  });
});
