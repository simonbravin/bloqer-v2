/** Maintained AG-06 integration checks. Explicit isolated DB guard runs before writes. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import { Prisma, prisma, type PurchaseOrderStatus } from "@bloqer/database";
import { createTreasuryAccountSchema, type DocumentIntakeOrderReview, type DocumentIntakeFiscalReview } from "@bloqer/validators";

import { getPayableBySupplierInvoiceId } from "../ap/payable.service";
import { refundSupplierAdvance, registerSupplierAdvance } from "../ap/register-supplier-advance.service";
import { registerApExpense } from "../ap/register-ap-expense.service";
import { getPayableAgingReport } from "../aging/aging.service";
import { getProjectCashPositionProjection } from "../project-cash-flow/project-cash-position-projection.service";
import { prepareDocumentIntake, saveDocumentIntakeReview, finalizeDocumentIntake } from "../ap/document-intake.service";
import { createProjectOrderInvoice, updateProjectInvoiceOrderShares } from "../ap/project-order-invoice.service";
import { cancelPayment, createPayment } from "../ap/payment.service";
import { cancelSupplierCreditNote, createSupplierCreditNoteFromInvoice, createSupplierDebitNoteFromInvoice, issueSupplierCreditNote, issueSupplierDebitNote, saveConsolidatedSupplierCredit, saveConsolidatedSupplierPriceDebit } from "../ap/credit-debit-note.service";
import { createSupplierInvoiceDraftFromPurchaseOrder, getPurchaseOrderInvoiceDraftPreview, getPurchaseOrderBillingSummary, listSupplierInvoicesByPurchaseOrder } from "../ap/supplier-invoice-from-po.service";
import { cancelSupplierInvoice, createSupplierInvoice, getSupplierInvoiceById, issueSupplierInvoice, updateSupplierInvoice } from "../ap/supplier-invoice.service";
import { createTreasuryAccount } from "../treasury/treasury-account.service";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { clearProjectAccessModeCache } from "../security/access";
import { ServiceError, type ServiceContext } from "../types";
import { getStockBalance } from "../inventory/stock-balance.service";
import { updateProduct, getProductById } from "../inventory/product.service";
import { budgetBaselineForPurchaseLine } from "./procurement-budget-baseline";
import { createProcurementQuote, updateProcurementQuote } from "./procurement-quote.service";
import { createPurchaseRequest, submitPurchaseRequest } from "./purchase-request.service";
import { createPurchaseOrderFromQuoteLines } from "./purchase-request-to-po.service";
import { createPurchaseOrdersFromAwards } from "./purchase-request-to-po.service";
import { calcLine } from "./purchase-order-calc.service";
import { approvePurchaseOrder, confirmPurchaseOrder, returnPurchaseOrder, submitPurchaseOrder } from "./purchase-order-workflow.service";
import { cancelPurchaseOrder, createPurchaseOrder, getPurchaseOrderById, listLinkablePurchaseOrders, listProcurementWbsOptions, listPurchaseOrdersByProject, updatePurchaseOrder } from "./purchase-order.service";
import { cancelPurchaseReceipt, confirmPurchaseReceipt, countActiveDraftReceiptsForPo, createPurchaseReceipt, findActiveDraftReceiptId, getPoLinesForReceiptForm, getPurchaseReceiptById, listReceiptsByProject, updatePurchaseReceipt } from "./purchase-receipt.service";

const isConflict = (error: unknown) => error instanceof ServiceError && error.code === "CONFLICT";
const denied = (error: unknown) => error instanceof ServiceError && ["NOT_FOUND", "FORBIDDEN"].includes(error.code);
const live = process.env.BLOQER_AUDIT_LIVE === "1";

describe("AG-06 OC and receipts: isolated SQL scope, currency and physical integrity", { skip: !live, concurrency: false }, () => {
  const tenantId = randomUUID(), foreignTenantId = randomUUID(), companyId = randomUUID(), otherCompanyId = randomUUID(), foreignCompanyId = randomUUID();
  const actorId = randomUUID(), secondActorId = randomUUID(), pmId = randomUUID(), contactId = randomUUID();
  const productId = randomUUID(), otherProductId = randomUUID(), foreignProductId = randomUUID(), warehouseId = randomUUID(), foreignWarehouseId = randomUUID();
  const ctx: ServiceContext = { tenantId, companyId, actorUserId: actorId, roles: ["OWNER"] };
  const global: ServiceContext = { ...ctx, companyId: null, actorUserId: secondActorId };
  const other: ServiceContext = { ...ctx, companyId: otherCompanyId };
  const foreign: ServiceContext = { ...ctx, tenantId: foreignTenantId, companyId: foreignCompanyId };
  const pm: ServiceContext = { ...ctx, actorUserId: pmId, roles: ["PROJECT_MANAGER"] };
  const day = new Date("2026-11-04T00:00:00.000Z"), date = "2026-11-04";
  let verified = false;

  before(async () => {
    await assertAuditDatabaseIdentity(prisma); verified = true; clearProjectAccessModeCache();
    await prisma.$transaction(async (tx) => {
      await tx.tenant.createMany({ data: [tenantId, foreignTenantId].map((id) => ({ id, slug: `audit-orders-${id}`, name: "Synthetic AG06 orders", projectAccessMode: "MEMBERSHIP_SCOPED" as const })) });
      await tx.company.createMany({ data: [{ id: companyId, tenantId, name: "Synthetic company A" }, { id: otherCompanyId, tenantId, name: "Synthetic company B" }, { id: foreignCompanyId, tenantId: foreignTenantId, name: "Synthetic foreign company" }] });
      await tx.user.createMany({ data: [actorId, secondActorId, pmId].map((id) => ({ id, email: `audit-orders-${id}@example.test`, name: "Synthetic audit actor", status: "ACTIVE" as const })) });
      await tx.userMembership.createMany({ data: [
        { tenantId, companyId, userId: actorId, roles: ["OWNER"] }, { tenantId, companyId: null, userId: secondActorId, roles: ["OWNER"] },
        { tenantId, companyId, userId: pmId, roles: ["PROJECT_MANAGER"] }, { tenantId: foreignTenantId, companyId: foreignCompanyId, userId: actorId, roles: ["OWNER"] },
      ] });
      await tx.contact.create({ data: { id: contactId, tenantId, legalName: "Synthetic AG06 counterparty", roles: { create: [{ tenantId, role: "CLIENT" }, { tenantId, role: "SUPPLIER" }] } } });
      await tx.companyProcurementSettings.createMany({ data: [companyId, otherCompanyId].map((id) => ({ companyId: id, minQuotesRequired: 1, allowSelfApproval: true, poApprovalThresholdArs: "100000000", purchaseRequestRequiredAboveArs: "100000000", apPaymentNotificationChannel: "IN_APP" as const })) });
      await tx.product.createMany({ data: [{ id: productId, tenantId, companyId: null, sku: `AG06-${productId}`, name: "Synthetic shared material", unit: "un" }, { id: otherProductId, tenantId, companyId: otherCompanyId, sku: `AG06-${otherProductId}`, name: "Synthetic other company material", unit: "un" }, { id: foreignProductId, tenantId: foreignTenantId, companyId: foreignCompanyId, sku: `AG06-${foreignProductId}`, name: "Synthetic foreign material", unit: "un" }] });
      await tx.warehouse.createMany({ data: [{ id: warehouseId, tenantId, companyId, name: "Synthetic AG06 warehouse" }, { id: foreignWarehouseId, tenantId: foreignTenantId, companyId: foreignCompanyId, name: "Synthetic foreign warehouse" }] });
    }, { maxWait: 10_000, timeout: 90_000 });
  });

  after(async () => {
    clearProjectAccessModeCache();
    if (!verified) return;
    try {
      const tenants = { in: [tenantId, foreignTenantId] };
      await prisma.$transaction(async (tx) => {
        await tx.accountMovement.deleteMany({ where: { tenantId: tenants } });
        await tx.payment.deleteMany({ where: { tenantId: tenants } });
        await tx.supplierAdvanceApplication.deleteMany({ where: { tenantId: tenants } });
        await tx.supplierAdvance.deleteMany({ where: { tenantId: tenants } });
        await tx.treasuryAccount.deleteMany({ where: { tenantId: tenants } });
        await tx.stockMovement.deleteMany({ where: { tenantId: tenants } });
        await tx.documentIntakeItem.deleteMany({ where: { tenantId: tenants } });
        await tx.supplierInvoiceLine.deleteMany({ where: { invoice: { tenantId: tenants } } });
        await tx.payableCreditApplication.deleteMany({ where: { tenantId: tenants } });
        await tx.payable.deleteMany({ where: { tenantId: tenants } });
        await tx.supplierInvoiceOrderAllocation.deleteMany({ where: { tenantId: tenants } });
        await tx.supplierInvoice.deleteMany({ where: { tenantId: tenants } });
        await tx.purchaseReceiptLine.deleteMany({ where: { purchaseReceipt: { tenantId: tenants } } });
        await tx.purchaseReceipt.deleteMany({ where: { tenantId: tenants } });
        await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrder: { tenantId: tenants } } });
        await tx.purchaseOrder.deleteMany({ where: { tenantId: tenants } });
        await tx.procurementQuoteLine.deleteMany({ where: { procurementQuote: { tenantId: tenants } } });
        await tx.procurementQuote.deleteMany({ where: { tenantId: tenants } });
        await tx.purchaseRequestLine.deleteMany({ where: { purchaseRequest: { tenantId: tenants } } });
        await tx.purchaseRequest.deleteMany({ where: { tenantId: tenants } });
        await tx.emailDeliveryLog.deleteMany({ where: { tenantId: tenants } });
        await tx.notification.deleteMany({ where: { tenantId: tenants } });
        await tx.auditLog.deleteMany({ where: { tenantId: tenants } });
        await tx.costAnalysisLine.deleteMany({ where: { budget: { tenantId: tenants } } });
        await tx.costItem.deleteMany({ where: { budget: { tenantId: tenants } } });
        await tx.wbsNode.deleteMany({ where: { budget: { tenantId: tenants } } });
        await tx.budget.deleteMany({ where: { tenantId: tenants } });
        await tx.projectMembership.deleteMany({ where: { tenantId: tenants } });
        await tx.project.deleteMany({ where: { tenantId: tenants } });
        await tx.warehouse.deleteMany({ where: { tenantId: tenants } });
        await tx.product.deleteMany({ where: { tenantId: tenants } });
        await tx.contactRole.deleteMany({ where: { tenantId: tenants } });
        await tx.contact.deleteMany({ where: { tenantId: tenants } });
        await tx.companyProcurementSettings.deleteMany({ where: { companyId: { in: [companyId, otherCompanyId, foreignCompanyId] } } });
        await tx.tenantModuleSetting.deleteMany({ where: { tenantId: tenants } });
        await tx.userMembership.deleteMany({ where: { tenantId: tenants } });
        await tx.company.deleteMany({ where: { tenantId: tenants } });
        await tx.tenant.deleteMany({ where: { id: tenants } });
        await tx.user.deleteMany({ where: { id: { in: [actorId, secondActorId, pmId] } } });
      }, { maxWait: 10_000, timeout: 90_000 });
    } finally { await prisma.$disconnect(); }
  });

  type Scope = { projectId: string; budgetId: string; wbsId: string; materialId: string; laborId: string; companyId: string; currency: string };
  async function scope(options: { projectId?: string; companyId?: string; currency?: string; unit?: string } = {}): Promise<Scope> {
    const projectId = options.projectId ?? randomUUID(), budgetId = randomUUID(), wbsId = randomUUID(), itemId = randomUUID(), materialId = randomUUID(), laborId = randomUUID(), company = options.companyId ?? companyId, currency = options.currency ?? "ARS";
    await prisma.$transaction(async (tx) => {
      if (!options.projectId) await tx.project.create({ data: { id: projectId, tenantId, companyId: null, clientContactId: contactId, name: "Synthetic AG06 shared project", code: randomUUID(), country: "AR", status: "ACTIVE" } });
      const principal = await tx.budget.findFirst({ where: { tenantId, projectId, parentBudgetId: null }, select: { id: true } });
      const latest = await tx.budget.aggregate({ where: { projectId }, _max: { versionNumber: true } });
      await tx.budget.create({ data: { id: budgetId, tenantId, companyId: company, projectId, parentBudgetId: principal?.id ?? null, name: "Synthetic AG06 budget", versionNumber: (latest._max.versionNumber ?? 0) + 1, currency, status: "APPROVED" } });
      await tx.wbsNode.create({ data: { id: wbsId, budgetId, code: "1", name: "Synthetic AG06 item", type: "ITEM" } });
      await tx.costItem.create({ data: { id: itemId, budgetId, wbsNodeId: wbsId, unit: options.unit ?? "m2", quantity: 10, unitCostDirect: 30, totalCostDirect: 300, unitSalePrice: 40, totalSalePrice: 400 } });
      await tx.costAnalysisLine.createMany({ data: [{ id: materialId, budgetId, costItemId: itemId, category: "MATERIAL", description: "Synthetic material", productId, unit: "un", coefficient: 1, unitCost: 10, totalCost: 10 }, { id: laborId, budgetId, costItemId: itemId, category: "LABOR", description: "Synthetic labor", unit: "h", coefficient: 2, unitCost: 10, totalCost: 20 }] });
    }, { timeout: 60_000 });
    return { projectId, budgetId, wbsId, materialId, laborId, companyId: company, currency };
  }
  async function order(s: Scope, options: { status?: PurchaseOrderStatus; quantity?: string; product?: boolean; productId?: string; currency?: string } = {}) {
    const qty = new Prisma.Decimal(options.quantity ?? "10"), currency = options.currency ?? s.currency;
    const calculated = calcLine(qty, new Prisma.Decimal(10), new Prisma.Decimal(0));
    const money = { lineSubtotal: calculated.lineSubtotal, lineTax: calculated.lineTax, lineTotal: calculated.lineTotal };
    const max = await prisma.purchaseOrder.aggregate({ where: { tenantId, companyId: s.companyId }, _max: { number: true } });
    return prisma.purchaseOrder.create({ data: { tenantId, companyId: s.companyId, projectId: s.projectId, supplierContactId: contactId, number: (max._max.number ?? 0) + 1, issueDate: day, status: options.status ?? "CONFIRMED", currency, fxRate: currency === "ARS" ? 1 : 100, subtotal: money.lineSubtotal, totalAmount: money.lineTotal, totalAmountArs: money.lineTotal.mul(currency === "ARS" ? 1 : 100), originRequestedByUserId: actorId, createdBy: actorId, lines: { create: { wbsNodeId: s.wbsId, costAnalysisLineId: s.materialId, productId: options.productId ?? (options.product ? productId : null), costType: "MATERIAL", description: "Synthetic order material", unit: "un", quantity: qty, unitPrice: 10, taxRate: 0, discountPct: 0, ...money } } }, include: { lines: true } });
  }
  type Order = Awaited<ReturnType<typeof order>>;
  const directInput = (s: Scope, options: { currency?: string; fxRate?: string; apu?: string; product?: string; unit?: string; justification?: string } = {}) => ({ projectId: s.projectId, supplierContactId: contactId, issueDate: date, currency: options.currency ?? s.currency, fxRate: options.fxRate, iibbPerceptionRate: "0", lines: [{ wbsNodeId: s.wbsId, costAnalysisLineId: options.apu ?? s.materialId, productId: options.product, description: "Synthetic direct material", unit: options.unit ?? "un", quantity: "1", unitPrice: "10", taxRate: "0", discountPct: "0", sortOrder: 0, varianceJustification: options.justification }] });
  async function draft(po: Order, quantities: string[], warehouse: string | null = null) {
    return createPurchaseReceipt({ purchaseOrderId: po.id, warehouseId: warehouse, receiptDate: date, idempotencyKey: randomUUID(), lines: quantities.map((quantityReceived) => ({ purchaseOrderLineId: po.lines[0]!.id, quantityReceived })) }, ctx);
  }

  async function request(s: Scope, context: ServiceContext = ctx) {
    return createPurchaseRequest({ projectId: s.projectId, neededByDate: date, lines: [{ wbsNodeId: s.wbsId, costAnalysisLineId: s.materialId, description: "Synthetic direct material", unit: "un", quantity: "1", lineType: "MATERIAL", sortOrder: 0 }] }, context);
  }

  /** Interleave at the real service transaction boundary, without timing sleeps. */
  async function interleaveAfterPreview<T>(action: () => Promise<T>, interleaving: () => Promise<unknown>): Promise<T> {
    const original = prisma.$transaction, transact = original.bind(prisma);
    let release!: () => void, reached!: () => void, intercepted = false;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const atTransaction = new Promise<void>((resolve) => { reached = resolve; });
    prisma.$transaction = (async (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options: object) => {
      if (!intercepted) { intercepted = true; reached(); await gate; }
      return transact(work, options);
    }) as typeof prisma.$transaction;
    const pending = Promise.resolve().then(action);
    try {
      await Promise.race([atTransaction, pending.then(() => { throw new Error("Expected a service transaction boundary"); })]);
      await interleaving(); release();
      return await pending;
    } finally { release(); prisma.$transaction = original; await pending.catch(() => undefined); }
  }

  it("isolates company documents on a shared project across get, list, links and receipt helpers", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId });
    const own = await order(a), hidden = await order(b), receipt = await draft(own, ["2"]);
    await assert.rejects(() => getPurchaseOrderById(hidden.id, ctx), denied);
    await assert.rejects(() => getPurchaseOrderById(own.id, other), denied);
    await assert.rejects(() => getPurchaseOrderById(own.id, foreign), denied);
    assert.deepEqual((await listPurchaseOrdersByProject(a.projectId, ctx)).map((row) => row.id), [own.id]);
    assert.deepEqual((await listLinkablePurchaseOrders(a.projectId, ctx)).map((row) => row.id), [own.id]);
    assert.ok((await listProcurementWbsOptions(a.projectId, ctx)).every((node) => node.id !== b.wbsId));
    assert.deepEqual((await listReceiptsByProject(a.projectId, other)).map((row) => row.id), []);
    await assert.rejects(() => getPurchaseReceiptById(receipt.id, other), denied);
    await assert.rejects(() => findActiveDraftReceiptId(own.id, other), denied);
    await assert.rejects(() => countActiveDraftReceiptsForPo(own.id, other), denied);
    await assert.rejects(() => getPoLinesForReceiptForm(own.id, [], other), denied);
    assert.equal((await listPurchaseOrdersByProject(a.projectId, global)).length, 2);
  });

  it("rejects foreign company WBS and product references before creating a direct OC", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId });
    await assert.rejects(() => createPurchaseOrder(directInput(b), ctx), denied);
    await assert.rejects(() => createPurchaseOrder(directInput(a, { product: otherProductId }), ctx), isConflict);
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: a.projectId } }), 0);
  });

  it("rejects a legacy cross-company joined WBS before returning labels or using its cost", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId }), po = await order(a);
    await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { wbsNodeId: b.wbsId, costAnalysisLineId: b.materialId } });
    await assert.rejects(() => getPurchaseOrderById(po.id, ctx), isConflict);
    await assert.rejects(() => submitPurchaseOrder(po.id, ctx), isConflict);
  });

  it("rejects request-line injection into direct OC create and edit without reserving an award", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId }), c = await scope();
    const ownRequest = await request(a), otherCompanyRequest = await request(b, other), otherProjectRequest = await request(c);
    const po = await createPurchaseOrder(directInput(a), ctx), original = await prisma.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id } });
    for (const pr of [ownRequest, otherCompanyRequest, otherProjectRequest]) {
      const injected = { ...directInput(a).lines[0]!, purchaseRequestLineId: pr.lines[0]!.id };
      await assert.rejects(() => createPurchaseOrder({ ...directInput(a), lines: [injected] }, ctx), isConflict);
      await assert.rejects(() => updatePurchaseOrder(po.id, { lines: [{ ...injected, id: po.lines[0]!.id }] }, ctx), isConflict);
      assert.equal(await prisma.purchaseOrderLine.count({ where: { purchaseRequestLineId: pr.lines[0]!.id, isActiveAward: true } }), 0);
    }
    assert.deepEqual(await prisma.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id } }), original);
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: a.projectId } }), 1);
  });

  it("rejects a legacy direct OC carrying a foreign SC-line parent before reads or mutation", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId }), pr = await request(b, other), po = await order(a, { status: "DRAFT" });
    await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { purchaseRequestLineId: pr.lines[0]!.id } });
    await assert.rejects(() => getPurchaseOrderById(po.id, ctx), isConflict);
    await assert.rejects(() => updatePurchaseOrder(po.id, { notes: "Must not persist" }, ctx), isConflict);
    await assert.rejects(() => submitPurchaseOrder(po.id, ctx), isConflict);
    assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).notes, null);
  });

  it("keeps legitimate awarded SC and quote parent links when editing and committing the OC", async () => {
    const s = await scope(), pr = await request(s); await submitPurchaseRequest(pr.id, ctx);
    const quote = await createProcurementQuote({ purchaseRequestId: pr.id, supplierContactId: contactId, currency: "ARS", iibbPerceptionRate: "0", validUntil: "2050-01-01", lines: [{ purchaseRequestLineId: pr.lines[0]!.id, unitPrice: "10", taxRate: "0", discountPct: "0", sortOrder: 0, offerKind: "QUOTED" }] }, ctx);
    const awarded = await createPurchaseOrderFromQuoteLines(quote.id, [pr.lines[0]!.id], ctx), po = await getPurchaseOrderById(awarded.purchaseOrderId, ctx);
    const edited = await updatePurchaseOrder(po.id, { lines: [{ ...directInput(s).lines[0]!, id: po.lines[0]!.id, purchaseRequestLineId: pr.lines[0]!.id }] }, ctx);
    assert.equal(edited.lines[0]!.purchaseRequestLineId, pr.lines[0]!.id);
    assert.equal((await submitPurchaseOrder(po.id, ctx)).status, "APPROVED");
    assert.equal((await confirmPurchaseOrder(po.id, ctx)).status, "CONFIRMED");
    const quoteLine = await prisma.procurementQuoteLine.findFirstOrThrow({ where: { procurementQuoteId: quote.id, purchaseRequestLineId: pr.lines[0]!.id } });
    assert.equal((await prisma.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: po.id } })).procurementQuoteLineId, quoteLine.id);
  });

  it("Q-061 awards an upcoming purchase only after the supplier requotes the expired offer", async (t) => {
    const s = await scope();
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-27T12:00:00-03:00") });
    const pr = await request(s);
    await submitPurchaseRequest(pr.id, ctx);
    const lineId = pr.lines[0]!.id;
    const offerLine = { purchaseRequestLineId: lineId, unitPrice: "10", taxRate: "21", discountPct: "0", sortOrder: 0, offerKind: "QUOTED" as const };
    const quote = await createProcurementQuote({
      purchaseRequestId: pr.id, supplierContactId: contactId, validUntil: "2026-10-30",
      currency: "ARS", iibbPerceptionRate: "0", notes: "Synthetic supplier offer A", lines: [offerLine],
    }, ctx);
    const award = () => createPurchaseOrdersFromAwards(pr.id, [
      { procurementQuoteId: quote.id, purchaseRequestLineIds: [lineId] },
    ], ctx);
    const downstreamCounts = () => {
      const where = { tenantId, companyId };
      return prisma.$transaction([
        prisma.purchaseReceipt.count({ where }), prisma.stockMovement.count({ where }),
        prisma.supplierInvoice.count({ where }), prisma.payable.count({ where }),
        prisma.payment.count({ where }), prisma.accountMovement.count({ where }),
      ]);
    };
    const before = await downstreamCounts();
    const original = await prisma.procurementQuote.findUniqueOrThrow({ where: { id: quote.id }, include: { lines: true } });

    // The next supplier document arrives before the requested delivery, after offer A expired.
    t.mock.timers.setTime(new Date("2026-11-02T22:30:00-03:00").getTime());
    await assert.rejects(award, { code: "CONFLICT", message: /vencida/ });
    assert.equal(await prisma.purchaseOrder.count({ where: { purchaseRequestId: pr.id } }), 0);
    assert.equal((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id } })).status, "SUBMITTED");
    assert.equal((await prisma.purchaseRequestLine.findUniqueOrThrow({ where: { id: lineId } })).awardedPurchaseOrderId, null);
    assert.deepEqual(await prisma.procurementQuote.findUniqueOrThrow({ where: { id: quote.id }, include: { lines: true } }), original);
    assert.deepEqual(await downstreamCounts(), before);

    const revisedTerms = {
      notes: "Synthetic supplier offer B dated 2026-11-02", validUntil: "2026-11-03", leadTimeDays: 2,
      lines: [{ ...offerLine, unitPrice: "12" }],
    };
    await updateProcurementQuote(quote.id, pr.id, revisedTerms, ctx);
    const revised = await prisma.procurementQuote.findUniqueOrThrow({ where: { id: quote.id }, include: { lines: true } });
    assert.equal(revised.notes, revisedTerms.notes);
    assert.equal(revised.validUntil?.toISOString().slice(0, 10), revisedTerms.validUntil);
    assert.equal(revised.leadTimeDays, revisedTerms.leadTimeDays);
    assert.equal(revised.receivedAt?.getTime(), original.receivedAt?.getTime());
    assert.equal(await prisma.procurementQuote.count({ where: { purchaseRequestId: pr.id } }), 1);

    const result = await award();
    assert.equal(result.purchaseOrderIds.length, 1);
    const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: result.purchaseOrderIds[0] }, include: { lines: true } });
    assert.equal(po.status, "DRAFT");
    assert.equal(po.issueDate.toISOString().slice(0, 10), "2026-11-02");
    assert.equal(po.purchaseRequestId, pr.id);
    assert.equal(po.supplierContactId, contactId);
    assert.equal(po.selectedProcurementQuoteId, revised.id);
    assert.equal(po.lines.length, 1);
    assert.equal(po.lines[0]!.purchaseRequestLineId, lineId);
    assert.equal(po.lines[0]!.procurementQuoteLineId, revised.lines[0]!.id);
    assert.equal(po.lines[0]!.unitPrice.toFixed(2), "12.00");
    assert.equal(po.totalAmount.toFixed(2), "14.52");
    await assert.rejects(award, isConflict);
    assert.equal(await prisma.purchaseOrder.count({ where: { purchaseRequestId: pr.id } }), 1);
    assert.deepEqual(await downstreamCounts(), before);
  });

  it("keeps explicit LAB APU baseline, currency, unit and exact physical quantity", async () => {
    const s = await scope();
    const baseline = await budgetBaselineForPurchaseLine(s.wbsId, { costAnalysisLineId: s.laborId, description: "Synthetic labor", unit: "h" });
    assert.equal(baseline.currency, "ARS"); assert.equal(baseline.unit, "h"); assert.equal(baseline.unitCost?.toFixed(4), "10.0000"); assert.equal(baseline.quantity?.toFixed(4), "20.0000");
    const saved = await createPurchaseOrder(directInput(s, { apu: s.laborId, unit: "h" }), ctx);
    assert.equal(saved.lines[0]!.costType, "LABOR"); assert.equal(saved.lines[0]!.budgetUnitCostSnapshot, "10.0000");
  });

  it("infers APU and WBS nature from the locked graph after an interleaved APU edit, preserving explicit nature", async () => {
    const s = await scope(), input = directInput(s);
    const changeCategory = () => prisma.costAnalysisLine.update({ where: { id: s.materialId }, data: { category: "LABOR" } });
    const created = await interleaveAfterPreview(() => createPurchaseOrder(input, ctx), changeCategory);
    assert.equal(created.lines[0]!.costType, "LABOR");
    const reset = () => prisma.costAnalysisLine.update({ where: { id: s.materialId }, data: { category: "MATERIAL" } });
    await reset();
    const edited = await interleaveAfterPreview(() => updatePurchaseOrder(created.id, { lines: [{ ...input.lines[0]!, id: created.lines[0]!.id }] }, ctx), changeCategory);
    assert.equal(edited.lines[0]!.costType, "LABOR");
    await reset();
    const dominant = await interleaveAfterPreview(() => updatePurchaseOrder(created.id, { lines: [{ ...input.lines[0]!, id: edited.lines[0]!.id, costAnalysisLineId: null }] }, ctx), changeCategory);
    assert.equal(dominant.lines[0]!.costType, "LABOR");
    await reset();
    const explicit = await interleaveAfterPreview(() => updatePurchaseOrder(created.id, { lines: [{ ...input.lines[0]!, id: dominant.lines[0]!.id, costType: "EQUIPMENT" }] }, ctx), changeCategory);
    assert.equal(explicit.lines[0]!.costType, "EQUIPMENT");
  });

  it("captures native USD FX and uses ARS thresholds while keeping same-currency variance native", async () => {
    const s = await scope({ currency: "USD" });
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { poApprovalThresholdArs: "1000" } });
    try {
      const saved = await createPurchaseOrder(directInput(s, { fxRate: "100.010000" }), ctx);
      assert.equal(saved.totalAmount, "10.00"); assert.equal(saved.fxRate, "100.010000"); assert.equal(saved.totalAmountArs, "1000.10");
      const submitted = await submitPurchaseOrder(saved.id, ctx); assert.equal(submitted.status, "SUBMITTED");
      await assert.rejects(() => approvePurchaseOrder(saved.id, ctx), (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN");
      const approved = await approvePurchaseOrder(saved.id, { ...global, companyId }); assert.equal(approved.status, "APPROVED");
      assert.equal(approved.lines[0]!.variancePct, "0.0000");
      const confirmed = await confirmPurchaseOrder(saved.id, ctx); assert.equal(confirmed.status, "CONFIRMED");
    } finally { await prisma.companyProcurementSettings.update({ where: { companyId }, data: { poApprovalThresholdArs: "100000000" } }); }
  });

  it("D-125 keeps a cross-currency purchase but requires its existing no-baseline justification", async () => {
    const s = await scope({ currency: "USD" });
    const saved = await createPurchaseOrder(directInput(s, { currency: "ARS" }), ctx);
    assert.equal(saved.lines[0]!.budgetUnitCostSnapshot, null);
    await assert.rejects(() => submitPurchaseOrder(saved.id, ctx), isConflict);
    await updatePurchaseOrder(saved.id, { lines: [{ ...directInput(s).lines[0]!, id: saved.lines[0]!.id, varianceJustification: "Synthetic supplier price; no comparable currency" }] }, ctx);
    const submitted = await submitPurchaseOrder(saved.id, ctx);
    assert.equal(submitted.status, "APPROVED"); assert.equal(submitted.lines[0]!.varianceTier, "NO_BUDGET_BASELINE"); assert.equal(submitted.lines[0]!.variancePct, null);
    assert.equal(submitted.totalAmountArs, "10.00"); assert.equal(submitted.lines[0]!.budgetCurrency, "USD");
  });

  it("D-125 suppresses a mixed-currency commitment saldo without discarding foreign amounts", async () => {
    const s = await scope(); await order(s);
    const before = (await listProcurementWbsOptions(s.projectId, ctx)).find((row) => row.id === s.wbsId)!;
    assert.equal(before.budgetWarning, null); assert.notEqual(before.availableSaldo, null);
    await order(s, { currency: "USD" });
    const after = (await listProcurementWbsOptions(s.projectId, ctx)).find((row) => row.id === s.wbsId)!;
    assert.equal(after.availableSaldo, null); assert.ok(after.budgetWarning?.includes("moneda"));
  });

  it("rejects a legacy commitment from another project instead of including it in an accessible WBS saldo", async () => {
    const a = await scope(), b = await scope(), foreignProjectPo = await order(b);
    await prisma.purchaseOrderLine.update({ where: { id: foreignProjectPo.lines[0]!.id }, data: { wbsNodeId: a.wbsId, costAnalysisLineId: a.materialId } });
    await assert.rejects(() => listProcurementWbsOptions(a.projectId, ctx), isConflict);
    await assert.rejects(() => getPurchaseOrderById(foreignProjectPo.id, ctx), isConflict);
  });

  it("rechecks the existing justification gate when the budget baseline changes before approval", async () => {
    const s = await scope(), saved = await createPurchaseOrder(directInput(s), ctx);
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { allowSelfApproval: false } });
    try {
      assert.equal((await submitPurchaseOrder(saved.id, ctx)).status, "SUBMITTED");
      await prisma.budget.update({ where: { id: s.budgetId }, data: { currency: "USD" } });
      await assert.rejects(() => approvePurchaseOrder(saved.id, global), isConflict);
      const unchanged = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: saved.id }, include: { lines: true } });
      assert.equal(unchanged.status, "SUBMITTED");
      assert.equal(unchanged.lines[0]!.varianceTier, "NONE");
    } finally { await prisma.companyProcurementSettings.update({ where: { companyId }, data: { allowSelfApproval: true } }); }
  });

  it("serializes direct OC numbering across two projects in the same company", async () => {
    const a = await scope(), b = await scope();
    const saved = await Promise.all([createPurchaseOrder(directInput(a), ctx), createPurchaseOrder(directInput(b), ctx)]);
    assert.equal(new Set(saved.map((row) => row.number)).size, 2);
  });

  it("blocks product receipt confirmation without a warehouse and keeps all physical effects absent", async () => {
    const s = await scope(), po = await order(s, { product: true }), receipt = await draft(po, ["2"]);
    await assert.rejects(() => confirmPurchaseReceipt(receipt.id, ctx), (error: unknown) => error instanceof ServiceError && error.code === "VALIDATION");
    assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, "DRAFT");
    assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } })).receivedQuantity.toFixed(4), "0.0000");
    assert.equal(await prisma.stockMovement.count({ where: { purchaseReceiptId: receipt.id } }), 0);
  });

  it("rechecks warehouse eligibility when a product receipt is confirmed", async () => {
    const s = await scope(), po = await order(s, { product: true }), receipt = await draft(po, ["2"], warehouseId);
    await prisma.warehouse.update({ where: { id: warehouseId }, data: { status: "INACTIVE" } });
    try { await assert.rejects(() => confirmPurchaseReceipt(receipt.id, ctx), (error: unknown) => error instanceof ServiceError && error.code === "NOT_FOUND"); }
    finally { await prisma.warehouse.update({ where: { id: warehouseId }, data: { status: "ACTIVE" } }); }
    assert.equal(await prisma.stockMovement.count({ where: { purchaseReceiptId: receipt.id } }), 0);
  });

  it("checks the sum of repeated receipt entries against ordered quantity", async () => {
    const s = await scope(), po = await order(s);
    await assert.rejects(() => draft(po, ["6", "6"]), isConflict);
    assert.equal(await prisma.purchaseReceipt.count({ where: { purchaseOrderId: po.id } }), 0);
  });

  it("returns the same receipt for concurrent identical creates with a single idempotency key", async () => {
    const s = await scope(), po = await order(s), input = { purchaseOrderId: po.id, receiptDate: date, idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "10", notes: "Synthetic delivery" }] };
    const receipts = await Promise.all([createPurchaseReceipt(input, ctx), createPurchaseReceipt(input, ctx)]);
    assert.equal(receipts[0]!.id, receipts[1]!.id);
    assert.equal(await prisma.purchaseReceipt.count({ where: { purchaseOrderId: po.id } }), 1);
    await assert.rejects(() => createPurchaseReceipt({ ...input, lines: [{ ...input.lines[0]!, notes: "Changed delivery" }] }, ctx), isConflict);
  });

  it("replays an existing receipt after full confirmation without creating or applying quantities twice", async () => {
    const s = await scope(), po = await order(s), input = { purchaseOrderId: po.id, receiptDate: date, idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "10" }] };
    const receipt = await createPurchaseReceipt(input, ctx); await confirmPurchaseReceipt(receipt.id, ctx);
    const replay = await createPurchaseReceipt(input, ctx);
    assert.equal(replay.id, receipt.id); assert.equal(replay.status, "CONFIRMED");
    assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } })).receivedQuantity.toFixed(4), "10.0000");
    assert.equal(await prisma.purchaseReceipt.count({ where: { purchaseOrderId: po.id } }), 1);
  });

  it("AG-14 keeps receipt mutations successful when ancillary reads fail after commit", async (t) => {
    const s = await scope();
    const po = await order(s);
    const receipt = await draft(po, ["2"]);
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { autoDraftApInvoiceOnReceipt: true } });
    const warnings: unknown[][] = [];
    const failure = new Error("private synthetic failure in ancillary read");
    t.mock.method(console, "warn", (...args: unknown[]) => { warnings.push(args); });
    const users = prisma.user.findMany;
    const invoices = prisma.supplierInvoice.findMany;
    try {
      prisma.user.findMany = () => { throw failure; };
      prisma.supplierInvoice.findMany = () => { throw failure; };
      const confirmed = await confirmPurchaseReceipt(receipt.id, ctx);
      assert.equal(confirmed.status, "CONFIRMED");
      assert.equal(confirmed.receivedByName, null);
      assert.match(confirmed.autoDraftApWarning ?? "", /Facturación de la OC/);
      assert.doesNotMatch(confirmed.autoDraftApWarning ?? "", /private synthetic/);
      const cancelled = await cancelPurchaseReceipt(receipt.id, ctx);
      assert.equal(cancelled.status, "CANCELLED");
      assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } })).receivedQuantity.toString(), "0");
      assert.doesNotMatch(JSON.stringify(warnings), /private synthetic/);
    } finally {
      prisma.user.findMany = users;
      prisma.supplierInvoice.findMany = invoices;
      await prisma.companyProcurementSettings.update({ where: { companyId }, data: { autoDraftApInvoiceOnReceipt: false } });
    }
  });

  it("D-127 serializes new receipt numbers across projects in the same company", async () => {
    const a = await scope(), b = await scope(), first = await order(a), second = await order(b);
    const before = await prisma.purchaseReceipt.aggregate({ where: { tenantId, companyId }, _max: { number: true } });
    const receipts = await Promise.all([draft(first, ["1"]), draft(second, ["1"])]);
    assert.deepEqual(receipts.map((receipt) => receipt.number).sort((left, right) => left! - right!), [(before._max.number ?? 0) + 1, (before._max.number ?? 0) + 2]);
    for (const receipt of receipts) assert.equal(receipt.code, `RC-${String(receipt.number).padStart(3, "0")}`);
  });

  it("D-127 has an independent sequence for each company on a shared project", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId }), po = await order(b);
    const receipt = await createPurchaseReceipt({ purchaseOrderId: po.id, receiptDate: date, idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "1" }] }, global);
    assert.equal(receipt.companyId, otherCompanyId); assert.equal(receipt.number, 1); assert.equal(receipt.code, "RC-001");
    await assert.rejects(() => getPurchaseReceiptById(receipt.id, ctx), denied);
  });

  it("D-127 preserves replay numbers and does not reuse cancelled receipt numbers", async () => {
    const s = await scope(), po = await order(s), cancelled = await draft(po, ["1"]); await cancelPurchaseReceipt(cancelled.id, ctx);
    const input = { purchaseOrderId: po.id, receiptDate: date, idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "1" }] };
    const created = await createPurchaseReceipt(input, ctx), replay = await createPurchaseReceipt(input, ctx);
    assert.equal(created.number, cancelled.number! + 1); assert.equal(replay.number, created.number); assert.equal(replay.id, created.id);
    assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: cancelled.id } })).number, cancelled.number);
  });

  it("D-127 keeps historical UUID identification without numbering on read, edit or confirmation", async () => {
    const s = await scope(), po = await order(s);
    const historical = await prisma.purchaseReceipt.create({ data: { tenantId, companyId, projectId: s.projectId, purchaseOrderId: po.id, supplierContactId: contactId, receiptDate: day, lines: { create: { purchaseOrderLineId: po.lines[0]!.id, quantityReceived: 1 } } } });
    const view = await getPurchaseReceiptById(historical.id, ctx);
    assert.equal(view.number, null); assert.equal(view.code, `Recepción histórica ${historical.id}`);
    const edited = await updatePurchaseReceipt(historical.id, { receiptDate: date, notes: "Synthetic historical note", lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "2" }] }, ctx);
    assert.equal(edited.number, null); assert.equal((await confirmPurchaseReceipt(historical.id, ctx)).number, null);
  });

  it("honors configured over-receipt tolerance on the aggregate, without duplicate confirm effects", async () => {
    const s = await scope(), po = await order(s);
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { overReceiptTolerancePct: "5" } });
    try {
      const receipt = await draft(po, ["5", "5.5"]); const results = await Promise.allSettled([confirmPurchaseReceipt(receipt.id, ctx), confirmPurchaseReceipt(receipt.id, ctx)]);
      assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
      assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } })).receivedQuantity.toFixed(4), "10.5000");
    } finally { await prisma.companyProcurementSettings.update({ where: { companyId }, data: { overReceiptTolerancePct: "0" } }); }
  });

  it("rejects reversal of two four-unit stock entries when only five remain and rolls back everything", async () => {
    const s = await scope(), po = await order(s, { product: true }), receipt = await draft(po, ["4", "4"], warehouseId); await confirmPurchaseReceipt(receipt.id, ctx);
    await prisma.stockMovement.create({ data: { tenantId, companyId, projectId: s.projectId, wbsNodeId: s.wbsId, warehouseId, productId, quantity: 3, type: "OUT", sourceType: "CONSUMPTION", movementDate: day, status: "CONFIRMED" } });
    // Each test uses a project but the physical balance is warehouse/product-wide.
    const balance = await getStockBalance({ tenantId, warehouseId, productId });
    assert.equal(balance.toFixed(4), "5.0000");
    await assert.rejects(() => cancelPurchaseReceipt(receipt.id, ctx), isConflict);
    assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, "CONFIRMED");
    assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } })).receivedQuantity.toFixed(4), "8.0000");
    assert.equal(await prisma.stockMovement.count({ where: { purchaseReceiptId: receipt.id, status: "CONFIRMED", type: "IN" } }), 2);
  });

  it("reverses grouped receipt stock when the complete balance is still available", async () => {
    // A separate product avoids relying on stock left by the consumed-receipt scenario.
    const scopedProduct = await prisma.product.create({ data: { tenantId, companyId, sku: randomUUID(), name: "Synthetic independent reversal material", unit: "un" } });
    const s = await scope(), po = await order(s, { product: true }); await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { productId: scopedProduct.id } });
    const receipt = await draft(po, ["4", "4"], warehouseId); await confirmPurchaseReceipt(receipt.id, ctx); await cancelPurchaseReceipt(receipt.id, ctx);
    assert.equal((await getStockBalance({ tenantId, warehouseId, productId: scopedProduct.id })).toFixed(4), "0.0000");
    assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } })).receivedQuantity.toFixed(4), "0.0000");
    assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, "CANCELLED");
  });

  it("refuses receipt lines belonging to a different OC before exposing or confirming them", async () => {
    const a = await scope(), b = await scope(), po = await order(a), foreignPo = await order(b), receipt = await draft(po, ["2"]);
    await prisma.purchaseReceiptLine.update({ where: { id: receipt.lines[0]!.id }, data: { purchaseOrderLineId: foreignPo.lines[0]!.id } });
    await assert.rejects(() => getPurchaseReceiptById(receipt.id, ctx), isConflict);
    await assert.rejects(() => confirmPurchaseReceipt(receipt.id, ctx), isConflict);
    assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: foreignPo.lines[0]!.id } })).receivedQuantity.toFixed(4), "0.0000");
  });

  it("serializes draft receipt creation with OC cancellation and leaves no active orphan", async () => {
    const s = await scope(), po = await order(s);
    const results = await Promise.allSettled([draft(po, ["2"]), cancelPurchaseOrder(po.id, ctx)]);
    assert.ok(results.some((result) => result.status === "fulfilled"));
    assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status, "CANCELLED");
    assert.equal(await prisma.purchaseReceipt.count({ where: { purchaseOrderId: po.id, status: { not: "CANCELLED" } } }), 0);
  });

  it("serializes receipt edits with confirmation and uses the actual persisted quantities", async () => {
    const s = await scope(), po = await order(s), receipt = await draft(po, ["2"]);
    await Promise.allSettled([updatePurchaseReceipt(receipt.id, { receiptDate: date, lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "3" }] }, ctx), confirmPurchaseReceipt(receipt.id, ctx)]);
    let current = await getPurchaseReceiptById(receipt.id, ctx);
    if (current.status === "DRAFT") current = await confirmPurchaseReceipt(receipt.id, ctx);
    assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } })).receivedQuantity.toFixed(4), current.lines[0]!.quantityReceived);
  });

  it("requires project access and active status for cancellation and return", async () => {
    const s = await scope(), submitted = await order(s, { status: "SUBMITTED" });
    await assert.rejects(() => cancelPurchaseOrder(submitted.id, pm), denied);
    await assert.rejects(() => returnPurchaseOrder(submitted.id, "Synthetic correction", pm), denied);
    await prisma.project.update({ where: { id: s.projectId }, data: { status: "ON_HOLD" } });
    await assert.rejects(() => cancelPurchaseOrder(submitted.id, ctx), isConflict);
    await assert.rejects(() => returnPurchaseOrder(submitted.id, "Synthetic correction", ctx), isConflict);
  });

  it("rejects a valid APU ID whose declared budget contradicts its own CostItem and WBS", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId });
    await prisma.costAnalysisLine.update({ where: { id: a.materialId }, data: { budgetId: b.budgetId } });
    await assert.rejects(() => createPurchaseOrder(directInput(a), ctx), isConflict);
    await assert.rejects(() => budgetBaselineForPurchaseLine(a.wbsId, { costAnalysisLineId: a.materialId, description: "Synthetic material", unit: "un" }), isConflict);
  });

  it("does not reverse foreign-tenant stock rows linked to an own receipt", async () => {
    const s = await scope(), po = await order(s, { product: true }), receipt = await draft(po, ["2"], warehouseId); await confirmPurchaseReceipt(receipt.id, ctx);
    const movement = await prisma.stockMovement.create({ data: { tenantId: foreignTenantId, companyId: foreignCompanyId, warehouseId: foreignWarehouseId, productId: foreignProductId, purchaseReceiptId: receipt.id, type: "IN", sourceType: "PURCHASE_RECEIPT", quantity: 2, movementDate: day, status: "CONFIRMED" } });
    await assert.rejects(() => cancelPurchaseReceipt(receipt.id, ctx), isConflict);
    assert.equal((await prisma.stockMovement.findUniqueOrThrow({ where: { id: movement.id } })).status, "CONFIRMED");
    assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, "CONFIRMED");
  });

  it("leaves consumption traces intact when cancelling only the originating receipt IN movements", async () => {
    const isolated = await prisma.product.create({ data: { tenantId, companyId, sku: randomUUID(), name: "Synthetic traced stock", unit: "un" } });
    const s = await scope(), po = await order(s, { product: true }); await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { productId: isolated.id } });
    const receipt = await draft(po, ["4", "4"], warehouseId); await confirmPurchaseReceipt(receipt.id, ctx);
    await prisma.stockMovement.create({ data: { tenantId, companyId, warehouseId, productId: isolated.id, type: "IN", sourceType: "OPENING_BALANCE", quantity: 5, movementDate: day, status: "CONFIRMED" } });
    const trace = await prisma.stockMovement.create({ data: { tenantId, companyId, warehouseId, productId: isolated.id, projectId: s.projectId, wbsNodeId: s.wbsId, purchaseReceiptId: receipt.id, type: "OUT", sourceType: "CONSUMPTION", quantity: 1, movementDate: day, status: "CONFIRMED" } });
    await cancelPurchaseReceipt(receipt.id, ctx);
    assert.equal((await prisma.stockMovement.findUniqueOrThrow({ where: { id: trace.id } })).status, "CONFIRMED");
    assert.equal((await getStockBalance({ tenantId, warehouseId, productId: isolated.id })).toFixed(4), "4.0000");
  });

  it("preserves exact historical PO line amounts on unchanged net-price edits", async () => {
    const s = await scope(), po = await order(s, { status: "DRAFT" });
    await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { quantity: 333, unitPrice: "8.2645", taxRate: 21, lineSubtotal: "2752.07", lineTax: "577.93", lineTotal: "3330" } });
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { subtotal: "2752.07", taxAmount: "577.93", totalAmount: "3330", totalAmountArs: "3330" } });
    const saved = await updatePurchaseOrder(po.id, { lines: [{ ...directInput(s).lines[0]!, id: po.lines[0]!.id, description: "Synthetic description-only edit", quantity: "333", unitPrice: "8.2645", taxRate: "21" }] }, ctx);
    assert.equal(saved.totalAmount, "3330.00"); assert.equal(saved.totalAmountArs, "3330.00"); assert.equal(saved.lines[0]!.lineTax, "577.93");
  });

  it("blocks OC cancellation protected by an active fiscal line even without its legacy header link", async () => {
    const s = await scope(), po = await order(s);
    await prisma.supplierInvoice.create({ data: { tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, number: 1, issueDate: day, dueDate: day, currency: "ARS", subtotal: 10, totalAmount: 10, amountArs: 10, status: "DRAFT", lines: { create: { purchaseOrderLineId: po.lines[0]!.id, wbsNodeId: s.wbsId, costAnalysisLineId: s.materialId, description: "Synthetic legacy fiscal reference", quantity: 1, unitPrice: 10, lineSubtotal: 10, lineTotal: 10 } } } });
    await assert.rejects(() => cancelPurchaseOrder(po.id, ctx), isConflict);
    assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status, "CONFIRMED");
  });

  async function unitProduct(unit = "kg") {
    return prisma.product.create({ data: { tenantId, companyId: null, sku: randomUUID(), name: "Synthetic D130 product", unit } });
  }

  it("D130 accepts matching product units on new OC lines and rejects incompatible create or edit atomically", async () => {
    const s = await scope(), product = await unitProduct();
    const input = directInput(s, { product: product.id, unit: " KG " });
    const po = await createPurchaseOrder(input, ctx);
    assert.equal(po.lines[0]!.unit, " KG ");
    const before = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id }, include: { lines: true } });
    const auditCount = await prisma.auditLog.count({ where: { tenantId, entityId: po.id } });
    await assert.rejects(() => createPurchaseOrder(directInput(s, { product: product.id, unit: "t" }), ctx), isConflict);
    await assert.rejects(() => createPurchaseOrder(directInput(s, { product: product.id, unit: "" }), ctx), isConflict);
    await assert.rejects(() => updatePurchaseOrder(po.id, { lines: [{ ...input.lines[0]!, id: po.lines[0]!.id, unit: "t" }] }, ctx), isConflict);
    assert.deepEqual(await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id }, include: { lines: true } }), before);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: po.id } }), auditCount);
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: s.projectId } }), 1);
  });

  it("D130 blocks a legacy incompatible receipt before status quantity schedule or stock effects", async () => {
    const s = await scope(), product = await unitProduct(), po = await order(s, { productId: product.id });
    await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { unit: "bolsa" } });
    const receipt = await draft(po, ["2"], warehouseId);
    const before = await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } });
    const auditCount = await prisma.auditLog.count({ where: { tenantId, entityId: receipt.id } });
    assert.equal((await getPurchaseOrderById(po.id, ctx)).lines[0]!.unit, "bolsa");
    await assert.rejects(() => confirmPurchaseReceipt(receipt.id, ctx), isConflict);
    assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, "DRAFT");
    assert.deepEqual(await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: before.id } }), before);
    assert.equal(await prisma.stockMovement.count({ where: { purchaseReceiptId: receipt.id } }), 0);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: receipt.id } }), auditCount);
    await cancelPurchaseReceipt(receipt.id, ctx);
  });

  it("D130 receives compatible quantities exactly and preserves an existing idempotent result after a legacy unit discrepancy", async () => {
    const s = await scope(), product = await unitProduct(), po = await order(s, { productId: product.id });
    await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { unit: " KG " } });
    const input = { purchaseOrderId: po.id, warehouseId, receiptDate: date, idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "1.2345" }] };
    const receipt = await createPurchaseReceipt(input, ctx);
    await confirmPurchaseReceipt(receipt.id, ctx);
    const movements = await prisma.stockMovement.findMany({ where: { purchaseReceiptId: receipt.id } });
    assert.equal(movements.length, 1);
    assert.equal(movements[0]!.quantity.toFixed(4), "1.2345");
    await prisma.product.update({ where: { id: product.id }, data: { unit: "t" } });
    try {
      const replay = await createPurchaseReceipt(input, ctx);
      assert.equal(replay.id, receipt.id);
      assert.equal(await prisma.stockMovement.count({ where: { purchaseReceiptId: receipt.id } }), 1);
    } finally { await prisma.product.update({ where: { id: product.id }, data: { unit: "kg" } }); }
  });

  it("D130 validates new awarded OC units and rolls a multi-group award back without partial documents", async () => {
    const s = await scope(), product = await unitProduct();
    const pr = await createPurchaseRequest({ projectId: s.projectId, neededByDate: date, lines: [0, 1].map((sortOrder) => ({ wbsNodeId: s.wbsId, productId: product.id, description: `Synthetic D130 requested ${sortOrder}`, unit: "kg", quantity: "1", lineType: "MATERIAL" as const, sortOrder })) }, ctx);
    await submitPurchaseRequest(pr.id, ctx);
    const quote = await createProcurementQuote({ purchaseRequestId: pr.id, supplierContactId: contactId, currency: "ARS", iibbPerceptionRate: "0", validUntil: "2050-01-01", lines: pr.lines.map((line, sortOrder) => ({ purchaseRequestLineId: line.id, unitPrice: "10", taxRate: "0", discountPct: "0", offerKind: "QUOTED" as const, sortOrder })) }, ctx);
    await prisma.purchaseRequestLine.update({ where: { id: pr.lines[1]!.id }, data: { unit: "bolsa" } });
    await assert.rejects(() => createPurchaseOrderFromQuoteLines(quote.id, [pr.lines[1]!.id], ctx), isConflict);
    await assert.rejects(() => createPurchaseOrdersFromAwards(pr.id, pr.lines.map((line) => ({ procurementQuoteId: quote.id, purchaseRequestLineIds: [line.id] })), ctx), isConflict);
    assert.equal(await prisma.purchaseOrder.count({ where: { purchaseRequestId: pr.id } }), 0);
    assert.ok((await prisma.purchaseRequestLine.findMany({ where: { purchaseRequestId: pr.id } })).every((line) => line.awardedPurchaseOrderId === null));
    await prisma.purchaseRequestLine.update({ where: { id: pr.lines[1]!.id }, data: { unit: "kg" } });
    const awarded = await createPurchaseOrderFromQuoteLines(quote.id, pr.lines.map((line) => line.id), ctx);
    const po = await getPurchaseOrderById(awarded.purchaseOrderId, ctx);
    assert.ok(po.lines.every((line) => line.unit === "kg" && line.productId === product.id));
  });

  it("D130 first OC reference wins against a previewed product unit edit and freezes the original unit", async () => {
    const s = await scope(), product = await unitProduct();
    await assert.rejects(() => interleaveAfterPreview(
      () => updateProduct(product.id, { unit: "t" }, ctx),
      () => createPurchaseOrder(directInput(s, { product: product.id, unit: "kg" }), ctx),
    ), isConflict);
    assert.equal((await getProductById(product.id, ctx)).unit, "kg");
    assert.equal(await prisma.purchaseOrderLine.count({ where: { productId: product.id, unit: "kg" } }), 1);
  });

  it("D130 product unit edit wins before a new OC reference and rejects its stale explicit unit", async () => {
    const s = await scope(), product = await unitProduct();
    await assert.rejects(() => interleaveAfterPreview(
      () => createPurchaseOrder(directInput(s, { product: product.id, unit: "kg" }), ctx),
      () => updateProduct(product.id, { unit: "t" }, ctx),
    ), isConflict);
    assert.equal((await getProductById(product.id, ctx)).unit, "t");
    assert.equal(await prisma.purchaseOrderLine.count({ where: { productId: product.id } }), 0);
  });

  it("D130 preserves historical OC reads header-only edits and cancellation without reinterpreting a unit", async () => {
    const s = await scope(), product = await unitProduct(), po = await order(s, { status: "DRAFT", productId: product.id });
    await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { unit: "bolsa" } });
    assert.equal((await getPurchaseOrderById(po.id, ctx)).lines[0]!.unit, "bolsa");
    await updatePurchaseOrder(po.id, { notes: "Synthetic header correction only" }, ctx);
    await cancelPurchaseOrder(po.id, ctx);
    assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } })).unit, "bolsa");
    await assert.rejects(() => updateProduct(product.id, { unit: "t" }, ctx), isConflict);
  });

  it("D130 rechecks the product unit after receipt preflight before creating any physical effect", async () => {
    const s = await scope(), product = await unitProduct(), po = await order(s, { productId: product.id });
    await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { unit: "kg" } });
    const receipt = await draft(po, ["2"], warehouseId);
    await assert.rejects(() => interleaveAfterPreview(
      () => confirmPurchaseReceipt(receipt.id, ctx),
      () => prisma.product.update({ where: { id: product.id }, data: { unit: "t" } }),
    ), isConflict);
    assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, "DRAFT");
    assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } })).receivedQuantity.toString(), "0");
    assert.equal(await prisma.stockMovement.count({ where: { purchaseReceiptId: receipt.id } }), 0);
    await prisma.product.update({ where: { id: product.id }, data: { unit: "kg" } });
  });

  async function withFxReviewPolicy(action: () => Promise<void>) {
    const saved = await prisma.companyProcurementSettings.findUniqueOrThrow({ where: { companyId } });
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { poApprovalThresholdArs: "1500", allowSelfApproval: true } });
    try { await action(); }
    finally { await prisma.companyProcurementSettings.update({ where: { companyId }, data: { poApprovalThresholdArs: saved.poApprovalThresholdArs, allowSelfApproval: saved.allowSelfApproval } }); }
  }

  async function approvedForFx(s: Scope, justification?: string) {
    const po = await order(s, { status: "APPROVED", quantity: "1" });
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { approvedByUserId: actorId, approvedAt: day } });
    if (justification) await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { varianceJustification: justification } });
    await prisma.projectMembership.createMany({ data: [secondActorId, pmId].map((userId) => ({ tenantId, projectId: s.projectId, userId, createdBy: actorId })), skipDuplicates: true });
    return po;
  }

  async function approvalState(id: string) {
    return {
      order: await prisma.purchaseOrder.findUniqueOrThrow({ where: { id } }),
      lines: await prisma.purchaseOrderLine.findMany({ where: { purchaseOrderId: id }, orderBy: { id: "asc" } }),
      audits: await prisma.auditLog.findMany({ where: { tenantId, entityId: id }, orderBy: { id: "asc" } }),
    };
  }

  /** All document/audit writes still use the real SQL transaction; fail only its final audit boundary. */
  async function assertRollbackOnConfirmationAuditFailure(action: () => Promise<unknown>) {
    const original = prisma.$transaction, transact = original.bind(prisma);
    let approvalAuditWritten = false;
    prisma.$transaction = (async (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options: object) => transact(async (tx) => {
      const audit = tx.auditLog, createAudit = audit.create.bind(audit);
      const guardedAudit = new Proxy(audit, { get(target, key, receiver) {
        if (key === "create") return async (args: Prisma.AuditLogCreateArgs) => {
          if (args.data.action === "purchase_order.confirmed") throw new Error("Synthetic D129 confirmation audit failure");
          const result = await createAudit(args);
          if (args.data.action === "purchase_order.approved") approvalAuditWritten = true;
          return result;
        };
        const value = Reflect.get(target, key, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      } });
      const guardedTx = new Proxy(tx, { get(target, key, receiver) {
        if (key === "auditLog") return guardedAudit;
        const value = Reflect.get(target, key, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      } });
      return work(guardedTx);
    }, options)) as typeof prisma.$transaction;
    try { await assert.rejects(action, /Synthetic D129 confirmation audit failure/); }
    finally { prisma.$transaction = original; }
    assert.equal(approvalAuditWritten, true, "The approval audit was actually inserted before the failing confirmation audit");
  }

  it("D129 blocks a changed FX crossing the approval threshold for a standard buyer without mutating the approved OC", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s), before = await approvalState(po.id);
    const buyer: ServiceContext = { ...ctx, actorUserId: secondActorId, roles: ["PROCUREMENT"] };
    await assert.rejects(() => confirmPurchaseOrder(po.id, buyer, { fxRate: "200" }), (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN" && error.message.includes("aprobador habilitado"));
    assert.deepEqual(await approvalState(po.id), before);
  }));

  it("D129 requires approval permission for any changed FX even when the new amount is below the high-level threshold", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s), before = await approvalState(po.id);
    await assert.rejects(() => confirmPurchaseOrder(po.id, pm, { fxRate: "101" }), (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN" && error.message.includes("aprobador habilitado"));
    assert.deepEqual(await approvalState(po.id), before);
  }));

  it("D129 reapplies requester segregation for high-level FX changes and for the current no-self-approval policy", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s), before = await approvalState(po.id);
    await assert.rejects(() => confirmPurchaseOrder(po.id, ctx, { fxRate: "200" }), (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN" && error.message.includes("originaste"));
    assert.deepEqual(await approvalState(po.id), before);
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { allowSelfApproval: false } });
    await assert.rejects(() => confirmPurchaseOrder(po.id, ctx, { fxRate: "101" }), (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN" && error.message.includes("originaste"));
    assert.deepEqual(await approvalState(po.id), before);
  }));

  it("D129 renews approval and audits old/new FX before confirming with an authorized other owner", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s);
    const confirmed = await confirmPurchaseOrder(po.id, global, { fxRate: "200.000000" });
    assert.equal(confirmed.status, "CONFIRMED"); assert.equal(confirmed.fxRate, "200.000000"); assert.equal(confirmed.totalAmount, "10.00"); assert.equal(confirmed.totalAmountArs, "2000.00");
    assert.equal(confirmed.approvedByUserId, secondActorId); assert.equal(confirmed.confirmedByUserId, secondActorId); assert.ok(confirmed.approvedAt && confirmed.approvedAt.getTime() > day.getTime());
    const audits = await prisma.auditLog.findMany({ where: { tenantId, entityId: po.id } });
    assert.deepEqual(audits.map((audit) => audit.action).sort(), ["purchase_order.approved", "purchase_order.confirmed"]);
    const approved = audits.find((audit) => audit.action === "purchase_order.approved")!;
    assert.equal((approved.before as Record<string, unknown>).fxRate, "100.000000"); assert.equal((approved.after as Record<string, unknown>).fxRate, "200.000000");
    assert.equal((approved.before as Record<string, unknown>).totalAmountArs, "1000.00"); assert.equal((approved.after as Record<string, unknown>).totalAmountArs, "2000.00");
    const immutable = await approvalState(po.id);
    await assert.rejects(() => confirmPurchaseOrder(po.id, global, { fxRate: "300" }), isConflict);
    await assert.rejects(() => updatePurchaseOrder(po.id, { fxRate: "300" }, global), isConflict);
    assert.deepEqual(await approvalState(po.id), immutable);
  }));

  it("D129 rechecks missing variance justifications and rolls back their tentative snapshots", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s);
    await prisma.budget.update({ where: { id: s.budgetId }, data: { currency: "ARS" } });
    const before = await approvalState(po.id);
    await assert.rejects(() => confirmPurchaseOrder(po.id, global, { fxRate: "101" }), (error: unknown) => error instanceof ServiceError && error.code === "CONFLICT" && error.message.includes("justificación"));
    assert.deepEqual(await approvalState(po.id), before);
  }));

  it("D129 applies the current EXTRA_APPROVAL variance level independently of the amount threshold", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s, "Synthetic supplier price difference already justified");
    await prisma.costAnalysisLine.update({ where: { id: s.materialId }, data: { unitCost: 5, totalCost: 5 } });
    const before = await approvalState(po.id), buyer: ServiceContext = { ...ctx, actorUserId: secondActorId, roles: ["PROCUREMENT"] };
    await assert.rejects(() => confirmPurchaseOrder(po.id, buyer, { fxRate: "101" }), denied);
    assert.deepEqual(await approvalState(po.id), before);
    const confirmed = await confirmPurchaseOrder(po.id, global, { fxRate: "101" });
    assert.equal(confirmed.status, "CONFIRMED"); assert.equal(confirmed.totalAmountArs, "1010.00"); assert.equal(confirmed.lines[0]!.varianceTier, "EXTRA_APPROVAL"); assert.equal(confirmed.lines[0]!.variancePct, "100.0000");
  }));

  it("D129 keeps EDIT-only confirmation and the previous approval when the numeric FX is unchanged", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s), original = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    const confirmed = await confirmPurchaseOrder(po.id, pm, { fxRate: "100.000000" });
    assert.equal(confirmed.status, "CONFIRMED"); assert.equal(confirmed.fxRate, "100.000000"); assert.equal(confirmed.approvedByUserId, original.approvedByUserId); assert.deepEqual(confirmed.approvedAt, original.approvedAt);
    const audits = await prisma.auditLog.findMany({ where: { tenantId, entityId: po.id } });
    assert.deepEqual(audits.map((audit) => audit.action), ["purchase_order.confirmed"]);
  }));

  it("D129 rolls back approval, FX, variance and its approval audit if the confirmation audit fails", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s), before = await approvalState(po.id);
    await assertRollbackOnConfirmationAuditFailure(() => confirmPurchaseOrder(po.id, global, { fxRate: "200" }));
    assert.deepEqual(await approvalState(po.id), before);
  }));

  it("Q-062 rejects mixed lines from two partially received orders and bills only the documented order", async () => {
    const s = await scope();
    const first = await order(s, { product: true, quantity: "10" });
    const second = await order(s, { product: true, quantity: "8" });
    const firstReceipt = await confirmPurchaseReceipt((await draft(first, ["4"], warehouseId)).id, ctx);
    const secondReceipt = await confirmPurchaseReceipt((await draft(second, ["3"], warehouseId)).id, ctx);
    const firstLine = {
      wbsNodeId: s.wbsId, purchaseOrderLineId: first.lines[0]!.id, description: "First delivery",
      quantity: "4", unitPrice: "10", taxRate: "0", discountPct: "0", sortOrder: 0,
    };
    const secondLine = {
      ...firstLine, purchaseOrderLineId: second.lines[0]!.id, description: "Second delivery", quantity: "3", sortOrder: 1,
    };
    const input = {
      projectId: s.projectId, supplierContactId: contactId, currency: "ARS", purchaseOrderId: first.id,
      issueDate: date, dueDate: date, invoiceLetter: "C" as const, iibbPerceptionRate: "0", lines: [firstLine],
    };
    const where = { tenantId, projectId: s.projectId };
    const mixed = [firstLine, secondLine];
    const wrongOrder = { code: "CONFLICT", message: "La línea de OC no pertenece a la orden de compra vinculada" };
    await assert.rejects(createSupplierInvoice({ ...input, lines: mixed }, ctx), wrongOrder);
    assert.equal(await prisma.supplierInvoice.count({ where }), 0);

    const bill = await createSupplierInvoice(input, ctx);
    const storedDraft = () => prisma.supplierInvoice.findUniqueOrThrow({ where: { id: bill.id }, include: { lines: true } });
    const original = await storedDraft();
    await assert.rejects(updateSupplierInvoice(bill.id, { lines: mixed }, ctx), wrongOrder);
    assert.deepEqual(await storedDraft(), original);
    assert.equal(await prisma.payable.count({ where }), 0);
    assert.equal(await prisma.payment.count({ where }), 0);
    assert.equal(await prisma.accountMovement.count({ where }), 0);

    const issued = await issueSupplierInvoice(bill.id, ctx, s.projectId);
    assert.equal(issued.totalAmount, "40.00");
    assert.equal(await prisma.supplierInvoice.count({ where }), 1);
    const debts = await prisma.payable.findMany({ where });
    assert.deepEqual(debts.map(row => [row.supplierInvoiceId, row.status, row.originalAmount.toFixed(2), row.paidAmount.toFixed(2)]),
      [[bill.id, "OPEN", "40.00", "0.00"]]);
    assert.equal(await prisma.payment.count({ where }), 0);
    assert.equal(await prisma.accountMovement.count({ where }), 0);
    const stock = await prisma.stockMovement.findMany({ where, orderBy: { quantity: "desc" } });
    assert.deepEqual(stock.map(row => [row.purchaseReceiptId, row.type, row.status, row.quantity.toFixed(4)]), [
      [firstReceipt.id, "IN", "CONFIRMED", "4.0000"], [secondReceipt.id, "IN", "CONFIRMED", "3.0000"],
    ]);
    const summaries = await Promise.all([first, second].map(po => getPurchaseOrderBillingSummary(po.id, ctx)));
    assert.deepEqual(summaries.flatMap(summary => summary.lineMatches.map(line =>
      [line.poLineId, line.orderQty, line.receivedQty, line.invoicedQty])), [
      [firstLine.purchaseOrderLineId, "10.0000", "4.0000", "4.0000"],
      [secondLine.purchaseOrderLineId, "8.0000", "3.0000", "0.0000"],
    ]);
    assert.deepEqual(summaries.map(summary => [summary.receivedAmount, summary.invoicedAmount, summary.pendingToInvoice, summary.paidAmount]),
      [["40.00", "40.00", "0.00", "0.00"], ["30.00", "0.00", "30.00", "0.00"]]);
  });

  it("Q-062 calculates header IIBB once and keeps a standalone invoice's partial payment off unrelated orders", async () => {
    const s = await scope();
    const first = await order(s);
    const second = await order(s);
    const baseLine = { wbsNodeId: s.wbsId, discountPct: "0", costType: "MATERIAL" as const };
    const bill = await createSupplierInvoice({
      projectId: s.projectId, supplierContactId: contactId, issueDate: date, dueDate: date,
      currency: "ARS", invoiceLetter: "A", pricesIncludeTax: false, iibbPerceptionRate: "3",
      lines: [
        { ...baseLine, description: "Synthetic purchase at 21% VAT", quantity: "3", unitPrice: "33.39", taxRate: "21", sortOrder: 0 },
        { ...baseLine, description: "Synthetic purchase at 10.5% VAT", quantity: "1", unitPrice: "200.17", taxRate: "10.5", sortOrder: 1 },
      ],
    }, ctx);
    const issued = await issueSupplierInvoice(bill.id, ctx, s.projectId);
    assert.equal(issued.purchaseOrderId, null);
    assert.deepEqual(issued.lines.map(line => [line.purchaseOrderLineId, line.lineSubtotal, line.lineTax]),
      [[null, "100.17", "21.04"], [null, "200.17", "21.02"]]);
    assert.deepEqual([issued.subtotal, issued.taxAmount, issued.iibbPerceptionAmount, issued.totalAmount],
      ["300.34", "42.06", "9.01", "351.41"]);

    const debt = await getPayableBySupplierInvoiceId(issued.id, ctx, s.projectId);
    assert.ok(debt);
    assert.equal(debt.balanceDue, "351.41");
    const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
      name: "Synthetic AP account", type: "BANK", currency: "ARS", openingBalance: "500",
    }), ctx);
    const payment = await createPayment({
      payableId: debt.id, accountId: account.id, amount: "150", paymentDate: new Date().toISOString().slice(0, 10),
      paymentMethod: "BANK_TRANSFER", reference: "SYNTHETIC-150", idempotencyKey: randomUUID(),
    }, ctx, s.projectId);
    const balance = await getPayableBySupplierInvoiceId(issued.id, ctx, s.projectId);
    assert.deepEqual([balance?.id, balance?.paidAmount, balance?.balanceDue], [debt.id, "150.00", "201.41"]);
    const debits = await prisma.accountMovement.findMany({ where: { tenantId, projectId: s.projectId, accountId: account.id } });
    assert.deepEqual(debits.map(row => [row.sourceType, row.sourceId, row.type, row.amount.toFixed(2)]),
      [["PAYMENT", payment.id, "OUTFLOW", "150.00"]]);
    const summaries = await Promise.all([first, second].map(po => getPurchaseOrderBillingSummary(po.id, ctx)));
    assert.deepEqual(summaries.map(row => [row.invoicedAmount, row.paidAmount]), [["0.00", "0.00"], ["0.00", "0.00"]]);
  });
  it("Q-062 intake verifies each origin, preserves reviewed gross prices and finalizes concurrent retries once", async () => {
    const s = await scope();
    const first = await order(s), second = await order(s);
    for (const po of [first, second]) await confirmPurchaseReceipt((await draft(po, ["1"])).id, ctx);
    const item = await prepareDocumentIntake({ projectId: s.projectId, idempotencyKey: randomUUID() }, ctx);
    const lines = [first, second].map((po, i) => ({ purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id,
      description: `Comprobante ${i + 1}`, quantity: "1", unitPrice: i ? "22.10" : "12.12", taxRate: i ? "10.5" : "21",
      discountPct: "0", wbsNodeId: s.wbsId, costAnalysisLineId: s.materialId, costType: "MATERIAL" as const }));
    const review: DocumentIntakeOrderReview = { version: 2, invoice: { supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A", pricesIncludeTax: true, iibbPerceptionRate: "3", notes: "", lines },
      orderAllocations: [{ purchaseOrderId: first.id, perceptionAmount: "0.31" }, { purchaseOrderId: second.id, perceptionAmount: "0.59" }],
      fiscalReference: { text: "", issuerCuit: "", pointOfSale: "", voucherNumber: "", confirmed: false } };
    const save = (value: DocumentIntakeOrderReview, expectedVersion: number) => saveDocumentIntakeReview({ id: item.id, expectedVersion, review: value }, ctx);
    const finalize = (expectedVersion: number) => finalizeDocumentIntake({ id: item.id, expectedVersion }, ctx);
    await assert.rejects(save({ ...review, invoice: { ...review.invoice, lines: lines.map((line, i) =>
      ({ ...line, purchaseOrderId: i ? first.id : second.id })) } }, 0), isConflict);
    const partial = await save({ ...review, invoice: { ...review.invoice, lines: lines.map(line => ({ ...line, unitPrice: "" })) } }, 0);
    await assert.rejects(finalize(partial.reviewVersion), { code: "VALIDATION" });
    const excess = await save({ ...review, orderAllocations: review.orderAllocations.map((row, i) =>
      i ? { ...row, perceptionAmount: "0.60" } : row) }, partial.reviewVersion);
    await assert.rejects(finalize(excess.reviewVersion), isConflict);
    assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, projectId: s.projectId } }), 0);
    const saved = await save(review, excess.reviewVersion);
    const results = await Promise.all([finalize(saved.reviewVersion), finalize(saved.reviewVersion)]);
    assert.equal(results[0].invoiceId, results[1].invoiceId);
    assert.equal(results.filter(result => !result.replayed).length, 1);
    const bill = await getSupplierInvoiceById(results[0].invoiceId, ctx, s.projectId);
    assert.deepEqual(bill.lines.map(line => line.lineTotal), ["12.12", "22.10"]);
    assert.deepEqual(bill.orderShares.map(row => row.perceptionAmount), ["0.31", "0.59"]);
    assert.equal(bill.totalAmount, "35.12");
    await issueSupplierInvoice(bill.id, ctx, s.projectId, bill.updatedAt.toISOString());
    for (const documentKind of ["CREDIT_NOTE", "DEBIT_NOTE"] as const) {
      const credit = documentKind === "CREDIT_NOTE";
      const source = bill.lines[credit ? 0 : 1]!;
      const note = await prepareDocumentIntake({ projectId: s.projectId, idempotencyKey: randomUUID() }, ctx);
      const fiscal: DocumentIntakeFiscalReview = { version: 3, documentKind, currency: "ARS", fxRate: "1", parentInvoiceId: bill.id,
        consolidatedNote: { sourceInvoiceLineId: source.id, quantity: credit ? "1" : "", perception: credit ? "0.31" : "", unitPriceDifference: credit ? "" : "0.50" },
        fiscalReference: review.fiscalReference, invoice: { ...review.invoice, lines: [], iibbPerceptionRate: "0", pricesIncludeTax: false } };
      await assert.rejects(saveDocumentIntakeReview({ id: note.id, expectedVersion: 0, review: { ...fiscal, consolidatedNote: undefined } }, ctx), isConflict);
      const checked = await saveDocumentIntakeReview({ id: note.id, expectedVersion: 0, review: fiscal }, ctx);
      assert.equal(checked.reviewLabels.parent?.code, bill.code);
      const result = await finalizeDocumentIntake({ id: note.id, expectedVersion: checked.reviewVersion }, ctx);
      assert.equal((await finalizeDocumentIntake({ id: note.id, expectedVersion: checked.reviewVersion }, ctx)).invoiceId, result.invoiceId);
      const draft = await getSupplierInvoiceById(result.invoiceId, ctx, s.projectId);
      assert.equal(draft.purchaseOrderId, credit ? first.id : second.id);
      assert.equal(draft.lines[0]?.purchaseOrderLineId, source.purchaseOrderLineId);
      assert.equal(draft.totalAmount, credit ? "12.43" : "0.55");
      if (credit) await issueSupplierCreditNote(draft.id, ctx, s.projectId, draft.updatedAt.toISOString());
      else await issueSupplierDebitNote(draft.id, ctx, s.projectId, draft.updatedAt.toISOString());
      assert.equal((await getPayableBySupplierInvoiceId(bill.id, ctx, s.projectId))?.balanceDue, "22.69");
      assert.equal((await getPayableBySupplierInvoiceId(draft.id, ctx, s.projectId))?.balanceDue ?? null, credit ? null : "0.55");
    }
  });

  it("Q-062 project entry preserves the reviewed split on retry and rejects a stale edit", async () => {
    const s = await scope();
    const first = await order(s);
    const second = await order(s);
    for (const po of [first, second]) {
      await confirmPurchaseReceipt((await draft(po, ["1"])).id, ctx);
    }
    const allocations = [
      { purchaseOrderId: first.id, perceptionAmount: "0.31" },
      { purchaseOrderId: second.id, perceptionAmount: "0.29" },
    ];
    const input = {
      idempotencyKey: randomUUID(), supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A" as const, iibbPerceptionRate: "3", reviewedTotal: "20.60", allocations,
      lines: [first, second].map(po => ({
        purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id, quantity: "1",
      })),
    };
    const save = () => createProjectOrderInvoice(s.projectId, input, ctx);
    const [created, retried] = await Promise.all([save(), save()]);
    const id = created.id;
    assert.equal(id, retried.id);
    const stored = await getSupplierInvoiceById(id, ctx, s.projectId);
    assert.deepEqual(stored.orderShares.map(row => row.perceptionAmount), ["0.31", "0.29"]);
    const expectedVersion = stored.updatedAt.toISOString();
    const adjusted = allocations.map(row => ({ ...row, perceptionAmount: "0.30" }));
    await updateProjectInvoiceOrderShares(s.projectId, id, { allocations: adjusted, expectedVersion }, ctx);
    await assert.rejects(updateProjectInvoiceOrderShares(s.projectId, id, { allocations, expectedVersion }, ctx), isConflict);
    const reopened = await getSupplierInvoiceById(id, ctx, s.projectId);
    assert.deepEqual(reopened.orderShares.map(row => row.perceptionAmount), ["0.30", "0.30"]);
    assert.equal(reopened.totalAmount, "20.60");
    assert.equal(await prisma.payable.count({ where: { tenantId, supplierInvoiceId: id } }), 0);
  });

  it("Q-063 caps advances at each reviewed order, pays the remainder once, reconciles refunds and releases on cancellation", async () => {
    const s = await scope();
    const [first, second, unrelated] = [await order(s), await order(s), await order(s)];
    for (const po of [first, second]) await confirmPurchaseReceipt((await draft(po, ["4"])).id, ctx);
    const scopeWhere = { tenantId, projectId: s.projectId };
    const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
      name: "Caja de anticipo por compra", type: "CASH", currency: "ARS", openingBalance: "500",
    }), ctx);
    const advance = (purchaseOrderId: string, amount: string, paymentDate = date) => registerSupplierAdvance({
      projectId: s.projectId, supplierContactId: contactId, purchaseOrderId, accountId: account.id,
      currency: "ARS", amount, paymentDate, idempotencyKey: randomUUID(),
    }, ctx);
    const older = await advance(first.id, "6.21", "2026-11-03");
    const available = await advance(first.id, "30.02");
    const future = await advance(second.id, "15.00", "2026-11-05");
    const untouched = await advance(unrelated.id, "12.34");
    const input = {
      idempotencyKey: randomUUID(), supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A" as const, iibbPerceptionRate: "3", reviewedTotal: "20.60",
      allocations: [{ purchaseOrderId: first.id, perceptionAmount: "0.31" }, { purchaseOrderId: second.id, perceptionAmount: "0.29" }],
      lines: [first, second].map(po => ({ purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id, quantity: "1" })),
    };
    const payNow = { accountId: account.id, paymentDate: date, payFullBalance: true as const, idempotencyKey: randomUUID(), reference: null };
    const save = () => createProjectOrderInvoice(s.projectId, { ...input, payNow }, ctx);
    const [issued, replay] = await Promise.all([save(), save()]);
    assert.equal(issued.id, replay.id);
    const debt = await getPayableBySupplierInvoiceId(issued.id, ctx, s.projectId);
    assert.deepEqual([debt?.advanceAppliedAmount, debt?.paidAmount, debt?.creditedAmount, debt?.balanceDue], ["10.31", "10.29", "0.00", "0.00"]);
    const allocations = await prisma.supplierAdvanceApplication.findMany({ where: { tenantId, payableId: debt!.id } });
    const amounts = new Map(allocations.map(row => [row.supplierAdvanceId, row.amount.toFixed(2)]));
    assert.deepEqual([amounts.size, amounts.get(older.id), amounts.get(available.id), amounts.get(future.id), amounts.get(untouched.id)], [2, "6.21", "4.10", undefined, undefined]);
    const payments = await prisma.payment.findMany({ where: scopeWhere });
    assert.deepEqual(payments.map(row => row.amount.toFixed(2)), ["10.29"]);
    const payment = payments[0]!;
    assert.equal(await prisma.accountMovement.count({ where: { ...scopeWhere, sourceType: "PAYMENT", sourceId: payment.id } }), 1);
    await assert.rejects(cancelSupplierInvoice(issued.id, ctx, s.projectId, "Reemplazo"), isConflict);
    const refundInput = { refundDate: date, amount: "25.92", reference: "Comprobante de devolución", idempotencyKey: randomUUID() };
    const refund = await refundSupplierAdvance(s.projectId, available.id, refundInput, ctx);
    assert.equal((await refundSupplierAdvance(s.projectId, available.id, refundInput, ctx)).movementId, refund.movementId);
    const position = await getProjectCashPositionProjection(s.projectId, { asOfDate: date, currency: "ARS" }, ctx);
    // 6.21 + 30.02 + 12.34 - 25.92 + 10.29. The later 15.00 is outside this date.
    assert.equal(position.currencies[0]!.paymentsMade, "32.94");
    await cancelPayment(payment.id, ctx, s.projectId, "Deshacer pago de prueba");
    const open = await getPayableBySupplierInvoiceId(issued.id, ctx, s.projectId);
    assert.deepEqual([open?.advanceAppliedAmount, open?.paidAmount, open?.balanceDue], ["10.31", "0.00", "10.29"]);
    const aging = await getPayableAgingReport({ projectId: s.projectId }, ctx);
    const aged = aging.rows.flatMap(row => row.items).find(row => row.id === debt!.id);
    assert.deepEqual([aged?.advanceAppliedAmount, aged?.balanceDue], ["10.31", "10.29"]);
    await cancelSupplierInvoice(issued.id, ctx, s.projectId, "Reemplazo documentado");
    await cancelSupplierInvoice(issued.id, ctx, s.projectId, "Reemplazo documentado");
    const released = await prisma.supplierAdvanceApplication.findMany({ where: { tenantId, payableId: debt!.id } });
    assert.ok(released.every(row => row.reversedAt && row.reversedBy === actorId && row.reversalReason === "Reemplazo documentado"));
    const remainingAdvance = await prisma.supplierAdvance.findUniqueOrThrow({ where: { id: available.id } });
    assert.deepEqual([remainingAdvance.appliedAmount.toFixed(2), remainingAdvance.refundedAmount.toFixed(2)], ["0.00", "25.92"]);
    assert.equal(await prisma.accountMovement.count({ where: { ...scopeWhere, sourceType: "SUPPLIER_ADVANCE" } }), 5);

    await advance(second.id, "10.29");
    const fullyCovered = { ...input, idempotencyKey: randomUUID(), payNow: { ...payNow, idempotencyKey: randomUUID() } };
    const [reissued, retryCovered] = await Promise.all([1, 2].map(() => createProjectOrderInvoice(s.projectId, fullyCovered, ctx)));
    assert.equal(reissued!.id, retryCovered!.id);
    const prepaid = await getPayableBySupplierInvoiceId(reissued!.id, ctx, s.projectId);
    assert.deepEqual([prepaid?.advanceAppliedAmount, prepaid?.paidAmount, prepaid?.balanceDue], ["20.60", "0.00", "0.00"]);
    assert.equal(await prisma.payment.count({ where: { supplierInvoiceId: reissued!.id } }), 0);
    assert.equal(await prisma.notification.count({ where: { tenantId, linkedEntityId: reissued!.id } }), 0);
    await assert.rejects(createProjectOrderInvoice(s.projectId, { ...fullyCovered, payNow: undefined }, ctx), isConflict);
    await assert.rejects(createProjectOrderInvoice(s.projectId, { ...fullyCovered, payNow: { ...fullyCovered.payNow, reference: "Otra" } }, ctx), isConflict);
    await assert.rejects(createProjectOrderInvoice(s.projectId, { ...fullyCovered, idempotencyKey: randomUUID() }, ctx), isConflict);
  });

  it("Q-063 composite one-order expense rolls back an explicit overpayment and replays a cashless issue", async () => {
    const s = await scope(), po = await order(s);
    await confirmPurchaseReceipt((await draft(po, ["2"])).id, ctx);
    const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
      name: "Caja de anticipos", type: "CASH", currency: "ARS", openingBalance: "100",
    }), ctx);
    const advance = await registerSupplierAdvance({ projectId: s.projectId, purchaseOrderId: po.id, supplierContactId: contactId,
      amount: "10.00", currency: "ARS", paymentDate: date, accountId: account.id, idempotencyKey: randomUUID() }, ctx);
    const input = {
      idempotencyKey: randomUUID(), projectId: s.projectId, supplierContactId: contactId, purchaseOrderId: po.id,
      invoiceLetter: "A" as const, issueDate: date, dueDate: date, currency: "ARS", iibbPerceptionRate: "0",
      lines: [{ description: "Factura con anticipo", wbsNodeId: s.wbsId, purchaseOrderLineId: po.lines[0]!.id,
        quantity: "1", unitPrice: "10", taxRate: "0", discountPct: "0", sortOrder: 0 }],
      payNow: { accountId: account.id, paymentDate: date, payFullBalance: true, idempotencyKey: randomUUID(), reference: null },
    };
    await assert.rejects(registerApExpense({ ...input, payNow: { ...input.payNow, payFullBalance: false, amount: "0.01" } }, ctx), /supera el saldo/);
    await assert.rejects(registerApExpense({ ...input, payNow: { ...input.payNow, accountId: randomUUID() } }, ctx), denied);
    assert.equal(await prisma.supplierAdvanceApplication.count({ where: { supplierAdvanceId: advance.id } }), 0);
    const result = await registerApExpense(input, ctx);
    assert.deepEqual(await registerApExpense(input, ctx), result);
    assert.equal(result.primaryEntityType, "SupplierInvoice");
    assert.equal(await prisma.payment.count({ where: { supplierInvoiceId: result.primaryEntityId } }), 0);
    assert.equal(await prisma.notification.count({ where: { tenantId, linkedEntityId: result.primaryEntityId } }), 0);
    assert.equal(await prisma.supplierAdvanceApplication.count({ where: { supplierAdvanceId: advance.id } }), 1);
    await assert.rejects(createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: result.primaryEntityId }, ctx), /saldo pendiente/);
    await assert.rejects(registerApExpense({ ...input, payNow: undefined }, ctx), isConflict);
    await assert.rejects(registerApExpense({ ...input, payNow: { ...input.payNow, reference: "Otra" } }, ctx), isConflict);
    await assert.rejects(registerApExpense({ ...input, idempotencyKey: randomUUID() }, ctx), isConflict);
    assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, projectId: s.projectId } }), 1);
  });

  it("Q-063 skips unlinked invoices, respects closed periods and leaves a real cent available to credit", async () => {
    const s = await scope(), po = await order(s);
    await confirmPurchaseReceipt((await draft(po, ["2"])).id, ctx);
    const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
      name: "Caja de anticipo parcial", type: "BANK", currency: "ARS", openingBalance: "50",
    }), ctx);
    const advance = await registerSupplierAdvance({ projectId: s.projectId, purchaseOrderId: po.id, supplierContactId: contactId,
      amount: "9.99", currency: "ARS", paymentDate: date, accountId: account.id, idempotencyKey: randomUUID() }, ctx);
    const header = { projectId: s.projectId, supplierContactId: contactId, issueDate: date, dueDate: date,
      currency: "ARS", invoiceLetter: "A" as const, iibbPerceptionRate: "0" };
    const line = { description: "Entrega sintética", wbsNodeId: s.wbsId, quantity: "1", unitPrice: "10", taxRate: "0", discountPct: "0", sortOrder: 0 };
    const direct = await createSupplierInvoice({ ...header, lines: [line] }, ctx);
    await issueSupplierInvoice(direct.id, ctx, s.projectId);
    assert.equal((await getPayableBySupplierInvoiceId(direct.id, ctx, s.projectId))?.advanceAppliedAmount, "0.00");
    const linked = await createSupplierInvoice({ ...header, purchaseOrderId: po.id,
      lines: [{ ...line, purchaseOrderLineId: po.lines[0]!.id }] }, ctx);
    const period = await prisma.period.create({ data: { tenantId, companyId, periodKey: "2026-11",
      startDate: new Date("2026-11-01"), endDate: new Date("2026-11-30"), status: "CLOSED" } });
    try {
      await assert.rejects(issueSupplierInvoice(linked.id, ctx, s.projectId), /PERIOD_CLOSED/);
      assert.equal(await prisma.supplierAdvanceApplication.count({ where: { supplierAdvanceId: advance.id } }), 0);
      assert.equal(await prisma.payable.count({ where: { supplierInvoiceId: linked.id } }), 0);
      await prisma.period.update({ where: { id: period.id }, data: { status: "OPEN" } });
      await issueSupplierInvoice(linked.id, ctx, s.projectId);
      const partial = await getPayableBySupplierInvoiceId(linked.id, ctx, s.projectId);
      assert.deepEqual([partial?.paidAmount, partial?.advanceAppliedAmount, partial?.balanceDue], ["0.00", "9.99", "0.01"]);
      const makeCredit = (price: string) => createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: linked.id, issueDate: date,
        dueDate: date, lines: [{ ...line, unitPrice: price }] }, ctx);
      await assert.rejects(makeCredit("0.02"), isConflict);
      const credit = await makeCredit("0.01");
      await issueSupplierCreditNote(credit.id, ctx, s.projectId);
      const credited = await getPayableBySupplierInvoiceId(linked.id, ctx, s.projectId);
      assert.deepEqual([credited?.paidAmount, credited?.creditedAmount, credited?.advanceAppliedAmount, credited?.balanceDue], ["0.00", "0.01", "9.99", "0.00"]);
      await assert.rejects(cancelSupplierInvoice(linked.id, ctx, s.projectId, "Devolver cobertura"), isConflict);
      await cancelSupplierCreditNote(credit.id, ctx, s.projectId, "Deshacer crédito");
      await prisma.period.update({ where: { id: period.id }, data: { status: "CLOSED" } });
      await assert.rejects(cancelSupplierInvoice(linked.id, ctx, s.projectId, "Devolver cobertura"), /PERIOD_CLOSED/);
      assert.equal(await prisma.supplierAdvanceApplication.count({ where: { supplierAdvanceId: advance.id, reversedAt: null } }), 1);
    } finally {
      await prisma.period.delete({ where: { id: period.id } });
    }
    await cancelSupplierInvoice(linked.id, ctx, s.projectId, "Devolver cobertura");
    assert.equal(await prisma.supplierAdvanceApplication.count({ where: { supplierAdvanceId: advance.id, reversedAt: null } }), 0);
  });

  it("Q-062 immediate payment rolls back insufficient funds and concurrent retries settle both orders once", async () => {
    const s = await scope();
    const orders = [await order(s), await order(s)];
    for (const po of orders) await confirmPurchaseReceipt((await draft(po, ["1"])).id, ctx);
    const where = { tenantId, projectId: s.projectId };
    const account = (openingBalance: string) => createTreasuryAccount(createTreasuryAccountSchema.parse({
      name: `Caja sintética ${openingBalance}`, type: "CASH", currency: "ARS", openingBalance,
    }), ctx);
    const empty = await account("0"), funded = await account("50");
    const input = {
      idempotencyKey: randomUUID(), supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A" as const, iibbPerceptionRate: "3", reviewedTotal: "20.60",
      allocations: orders.map((po, i) => ({ purchaseOrderId: po.id, perceptionAmount: i ? "0.29" : "0.31" })),
      lines: orders.map(po => ({ purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id, quantity: "1" })),
    };
    const payNow = { idempotencyKey: randomUUID(), paymentDate: date, accountId: funded.id, payFullBalance: true as const, reference: null };
    const save = () => createProjectOrderInvoice(s.projectId, { ...input, payNow }, ctx);
    await assert.rejects(createProjectOrderInvoice(s.projectId, { ...input, payNow }, { ...ctx, roles: ["VIEWER"] }), denied);
    await assert.rejects(createProjectOrderInvoice(s.projectId, { ...input, payNow: { ...payNow, accountId: empty.id } }, ctx), /Saldo insuficiente/);
    assert.deepEqual(await Promise.all([prisma.supplierInvoice.count({ where }), prisma.payable.count({ where }),
      prisma.payment.count({ where }), prisma.accountMovement.count({ where })]), [0, 0, 0, 0]);
    const [issued, retried] = await Promise.all([save(), save()]);
    assert.equal(retried.id, issued.id);
    const invoice = await getSupplierInvoiceById(issued.id, ctx, s.projectId);
    assert.deepEqual([invoice.status, invoice.totalAmount], ["ISSUED", "20.60"]);
    assert.deepEqual(invoice.orderShares.map(row => row.perceptionAmount), ["0.31", "0.29"]);
    const debts = await prisma.payable.findMany({ where });
    assert.deepEqual(debts.map(row => [row.supplierInvoiceId, row.status, row.paidAmount.toFixed(2)]), [[issued.id, "PAID", "20.60"]]);
    const payments = await prisma.payment.findMany({ where });
    assert.deepEqual(payments.map(row => [row.payableId, row.status, row.accountId]), [[debts[0]!.id, "CONFIRMED", funded.id]]);
    const movements = await prisma.accountMovement.findMany({ where });
    assert.deepEqual(movements.map(row => [row.sourceId, row.type, row.amount.toFixed(2)]), [[payments[0]!.id, "OUTFLOW", "20.60"]]);
    await assert.rejects(createProjectOrderInvoice(s.projectId, input, ctx), isConflict);
    await assert.rejects(createProjectOrderInvoice(s.projectId, { ...input, payNow: { ...payNow, accountId: empty.id } }, ctx), isConflict);
    await assert.rejects(createProjectOrderInvoice(s.projectId, { ...input, payNow: { ...payNow, reference: "Otro pago" } }, ctx), isConflict);
    await assert.rejects(createProjectOrderInvoice(s.projectId, { ...input, payNow: { ...payNow, idempotencyKey: randomUUID() } }, ctx), isConflict);
  });

  it("Q-062 reserves each received line once, verifies manual cents and settles one shared payable", async t => {
    const s = await scope();
    const first = await order(s, { quantity: "5" });
    const second = await order(s, { quantity: "4" });
    const firstReceipt = await confirmPurchaseReceipt((await draft(first, ["3"])).id, ctx);
    await confirmPurchaseReceipt((await draft(second, ["1"])).id, ctx);
    const line = { description: "Entrega sintética", wbsNodeId: s.wbsId, discountPct: "0", sortOrder: 0 };
    const lines = [
      { ...line, purchaseOrderLineId: first.lines[0]!.id, quantity: "3", unitPrice: "33.39", taxRate: "21" },
      { ...line, purchaseOrderLineId: second.lines[0]!.id, quantity: "1", unitPrice: "200.17", taxRate: "10.5", sortOrder: 1 },
    ];
    const input = { projectId: s.projectId, supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A" as const, currency: "ARS", iibbPerceptionRate: "3", lines };
    const allocations = [{ purchaseOrderId: first.id, perceptionAmount: "3.00" }, { purchaseOrderId: second.id, perceptionAmount: "6.01" }];
    const where = { tenantId, projectId: s.projectId };
    const foreign = await order(await scope());
    await assert.rejects(createSupplierInvoice(input, ctx, { orderAllocations: [allocations[0]!, { ...allocations[1]!, purchaseOrderId: foreign.id }] }), isConflict);
    await assert.rejects(createSupplierInvoice(input, ctx, { orderAllocations: [allocations[0]!, { ...allocations[1]!, perceptionAmount: "6.02" }] }), isConflict);
    assert.equal(await prisma.supplierInvoice.count({ where }), 0);
    const competing = await Promise.allSettled([0, 1].map(() => createSupplierInvoice(input, ctx, { orderAllocations: allocations })));
    assert.equal(competing.filter(attempt => attempt.status === "fulfilled").length, 1);
    assert.ok(competing.some(r => r.status === "rejected" && isConflict(r.reason)));
    const bill = await prisma.supplierInvoice.findFirstOrThrow({ where, include: { orderAllocations: true } });
    assert.equal(bill.orderAllocations.length, 2);
    assert.deepEqual(allocations.map(a => bill.orderAllocations.find(row => row.purchaseOrderId === a.purchaseOrderId)?.perceptionAmount.toFixed(2)), ["3.00", "6.01"]);
    assert.equal((await getSupplierInvoiceById(bill.id, ctx, s.projectId)).status, "DRAFT");
    assert.equal(await prisma.payable.count({ where }), 0);
    assert.equal(await prisma.accountMovement.count({ where }), 0);
    const summaries = () => Promise.all([first, second].map(po => getPurchaseOrderBillingSummary(po.id, ctx)));
    assert.deepEqual((await summaries()).map(row => row.draftReservedAmount), ["121.21", "221.19"]);
    await assert.rejects(createSupplierInvoice({ ...input, purchaseOrderId: first.id, lines: [lines[0]!] }, ctx), isConflict);
    await assert.rejects(createSupplierInvoiceDraftFromPurchaseOrder({ projectId: s.projectId, purchaseOrderId: first.id, basis: "received" }, ctx), error => error instanceof ServiceError);
    await assert.rejects(cancelPurchaseReceipt(firstReceipt.id, ctx), isConflict);
    await assert.rejects(issueSupplierInvoice(bill.id, ctx, s.projectId, "stale-version"), isConflict);
    const issued = await issueSupplierInvoice(bill.id, ctx, s.projectId, bill.updatedAt.toISOString());
    assert.equal(issued.totalAmount, "351.41");
    await assert.rejects(createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: bill.id }, ctx), isConflict);
    await assert.rejects(createSupplierDebitNoteFromInvoice({ parentSupplierInvoiceId: bill.id }, ctx), isConflict);
    await assert.rejects(cancelSupplierInvoice(bill.id, ctx, s.projectId, ""), { code: "VALIDATION" });
    await assert.rejects(cancelSupplierInvoice(bill.id, { ...ctx, roles: ["VIEWER"] }, s.projectId, "Prueba"), denied);
    const debt = await getPayableBySupplierInvoiceId(bill.id, ctx, s.projectId);
    assert.ok(debt);
    const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({ name: "Caja consolidada", type: "BANK", currency: "ARS", openingBalance: "500" }), ctx);
    const payment = { payableId: debt.id, accountId: account.id, amount: "150.00", paymentDate: new Date().toISOString().slice(0, 10),
      paymentMethod: "BANK_TRANSFER" as const, reference: null, idempotencyKey: randomUUID() };
    const [one, again] = await Promise.all([createPayment(payment, ctx, s.projectId), createPayment(payment, ctx, s.projectId)]);
    assert.equal(one.id, again.id);
    const cancelBill = () => cancelSupplierInvoice(bill.id, ctx, s.projectId, "Anulación del ensayo de dos OC");
    await assert.rejects(cancelBill(), { code: "CONFLICT", message: /pagos confirmados/ });
    assert.equal((await getPayableBySupplierInvoiceId(bill.id, ctx, s.projectId))?.balanceDue, "201.41");
    assert.equal(await prisma.payable.count({ where }), 1);
    assert.equal(await prisma.payment.count({ where }), 1);
    assert.deepEqual((await prisma.accountMovement.findMany({ where })).map(m => [m.type, m.sourceId, m.amount.toFixed(2)]), [["OUTFLOW", one.id, "150.00"]]);
    assert.deepEqual((await summaries()).map(row => [row.invoicedAmount, row.lineMatches[0]?.invoicedQty, row.paidAmount]),
      [["121.21", "3.0000", "0.00"], ["221.19", "1.0000", "0.00"]]);

    await t.test("a partial credit reopens with its manual cent amount and applies only once to the selected order", async () => {
      const source = issued.lines.find(line => line.purchaseOrderLineId === first.lines[0]!.id)!;
      const sourceB = issued.lines.find(line => line.purchaseOrderLineId === second.lines[0]!.id)!;
      const key = randomUUID();
      const input = { sourceInvoiceLineId: source.id, quantity: "1", perception: "1.00", idempotencyKey: key, expectedVersion: null };
      const save = (data: typeof input | (Omit<typeof input, "expectedVersion"> & { expectedVersion: string | null })) =>
        saveConsolidatedSupplierCredit(bill.id, s.projectId, data, ctx);
      await assert.rejects(save({ ...input, perception: "1.001" }), { code: "VALIDATION" });
      await assert.rejects(save({ ...input, perception: "3.01" }), isConflict);
      await assert.rejects(save({ ...input, sourceInvoiceLineId: sourceB.id, perception: "6.01" }), isConflict);
      await assert.rejects(save({ ...input, quantity: "4" }), isConflict);
      await assert.rejects(save({ ...input, sourceInvoiceLineId: randomUUID() }), isConflict);
      await assert.rejects(saveConsolidatedSupplierCredit(bill.id, s.projectId, input, { ...ctx, roles: ["VIEWER"] }), denied);
      assert.equal(await prisma.supplierInvoice.count({ where: { ...where, documentKind: "CREDIT_NOTE" } }), 0);
      const [id, replay] = await Promise.all([save({ ...input, perception: "0.99" }), save({ ...input, perception: "0.99" })]);
      assert.equal(id, replay);
      const before = await getSupplierInvoiceById(id, ctx, s.projectId);
      await assert.rejects(save(input), isConflict);
      await assert.rejects(updateSupplierInvoice(id, { lines: [lines[1]!] }, ctx, s.projectId), isConflict);
      assert.equal(await save({ ...input, expectedVersion: before.updatedAt.toISOString() }), id);
      const restored = await getSupplierInvoiceById(id, ctx, s.projectId);
      assert.deepEqual([restored.referencedSupplierInvoiceId, restored.purchaseOrderId, restored.lines[0]?.purchaseOrderLineId], [bill.id, first.id, first.lines[0]!.id]);
      assert.deepEqual([restored.status, restored.subtotal, restored.taxAmount, restored.iibbPerceptionAmount, restored.totalAmount],
        ["DRAFT", "33.39", "7.01", "1.00", "41.40"]);
      assert.equal((await getPayableBySupplierInvoiceId(bill.id, ctx, s.projectId))?.balanceDue, "201.41");
      assert.equal(await prisma.payableCreditApplication.count({ where: { payableId: debt.id } }), 0);
      await assert.rejects(issueSupplierCreditNote(id, ctx, s.projectId, before.updatedAt.toISOString()), isConflict);
      const results = await Promise.allSettled([1, 2].map(() => issueSupplierCreditNote(id, ctx, s.projectId, restored.updatedAt.toISOString())));
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      assert.ok(results.some(r => r.status === "rejected" && isConflict(r.reason)));
      assert.equal(await save(input), id);
      const balance = await getPayableBySupplierInvoiceId(bill.id, ctx, s.projectId);
      assert.deepEqual([balance?.id, balance?.originalAmount, balance?.paidAmount, balance?.creditedAmount, balance?.balanceDue],
        [debt.id, "351.41", "150.00", "41.40", "160.01"]);
      const applied = await prisma.payableCreditApplication.findMany({ where: { payableId: debt.id } });
      assert.deepEqual(applied.map(row => [row.creditNoteSupplierInvoiceId, row.status, row.amount.toFixed(2)]), [[id, "CONFIRMED", "41.40"]]);
      for (const [po, shouldAppear] of [[first, true], [second, false]] as const) {
        assert.equal((await listSupplierInvoicesByPurchaseOrder(po.id, ctx)).some(document => document.id === id), shouldAppear);
      }
      assert.equal(await prisma.payable.count({ where }), 1);
      assert.equal(await prisma.payment.count({ where }), 1);
      assert.deepEqual((await prisma.accountMovement.findMany({ where })).map(m => [m.sourceId, m.amount.toFixed(2)]), [[one.id, "150.00"]]);
      assert.deepEqual((await summaries()).map(row => [row.invoicedAmount, row.lineMatches[0]?.receivedQty, row.lineMatches[0]?.invoicedQty]),
        [["121.21", "3.0000", "3.0000"], ["221.19", "1.0000", "1.0000"]]);
      await assert.rejects(save({ ...input, quantity: "3", idempotencyKey: randomUUID() }), isConflict);
      await assert.rejects(save({ ...input, perception: "2.01", idempotencyKey: randomUUID() }), isConflict);
      const residualId = await save({ ...input, quantity: "2", perception: "2.00", idempotencyKey: randomUUID() });
      const residual = await getSupplierInvoiceById(residualId, ctx, s.projectId);
      assert.deepEqual([residual.subtotal, residual.taxAmount, residual.totalAmount], ["66.78", "14.03", "82.81"]);
    });

    await t.test("a unit price debit on the second order opens its own payable and preserves the credited invoice", async () => {
      const source = issued.lines.find(line => line.purchaseOrderLineId === second.lines[0]!.id)!;
      const original = await getPayableBySupplierInvoiceId(bill.id, ctx, s.projectId);
      assert.equal(original?.balanceDue, "160.01");
      const input = { sourceInvoiceLineId: source.id, unitPriceDifference: "10.05", idempotencyKey: randomUUID(), expectedVersion: null as string | null };
      const save = (data: typeof input) => saveConsolidatedSupplierPriceDebit(bill.id, s.projectId, data, ctx);
      for (const invalid of ["0", "-10.00", "10.00001", "0.0001"]) await assert.rejects(save({ ...input, unitPriceDifference: invalid }), { code: "VALIDATION" });
      await assert.rejects(save({ ...input, sourceInvoiceLineId: randomUUID() }), isConflict);
      await assert.rejects(saveConsolidatedSupplierPriceDebit(bill.id, s.projectId, input, { ...ctx, roles: ["VIEWER"] }), denied);
      assert.equal(await prisma.supplierInvoice.count({ where: { ...where, documentKind: "DEBIT_NOTE" } }), 0);

      const [id, replay] = await Promise.all([save(input), save(input)]);
      assert.equal(id, replay);
      const draft = await getSupplierInvoiceById(id, ctx, s.projectId);
      assert.deepEqual([draft.status, draft.subtotal, draft.taxAmount, draft.totalAmount], ["DRAFT", "10.05", "1.06", "11.11"]);
      assert.equal(await getPayableBySupplierInvoiceId(id, ctx, s.projectId), null);
      const reviewed = { ...input, unitPriceDifference: "10.00", expectedVersion: draft.updatedAt.toISOString() };
      assert.equal(await save(reviewed), id);
      await assert.rejects(save({ ...input, unitPriceDifference: "9.00" }), isConflict);
      await assert.rejects(updateSupplierInvoice(id, { lines: [lines[0]!] }, ctx, s.projectId), isConflict);
      await assert.rejects(issueSupplierDebitNote(id, ctx, s.projectId, reviewed.expectedVersion), isConflict);
      const restored = await getSupplierInvoiceById(id, ctx, s.projectId);
      assert.deepEqual([restored.referencedSupplierInvoiceId, restored.purchaseOrderId, restored.lines[0]?.purchaseOrderLineId],
        [bill.id, second.id, second.lines[0]!.id]);
      assert.deepEqual([restored.subtotal, restored.taxAmount, restored.iibbPerceptionAmount, restored.totalAmount], ["10.00", "1.05", "0.00", "11.05"]);

      const issuedNotes = await Promise.allSettled([1, 2].map(() => issueSupplierDebitNote(id, ctx, s.projectId, restored.updatedAt.toISOString())));
      assert.equal(issuedNotes.filter(result => result.status === "fulfilled").length, 1);
      assert.ok(issuedNotes.some(result => result.status === "rejected" && isConflict(result.reason)));
      assert.equal(await save(reviewed), id);
      const debitDebt = await getPayableBySupplierInvoiceId(id, ctx, s.projectId);
      assert.ok(debitDebt && debitDebt.id !== debt.id);
      assert.deepEqual([debitDebt.supplierInvoiceId, debitDebt.originalAmount, debitDebt.balanceDue, debitDebt.paidAmount, debitDebt.creditedAmount],
        [id, "11.05", "11.05", "0.00", "0.00"]);
      const parentDebt = await getPayableBySupplierInvoiceId(bill.id, ctx, s.projectId);
      assert.deepEqual([parentDebt?.id, parentDebt?.originalAmount, parentDebt?.paidAmount, parentDebt?.creditedAmount, parentDebt?.balanceDue],
        [debt.id, "351.41", "150.00", "41.40", "160.01"]);
      assert.equal(await prisma.payable.count({ where }), 2);
      assert.equal(await prisma.supplierInvoice.count({ where: { ...where, documentKind: "DEBIT_NOTE" } }), 1);
      assert.equal(await prisma.payment.count({ where }), 1);
      assert.deepEqual((await prisma.accountMovement.findMany({ where })).map(row => [row.sourceId, row.amount.toFixed(2)]), [[one.id, "150.00"]]);
      for (const [po, expected] of [[first, false], [second, true]] as const) {
        assert.equal((await listSupplierInvoicesByPurchaseOrder(po.id, ctx)).some(document => document.id === id), expected);
      }
      assert.deepEqual((await summaries()).map(row => [row.invoicedAmount, row.lineMatches[0]?.receivedQty, row.lineMatches[0]?.invoicedQty, row.paidAmount]),
        [["121.21", "3.0000", "3.0000", "0.00"], ["221.19", "1.0000", "1.0000", "0.00"]]);

      // Once the shared invoice is settled, only the second order has the outstanding debit.
      const finalPayment = await createPayment({ ...payment, amount: "160.01", idempotencyKey: randomUUID() }, ctx, s.projectId);
      assert.deepEqual((await summaries()).map(row => row.allIssuedInvoicesSettled), [true, false]);
      const debitPayment = await createPayment({ ...payment, payableId: debitDebt.id, amount: "11.05", idempotencyKey: randomUUID() }, ctx, s.projectId);
      assert.deepEqual((await summaries()).map(row => [row.allIssuedInvoicesSettled, row.paidAmount]), [[true, "0.00"], [true, "11.05"]]);
      await cancelPayment(finalPayment.id, ctx, s.projectId, "Restablecer el pago parcial de la prueba");
      await cancelPayment(debitPayment.id, ctx, s.projectId, "Restablecer la deuda de la ND");
    });

    await t.test("cancels both obligations, preserves receipts and makes each line available exactly once", async () => {
      const reason = "Reversión para comprobar la refacturación";
      const credit = await prisma.supplierInvoice.findFirstOrThrow({ where: { ...where, referencedSupplierInvoiceId: bill.id, documentKind: "CREDIT_NOTE", status: "ISSUED" } });
      const debit = await prisma.supplierInvoice.findFirstOrThrow({ where: { ...where, referencedSupplierInvoiceId: bill.id, documentKind: "DEBIT_NOTE", status: "ISSUED" } });
      const balance = async (id: string) => {
        const row = await getPayableBySupplierInvoiceId(id, ctx, s.projectId);
        assert.ok(row);
        return [row.status, row.originalAmount, row.paidAmount, row.creditedAmount, row.balanceDue];
      };
      const inventory = () => prisma.stockMovement.findMany({ where, orderBy: { id: "asc" } });
      const stock = await inventory();
      const noteBlock = { code: "CONFLICT", message: /notas de crédito o débito emitidas/ };
      await assert.rejects(cancelBill(), noteBlock);
      assert.equal((await balance(bill.id))[4], "160.01");
      assert.equal((await balance(debit.id))[4], "11.05");
      await cancelSupplierInvoice(debit.id, ctx, s.projectId, reason);
      assert.deepEqual(await balance(debit.id), ["CANCELLED", "11.05", "0.00", "0.00", "0.00"]);
      await cancelPayment(one.id, ctx, s.projectId, reason);
      assert.equal((await balance(bill.id))[4], "310.01");
      await assert.rejects(cancelBill(), noteBlock); // Only the credit note is still active.
      await cancelSupplierCreditNote(credit.id, ctx, s.projectId, reason);
      assert.equal((await balance(bill.id))[4], "351.41");
      assert.equal(await prisma.accountMovement.count({ where: { ...where, status: "CONFIRMED" } }), 0);
      assert.equal(await prisma.payableCreditApplication.count({ where: { payableId: debt.id, status: "CONFIRMED" } }), 0);
      await Promise.all([cancelBill(), cancelBill()]);
      assert.deepEqual(await balance(bill.id), ["CANCELLED", "351.41", "0.00", "0.00", "0.00"]);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: bill.id, action: "supplier_invoice.cancelled" } }), 1);
      assert.equal(await prisma.supplierInvoiceOrderAllocation.count({ where: { tenantId, invoiceId: bill.id } }), 2);
      const preview = () => Promise.all([first, second].map(po => getPurchaseOrderInvoiceDraftPreview(po.id, s.projectId, ctx)));
      const released = await preview();
      assert.deepEqual(released.map(row => row.lines.map(line => new Prisma.Decimal(line.quantity).toString())), [["3"], ["1"]]);
      assert.deepEqual(released.map(({ summary }) => [summary.invoicedAmount, summary.draftReservedAmount]), [["0.00", "0.00"], ["0.00", "0.00"]]);
      const replacement = await createSupplierInvoice(input, ctx, { orderAllocations: allocations });
      assert.notEqual(replacement.id, bill.id);
      await assert.rejects(createSupplierInvoice(input, ctx, { orderAllocations: allocations }), isConflict);
      assert.equal((await issueSupplierInvoice(replacement.id, ctx, s.projectId, replacement.updatedAt.toISOString())).totalAmount, "351.41");
      assert.deepEqual((await preview()).map(row => row.lines), [[], []]);
      assert.deepEqual((await summaries()).map(row => [row.lineMatches[0]?.receivedQty, row.lineMatches[0]?.invoicedQty, row.invoicedAmount]),
        [["3.0000", "3.0000", "121.21"], ["1.0000", "1.0000", "221.19"]]);
      assert.deepEqual(await inventory(), stock);
      const active = await prisma.payable.findMany({ where: { ...where, status: { not: "CANCELLED" } } });
      assert.deepEqual(active.map(row => [row.supplierInvoiceId, row.originalAmount.toFixed(2)]), [[replacement.id, "351.41"]]);
    });
  });

});
