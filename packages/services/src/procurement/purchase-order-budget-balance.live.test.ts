import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Prisma, prisma } from "@bloqer/database";
import { getProjectCostControl } from "../cost-control/cost-control.service";
import { clearProjectAccessModeCache } from "../security/access";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { ServiceError, type ServiceContext } from "../types";
import { getWbsBudgetReference, getWbsBudgetReferences } from "./procurement-budget-baseline";
import { listProcurementWbsOptions } from "./purchase-order.service";

const live = process.env.BLOQER_AUDIT_LIVE === "1";

describe("GA-AG-06-050 · WBS balances reconcile with cost exposure", { skip: !live, concurrency: false }, () => {
  const tenantId = randomUUID(), companyId = randomUUID(), companyB = randomUUID();
  const actorUserId = randomUUID(), contactId = randomUUID();
  const ctx: ServiceContext = { tenantId, companyId, actorUserId, roles: ["OWNER"] };
  const date = new Date("2026-12-15T00:00:00Z");
  let verified = false, number = 0;

  before(async () => {
    await assertAuditDatabaseIdentity(prisma);
    verified = true;
    clearProjectAccessModeCache();
    await prisma.$transaction(async (tx) => {
      await tx.tenant.create({ data: { id: tenantId, name: "Synthetic balances", slug: `audit-balance-${tenantId}`, projectAccessMode: "TENANT_WIDE" } });
      await tx.company.createMany({ data: [companyId, companyB].map((id) => ({ id, tenantId, name: "Synthetic balance company" })) });
      await tx.user.create({ data: { id: actorUserId, email: `balance-${actorUserId}@example.test`, status: "ACTIVE" } });
      await tx.userMembership.create({ data: { tenantId, companyId, userId: actorUserId, roles: ["OWNER"] } });
      await tx.contact.create({ data: { id: contactId, tenantId, legalName: "Synthetic balance counterparty" } });
      await tx.contactRole.createMany({ data: (["CLIENT", "SUPPLIER", "SUBCONTRACTOR"] as const).map((role) => ({ tenantId, contactId, role })) });
    });
  });

  after(async () => {
    clearProjectAccessModeCache();
    if (!verified) return;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.supplierInvoiceLine.deleteMany({ where: { invoice: { tenantId } } });
        await tx.supplierInvoice.deleteMany({ where: { tenantId, documentKind: { not: "INVOICE" } } });
        await tx.supplierInvoice.deleteMany({ where: { tenantId } });
        await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrder: { tenantId } } });
        await tx.purchaseOrder.deleteMany({ where: { tenantId } });
        await tx.subcontractCertificationLine.deleteMany({ where: { certification: { tenantId } } });
        await tx.subcontractCertification.deleteMany({ where: { tenantId } });
        await tx.subcontractLine.deleteMany({ where: { subcontract: { tenantId } } });
        await tx.subcontract.deleteMany({ where: { tenantId } });
        await tx.costAnalysisLine.deleteMany({ where: { budget: { tenantId } } });
        await tx.costItem.deleteMany({ where: { budget: { tenantId } } });
        await tx.wbsNode.deleteMany({ where: { budget: { tenantId } } });
        await tx.budget.deleteMany({ where: { tenantId } });
        await tx.project.deleteMany({ where: { tenantId } });
        await tx.contactRole.deleteMany({ where: { tenantId } });
        await tx.contact.deleteMany({ where: { tenantId } });
        await tx.userMembership.deleteMany({ where: { tenantId } });
        await tx.tenantModuleSetting.deleteMany({ where: { tenantId } });
        await tx.company.deleteMany({ where: { tenantId } });
        await tx.tenant.deleteMany({ where: { id: tenantId } });
        await tx.user.deleteMany({ where: { id: actorUserId } });
      }, { timeout: 30_000 });
    } finally { await prisma.$disconnect(); }
  });

  async function scope() {
    const { id: projectId } = await prisma.project.create({ data: {
      tenantId, companyId: null, code: randomUUID(), name: "Shared project", clientContactId: contactId, country: "AR", status: "ACTIVE",
    } });
    const { id: budgetId } = await prisma.budget.create({ data: {
      tenantId, companyId: null, projectId, name: "Shared WBS", versionNumber: 1, status: "APPROVED", currency: "ARS",
    } });
    const wbsNodeId = await item(budgetId, "1");
    return { projectId, budgetId, wbsNodeId };
  }
  type Scope = Awaited<ReturnType<typeof scope>>;

  async function item(budgetId: string, code: string) {
    const { id } = await prisma.wbsNode.create({ data: { budgetId, code, name: "Synthetic WBS", type: "ITEM" } });
    const cost = await prisma.costItem.create({ data: {
      budgetId, wbsNodeId: id, unit: "m2", quantity: 1, unitCostDirect: 1000, totalCostDirect: 1000, unitSalePrice: 1200, totalSalePrice: 1200,
    } });
    await prisma.costAnalysisLine.createMany({ data: [
      { budgetId, costItemId: cost.id, category: "MATERIAL", unit: "un", coefficient: 1, unitCost: 800, totalCost: 800, description: "Material" },
      { budgetId, costItemId: cost.id, category: "LABOR", unit: "h", coefficient: 1, unitCost: 200, totalCost: 200, description: "Labor" },
    ] });
    return id;
  }

  async function order(s: Scope, amount: string) {
    return prisma.purchaseOrder.create({ data: {
      tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, number: ++number,
      issueDate: date, status: "CONFIRMED", subtotal: amount, totalAmount: amount,
      lines: { create: { wbsNodeId: s.wbsNodeId, description: "Order", quantity: 1, unit: "un", unitPrice: amount, lineSubtotal: amount, lineTotal: amount } },
    }, include: { lines: true } });
  }

  async function invoice(s: Scope, amount: string, opts: {
    companyId?: string; po?: Awaited<ReturnType<typeof order>>; parentId?: string; currency?: string;
    kind?: "CREDIT_NOTE" | "DEBIT_NOTE"; draft?: boolean; legacy?: boolean;
  } = {}) {
    const net = new Prisma.Decimal(amount), tax = net.mul("0.21"), gross = net.add(tax);
    return prisma.supplierInvoice.create({ data: {
      tenantId, companyId: opts.companyId ?? companyId, projectId: s.projectId, supplierContactId: contactId,
      number: ++number, issueDate: date, dueDate: date, status: opts.draft ? "DRAFT" : "ISSUED",
      subtotal: net, taxAmount: tax, totalAmount: gross, currency: opts.currency ?? "ARS",
      documentKind: opts.kind ?? "INVOICE", referencedSupplierInvoiceId: opts.parentId, purchaseOrderId: opts.po?.id,
      lines: { create: {
        wbsNodeId: s.wbsNodeId, purchaseOrderLineId: opts.legacy ? null : opts.po?.lines[0]?.id, description: "Invoice",
        quantity: 1, unitPrice: net, lineSubtotal: net, lineTax: tax, lineTotal: gross,
      } },
    } });
  }

  async function expectBalance(s: Scope, expected: string) {
    const option = (await listProcurementWbsOptions(s.projectId, ctx)).find((row) => row.id === s.wbsNodeId);
    const report = await getProjectCostControl(s.projectId, { budgetId: s.budgetId }, ctx);
    assert.equal(report.type, "REPORT");
    assert.equal(report.rows[0]!.remainingBudgetCost, expected);
    assert.equal(option?.availableSaldo, expected);
    assert.equal(option?.budgetWarning, null);
  }

  it("uses the net WBS budget, direct costs and signed notes, never tax, drafts or another company's invoice", async () => {
    const s = await scope();
    const direct = await invoice(s, "400");
    await invoice(s, "40", { kind: "CREDIT_NOTE", parentId: direct.id });
    await invoice(s, "10", { kind: "DEBIT_NOTE", parentId: direct.id });
    await invoice(s, "100", { draft: true });
    await invoice(s, "777", { companyId: companyB });
    await expectBalance(s, "630.00");
    const other = await getWbsBudgetReference(s.wbsNodeId, tenantId, { ctx: { ...ctx, companyId: companyB } });
    assert.equal(other.availableSaldo, "223.00");
    const preview = (amount: string) => getWbsBudgetReference(s.wbsNodeId, tenantId, { ctx, pendingCurrency: "ARS", pendingLineSubtotal: amount });
    assert.equal((await preview("630")).wouldExceedBudget, false);
    assert.equal((await preview("630.01")).wouldExceedBudget, true);
  });

  it("floors commitments separately including partial and legacy invoices and a credit consuming its own source", async () => {
    const s = await scope();
    const first = await order(s, "200"), second = await order(s, "300");
    const billed = await invoice(s, "350", { po: first });
    await invoice(s, "50", { kind: "CREDIT_NOTE", parentId: billed.id });
    await invoice(s, "100", { po: second, legacy: true });
    await expectBalance(s, "400.00");
  });

  it("counts active subcontract and approved certification exposure once", async () => {
    const s = await scope();
    const sub = await prisma.subcontract.create({ data: {
      tenantId, companyId, projectId: s.projectId, subcontractorContactId: contactId, number: ++number,
      title: "Contract", contractDate: date, currency: "ARS", status: "ACTIVE",
      lines: { create: { wbsNodeId: s.wbsNodeId, description: "Work", unit: "un", quantity: 1, unitPrice: 100, lineTotal: 100 } },
    }, include: { lines: true } });
    await prisma.subcontractCertification.create({ data: {
      tenantId, companyId, projectId: s.projectId, subcontractorContactId: contactId, subcontractId: sub.id,
      number: ++number, periodStart: date, periodEnd: date, certificationDate: date, status: "APPROVED",
      lines: { create: { subcontractLineId: sub.lines[0]!.id, previousQty: 0, currentQty: "0.5", cumulativeQty: "0.5", remainingQty: "0.5", unitPriceSnapshot: 100, lineTotal: 50 } },
    } });
    await expectBalance(s, "900.00");
  });

  it("rejects another project, and suppresses only the row with a non-comparable invoice", async () => {
    const s = await scope(), unrelated = await scope();
    const second = await item(s.budgetId, "2");
    await invoice(s, "2", { currency: "USD" });
    const result = await getWbsBudgetReferences([s.wbsNodeId, second], s.projectId, ctx);
    assert.equal(result.get(s.wbsNodeId)!.availableSaldo, null);
    assert.match(result.get(s.wbsNodeId)!.currencyWarning ?? "", /moneda/);
    assert.equal(result.get(second)!.availableSaldo, "1000.00");
    await assert.rejects(() => getWbsBudgetReferences([s.wbsNodeId], unrelated.projectId, ctx), (e) =>
      e instanceof ServiceError && e.code === "NOT_FOUND");
  });

  it("does not present a partial balance when company, AP permission or gate is unavailable", async () => {
    const s = await scope();
    await invoice(s, "250");
    const lookup = (context: ServiceContext) => getWbsBudgetReference(s.wbsNodeId, tenantId, { ctx: context });
    assert.equal((await lookup({ ...ctx, companyId: null })).availableSaldo, null);
    assert.equal((await lookup({ ...ctx, roles: ["WAREHOUSE"] })).availableSaldo, null);
    await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "AP", isEnabled: false } });
    try {
      const result = await lookup(ctx);
      assert.equal(result.availableSaldo, null);
      assert.match(result.currencyWarning ?? "", /permisos/);
    } finally {
      await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "AP" } });
    }
  });
});
