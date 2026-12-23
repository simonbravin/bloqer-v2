/** Maintained AG-06 integration checks. Explicit isolated DB guard runs before writes. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import { Prisma, prisma, type PurchaseOrderStatus } from "@bloqer/database";
import { createTreasuryAccountSchema, procurementDocumentReview as reviewed, type DocumentIntakeOrderReview, type DocumentIntakeFiscalReview } from "@bloqer/validators";

import { buildAiExecutionContext } from "../ai/context";
import { createDefaultBloqerAiToolRegistry } from "../ai/create-default-registry";
import { getPayableBySupplierInvoiceId } from "../ap/payable.service";
import { getFieldHome } from "../field/field-home.service";
import { buildFieldPendingExport } from "../field/field-pending-export.service";
import { previewPurchaseOrderClosure } from "./purchase-order-closure.service";
import { getMyFieldPendingCounts, getMyFieldPendingItems } from "../field/field-pending.service";
import { buildProjectOperationalListExport } from "../report-exports/operational-list-export.service";
import { getProjectProcurementHub } from "./project-procurement-hub.service";
import { getProjectProcurementFollowUp } from "./project-procurement-follow-up.service";
import { runPurchaseOrderReceivedWithoutInvoiceAlert } from "./procurement-overdue-alerts.service";
import { getSupplierAccount } from "../ap/supplier-account.service";
import { getSupplierAdvanceStatement } from "../ap/supplier-advance-statement.service";
import { refundSupplierAdvance, registerSupplierAdvance, reverseSupplierAdvanceMovement, verifySupplierAdvanceAttempt } from "../ap/register-supplier-advance.service";
import { registerApExpense } from "../ap/register-ap-expense.service";
import { getPayableAgingReport } from "../aging/aging.service";
import { getProjectCashPositionProjection } from "../project-cash-flow/project-cash-position-projection.service";
import { prepareDocumentIntake, saveDocumentIntakeReview, finalizeDocumentIntake } from "../ap/document-intake.service";
import { createProjectOrderInvoice, updateProjectInvoiceOrderShares } from "../ap/project-order-invoice.service";
import { cancelPayment, createPayment } from "../ap/payment.service";
import { cancelSupplierCreditNote, createSupplierCreditNoteFromInvoice, createSupplierDebitNoteFromInvoice, issueSupplierCreditNote, issueSupplierDebitNote, saveConsolidatedSupplierCredit, saveConsolidatedSupplierPriceDebit } from "../ap/credit-debit-note.service";
import { createSupplierInvoiceDraftFromPurchaseOrder, getPurchaseOrderInvoiceDraftPreview, getPurchaseOrderBillingSummary, listSupplierInvoicesByPurchaseOrder } from "../ap/supplier-invoice-from-po.service";
import { cancelSupplierInvoice, createSupplierInvoice, getSupplierInvoiceById, issueSupplierInvoice, recoverSupplierInvoiceAttempt, updateSupplierInvoice } from "../ap/supplier-invoice.service";
import { createTreasuryAccount } from "../treasury/treasury-account.service";
import { getAccountBalance } from "../treasury/balance.service";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { clearProjectAccessModeCache } from "../security/access";
import { ServiceError, type ServiceContext } from "../types";
import { getStockBalance } from "../inventory/stock-balance.service";
import { updateProduct, getProductById } from "../inventory/product.service";
import { budgetBaselineForPurchaseLine } from "./procurement-budget-baseline";
import { reviewQuoteAward } from "./fixtures/review-quote-award";
import { createProcurementQuote, updateProcurementQuote } from "./procurement-quote.service";
import { createPurchaseRequest, submitPurchaseRequest } from "./purchase-request.service";
import { createPurchaseOrderFromQuoteLines } from "./purchase-request-to-po.service";
import { createPurchaseOrdersFromAwards } from "./purchase-request-to-po.service";
import { calcLine } from "./purchase-order-calc.service";
import { approvePurchaseOrder, authorizeAndCommitPurchaseOrder, confirmPurchaseOrder, getPurchaseOrderApprovalAvailability, returnPurchaseOrder, submitPurchaseOrder, willApproveAutoConfirmPo } from "./purchase-order-workflow.service";
import { getCompanyProcurementSettings } from "./company-procurement-settings.service";
import { cancelPurchaseOrder, createPurchaseOrder, getPurchaseOrderById, listLinkablePurchaseOrders, listProcurementWbsOptions, listPurchaseRequestWbsOptions, listPurchaseOrdersByProject, updatePurchaseOrder } from "./purchase-order.service";
import { cancelPurchaseReceipt, confirmPurchaseReceipt, countActiveDraftReceiptsForPo, createPurchaseReceipt, findActiveDraftReceiptId, getPoLinesForReceiptForm, getPurchaseReceiptById, listReceiptOrderOptions, listReceiptsByPurchaseOrder, listReceiptsByProject, updatePurchaseReceipt } from "./purchase-receipt.service";

const isConflict = (error: unknown) => error instanceof ServiceError && error.code === "CONFLICT";
const denied = (error: unknown) => error instanceof ServiceError && ["NOT_FOUND", "FORBIDDEN"].includes(error.code);
const live = process.env.BLOQER_AUDIT_LIVE === "1";
const approvalReview = (order: Parameters<typeof reviewed>[0], willAutoConfirm = false) => ({ ...reviewed(order), willAutoConfirm });

describe("AG-06 OC and receipts: isolated SQL scope, currency and physical integrity", { skip: !live, concurrency: false }, () => {
  const tenantId = randomUUID(), foreignTenantId = randomUUID(), companyId = randomUUID(), otherCompanyId = randomUUID(), foreignCompanyId = randomUUID();
  const actorId = randomUUID(), secondActorId = randomUUID(), pmId = randomUUID(), contactId = randomUUID();
  const buyerId = randomUUID(), otherOwnerId = randomUUID();
  const userIds = [actorId, secondActorId, pmId, buyerId, otherOwnerId];
  const productId = randomUUID(), otherProductId = randomUUID(), foreignProductId = randomUUID(), warehouseId = randomUUID(), foreignWarehouseId = randomUUID();
  const ctx: ServiceContext = { tenantId, companyId, actorUserId: actorId, roles: ["OWNER"] };
  const global: ServiceContext = { ...ctx, companyId: null, actorUserId: secondActorId };
  const other: ServiceContext = { ...ctx, companyId: otherCompanyId, actorUserId: otherOwnerId };
  const buyer: ServiceContext = { ...ctx, actorUserId: buyerId, roles: ["PROCUREMENT"] };
  const foreign: ServiceContext = { ...ctx, tenantId: foreignTenantId, companyId: foreignCompanyId };
  const pm: ServiceContext = { ...ctx, actorUserId: pmId, roles: ["PROJECT_MANAGER"] };
  const day = new Date("2026-11-04T00:00:00.000Z"), date = "2026-11-04";
  let verified = false;

  before(async () => {
    await assertAuditDatabaseIdentity(prisma); verified = true; clearProjectAccessModeCache();
    await prisma.$transaction(async (tx) => {
      await tx.tenant.createMany({ data: [tenantId, foreignTenantId].map((id) => ({ id, slug: `audit-orders-${id}`, name: "Synthetic AG06 orders", projectAccessMode: "MEMBERSHIP_SCOPED" as const })) });
      await tx.company.createMany({ data: [{ id: companyId, tenantId, name: "Synthetic company A" }, { id: otherCompanyId, tenantId, name: "Synthetic company B" }, { id: foreignCompanyId, tenantId: foreignTenantId, name: "Synthetic foreign company" }] });
      await tx.user.createMany({ data: userIds.map((id) => ({ id, email: `audit-orders-${id}@example.test`, name: "Synthetic audit actor", status: "ACTIVE" as const })) });
      await tx.userMembership.createMany({ data: [
        { tenantId, companyId, userId: actorId, roles: ["OWNER"] }, { tenantId, companyId: null, userId: secondActorId, roles: ["OWNER"] },
        { tenantId, companyId, userId: buyerId, roles: ["PROCUREMENT"] },
        { tenantId, companyId: otherCompanyId, userId: otherOwnerId, roles: ["OWNER"] },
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
        await tx.user.deleteMany({ where: { id: { in: userIds } } });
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

  it("T17 removes both covered orders from Pendientes and Field after a single consolidated issue", async () => {
    const s = await scope(), product = await unitProduct("un");
    const orders = [await order(s, { productId: product.id }), await order(s, { productId: product.id })];
    for (const po of orders) await confirmPurchaseReceipt((await draft(po, ["1"], warehouseId)).id, ctx);
    const pending = async () => (await getMyFieldPendingCounts(ctx, { projectId: s.projectId })).purchaseOrdersToInvoice;
    assert.equal(await pending(), 2);
    const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
      name: "Synthetic cash", type: "CASH", currency: "ARS", openingBalance: "500",
    }), ctx);
    const { id } = await createProjectOrderInvoice(s.projectId, {
      idempotencyKey: randomUUID(), supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A", iibbPerceptionRate: "3", reviewedTotal: "20.60",
      allocations: orders.map(po => ({ purchaseOrderId: po.id, perceptionAmount: "0.30" })),
      lines: orders.map(po => ({ purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id, quantity: "1" })),
      payNow: { accountId: account.id, paymentDate: date, payFullBalance: true, idempotencyKey: randomUUID(), reference: null },
    }, ctx);
    const totals = await Promise.all(orders.map(po => getPurchaseOrderBillingSummary(po.id, ctx)));
    assert.ok(totals.every(row => row.hasIssuedConsolidatedInvoice && row.pendingToInvoice === "0.00" &&
      row.invoicedAmount === "10.00" && row.paidAmount === "0.00" && row.sharedPayables?.length === 1));
    assert.equal(await pending(), 0);
    const home = await getFieldHome(ctx, { requiredProjectId: s.projectId });
    assert.equal(home.pendingCounts.purchaseOrdersToInvoice, 0);
    const hub = await getProjectProcurementHub(s.projectId, ctx);
    assert.equal(hub.purchaseOrders.partiallyReceived, 2); // Still open for delivery, already invoiced for what arrived.
    assert.equal((await getStockBalance({ tenantId, warehouseId, productId: product.id })).toFixed(4), "2.0000");
    const [bills, payments, receipts] = await Promise.all((["supplier-invoices", "payments", "purchase-receipts"] as const)
      .map(kind => buildProjectOperationalListExport(s.projectId, kind, {}, ctx)));
    assert.deepEqual(bills!.rows.map(row => row.total), ["20.60"]);
    assert.deepEqual(payments!.rows.map(row => row.amount), ["20.60"]);
    assert.equal(receipts!.rows.length, 2);
    assert.equal((await buildProjectOperationalListExport(s.projectId, "supplier-invoices", {}, other)).rows.length, 0);
    const follow = await getProjectProcurementFollowUp(s.projectId, ctx);
    assert.equal(follow.rows.length, 2);
    assert.ok(follow.rows.every(row => row.billing?.pendingToInvoice === "0.00" && row.billing.allReceivedInvoiceLinesIssued));
    const agent = createDefaultBloqerAiToolRegistry();
    const answer = await agent.execute(buildAiExecutionContext({ service: ctx, currentProjectId: s.projectId }),
      { id: randomUUID(), name: "get_purchase_order_billing", argumentsJson: JSON.stringify({ number: orders[0]!.number }) });
    assert.ok(!answer.isError, answer.content);
    assert.equal(JSON.parse(answer.content).data.pendingToInvoice, "0.00");
    assert.equal(JSON.parse(answer.content).data.hasPendingLines, false);
    assert.equal(await prisma.payable.count({ where: { tenantId, supplierInvoiceId: id } }), 1);
    assert.equal(await prisma.payment.count({ where: { tenantId, supplierInvoiceId: id } }), 1);
    await runPurchaseOrderReceivedWithoutInvoiceAlert(ctx);
    assert.equal(await prisma.notification.count({ where: { tenantId, type: "PURCHASE_ORDER_RECEIVED_WITHOUT_INVOICE",
      linkedEntityId: { in: orders.map(po => po.id) } } }), 0);
  });

  it("T17 routes both orders to their single draft, then respects partial coverage and cancellation per company and worksite", async () => {
    const s = await scope(), a = await order(s), b = await order(s);
    const sibling = await order(await scope({ projectId: s.projectId, companyId: otherCompanyId }));
    const third = await order(await scope());
    for (const po of [a, b, third]) await confirmPurchaseReceipt((await draft(po, ["2"])).id, ctx);
    const foreignReceipt = await createPurchaseReceipt({ purchaseOrderId: sibling.id, warehouseId: null, receiptDate: date,
      idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: sibling.lines[0]!.id, quantityReceived: "1" }] }, other);
    await confirmPurchaseReceipt(foreignReceipt.id, other);
    const list = async (actor: ServiceContext) => {
      const result = await getMyFieldPendingItems(actor, { projectId: s.projectId, complete: true });
      const items = result.items.filter(row => row.entityType === "PURCHASE_ORDER_INVOICE");
      assert.equal(result.counts.purchaseOrdersToInvoice, items.length);
      return items;
    };
    const { id } = await createProjectOrderInvoice(s.projectId, {
      idempotencyKey: randomUUID(), supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A", iibbPerceptionRate: "0", reviewedTotal: "30.00",
      allocations: [a, b].map(po => ({ purchaseOrderId: po.id, perceptionAmount: "0.00" })),
      lines: [a, b].map((po, i) => ({ purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id, quantity: i ? "1" : "2" })),
    }, ctx);
    const pending = await list(ctx);
    assert.equal(pending.length, 2);
    assert.ok(pending.every(row => row.actionLabel === "Completar factura" && row.href === "/proyectos/" + s.projectId + "/facturas-proveedor/" + id));
    assert.deepEqual((await list(other)).map(row => row.entityId), [sibling.id]);
    assert.equal((await list(global)).length, 3);
    assert.equal((await getPurchaseOrderBillingSummary(a.id, ctx)).draftReservedAmount, "20.00");
    const revision = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id } });
    await issueSupplierInvoice(id, ctx, s.projectId, revision.updatedAt.toISOString());
    assert.deepEqual((await list(ctx)).map(row => [row.entityId, row.statusLabel]), [[b.id, "Recepción con facturación pendiente"]]);
    assert.deepEqual(new Set((await list(global)).map(row => row.entityId)), new Set([b.id, sibling.id]));
    assert.equal((await getPurchaseOrderBillingSummary(b.id, ctx)).pendingToInvoice, "10.00");
    await runPurchaseOrderReceivedWithoutInvoiceAlert(ctx);
    const overdue = () => prisma.notification.findMany({ where: { tenantId, type: "PURCHASE_ORDER_RECEIVED_WITHOUT_INVOICE",
      linkedEntityId: { in: [a.id, b.id, sibling.id] } }, select: { linkedEntityId: true, recipientUserId: true, companyId: true } });
    // D-097 stops the missing-invoice alert at the first issued invoice. Pendientes keeps uncovered quantities.
    assert.deepEqual(await overdue(), []);
    await cancelSupplierInvoice(id, ctx, s.projectId, "T17 cancelar consolidada");
    const restored = await list(ctx);
    assert.equal(restored.length, 2);
    assert.ok(restored.every(row => row.actionLabel === "Registrar factura" && !row.href.includes(id)));
    await runPurchaseOrderReceivedWithoutInvoiceAlert(ctx);
    const notices = await overdue();
    assert.deepEqual(new Set(notices.map(row => row.linkedEntityId)), new Set([a.id, b.id]));
    assert.ok(notices.every(row => row.companyId === companyId && row.recipientUserId !== otherOwnerId));
  });

  it("T17 distinguishes a price difference from available units and shows the common debt once in closure", async () => {
    const s = await scope(), a = await order(s), b = await order(s);
    for (const po of [a, b]) await confirmPurchaseReceipt((await draft(po, ["1"])).id, ctx);
    const bill = await createSupplierInvoice({
      projectId: s.projectId, supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A", currency: "ARS", iibbPerceptionRate: "0",
      lines: [a, b].map((po, i) => ({ description: "One delivered unit", wbsNodeId: s.wbsId,
        purchaseOrderLineId: po.lines[0]!.id, quantity: "1", unitPrice: i ? "10" : "9", taxRate: "0", discountPct: "0", sortOrder: i })),
    }, ctx, { orderAllocations: [a, b].map(po => ({ purchaseOrderId: po.id, perceptionAmount: "0.00" })) });
    const invoice = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: bill.id } });
    await issueSupplierInvoice(bill.id, ctx, s.projectId, invoice.updatedAt.toISOString());
    const summary = await getPurchaseOrderBillingSummary(a.id, ctx);
    assert.equal(summary.pendingToInvoice, "1.00");
    assert.equal(summary.allReceivedInvoiceLinesIssued, true);
    assert.equal(summary.allReceivedAmountIssued, false);
    assert.deepEqual(summary.pendingInvoiceLineIds, []);
    assert.equal((await getMyFieldPendingCounts(ctx, { projectId: s.projectId })).purchaseOrdersToInvoice, 0);
    for (const po of [a, b]) {
      const closure = await previewPurchaseOrderClosure(po.id, ctx);
      assert.match(closure.blockedReason ?? "", /varias órdenes/);
      assert.deepEqual(closure.invoices.map(row => [row.id, row.totalAmount, row.outstandingAmount, row.orderAmount]),
        [[bill.id, "19.00", "19.00", po === a ? "9.00" : "10.00"]]);
      assert.ok(!closure.warnings.some(warning => warning.includes("superan")));
    }
    await assert.rejects(previewPurchaseOrderClosure(a.id, other), denied);
    const answer = await createDefaultBloqerAiToolRegistry().execute(
      buildAiExecutionContext({ service: ctx, currentProjectId: s.projectId }),
      { id: randomUUID(), name: "get_purchase_order_billing", argumentsJson: JSON.stringify({ number: a.number }) });
    assert.ok(!answer.isError, answer.content);
    const data = JSON.parse(answer.content).data;
    assert.equal(data.hasPendingLines, false);
    assert.match(data.coverageNote, /diferencia de importe/i);
  });

  it("T18 identifies pending orders and exports for the same number on a shared site, excluding another site", async () => {
    const s = await scope(), b = await scope({ projectId: s.projectId, companyId: otherCompanyId });
    const first = await order(s), second = await order(b), outside = await order(await scope());
    const number = Math.max(first.number, second.number, outside.number) + 1;
    for (const po of [first, second]) await prisma.purchaseOrder.update({ where: { id: po.id }, data: { number } });
    const code = "OC-" + String(number).padStart(3, "0");
    const query = { proyecto: s.projectId, grupo: "compras", search: code };
    const both = await buildFieldPendingExport(query, global);
    assert.deepEqual(both.items.map(item => item.title).sort(), [code + " · Synthetic company A", code + " · Synthetic company B"]);
    assert.deepEqual(both.rows.map(row => [row.document, row.company]).sort(), [[code, "Synthetic company A"], [code, "Synthetic company B"]]);
    assert.deepEqual((await buildFieldPendingExport({ ...query, search: "Synthetic company B" }, global)).items.map(item => item.entityId), [second.id]);
    for (const actor of [ctx, other]) {
      const scoped = await buildFieldPendingExport(query, actor);
      assert.deepEqual(scoped.items.map(item => [item.title, item.entityId]), [[code, actor === ctx ? first.id : second.id]]);
      assert.ok(!scoped.rows.some(row => row.company));
    }
  });

  it("T17 never offers a replacement or sends an alert for a damaged consolidated invoice, even in a single-company batch", async () => {
    const s = await scope(), anotherSite = await scope(), a = await order(s), b = await order(s);
    for (const po of [a, b]) await confirmPurchaseReceipt((await draft(po, ["1"])).id, ctx);
    const { id } = await createProjectOrderInvoice(s.projectId, {
      idempotencyKey: randomUUID(), supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A", iibbPerceptionRate: "0", reviewedTotal: "20.00",
      allocations: [a, b].map(po => ({ purchaseOrderId: po.id, perceptionAmount: "0.00" })),
      lines: [a, b].map(po => ({ purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id, quantity: "1" })),
    }, ctx);
    try {
      for (const change of [{ companyId: otherCompanyId, projectId: s.projectId }, { companyId, projectId: anotherSite.projectId }]) {
        await prisma.supplierInvoice.update({ where: { id }, data: change });
        await assert.rejects(getPurchaseOrderBillingSummary(a.id, ctx), isConflict);
        for (const actor of [ctx, global]) {
          const list = await getMyFieldPendingItems(actor, { projectId: s.projectId, complete: true });
          assert.equal(list.counts.purchaseOrdersToInvoice, 0);
          assert.ok(!list.items.some(item => item.entityType === "PURCHASE_ORDER_INVOICE" || item.href.includes(id)));
        }
        await runPurchaseOrderReceivedWithoutInvoiceAlert(ctx);
        assert.equal(await prisma.notification.count({ where: { tenantId, type: "PURCHASE_ORDER_RECEIVED_WITHOUT_INVOICE",
          linkedEntityId: { in: [a.id, b.id] } } }), 0);
      }
    } finally {
      await prisma.supplierInvoice.update({ where: { id }, data: { companyId, projectId: s.projectId } });
    }
    assert.equal((await getMyFieldPendingCounts(ctx, { projectId: s.projectId })).purchaseOrdersToInvoice, 2);
  });

  it("T17 never exposes the balance of a payable whose company or project differs from the invoiced order", async () => {
    const s = await scope(), a = await order(s), b = await order(s);
    for (const po of [a, b]) await confirmPurchaseReceipt((await draft(po, ["1"])).id, ctx);
    const { id } = await createProjectOrderInvoice(s.projectId, {
      idempotencyKey: randomUUID(), supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A", iibbPerceptionRate: "0", reviewedTotal: "20.00",
      allocations: [a, b].map(po => ({ purchaseOrderId: po.id, perceptionAmount: "0.00" })),
      lines: [a, b].map(po => ({ purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id, quantity: "1" })),
    }, ctx);
    const revision = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id } });
    await issueSupplierInvoice(id, ctx, s.projectId, revision.updatedAt.toISOString());
    const debt = await prisma.payable.findFirstOrThrow({ where: { tenantId, supplierInvoiceId: id } });
    try {
      for (const change of [{ companyId: otherCompanyId, projectId: s.projectId }, { companyId, projectId: (await scope()).projectId }]) {
        await prisma.payable.update({ where: { id: debt.id }, data: change });
        await assert.rejects(getPurchaseOrderBillingSummary(a.id, global), isConflict);
        await assert.rejects(listSupplierInvoicesByPurchaseOrder(a.id, global), isConflict);
      }
    } finally {
      await prisma.payable.update({ where: { id: debt.id }, data: { companyId, projectId: s.projectId } });
    }
    assert.equal((await listSupplierInvoicesByPurchaseOrder(a.id, ctx))[0]?.payable?.balanceDue, "20.00");
    const warehouse: ServiceContext = { ...ctx, roles: ["WAREHOUSE"] };
    await assert.rejects(listSupplierInvoicesByPurchaseOrder(a.id, warehouse), denied);
    await prisma.projectMembership.create({ data: { tenantId, projectId: s.projectId, userId: warehouse.actorUserId } });
    assert.equal((await listSupplierInvoicesByPurchaseOrder(a.id, warehouse))[0]?.payable, null);
  });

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

  it("T02 recovers a lost direct order response once, even concurrently or after a later edit", async () => {
    const a = await scope(), idempotencyKey = randomUUID();
    const input = { ...directInput(a), idempotencyKey };
    const save = () => createPurchaseOrder(input, ctx, companyId);
    const [first, second] = await Promise.all([save(), save()]);
    assert.equal(first.id, idempotencyKey);
    assert.equal(second.id, first.id);
    assert.equal(second.lines[0]?.id, first.lines[0]?.id);
    const edited = await updatePurchaseOrder(first.id, { notes: "Later revision" }, ctx, reviewed(first));
    assert.equal((await save()).notes, edited.notes);
    await assert.rejects(createPurchaseOrder({ ...input, notes: edited.notes }, ctx, companyId), isConflict);
    await assert.rejects(createPurchaseOrder({ ...input, lines: [{ ...input.lines[0]!, unitPrice: "15" }] }, ctx, companyId), isConflict);
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: a.projectId } }), 1);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: first.id, action: "purchase_order.created" } }), 1);
    const next = await createPurchaseOrder({ ...input, idempotencyKey: randomUUID() }, ctx, companyId);
    assert.notEqual(next.id, first.id);
    assert.equal(next.number, first.number + 1);
  });

  it("T02 rejects a key belonging to another actor, company, project or an unverified legacy order", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId }), c = await scope();
    const idempotencyKey = randomUUID(), input = { ...directInput(a), idempotencyKey };
    await createPurchaseOrder(input, ctx, companyId);
    await assert.rejects(createPurchaseOrder(input, { ...global, companyId }, companyId), isConflict);
    await assert.rejects(createPurchaseOrder({ ...directInput(b), idempotencyKey }, other, otherCompanyId), isConflict);
    await assert.rejects(createPurchaseOrder({ ...directInput(c), idempotencyKey }, ctx, companyId), isConflict);
    await assert.rejects(createPurchaseOrder(input, foreign, foreignCompanyId), denied);
    const legacy = await createPurchaseOrder(directInput(a), ctx, companyId);
    await assert.rejects(createPurchaseOrder({ ...input, idempotencyKey: legacy.id }, ctx, companyId), isConflict);
    const where = { userId_tenantId: { userId: actorId, tenantId } };
    try {
      await assert.rejects(interleaveAfterPreview(
        () => createPurchaseOrder(input, ctx, companyId),
        () => prisma.userMembership.update({ where, data: { roles: ["VIEWER"] } }),
      ), denied);
    } finally {
      await prisma.userMembership.update({ where, data: { roles: ["OWNER"] } });
    }
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: { in: [a.projectId, c.projectId] } } }), 2);
    assert.equal((await createPurchaseOrder(input, ctx, companyId)).id, idempotencyKey);
  });

  it("applies a changed request threshold under the company lock before numbering a new direct order", async () => {
    const target = await scope();
    const setThreshold = (amount: string) => prisma.companyProcurementSettings.update({
      where: { companyId }, data: { purchaseRequestRequiredAboveArs: amount },
    });
    try {
      await assert.rejects(() => interleaveAfterPreview(
        () => createPurchaseOrder(directInput(target), ctx, companyId),
        () => setThreshold("10"),
      ), isConflict);
      assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: target.projectId } }), 0);
    } finally {
      await setThreshold("100000000");
    }
  });

  it("rejects foreign company WBS and product references before creating a direct OC", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId });
    await assert.rejects(() => createPurchaseOrder(directInput(b), ctx), denied);
    await assert.rejects(() => createPurchaseOrder(directInput(a, { product: otherProductId }), ctx), isConflict);
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: a.projectId } }), 0);
  });

  it("keeps manual and APU-backed direct orders inside one project when two works share a company", async () => {
    const a = await scope(), b = await scope();
    const options = await listProcurementWbsOptions(a.projectId, ctx);
    assert.deepEqual(options.map((node) => node.id), [a.wbsId]);
    const fromBudget = directInput(a, { product: productId });
    const manual = { ...fromBudget.lines[0]!, productId: null, costAnalysisLineId: null, description: "Manual item", sortOrder: 1 };
    for (const wrongLine of [
      { ...manual, wbsNodeId: b.wbsId },
      { ...manual, costAnalysisLineId: b.materialId },
      { ...manual, wbsNodeId: b.wbsId, costAnalysisLineId: b.materialId },
    ]) {
      await assert.rejects(() => createPurchaseOrder({ ...fromBudget, lines: [...fromBudget.lines, wrongLine] }, ctx, companyId), isConflict);
    }
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: { in: [a.projectId, b.projectId] } } }), 0);
    const saved = await createPurchaseOrder({ ...fromBudget, lines: [...fromBudget.lines, manual] }, ctx, companyId);
    const read = await getPurchaseOrderById(saved.id, ctx);
    assert.equal(read.status, "DRAFT");
    assert.deepEqual(read.lines.map((l) => [l.wbsNodeId, l.costAnalysisLineId, l.productId]), [
      [a.wbsId, a.materialId, productId], [a.wbsId, null, null],
    ]);
    assert.deepEqual((await listPurchaseOrdersByProject(a.projectId, ctx)).map((po) => po.id), [saved.id]);
    assert.equal((await listPurchaseOrdersByProject(b.projectId, ctx)).length, 0);
  });

  it("a shared budget does not reveal or authorize another company's product or follow a company switch", async () => {
    const shared = await scope();
    await prisma.budget.update({ where: { id: shared.budgetId }, data: { companyId: null } });
    await prisma.costAnalysisLine.update({ where: { id: shared.materialId }, data: { productId: otherProductId } });
    for (const read of [listProcurementWbsOptions, listPurchaseRequestWbsOptions]) {
      const options = await read(shared.projectId, ctx);
      const node = options.find((item) => item.id === shared.wbsId)!;
      assert.equal(node.apuLines.find((apu) => apu.id === shared.materialId)?.productId, null);
      assert.equal(node.materialReferences?.find((ref) => ref.id === shared.materialId)?.productId, null);
      assert.ok(!JSON.stringify(options).includes(otherProductId));
      const ownOptions = await read(shared.projectId, other);
      const own = ownOptions.find((item) => item.id === shared.wbsId)!;
      assert.equal(own.apuLines.find((apu) => apu.id === shared.materialId)?.productId, otherProductId);
      assert.equal(own.materialReferences?.find((ref) => ref.id === shared.materialId)?.productId, otherProductId);
    }
    await assert.rejects(() => createPurchaseOrder(directInput(shared, { product: otherProductId }), ctx, companyId), isConflict);
    await assert.rejects(() => createPurchaseOrder(directInput(shared), other, companyId), isConflict);
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: shared.projectId } }), 0);
    const saved = await createPurchaseOrder(directInput(shared, { product: otherProductId }), other, otherCompanyId);
    assert.equal(saved.lines[0]?.productId, otherProductId);
    assert.equal((await listPurchaseOrdersByProject(shared.projectId, ctx)).length, 0);
    await assert.rejects(() => getPurchaseOrderById(saved.id, ctx), denied);
  });

  it("filters inactive and unavailable inventory links at the picker and at write time without losing the APU", async () => {
    const s = await scope(), product = await unitProduct("un");
    await prisma.costAnalysisLine.update({ where: { id: s.materialId }, data: { productId: product.id } });
    const input = directInput(s, { product: product.id });
    const expectCatalog = async (expected: string | null) => {
      const [node] = await listProcurementWbsOptions(s.projectId, ctx);
      assert.equal(node?.apuLines.find((line) => line.id === s.materialId)?.productId, expected);
      assert.equal(node?.directUnitCost, "30.0000");
      assert.deepEqual(node?.materialReferences, [{
        id: s.materialId, description: "Synthetic material", unit: "un", productId: expected,
        unitCost: "10.0000", purchasable: true,
      }]);
    };
    await expectCatalog(product.id);
    await prisma.product.update({ where: { id: product.id }, data: { status: "INACTIVE" } });
    await expectCatalog(null);
    await assert.rejects(() => createPurchaseOrder(input, ctx), isConflict);
    const manual = await createPurchaseOrder(directInput(s), ctx);
    const edit = { lines: [{ ...input.lines[0]!, id: manual.lines[0]!.id }] };
    await assert.rejects(() => updatePurchaseOrder(manual.id, edit, ctx, reviewed(manual)), isConflict);
    await prisma.product.update({ where: { id: product.id }, data: { status: "ACTIVE" } });
    try {
      await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "INVENTORY", isEnabled: false } });
      await expectCatalog(null);
      await assert.rejects(() => createPurchaseOrder(input, ctx), denied);
      await assert.rejects(() => updatePurchaseOrder(manual.id, edit, ctx, reviewed(manual)), denied);
      const [line] = (await getPurchaseOrderById(manual.id, ctx)).lines;
      assert.equal(line?.productId, null);
      assert.equal(line?.costAnalysisLineId, s.materialId);
    } finally {
      await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "INVENTORY" } });
    }
    await expectCatalog(product.id);
    assert.equal((await updatePurchaseOrder(manual.id, edit, ctx, reviewed(manual))).lines[0]?.productId, product.id);
  });

  it("rejects negative IIBB on OC creation and edit before changing totals while accepting zero", async () => {
    const s = await scope(), input = directInput(s);
    await assert.rejects(() => createPurchaseOrder({ ...input, iibbPerceptionRate: "-3" }, ctx), isConflict);
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: s.projectId } }), 0);
    const created = await createPurchaseOrder({ ...input, iibbPerceptionRate: "3" }, ctx);
    assert.equal(created.totalAmount, "10.30");
    await assert.rejects(() => updatePurchaseOrder(created.id, { iibbPerceptionRate: "-0.0001" }, ctx, reviewed(created)), isConflict);
    assert.equal((await getPurchaseOrderById(created.id, ctx)).totalAmount, "10.30");
    const corrected = await updatePurchaseOrder(created.id, { iibbPerceptionRate: "0" }, ctx, reviewed(created));
    assert.equal(corrected.iibbPerceptionRate, "0.0000");
    assert.equal(corrected.totalAmount, "10.00");
  });

  it("rejects a legacy cross-company joined WBS before returning labels or using its cost", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId }), po = await order(a);
    await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { wbsNodeId: b.wbsId, costAnalysisLineId: b.materialId } });
    await assert.rejects(() => getPurchaseOrderById(po.id, ctx), isConflict);
    await assert.rejects(() => submitPurchaseOrder(po.id, ctx, approvalReview(po)), isConflict);
  });

  it("rejects request-line injection into direct OC create and edit without reserving an award", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId }), c = await scope();
    const ownRequest = await request(a), otherCompanyRequest = await request(b, other), otherProjectRequest = await request(c);
    const po = await createPurchaseOrder(directInput(a), ctx), original = await prisma.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id } });
    for (const pr of [ownRequest, otherCompanyRequest, otherProjectRequest]) {
      const injected = { ...directInput(a).lines[0]!, purchaseRequestLineId: pr.lines[0]!.id };
      await assert.rejects(() => createPurchaseOrder({ ...directInput(a), lines: [injected] }, ctx), isConflict);
      await assert.rejects(() => updatePurchaseOrder(po.id, { lines: [{ ...injected, id: po.lines[0]!.id }] }, ctx, reviewed(po)), isConflict);
      assert.equal(await prisma.purchaseOrderLine.count({ where: { purchaseRequestLineId: pr.lines[0]!.id, isActiveAward: true } }), 0);
    }
    assert.deepEqual(await prisma.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id } }), original);
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: a.projectId } }), 1);
  });

  it("rejects a legacy direct OC carrying a foreign SC-line parent before reads or mutation", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId }), pr = await request(b, other), po = await order(a, { status: "DRAFT" });
    await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { purchaseRequestLineId: pr.lines[0]!.id } });
    await assert.rejects(() => getPurchaseOrderById(po.id, ctx), isConflict);
    await assert.rejects(() => updatePurchaseOrder(po.id, { notes: "Must not persist" }, ctx, reviewed(po)), isConflict);
    await assert.rejects(() => submitPurchaseOrder(po.id, ctx, approvalReview(po)), isConflict);
    assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).notes, null);
  });

  it("does not create a non-transferable OC or reserve an item for a historical quote with negative IIBB", async () => {
    const target = await scope(), pr = await request(target);
    await submitPurchaseRequest(pr.id, ctx, reviewed(pr));
    const line = pr.lines[0]!;
    const quote = await createProcurementQuote({
      purchaseRequestId: pr.id, supplierContactId: contactId, currency: "ARS", iibbPerceptionRate: "0", validUntil: "2050-01-01",
      lines: [{ purchaseRequestLineId: line.id, unitPrice: "10", taxRate: "0", discountPct: "0", sortOrder: 0, offerKind: "QUOTED" }],
    }, ctx);
    await prisma.procurementQuote.update({ where: { id: quote.id }, data: { iibbPerceptionRate: "-3" } });
    await assert.rejects(async () => createPurchaseOrderFromQuoteLines(await reviewQuoteAward(quote.id, [line.id]), ctx), /IIBB/);
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: target.projectId } }), 0);
    const after = await prisma.purchaseRequestLine.findUniqueOrThrow({ where: { id: line.id } });
    assert.equal(after.awardedPurchaseOrderId, null);
    assert.equal((await prisma.procurementQuote.findUniqueOrThrow({ where: { id: quote.id } })).iibbPerceptionRate.toString(), "-3");
  });

  it("keeps legitimate awarded SC and quote parent links when editing and committing the OC", async () => {
    const s = await scope(), pr = await request(s); await submitPurchaseRequest(pr.id, ctx, reviewed(pr));
    const quote = await createProcurementQuote({ purchaseRequestId: pr.id, supplierContactId: contactId, currency: "ARS", iibbPerceptionRate: "0", validUntil: "2050-01-01", lines: [{ purchaseRequestLineId: pr.lines[0]!.id, unitPrice: "10", taxRate: "0", discountPct: "0", sortOrder: 0, offerKind: "QUOTED" }] }, ctx);
    const awarded = await createPurchaseOrderFromQuoteLines(await reviewQuoteAward(quote.id, [pr.lines[0]!.id]), ctx), po = await getPurchaseOrderById(awarded.purchaseOrderId, ctx);
    const edited = await updatePurchaseOrder(po.id, { lines: [{ ...directInput(s).lines[0]!, id: po.lines[0]!.id, purchaseRequestLineId: pr.lines[0]!.id }] }, ctx, reviewed(po));
    assert.equal(edited.lines[0]!.purchaseRequestLineId, pr.lines[0]!.id);
    const submitted = await submitPurchaseOrder(po.id, ctx, approvalReview(edited));
    assert.equal(submitted.status, "APPROVED");
    assert.equal((await confirmPurchaseOrder(po.id, ctx, {}, reviewed(submitted))).status, "CONFIRMED");
    const quoteLine = await prisma.procurementQuoteLine.findFirstOrThrow({ where: { procurementQuoteId: quote.id, purchaseRequestLineId: pr.lines[0]!.id } });
    assert.equal((await prisma.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: po.id } })).procurementQuoteLineId, quoteLine.id);
  });

  it("Q-061 awards an upcoming purchase only after the supplier requotes the expired offer", async (t) => {
    const s = await scope();
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-27T12:00:00-03:00") });
    const pr = await request(s);
    await submitPurchaseRequest(pr.id, ctx, reviewed(pr));
    const lineId = pr.lines[0]!.id;
    const offerLine = { purchaseRequestLineId: lineId, unitPrice: "10", taxRate: "21", discountPct: "0", sortOrder: 0, offerKind: "QUOTED" as const };
    const quote = await createProcurementQuote({
      purchaseRequestId: pr.id, supplierContactId: contactId, validUntil: "2026-10-30",
      currency: "ARS", iibbPerceptionRate: "0", notes: "Synthetic supplier offer A", lines: [offerLine],
    }, ctx);
    const award = async () => createPurchaseOrdersFromAwards(pr.id, [
      await reviewQuoteAward(quote.id, [lineId]),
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
    const edited = await interleaveAfterPreview(() => updatePurchaseOrder(created.id, { lines: [{ ...input.lines[0]!, id: created.lines[0]!.id }] }, ctx, reviewed(created)), changeCategory);
    assert.equal(edited.lines[0]!.costType, "LABOR");
    await reset();
    const dominant = await interleaveAfterPreview(() => updatePurchaseOrder(created.id, { lines: [{ ...input.lines[0]!, id: edited.lines[0]!.id, costAnalysisLineId: null }] }, ctx, reviewed(edited)), changeCategory);
    assert.equal(dominant.lines[0]!.costType, "LABOR");
    await reset();
    const explicit = await interleaveAfterPreview(() => updatePurchaseOrder(created.id, { lines: [{ ...input.lines[0]!, id: dominant.lines[0]!.id, costType: "EQUIPMENT" }] }, ctx, reviewed(dominant)), changeCategory);
    assert.equal(explicit.lines[0]!.costType, "EQUIPMENT");
  });

  it("captures native USD FX and uses ARS thresholds while keeping same-currency variance native", async () => {
    const s = await scope({ currency: "USD" });
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { poApprovalThresholdArs: "1000" } });
    try {
      const saved = await createPurchaseOrder(directInput(s, { fxRate: "100.010000" }), ctx);
      assert.equal(saved.totalAmount, "10.00"); assert.equal(saved.fxRate, "100.010000"); assert.equal(saved.totalAmountArs, "1000.10");
      const submitted = await submitPurchaseOrder(saved.id, ctx, approvalReview(saved)); assert.equal(submitted.status, "SUBMITTED");
      await assert.rejects(() => approvePurchaseOrder(saved.id, ctx, approvalReview(submitted)), (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN");
      const approved = await approvePurchaseOrder(saved.id, { ...global, companyId }, approvalReview(submitted)); assert.equal(approved.status, "APPROVED");
      assert.equal(approved.lines[0]!.variancePct, "0.0000");
      const confirmed = await confirmPurchaseOrder(saved.id, ctx, {}, reviewed(approved)); assert.equal(confirmed.status, "CONFIRMED");
    } finally { await prisma.companyProcurementSettings.update({ where: { companyId }, data: { poApprovalThresholdArs: "100000000" } }); }
  });

  it("D-125 keeps a cross-currency purchase but requires its existing no-baseline justification", async () => {
    const s = await scope({ currency: "USD" });
    const saved = await createPurchaseOrder(directInput(s, { currency: "ARS" }), ctx);
    assert.equal(saved.lines[0]!.budgetUnitCostSnapshot, null);
    await assert.rejects(() => submitPurchaseOrder(saved.id, ctx, approvalReview(saved)), isConflict);
    const edited = await updatePurchaseOrder(saved.id, { lines: [{ ...directInput(s).lines[0]!, id: saved.lines[0]!.id, varianceJustification: "Synthetic supplier price; no comparable currency" }] }, ctx, reviewed(saved));
    const submitted = await submitPurchaseOrder(saved.id, ctx, approvalReview(edited));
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
      const submitted = await submitPurchaseOrder(saved.id, ctx, approvalReview(saved));
      assert.equal(submitted.status, "SUBMITTED");
      await prisma.budget.update({ where: { id: s.budgetId }, data: { currency: "USD" } });
      await assert.rejects(() => approvePurchaseOrder(saved.id, global, approvalReview(submitted)), isConflict);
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

  for (const change of ["role", "company", "project", "module"] as const) {
    it("T21 refuses a reversal after a change of " + change + " during a lock wait", async () => {
      const s = await scope(), po = await order(s, { product: true });
      const pending = await draft(po, ["2"], warehouseId);
      const receipt = await confirmPurchaseReceipt(pending.id, ctx);
      const where = { userId_tenantId: { tenantId, userId: buyerId } };
      const assignment = { tenantId, projectId: s.projectId, userId: buyerId };
      await prisma.projectMembership.create({ data: assignment });
      const cancel = () => cancelPurchaseReceipt(receipt.id, buyer, receipt.updatedAt.toISOString());
      let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
      try {
        await prisma.$transaction(async tx => {
          // Exercise both the initial authority check and a later wait after the company lock.
          const [blocker] = await tx.$queryRaw<{ pid: number }[]>(change === "project" || change === "module"
            ? Prisma.sql`SELECT pg_backend_pid() AS pid FROM purchase_receipts WHERE id = ${receipt.id} FOR UPDATE`
            : Prisma.sql`SELECT pg_backend_pid() AS pid FROM projects WHERE id = ${s.projectId} FOR NO KEY UPDATE`);
          assert.ok(blocker);
          outcome = Promise.allSettled([cancel()]);
          const deadline = Date.now() + 8_000;
          while (true) {
            const [state] = await tx.$queryRaw<{ waiting: boolean }[]>`
              SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
            if (state?.waiting) break;
            assert.ok(Date.now() < deadline, "reversal did not reach the document lock");
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          if (change === "project") await tx.projectMembership.deleteMany({ where: assignment });
          else if (change === "module") await tx.tenantModuleSetting.create({ data: { tenantId, moduleKey: "PROCUREMENT", isEnabled: false } });
          else await tx.userMembership.update({ where, data: change === "role" ? { roles: ["VIEWER"] } : { companyId: otherCompanyId } });
        }, { timeout: 15_000 });
        assert.ok(outcome);
        const [result] = await outcome;
        assert.ok(result?.status === "rejected" && denied(result.reason));
        const row = await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: receipt.id } });
        const line = await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } });
        assert.deepEqual([row.status, line.receivedQuantity.toString()], ["CONFIRMED", "2"]);
        assert.equal(await prisma.stockMovement.count({ where: { purchaseReceiptId: receipt.id, status: "CONFIRMED" } }), 1);
        assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: receipt.id, action: "purchase_receipt.cancelled" } }), 0);
      } finally {
        if (outcome) await outcome;
        await prisma.userMembership.update({ where, data: { roles: buyer.roles, companyId } });
        await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "PROCUREMENT" } });
        await prisma.projectMembership.createMany({ data: [assignment], skipDuplicates: true });
      }
      assert.equal((await cancel()).status, "CANCELLED");
    });
  }

  it("T22 denies an unavailable catalog before moving stock but preserves non-stock receipts and reversals", async () => {
    const s = await scope(), product = await unitProduct("un");
    const po = await order(s, { productId: product.id }), receipt = await draft(po, ["2"], warehouseId);
    const confirm = () => confirmPurchaseReceipt(receipt.id, ctx, receipt.updatedAt.toISOString());
    await prisma.product.update({ where: { id: product.id }, data: { status: "INACTIVE" } });
    await assert.rejects(confirm(), isConflict);
    await prisma.product.update({ where: { id: product.id }, data: { status: "ACTIVE" } });
    const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "INVENTORY", isEnabled: false } });
    try {
      await assert.rejects(confirm(), denied);
      const free = await order(s);
      await assert.rejects(draft(free, ["1"], warehouseId), denied);
      const withoutStock = await draft(free, ["1"]);
      assert.equal((await confirmPurchaseReceipt(withoutStock.id, ctx)).status, "CONFIRMED");
      assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, "DRAFT");
      assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } })).receivedQuantity.toString(), "0");
      assert.equal(await prisma.stockMovement.count({ where: { tenantId, projectId: s.projectId } }), 0);
      await prisma.tenantModuleSetting.update({ where: { id: gate.id }, data: { isEnabled: true } });
      assert.equal((await confirm()).status, "CONFIRMED");
      await prisma.tenantModuleSetting.update({ where: { id: gate.id }, data: { isEnabled: false } });
      assert.equal((await cancelPurchaseReceipt(receipt.id, ctx)).status, "CANCELLED");
      assert.equal(await prisma.stockMovement.count({ where: { purchaseReceiptId: receipt.id, status: "CONFIRMED" } }), 0);
    } finally {
      await prisma.tenantModuleSetting.delete({ where: { id: gate.id } });
    }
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

  it("T23 checks both ends of every draft reservation before reading a balance or resuming a receipt", async () => {
    const a = await scope(), b = await scope(), po = await order(a), another = await order(b);
    const pending = await draft(po, ["1.25", "1.75"]);
    const lines = (await getPurchaseOrderById(po.id, ctx)).lines;
    const otherLines = (await getPurchaseOrderById(another.id, ctx)).lines;
    const read = (excludeReceiptId?: string) => getPoLinesForReceiptForm(po.id, lines, ctx, { excludeReceiptId });
    assert.equal((await read())[0]?.remainingQuantity, "7.0000");
    assert.equal((await read(pending.id))[0]?.remainingQuantity, "10.0000");
    assert.equal(await findActiveDraftReceiptId(po.id, ctx), pending.id);
    assert.equal(await countActiveDraftReceiptsForPo(po.id, ctx, { excludeReceiptId: pending.id }), 0);
    const supplier = await prisma.contact.create({ data: { tenantId, legalName: "Synthetic T23 other supplier" } });
    const original = { companyId, projectId: a.projectId, supplierContactId: contactId, purchaseOrderId: po.id, number: pending.number };
    const where = { id: pending.id };
    for (const patch of [
      { projectId: b.projectId },
      { companyId: otherCompanyId, number: null },
      { supplierContactId: supplier.id },
      { purchaseOrderId: another.id, projectId: b.projectId },
    ]) {
      await prisma.purchaseReceipt.update({ where, data: patch });
      try {
        await assert.rejects(read(), isConflict);
        await assert.rejects(read(pending.id), isConflict);
        await assert.rejects(findActiveDraftReceiptId(po.id, ctx), isConflict);
        await assert.rejects(countActiveDraftReceiptsForPo(po.id, ctx), isConflict);
        await assert.rejects(listReceiptOrderOptions(a.projectId, ctx), isConflict);
        await assert.rejects(listReceiptsByPurchaseOrder(po.id, ctx), isConflict);
        await assert.rejects(draft(po, ["1"]), isConflict);
        await assert.rejects(cancelPurchaseOrder(po.id, ctx, reviewed(po)), { code: "CONFLICT", message: /reserva de recepción/ });
        assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status, "CONFIRMED");
        if ("purchaseOrderId" in patch) {
          await assert.rejects(getPoLinesForReceiptForm(another.id, otherLines, ctx), isConflict);
          await assert.rejects(listReceiptsByPurchaseOrder(another.id, ctx), isConflict);
          await assert.rejects(cancelPurchaseOrder(another.id, ctx, reviewed(another)), isConflict);
          assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: another.id } })).status, "CONFIRMED");
        }
        assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where })).status, "DRAFT");
      } finally {
        await prisma.purchaseReceipt.update({ where, data: original });
      }
    }
    const firstLine = pending.lines[0]!;
    const lineWhere = { id: firstLine.id };
    try {
      for (const invalid of ["0", "-1"]) {
        await prisma.purchaseReceiptLine.update({ where: lineWhere, data: { quantityReceived: invalid } });
        await assert.rejects(read(), isConflict);
        await assert.rejects(read(pending.id), isConflict);
        await assert.rejects(listReceiptsByProject(a.projectId, ctx), isConflict);
        await assert.rejects(listReceiptsByPurchaseOrder(po.id, ctx), isConflict);
        await assert.rejects(cancelPurchaseOrder(po.id, ctx, reviewed(po)), { code: "CONFLICT", message: /cantidad reservada/ });
        assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status, "CONFIRMED");
        assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where })).status, "DRAFT");
      }
    } finally {
      await prisma.purchaseReceiptLine.update({ where: lineWhere, data: { quantityReceived: firstLine.quantityReceived } });
    }
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: pending.id, action: "purchase_receipt.cancelled" } }), 0);
    assert.equal(await prisma.purchaseReceipt.count({ where: { purchaseOrderId: po.id } }), 1);
    await confirmPurchaseReceipt(pending.id, ctx);
    // The page's original DTO still says zero confirmed. Use the current order.
    assert.equal((await read())[0]?.remainingQuantity, "7.0000");
    assert.equal(await findActiveDraftReceiptId(po.id, ctx), null);
    const valid = await draft(another, ["1"]);
    assert.equal((await cancelPurchaseOrder(another.id, ctx, reviewed(another))).status, "CANCELLED");
    assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: valid.id } })).status, "CANCELLED");
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: valid.id, action: "purchase_receipt.cancelled" } }), 1);
  });

  it("resumes the correct delivery and rejects stale saves, confirmations and reversals without stock effects", async () => {
    const s = await scope(), po = await order(s, { product: true });
    const different = await scope(), elsewhere = await order(different);
    const first = await draft(po, ["1"], warehouseId);
    const options = await listReceiptOrderOptions(s.projectId, ctx);
    assert.equal(options.find((row) => row.id === po.id)?.draftId, first.id);
    assert.equal(options.some((row) => row.id === elsewhere.id), false);
    const input = {
      receiptDate: date, warehouseId,
      lines: [
        { purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "2.1250", notes: "Pallet A" },
        { purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "3", notes: "Pallet B" },
      ],
    };
    const version = first.updatedAt.toISOString();
    const saved = await updatePurchaseReceipt(first.id, input, ctx, version);
    assert.notEqual(saved.updatedAt.toISOString(), version);
    await assert.rejects(updatePurchaseReceipt(first.id, { ...input, lines: [input.lines[0]!] }, ctx, version), isConflict);
    await assert.rejects(confirmPurchaseReceipt(first.id, ctx, version), isConflict);
    await assert.rejects(cancelPurchaseReceipt(first.id, ctx, version), isConflict);
    assert.equal(await prisma.stockMovement.count({ where: { purchaseReceiptId: first.id } }), 0);
    const confirmed = await confirmPurchaseReceipt(first.id, ctx, saved.updatedAt.toISOString());
    assert.deepEqual(new Map(confirmed.lines.map((line) => [line.notes, line.quantityReceived])),
      new Map([["Pallet A", "2.1250"], ["Pallet B", "3.0000"]]));
    const after = await listReceiptOrderOptions(s.projectId, ctx);
    assert.equal(after.find((row) => row.id === po.id)?.partial, true);
    assert.equal(after.find((row) => row.id === po.id)?.draftId, null);
    const received = await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } });
    assert.equal(received.receivedQuantity.toFixed(4), "5.1250");
    assert.equal(await prisma.stockMovement.count({ where: { purchaseReceiptId: first.id, status: "CONFIRMED" } }), 2);
    await assert.rejects(cancelPurchaseReceipt(first.id, ctx, saved.updatedAt.toISOString()), isConflict);
    await cancelPurchaseReceipt(first.id, ctx, confirmed.updatedAt.toISOString());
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
    const before = await prisma.purchaseReceipt.aggregate({ where: { tenantId, companyId: otherCompanyId }, _max: { number: true } });
    const receipt = await createPurchaseReceipt({ purchaseOrderId: po.id, receiptDate: date, idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "1" }] }, global);
    assert.equal(receipt.companyId, otherCompanyId);
    const next = (before._max.number ?? 0) + 1;
    assert.equal(receipt.number, next);
    assert.equal(receipt.code, "RC-" + String(next).padStart(3, "0"));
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

  it("T19 cannot edit, submit or commit a $20 order against the original $10 review", async () => {
    const s = await scope(), input = directInput(s);
    const saved = await createPurchaseOrder(input, ctx);
    const settings = await prisma.companyProcurementSettings.findUniqueOrThrow({ where: { companyId } });
    try {
      await prisma.companyProcurementSettings.update({ where: { companyId }, data: { allowAuthorizeAndCommit: true, autoConfirmOnApprove: true } });
      const observed = await getPurchaseOrderById(saved.id, global);
      const edited = await updatePurchaseOrder(saved.id, {
        lines: [{ ...input.lines[0]!, id: saved.lines[0]!.id, quantity: "2" }],
      }, ctx, reviewed(saved));
      assert.equal(observed.totalAmount, "10.00");
      assert.equal(edited.totalAmount, "20.00");
      const before = await approvalState(saved.id);
      for (const review of [
        reviewed(observed), { ...reviewed(edited), projectId: randomUUID() },
        { ...reviewed(edited), companyId: otherCompanyId }, { ...reviewed(edited), id: randomUUID() },
      ]) {
        await assert.rejects(authorizeAndCommitPurchaseOrder(saved.id, global, review), isConflict);
        await assert.rejects(submitPurchaseOrder(saved.id, global, { ...review, willAutoConfirm: true }), isConflict);
        await assert.rejects(updatePurchaseOrder(saved.id, { notes: "Stale edit" }, ctx, review), isConflict);
        await assert.rejects(cancelPurchaseOrder(saved.id, global, review), isConflict);
      }
      assert.deepEqual(await approvalState(saved.id), before);
      const fresh = await getPurchaseOrderById(saved.id, global);
      assert.equal(fresh.status, "DRAFT");
      const committed = await authorizeAndCommitPurchaseOrder(saved.id, global, reviewed(fresh));
      assert.equal(committed.status, "CONFIRMED");
      assert.equal(committed.totalAmount, "20.00");
      assert.equal(committed.confirmedByUserId, secondActorId);
    } finally {
      await prisma.companyProcurementSettings.update({ where: { companyId }, data: {
        allowAuthorizeAndCommit: settings.allowAuthorizeAndCommit, autoConfirmOnApprove: settings.autoConfirmOnApprove,
      } });
    }
  });

  it("T19 catches a same-total edit between preflight and the locked submission, then permits a fresh submission", async () => {
    const saved = await createPurchaseOrder(directInput(await scope()), ctx);
    await assert.rejects(interleaveAfterPreview(
      () => submitPurchaseOrder(saved.id, ctx, approvalReview(saved)),
      () => updatePurchaseOrder(saved.id, { notes: "Different terms" }, ctx, reviewed(saved)),
    ), { code: "CONFLICT", message: /cambió/ });
    const fresh = await getPurchaseOrderById(saved.id, ctx);
    assert.equal(fresh.notes, "Different terms");
    assert.equal(fresh.status, "DRAFT");
    assert.equal(fresh.totalAmount, saved.totalAmount);
    const approved = await submitPurchaseOrder(saved.id, ctx, approvalReview(fresh));
    assert.equal(approved.status, "APPROVED");
    const before = await approvalState(saved.id);
    await assert.rejects(confirmPurchaseOrder(saved.id, ctx, {}, reviewed(fresh)), isConflict);
    assert.deepEqual(await approvalState(saved.id), before);
    assert.equal((await confirmPurchaseOrder(saved.id, ctx, {}, reviewed(approved))).status, "CONFIRMED");
  });

  it("T19 rechecks the submitted revision on automatic confirmation after return, edit and resubmission", async () => {
    const s = await scope(), input = directInput(s);
    const settings = await prisma.companyProcurementSettings.findUniqueOrThrow({ where: { companyId } });
    try {
      await prisma.companyProcurementSettings.update({ where: { companyId }, data: {
        allowSelfApproval: false, autoConfirmOnApprove: true, allowAuthorizeAndCommit: true,
      } });
      const draft = await createPurchaseOrder(input, ctx);
      const first = await submitPurchaseOrder(draft.id, ctx, approvalReview(draft));
      assert.equal(first.status, "SUBMITTED");
      const returned = await returnPurchaseOrder(first.id, "Review quantities", global, reviewed(first));
      const edited = await updatePurchaseOrder(first.id, { lines: [{ ...input.lines[0]!, id: first.lines[0]!.id, quantity: "2" }] }, ctx, reviewed(returned));
      const submitted = await submitPurchaseOrder(first.id, ctx, approvalReview(edited));
      assert.equal(submitted.status, "SUBMITTED");
      const before = await approvalState(first.id);
      await assert.rejects(approvePurchaseOrder(first.id, global, approvalReview(first, true)), isConflict);
      await assert.rejects(returnPurchaseOrder(first.id, "Stale return", global, reviewed(first)), isConflict);
      await assert.rejects(authorizeAndCommitPurchaseOrder(first.id, global, reviewed(first)), isConflict);
      await assert.rejects(cancelPurchaseOrder(first.id, ctx, reviewed(first)), isConflict);
      assert.deepEqual(await approvalState(first.id), before);
      const committed = await approvePurchaseOrder(first.id, global, approvalReview(submitted, true));
      assert.equal(committed.status, "CONFIRMED");
      assert.equal(committed.totalAmount, "20.00");
      assert.equal(committed.approvedByUserId, secondActorId);
      assert.equal(committed.confirmedByUserId, secondActorId);

      await prisma.projectMembership.create({ data: { tenantId, projectId: s.projectId, userId: pmId } });
      const anotherDraft = await createPurchaseOrder(input, ctx);
      const pending = await submitPurchaseOrder(anotherDraft.id, ctx, approvalReview(anotherDraft));
      await assert.rejects(approvePurchaseOrder(pending.id, pm, approvalReview(pending)), denied);
      assert.equal((await authorizeAndCommitPurchaseOrder(pending.id, pm, reviewed(pending))).status, "CONFIRMED");
    } finally {
      await prisma.companyProcurementSettings.update({ where: { companyId }, data: {
        allowSelfApproval: settings.allowSelfApproval, autoConfirmOnApprove: settings.autoConfirmOnApprove,
        allowAuthorizeAndCommit: settings.allowAuthorizeAndCommit,
      } });
    }
  });

  it("T19 D-107 refreshes the approval level without rewriting the original submitted variance", async () => {
    const s = await scope();
    await prisma.projectMembership.create({ data: { tenantId, projectId: s.projectId, userId: buyerId } });
    const initial = await prisma.companyProcurementSettings.findUniqueOrThrow({ where: { companyId } });
    try {
      await prisma.companyProcurementSettings.update({ where: { companyId }, data: { allowAuthorizeAndCommit: false, autoConfirmOnApprove: true } });
      await prisma.costAnalysisLine.update({ where: { id: s.materialId }, data: { unitCost: 5, totalCost: 5 } });
      const draft = await createPurchaseOrder(directInput(s, { justification: "Synthetic negotiated price" }), ctx);
      const submitted = await submitPurchaseOrder(draft.id, ctx, approvalReview(draft));
      const policy = await getCompanyProcurementSettings(companyId, global);
      assert.equal(submitted.status, "SUBMITTED");
      assert.equal(submitted.lines[0]!.varianceTier, "EXTRA_APPROVAL");
      assert.equal(willApproveAutoConfirmPo(policy, submitted), false);
      await prisma.costAnalysisLine.update({ where: { id: s.materialId }, data: { unitCost: 10, totalCost: 10 } });
      const before = await approvalState(submitted.id);
      await assert.rejects(approvePurchaseOrder(submitted.id, global, approvalReview(submitted)), { code: "CONFLICT", message: /compromete/ });
      const refreshed = await getPurchaseOrderById(submitted.id, buyer);
      const eligibility = getPurchaseOrderApprovalAvailability(policy, refreshed, buyer);
      assert.equal(eligibility.canApprove, true);
      assert.equal(eligibility.canReturn, false);
      assert.equal(refreshed.lines[0]!.varianceTier, "EXTRA_APPROVAL");
      assert.equal(refreshed.lines[0]!.budgetUnitCostSnapshot, "5.0000");
      assert.equal(refreshed.lines[0]!.approvalVarianceTier, "NONE");
      assert.deepEqual(await approvalState(submitted.id), before);
      const willAutoConfirm = willApproveAutoConfirmPo(policy, refreshed);
      assert.equal(willAutoConfirm, true);
      const committed = await approvePurchaseOrder(refreshed.id, buyer, approvalReview(refreshed, willAutoConfirm));
      assert.equal(committed.status, "CONFIRMED");
      assert.equal(committed.confirmedByUserId, buyerId);
    } finally {
      await prisma.companyProcurementSettings.update({ where: { companyId }, data: {
        allowAuthorizeAndCommit: initial.allowAuthorizeAndCommit, autoConfirmOnApprove: initial.autoConfirmOnApprove,
      } });
    }
  });

  async function expectRevokedDuringWait(lock: Prisma.Sql, run: () => Promise<unknown>, disable?: "PROCUREMENT") {
    const where = { userId_tenantId: { userId: secondActorId, tenantId } };
    let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await prisma.$transaction(async tx => {
        const [blocker] = await tx.$queryRaw<{ pid: number }[]>(lock);
        assert.ok(blocker);
        outcome = Promise.allSettled([run()]);
        const deadline = Date.now() + 8_000;
        while (true) {
          const [state] = await tx.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
          if (state?.waiting) break;
          assert.ok(Date.now() < deadline, "operation did not reach the expected lock");
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        if (disable) await tx.tenantModuleSetting.create({ data: { tenantId, moduleKey: disable, isEnabled: false } });
        else await tx.userMembership.update({ where, data: { roles: ["VIEWER"] } });
      }, { timeout: 15_000 });
      assert.ok(outcome);
      const [result] = await outcome;
      assert.ok(result?.status === "rejected" && result.reason instanceof ServiceError);
      assert.equal(result.reason.code, "FORBIDDEN");
    } finally {
      if (outcome) await outcome;
      if (disable) await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: disable } });
      else await prisma.userMembership.update({ where, data: { roles: ["OWNER"] } });
    }
  }

  for (const target of ["project", "order"]) it(`T19 rejects a revoked owner while approval waits on the ${target} lock`, async () => {
    const submitted = await order(await scope(), { status: "SUBMITTED" });
    const before = await approvalState(submitted.id);
    await expectRevokedDuringWait(target === "project"
      ? Prisma.sql`SELECT pg_backend_pid() AS pid FROM projects
          WHERE "tenantId" = ${tenantId} AND id = ${submitted.projectId} FOR NO KEY UPDATE`
      : Prisma.sql`SELECT pg_backend_pid() AS pid FROM purchase_orders
          WHERE "tenantId" = ${tenantId} AND id = ${submitted.id} FOR NO KEY UPDATE`,
    () => approvePurchaseOrder(submitted.id, global, approvalReview(submitted)));
    assert.deepEqual(await approvalState(submitted.id), before);
    const approved = await approvePurchaseOrder(submitted.id, global, approvalReview(submitted));
    assert.equal(approved.status, "APPROVED");
  });

  const supplierLock = () => Prisma.sql`SELECT pg_backend_pid() AS pid FROM contacts
    WHERE "tenantId" = ${tenantId} AND id = ${contactId} FOR NO KEY UPDATE`;

  for (const action of ["submit", "approve", "authorize", "confirm"] as const) {
    it(`T42 rolls back PO ${action} if access changes while waiting on the supplier`, async () => {
      const previous = await prisma.companyProcurementSettings.findUniqueOrThrow({
        where: { companyId }, select: { allowAuthorizeAndCommit: true, autoConfirmOnApprove: true },
      });
      try {
        await prisma.companyProcurementSettings.update({
          where: { companyId }, data: { allowAuthorizeAndCommit: action === "authorize", autoConfirmOnApprove: false },
        });
        const po = await order(await scope(), {
          status: action === "confirm" ? "APPROVED" : action === "approve" ? "SUBMITTED" : "DRAFT",
        });
        const run = () => {
          switch (action) {
            case "submit": return submitPurchaseOrder(po.id, global, approvalReview(po));
            case "approve": return approvePurchaseOrder(po.id, global, approvalReview(po));
            case "authorize": return authorizeAndCommitPurchaseOrder(po.id, global, reviewed(po));
            case "confirm": return confirmPurchaseOrder(po.id, global, {}, reviewed(po));
          }
        };
        const before = await approvalState(po.id);
        await expectRevokedDuringWait(supplierLock(), run);
        assert.deepEqual(await approvalState(po.id), before);
        assert.equal((await run()).id, po.id);
      } finally {
        await prisma.companyProcurementSettings.update({ where: { companyId }, data: previous });
      }
    });
  }

  for (const action of ["create", "update"]) {
    it(`T42 rolls back quote ${action} if access changes while waiting on the supplier`, async () => {
      const s = await scope(), pr = await request(s);
      await submitPurchaseRequest(pr.id, ctx, reviewed(pr));
      const line = {
        purchaseRequestLineId: pr.lines[0]!.id, unitPrice: "10", taxRate: "0", discountPct: "0",
        sortOrder: 0, offerKind: "QUOTED" as const,
      };
      const create = () => createProcurementQuote({
        purchaseRequestId: pr.id, supplierContactId: contactId, currency: "ARS",
        iibbPerceptionRate: "0", validUntil: "2050-01-01", lines: [line],
      }, global);
      const quote = action === "update" ? await create() : null;
      const run = () => quote
        ? updateProcurementQuote(quote.id, pr.id, { lines: [{ ...line, unitPrice: "18" }] }, global)
        : create();
      const snapshot = async () => ({
        quotes: await prisma.procurementQuote.findMany({ where: { tenantId, purchaseRequestId: pr.id }, include: { lines: true } }),
        audits: await prisma.auditLog.count({ where: { tenantId, projectId: s.projectId, entityType: "ProcurementQuote" } }),
      });
      const before = await snapshot();
      await expectRevokedDuringWait(supplierLock(), run);
      assert.deepEqual(await snapshot(), before);
      await run();
      const saved = await snapshot();
      assert.equal(saved.quotes.length, 1);
      assert.equal(saved.quotes[0]!.lines[0]!.unitPrice.toString(), quote ? "18" : "10");
      assert.equal(saved.audits, before.audits + 1);
    });
  }

  it("T19 never escalates a reviewed submission or approval to an unannounced automatic commitment", async () => {
    const s = await scope(), submitted = await order(s, { status: "SUBMITTED" });
    const draft = await createPurchaseOrder(directInput(s), ctx);
    const setAutoConfirm = (autoConfirmOnApprove: boolean) => prisma.companyProcurementSettings.update({ where: { companyId }, data: { autoConfirmOnApprove } });
    try {
      const before = await approvalState(submitted.id);
      await assert.rejects(interleaveAfterPreview(
        () => approvePurchaseOrder(submitted.id, global, approvalReview(submitted)), () => setAutoConfirm(true),
      ), { code: "CONFLICT", message: /compromete/ });
      assert.deepEqual(await approvalState(submitted.id), before);
      await assert.rejects(submitPurchaseOrder(draft.id, ctx, approvalReview(draft)), { code: "CONFLICT", message: /compromete/ });
      assert.equal((await submitPurchaseOrder(draft.id, ctx, approvalReview(draft, true))).status, "CONFIRMED");
    } finally { await setAutoConfirm(false); }
  });

  it("BR-PUR-008 cannot bypass a new request threshold through approval with automatic confirmation", async () => {
    const po = await order(await scope(), { status: "SUBMITTED" });
    const before = await approvalState(po.id);
    const saved = await prisma.companyProcurementSettings.findUniqueOrThrow({ where: { companyId } });
    try {
      await prisma.companyProcurementSettings.update({ where: { companyId },
        data: { autoConfirmOnApprove: true, purchaseRequestRequiredAboveArs: "1" } });
      await assert.rejects(() => approvePurchaseOrder(po.id, global, approvalReview(po, true)),
        { code: "CONFLICT", message: /requieren solicitud de compra/ });
      assert.deepEqual(await approvalState(po.id), before);
    } finally {
      await prisma.companyProcurementSettings.update({ where: { companyId },
        data: { autoConfirmOnApprove: saved.autoConfirmOnApprove, purchaseRequestRequiredAboveArs: saved.purchaseRequestRequiredAboveArs } });
    }
  });

  it("D107 uses the company's current auto-confirm policy on a shared project at approval", async () => {
    const po = await order(await scope(), { status: "SUBMITTED" });
    const setAutoConfirm = (autoConfirmOnApprove: boolean) =>
      prisma.companyProcurementSettings.update({ where: { companyId }, data: { autoConfirmOnApprove } });
    await setAutoConfirm(true);
    try {
      const approved = await interleaveAfterPreview(() => approvePurchaseOrder(po.id, global, approvalReview(po, true)), () => setAutoConfirm(false));
      assert.equal(approved.status, "APPROVED");
      assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status, "APPROVED");
    } finally { await setAutoConfirm(false); }
  });

  it("rejects an order when its company becomes inactive after preview, including in global context", async () => {
    const po = await order(await scope({ companyId: otherCompanyId }), { status: "SUBMITTED" });
    try {
      await assert.rejects(() => interleaveAfterPreview(
        () => approvePurchaseOrder(po.id, global, approvalReview(po)),
        () => prisma.company.update({ where: { id: otherCompanyId }, data: { status: "INACTIVE" } }),
      ), { code: "CONFLICT", message: /empresa.*no está disponible/ });
      assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status, "SUBMITTED");
    } finally { await prisma.company.update({ where: { id: otherCompanyId }, data: { status: "ACTIVE" } }); }
  });

  it("BR-PUR-006 rechecks reduced tolerance on receipt creation, edit and confirmation before any stock effect", async () => {
    const po = await order(await scope(), { product: true }), lineId = po.lines[0]!.id;
    const setTolerance = (overReceiptTolerancePct: string) =>
      prisma.companyProcurementSettings.update({ where: { companyId }, data: { overReceiptTolerancePct } });
    const rejectStale = async (action: () => Promise<unknown>) => {
      await setTolerance("5");
      await assert.rejects(() => interleaveAfterPreview(action, () => setTolerance("0")),
        { code: "CONFLICT", message: /excede el máximo permitido/ });
    };
    try {
      await rejectStale(() => draft(po, ["10.5"], warehouseId));
      assert.equal(await prisma.purchaseReceipt.count({ where: { purchaseOrderId: po.id } }), 0);
      const receipt = await draft(po, ["10"], warehouseId);
      const edit = () => updatePurchaseReceipt(receipt.id, {
        receiptDate: date, warehouseId, lines: [{ purchaseOrderLineId: lineId, quantityReceived: "10.5" }],
      }, ctx);
      await rejectStale(edit);
      assert.equal((await prisma.purchaseReceiptLine.findFirstOrThrow({ where: { purchaseReceiptId: receipt.id } })).quantityReceived.toFixed(4), "10.0000");
      await setTolerance("5");
      await edit();
      await rejectStale(() => confirmPurchaseReceipt(receipt.id, ctx));
      assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, "DRAFT");
      assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: lineId } })).receivedQuantity.toFixed(4), "0.0000");
      assert.equal(await prisma.stockMovement.count({ where: { purchaseReceiptId: receipt.id } }), 0);
    } finally { await setTolerance("0"); }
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

  it("T-stock revalidates catalog access when a saved product is reused for a different APU", async () => {
    const s = await scope(), product = await unitProduct("un");
    const input = directInput(s, { product: product.id });
    const saved = await createPurchaseOrder(input, ctx);
    const replacement = { ...input.lines[0]!, id: saved.lines[0]!.id, costAnalysisLineId: null };
    await prisma.product.update({ where: { id: product.id }, data: { status: "INACTIVE" } });
    await assert.rejects(updatePurchaseOrder(saved.id, { lines: [replacement] }, ctx, reviewed(saved)), isConflict);
    await prisma.product.update({ where: { id: product.id }, data: { status: "ACTIVE" } });
    try {
      await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "INVENTORY", isEnabled: false } });
      await assert.rejects(updatePurchaseOrder(saved.id, { lines: [replacement] }, ctx, reviewed(saved)), denied);
    } finally {
      await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "INVENTORY" } });
    }
    const line = await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: saved.lines[0]!.id } });
    assert.equal(line.costAnalysisLineId, s.materialId);
  });

  it("T-stock receives only the newly reviewed material after editing, including a replacement without a catalog link", async () => {
    const s = await scope(), anotherWorksite = await scope(), replacement = await unitProduct("un");
    const material = await prisma.costAnalysisLine.findUniqueOrThrow({ where: { id: s.materialId } });
    for (const selected of [null, replacement.id]) {
      const apu = await prisma.costAnalysisLine.create({ data: {
        budgetId: s.budgetId, costItemId: material.costItemId, category: "MATERIAL", unit: "un",
        description: "Synthetic replacement", productId: selected, coefficient: 1, unitCost: 10, totalCost: 10,
      } });
      const input = directInput(s, { product: productId, justification: "Only for the original material" });
      const saved = await createPurchaseOrder(input, ctx);
      const line = { ...input.lines[0]!, id: saved.lines[0]!.id, costAnalysisLineId: apu.id,
        productId: selected, description: apu.description, varianceJustification: undefined };
      const edit = (change: Partial<typeof line>) => updatePurchaseOrder(saved.id, { lines: [{ ...line, ...change }] }, ctx, reviewed(saved));
      await assert.rejects(edit({ productId: otherProductId }), isConflict);
      await assert.rejects(edit({ costAnalysisLineId: anotherWorksite.materialId }), isConflict);
      const edited = await edit({});
      assert.equal(edited.lines[0]!.productId, selected);
      assert.equal(edited.lines[0]!.varianceJustification, null);
      const approved = await submitPurchaseOrder(saved.id, ctx, approvalReview(edited));
      const confirmed = await confirmPurchaseOrder(saved.id, ctx, {}, reviewed(approved));
      const receipt = await createPurchaseReceipt({ purchaseOrderId: saved.id, warehouseId, receiptDate: date,
        idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: confirmed.lines[0]!.id, quantityReceived: "1" }] }, ctx);
      const received = await confirmPurchaseReceipt(receipt.id, ctx);
      const movements = await prisma.stockMovement.findMany({ where: { tenantId, purchaseReceiptId: receipt.id },
        select: { productId: true, warehouseId: true, companyId: true, projectId: true, status: true, type: true } });
      assert.deepEqual(movements, selected ? [{ productId: selected, warehouseId, companyId, projectId: s.projectId, status: "CONFIRMED", type: "IN" }] : []);
      const balance = () => getStockBalance({ tenantId, warehouseId, productId: replacement.id });
      assert.equal((await balance()).toFixed(4), selected ? "1.0000" : "0.0000");
      await cancelPurchaseReceipt(receipt.id, ctx, received.updatedAt.toISOString());
      assert.equal((await balance()).toFixed(4), "0.0000");
    }
  });

  it("T-stock blocks balance and reversal on an inconsistent incoming quantity, then reverses the corrected receipt once", async () => {
    const s = await scope(), product = await unitProduct("un"), po = await order(s, { productId: product.id });
    const saved = await confirmPurchaseReceipt((await draft(po, ["2"], warehouseId)).id, ctx);
    const movement = await prisma.stockMovement.findFirstOrThrow({ where: { tenantId, purchaseReceiptId: saved.id } });
    const balance = () => getStockBalance({ tenantId, warehouseId, productId: product.id });
    assert.equal((await balance()).toFixed(4), "2.0000");
    try {
      await prisma.stockMovement.update({ where: { id: movement.id }, data: { quantity: "3" } });
      await assert.rejects(balance, isConflict);
      await assert.rejects(cancelPurchaseReceipt(saved.id, ctx, saved.updatedAt.toISOString()), isConflict);
      assert.equal((await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: saved.id } })).status, "CONFIRMED");
      assert.equal((await prisma.stockMovement.findUniqueOrThrow({ where: { id: movement.id } })).status, "CONFIRMED");
      assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } })).receivedQuantity.toFixed(4), "2.0000");
    } finally {
      await prisma.stockMovement.update({ where: { id: movement.id }, data: { quantity: movement.quantity } });
    }
    await cancelPurchaseReceipt(saved.id, ctx, saved.updatedAt.toISOString());
    assert.equal((await balance()).toFixed(4), "0.0000");
    assert.equal((await prisma.stockMovement.findUniqueOrThrow({ where: { id: movement.id } })).status, "CANCELLED");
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

  it("T19 cancellation cannot remove an order changed after preview, and succeeds with a fresh review", async () => {
    const draft = await createPurchaseOrder(directInput(await scope()), ctx);
    await assert.rejects(interleaveAfterPreview(
      () => cancelPurchaseOrder(draft.id, global, reviewed(draft)),
      () => updatePurchaseOrder(draft.id, { notes: "Revised terms" }, ctx, reviewed(draft)),
    ), { code: "CONFLICT", message: /cambió/ });
    const fresh = await getPurchaseOrderById(draft.id, global);
    assert.equal(fresh.status, "DRAFT");
    assert.equal(fresh.notes, "Revised terms");
    assert.equal((await cancelPurchaseOrder(fresh.id, global, reviewed(fresh))).status, "CANCELLED");
  });

  it("serializes draft receipt creation with OC cancellation and leaves no active orphan", async () => {
    const s = await scope(), po = await order(s);
    const results = await Promise.allSettled([draft(po, ["2"]), cancelPurchaseOrder(po.id, ctx, reviewed(po))]);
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
    await assert.rejects(() => cancelPurchaseOrder(submitted.id, pm, reviewed(submitted)), denied);
    await assert.rejects(() => returnPurchaseOrder(submitted.id, "Synthetic correction", pm, reviewed(submitted)), denied);
    await prisma.project.update({ where: { id: s.projectId }, data: { status: "ON_HOLD" } });
    await assert.rejects(() => cancelPurchaseOrder(submitted.id, ctx, reviewed(submitted)), isConflict);
    await assert.rejects(() => returnPurchaseOrder(submitted.id, "Synthetic correction", ctx, reviewed(submitted)), isConflict);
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
    const historical = await prisma.purchaseOrder.update({ where: { id: po.id }, data: { subtotal: "2752.07", taxAmount: "577.93", totalAmount: "3330", totalAmountArs: "3330" } });
    const saved = await updatePurchaseOrder(po.id, { lines: [{ ...directInput(s).lines[0]!, id: po.lines[0]!.id, description: "Synthetic description-only edit", quantity: "333", unitPrice: "8.2645", taxRate: "21" }] }, ctx, reviewed(historical));
    assert.equal(saved.totalAmount, "3330.00"); assert.equal(saved.totalAmountArs, "3330.00"); assert.equal(saved.lines[0]!.lineTax, "577.93");
  });

  it("blocks OC cancellation protected by an active fiscal line even without its legacy header link", async () => {
    const s = await scope(), po = await order(s);
    const last = await prisma.supplierInvoice.aggregate({ where: { tenantId, companyId }, _max: { number: true } });
    await prisma.supplierInvoice.create({ data: { tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, number: (last._max.number ?? 0) + 1, issueDate: day, dueDate: day, currency: "ARS", subtotal: 10, totalAmount: 10, amountArs: 10, status: "DRAFT", lines: { create: { purchaseOrderLineId: po.lines[0]!.id, wbsNodeId: s.wbsId, costAnalysisLineId: s.materialId, description: "Synthetic legacy fiscal reference", quantity: 1, unitPrice: 10, lineSubtotal: 10, lineTotal: 10 } } } });
    await assert.rejects(() => cancelPurchaseOrder(po.id, ctx, reviewed(po)), isConflict);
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
    await assert.rejects(() => updatePurchaseOrder(po.id, { lines: [{ ...input.lines[0]!, id: po.lines[0]!.id, unit: "t" }] }, ctx, reviewed(po)), isConflict);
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
    await submitPurchaseRequest(pr.id, ctx, reviewed(pr));
    const quote = await createProcurementQuote({ purchaseRequestId: pr.id, supplierContactId: contactId, currency: "ARS", iibbPerceptionRate: "0", validUntil: "2050-01-01", lines: pr.lines.map((line, sortOrder) => ({ purchaseRequestLineId: line.id, unitPrice: "10", taxRate: "0", discountPct: "0", offerKind: "QUOTED" as const, sortOrder })) }, ctx);
    await prisma.purchaseRequestLine.update({ where: { id: pr.lines[1]!.id }, data: { unit: "bolsa" } });
    await assert.rejects(async () => createPurchaseOrderFromQuoteLines(await reviewQuoteAward(quote.id, [pr.lines[1]!.id]), ctx), isConflict);
    const offer = await reviewQuoteAward(quote.id);
    await assert.rejects(() => createPurchaseOrdersFromAwards(pr.id, pr.lines.map((line) => ({ ...offer, purchaseRequestLineIds: [line.id] })), ctx), isConflict);
    assert.equal(await prisma.purchaseOrder.count({ where: { purchaseRequestId: pr.id } }), 0);
    assert.ok((await prisma.purchaseRequestLine.findMany({ where: { purchaseRequestId: pr.id } })).every((line) => line.awardedPurchaseOrderId === null));
    await prisma.purchaseRequestLine.update({ where: { id: pr.lines[1]!.id }, data: { unit: "kg" } });
    const awarded = await createPurchaseOrderFromQuoteLines(await reviewQuoteAward(quote.id, pr.lines.map((line) => line.id)), ctx);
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
    const edited = await updatePurchaseOrder(po.id, { notes: "Synthetic header correction only" }, ctx, reviewed(po));
    await cancelPurchaseOrder(po.id, ctx, reviewed(edited));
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
    const approved = await prisma.purchaseOrder.update({ where: { id: po.id }, data: { approvedByUserId: actorId, approvedAt: day } });
    if (justification) await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { varianceJustification: justification } });
    await prisma.projectMembership.createMany({ data: [secondActorId, pmId, buyerId].map((userId) => ({ tenantId, projectId: s.projectId, userId, createdBy: actorId })), skipDuplicates: true });
    return approved;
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
    await assert.rejects(() => confirmPurchaseOrder(po.id, buyer, { fxRate: "200" }, reviewed(po)), (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN" && error.message.includes("aprobador habilitado"));
    assert.deepEqual(await approvalState(po.id), before);
  }));

  it("D129 requires approval permission for any changed FX even when the new amount is below the high-level threshold", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s), before = await approvalState(po.id);
    await assert.rejects(() => confirmPurchaseOrder(po.id, pm, { fxRate: "101" }, reviewed(po)), (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN" && error.message.includes("aprobador habilitado"));
    assert.deepEqual(await approvalState(po.id), before);
  }));

  it("D129 reapplies requester segregation for high-level FX changes and for the current no-self-approval policy", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s), before = await approvalState(po.id);
    await assert.rejects(() => confirmPurchaseOrder(po.id, ctx, { fxRate: "200" }, reviewed(po)), (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN" && error.message.includes("originaste"));
    assert.deepEqual(await approvalState(po.id), before);
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { allowSelfApproval: false } });
    await assert.rejects(() => confirmPurchaseOrder(po.id, ctx, { fxRate: "101" }, reviewed(po)), (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN" && error.message.includes("originaste"));
    assert.deepEqual(await approvalState(po.id), before);
  }));

  it("D129 renews approval and audits old/new FX before confirming with an authorized other owner", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s);
    const confirmed = await confirmPurchaseOrder(po.id, global, { fxRate: "200.000000" }, reviewed(po));
    assert.equal(confirmed.status, "CONFIRMED"); assert.equal(confirmed.fxRate, "200.000000"); assert.equal(confirmed.totalAmount, "10.00"); assert.equal(confirmed.totalAmountArs, "2000.00");
    assert.equal(confirmed.approvedByUserId, secondActorId); assert.equal(confirmed.confirmedByUserId, secondActorId); assert.ok(confirmed.approvedAt && confirmed.approvedAt.getTime() > day.getTime());
    const audits = await prisma.auditLog.findMany({ where: { tenantId, entityId: po.id } });
    assert.deepEqual(audits.map((audit) => audit.action).sort(), ["purchase_order.approved", "purchase_order.confirmed"]);
    const approved = audits.find((audit) => audit.action === "purchase_order.approved")!;
    assert.equal((approved.before as Record<string, unknown>).fxRate, "100.000000"); assert.equal((approved.after as Record<string, unknown>).fxRate, "200.000000");
    assert.equal((approved.before as Record<string, unknown>).totalAmountArs, "1000.00"); assert.equal((approved.after as Record<string, unknown>).totalAmountArs, "2000.00");
    const immutable = await approvalState(po.id);
    await assert.rejects(() => confirmPurchaseOrder(po.id, global, { fxRate: "300" }, reviewed(po)), isConflict);
    await assert.rejects(() => updatePurchaseOrder(po.id, { fxRate: "300" }, global, reviewed(po)), isConflict);
    assert.deepEqual(await approvalState(po.id), immutable);
  }));

  it("D129 rechecks missing variance justifications and rolls back their tentative snapshots", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s);
    await prisma.budget.update({ where: { id: s.budgetId }, data: { currency: "ARS" } });
    const before = await approvalState(po.id);
    await assert.rejects(() => confirmPurchaseOrder(po.id, global, { fxRate: "101" }, reviewed(po)), (error: unknown) => error instanceof ServiceError && error.code === "CONFLICT" && error.message.includes("justificación"));
    assert.deepEqual(await approvalState(po.id), before);
  }));

  it("D129 applies the current EXTRA_APPROVAL variance level independently of the amount threshold", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s, "Synthetic supplier price difference already justified");
    await prisma.costAnalysisLine.update({ where: { id: s.materialId }, data: { unitCost: 5, totalCost: 5 } });
    const before = await approvalState(po.id);
    await assert.rejects(() => confirmPurchaseOrder(po.id, buyer, { fxRate: "101" }, reviewed(po)), denied);
    assert.deepEqual(await approvalState(po.id), before);
    const confirmed = await confirmPurchaseOrder(po.id, global, { fxRate: "101" }, reviewed(po));
    assert.equal(confirmed.status, "CONFIRMED"); assert.equal(confirmed.totalAmountArs, "1010.00"); assert.equal(confirmed.lines[0]!.varianceTier, "EXTRA_APPROVAL"); assert.equal(confirmed.lines[0]!.variancePct, "100.0000");
  }));

  it("D129 keeps EDIT-only confirmation and the previous approval when the numeric FX is unchanged", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s), original = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    const confirmed = await confirmPurchaseOrder(po.id, pm, { fxRate: "100.000000" }, reviewed(po));
    assert.equal(confirmed.status, "CONFIRMED"); assert.equal(confirmed.fxRate, "100.000000"); assert.equal(confirmed.approvedByUserId, original.approvedByUserId); assert.deepEqual(confirmed.approvedAt, original.approvedAt);
    const audits = await prisma.auditLog.findMany({ where: { tenantId, entityId: po.id } });
    assert.deepEqual(audits.map((audit) => audit.action), ["purchase_order.confirmed"]);
  }));

  it("D129 rolls back approval, FX, variance and its approval audit if the confirmation audit fails", async () => withFxReviewPolicy(async () => {
    const s = await scope({ currency: "USD" }), po = await approvedForFx(s), before = await approvalState(po.id);
    await assertRollbackOnConfirmationAuditFailure(() => confirmPurchaseOrder(po.id, global, { fxRate: "200" }, reviewed(po)));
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
      payableId: debt.id, accountId: account.id, amount: "150", reviewedBalance: debt.balanceDue, paymentDate: new Date().toISOString().slice(0, 10),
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

  for (const action of ["create", "link", "issue", "cancel"] as const) {
    it(`T20 invoice rechecks procurement after waiting to ${action}`, async () => {
      const s = await scope(), po = await order(s);
      await confirmPurchaseReceipt((await draft(po, ["1"])).id, ctx);
      const where = { tenantId, companyId, projectId: s.projectId };
      const read = () => Promise.all([
        prisma.supplierInvoice.findMany({ where, include: { lines: { orderBy: { id: "asc" } } } }),
        prisma.payable.findMany({ where }),
        prisma.auditLog.count({ where: { ...where, entityType: "SupplierInvoice" } }),
      ]);
      const header = { projectId: s.projectId, supplierContactId: contactId, issueDate: date, dueDate: date,
        currency: "ARS", invoiceLetter: "A" as const, iibbPerceptionRate: "0" };
      const line = { description: "Entrega", wbsNodeId: s.wbsId, quantity: "1", unitPrice: "10", taxRate: "0", discountPct: "0", sortOrder: 0 };
      const selection = { purchaseOrderId: po.id, lines: [{ ...line, purchaseOrderLineId: po.lines[0]!.id }] };
      let run: () => Promise<unknown>;
      let lock: Prisma.Sql;
      if (action === "create") {
        run = () => createSupplierInvoice({ ...header, ...selection }, ctx);
        lock = Prisma.sql`SELECT pg_backend_pid() AS pid FROM purchase_orders WHERE id = ${po.id} FOR UPDATE`;
      } else if (action === "link") {
        const bill = await createSupplierInvoice({ ...header, lines: [line] }, ctx);
        run = () => updateSupplierInvoice(bill.id, selection, ctx, s.projectId);
        lock = supplierLock();
      } else {
        const otherOrder = await order(s);
        await confirmPurchaseReceipt((await draft(otherOrder, ["1"])).id, ctx);
        const orders = [po, otherOrder];
        const { id } = await createProjectOrderInvoice(s.projectId, {
          idempotencyKey: randomUUID(), supplierContactId: contactId, issueDate: date, dueDate: date,
          invoiceLetter: "A", iibbPerceptionRate: "0", reviewedTotal: "20.00",
          allocations: orders.map(row => ({ purchaseOrderId: row.id, perceptionAmount: "0.00" })),
          lines: orders.map(row => ({ purchaseOrderId: row.id, purchaseOrderLineId: row.lines[0]!.id, quantity: "1" })),
        }, ctx);
        const revision = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id } });
        const issue = () => issueSupplierInvoice(id, ctx, s.projectId, revision.updatedAt.toISOString());
        if (action === "cancel") await issue();
        run = action === "issue" ? issue : () => cancelSupplierInvoice(id, ctx, s.projectId, "T20 anulación de prueba");
        lock = Prisma.sql`SELECT pg_backend_pid() AS pid FROM supplier_invoices WHERE id = ${id} FOR UPDATE`;
      }
      const before = await read();
      await expectRevokedDuringWait(lock, run, "PROCUREMENT");
      assert.deepEqual(await read(), before);
      await run();
    });
  }

  for (const action of ["split", "prepaid"] as const) {
    it(`T20 consolidated invoice rolls back ${action} after a late loss of authority`, async () => {
      const s = await scope(), orders = [await order(s), await order(s)];
      for (const po of orders) await confirmPurchaseReceipt((await draft(po, ["1"])).id, ctx);
      const actor = { ...global, companyId };
      const input = {
        idempotencyKey: randomUUID(), supplierContactId: contactId, issueDate: date, dueDate: date,
        invoiceLetter: "A" as const, iibbPerceptionRate: "3", reviewedTotal: "20.60",
        allocations: orders.map(po => ({ purchaseOrderId: po.id, perceptionAmount: "0.30" })),
        lines: orders.map(po => ({ purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id, quantity: "1" })),
      };
      const where = { tenantId, companyId, projectId: s.projectId };
      if (action === "split") {
        const { id } = await createProjectOrderInvoice(s.projectId, input, actor);
        const read = () => Promise.all([
          prisma.supplierInvoice.findUniqueOrThrow({ where: { id },
            include: { orderAllocations: { orderBy: { purchaseOrderId: "asc" } } } }),
          prisma.auditLog.count({ where: { ...where, entityId: id, action: "supplier_invoice.updated" } }),
        ]);
        const before = await read();
        const edit = () => updateProjectInvoiceOrderShares(s.projectId, id, {
          expectedVersion: before[0].updatedAt.toISOString(),
          allocations: input.allocations.map((row, i) => ({ ...row, perceptionAmount: i ? "0.31" : "0.29" })),
        }, actor);
        await expectRevokedDuringWait(Prisma.sql`SELECT pg_backend_pid() AS pid FROM supplier_invoice_order_allocations
          WHERE "tenantId" = ${tenantId} AND "invoiceId" = ${id} FOR UPDATE`, edit);
        assert.deepEqual(await read(), before);
        await edit();
        assert.equal((await read())[1], before[1] + 1);
      } else {
        const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
          name: "Synthetic T20 prepaid", type: "CASH", currency: "ARS", openingBalance: "100",
        }), ctx);
        for (const po of orders) await registerSupplierAdvance({
          projectId: s.projectId, purchaseOrderId: po.id, supplierContactId: contactId, accountId: account.id,
          currency: "ARS", paymentDate: date, amount: "10.30", idempotencyKey: randomUUID(),
        }, ctx);
        const payNow = { accountId: account.id, paymentDate: date, payFullBalance: true as const, idempotencyKey: randomUUID(), reference: null };
        const save = () => createProjectOrderInvoice(s.projectId, { ...input, payNow }, actor);
        const read = () => Promise.all([
          prisma.supplierInvoice.count({ where }),
          prisma.payable.count({ where }),
          prisma.supplierAdvance.findMany({ where, include: { applications: true }, orderBy: { id: "asc" } }),
          prisma.auditLog.count({ where: { ...where, entityType: "SupplierInvoice" } }),
        ]);
        const before = await read();
        await expectRevokedDuringWait(Prisma.sql`SELECT pg_backend_pid() AS pid FROM treasury_accounts
          WHERE "tenantId" = ${tenantId} AND id = ${account.id} FOR NO KEY UPDATE`, save);
        assert.deepEqual(await read(), before);
        const { id } = await save();
        assert.equal((await save()).id, id);
        assert.equal((await getPayableBySupplierInvoiceId(id, ctx, s.projectId))?.advanceAppliedAmount, "20.60");
        assert.equal(await prisma.payment.count({ where }), 0);
        assert.equal((await getAccountBalance(account.id)).toFixed(2), "79.40");
      }
    });
  }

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
    const check = { kind: "ORDERS" as const, idempotencyKey: input.idempotencyKey, sourceSha256: null };
    assert.deepEqual(await recoverSupplierInvoiceAttempt(s.projectId, check, ctx), { id });
    await assert.rejects(recoverSupplierInvoiceAttempt(s.projectId, {
      ...check, kind: "ORDERS_PAID", paymentKey: randomUUID(),
    }, ctx), isConflict);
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

  for (const kind of ["register", "refund"] as const) {
    it(`T41 rolls back supplier advance ${kind} reversal if authority changes during the movement write`, async () => {
      const s = await scope(), po = await order(s);
      const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
        name: "Synthetic T41 " + kind, type: "CASH", currency: "ARS", openingBalance: "100",
      }), ctx);
      const advance = await registerSupplierAdvance({
        projectId: s.projectId, purchaseOrderId: po.id, supplierContactId: contactId,
        accountId: account.id, currency: "ARS", paymentDate: date, amount: "30", idempotencyKey: randomUUID(),
      }, ctx);
      const { movementId } = kind === "refund"
        ? await refundSupplierAdvance(s.projectId, advance.id, {
          refundDate: date, amount: "10", reference: "Synthetic refund", idempotencyKey: randomUUID(),
        }, ctx)
        : advance;
      const reverse = () => reverseSupplierAdvanceMovement(
        s.projectId, advance.id, movementId, "Synthetic reversal", { ...global, companyId },
      );
      const read = () => Promise.all([
        prisma.accountMovement.findUniqueOrThrow({ where: { id: movementId } }),
        prisma.supplierAdvance.findUniqueOrThrow({ where: { id: advance.id } }),
        prisma.auditLog.count({ where: { tenantId, entityId: advance.id } }),
        prisma.journalEntry.findMany({ where: { tenantId, companyId, sourceId: movementId } }),
        getAccountBalance(account.id),
      ]);
      const before = await read();
      assert.equal(before[0].status, "CONFIRMED");
      await expectRevokedDuringWait(Prisma.sql`SELECT pg_backend_pid() AS pid FROM account_movements
          WHERE "tenantId" = ${tenantId} AND id = ${movementId} FOR UPDATE`, reverse);
      assert.deepEqual(await read(), before);
      await reverse();
      const after = await read();
      assert.equal(after[0].status, "CANCELLED");
      assert.equal(Boolean(after[1].cancelledAt), kind === "register");
      assert.equal(after[1].refundedAmount.toFixed(2), "0.00");
      assert.equal(after[2], before[2] + 1);
      assert.equal(after[4].toFixed(2), kind === "register" ? "100.00" : "70.00");
      // Replaying the successful reversal also requires a current membership.
      const where = { userId_tenantId: { userId: secondActorId, tenantId } };
      try {
        await assert.rejects(interleaveAfterPreview(reverse, () => prisma.userMembership.update({
          where, data: { companyId: otherCompanyId },
        })), { code: "FORBIDDEN" });
      } finally {
        await prisma.userMembership.update({ where, data: { companyId: null } });
      }
      await reverse();
      assert.deepEqual(await read(), after);
    });

    it("T26 and T39 recover one " + kind + " after concurrent retries, changed casing and lost acknowledgements", async () => {
      const s = await scope(), po = await order(s);
      const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
        name: "Synthetic T26 " + kind, type: "CASH", currency: "ARS", openingBalance: "500",
      }), ctx);
      const args = { projectId: s.projectId, supplierContactId: contactId, purchaseOrderId: po.id,
        accountId: account.id, currency: "ARS" as const, paymentDate: date, amount: "30", idempotencyKey: randomUUID() };
      const original = kind === "refund" ? await registerSupplierAdvance(args, ctx) : null;
      const target = original ? { kind: "refund" as const, advanceId: original.id } : { kind: "register" as const, purchaseOrderId: po.id };
      const key = "ab" + randomUUID().slice(2), mixed = "aB" + key.slice(2);
      const submit = (idempotencyKey: string, amount = original ? "10" : "30", actor = ctx) => original
        ? refundSupplierAdvance(s.projectId, original.id, { refundDate: date, amount, reference: "Synthetic refund", idempotencyKey }, actor)
        : registerSupplierAdvance({ ...args, amount, idempotencyKey }, actor);
      const verify = (actor = ctx, site = s.projectId) => verifySupplierAdvanceAttempt(site, target, key.toUpperCase(), actor);
      const where = { tenantId, accountId: account.id, sourceType: "SUPPLIER_ADVANCE" as const,
        type: original ? "INFLOW" as const : "OUTFLOW" as const };
      const balance = async () => (await getAccountBalance(account.id)).toFixed(2);
      assert.equal(await verify(), null);
      assert.equal(await prisma.accountMovement.count({ where }), 0);
      const [first, second] = await Promise.all([submit(key.toUpperCase()), submit(key)]);
      assert.deepEqual(first, second);
      assert.deepEqual(await verify(), first);
      const advance = await prisma.supplierAdvance.findUniqueOrThrow({ where: { id: first.id } });
      const posted = await prisma.accountMovement.findMany({ where });
      assert.equal(posted.length, 1);
      assert.equal(posted[0]?.id, first.movementId);
      assert.equal(original ? posted[0]?.idempotencyKey : advance.idempotencyKey, key);
      assert.equal(advance.refundedAmount.toFixed(2), original ? "10.00" : "0.00");
      assert.equal(await balance(), original ? "480.00" : "470.00");

      // Simulate an earlier deployment that stored this spelling verbatim.
      const setKey = async (result: typeof first, idempotencyKey: string) => {
        if (original) await prisma.accountMovement.update({ where: { id: result.movementId }, data: { idempotencyKey } });
        else await prisma.supplierAdvance.update({ where: { id: result.id }, data: { idempotencyKey } });
      };
      await setKey(first, mixed);
      assert.deepEqual(await submit(key), first);
      assert.deepEqual(await verify(), first);
      await assert.rejects(submit(key, "9"), isConflict);
      const colleague = { ...global, companyId };
      await assert.rejects(submit(key, undefined, colleague), isConflict);
      assert.equal(await verify(colleague), null);
      assert.equal(await verify(other), null);
      assert.equal(await verify(ctx, (await scope()).projectId), null);
      await assert.rejects(verify(foreign), denied);
      await assert.rejects(verifySupplierAdvanceAttempt(s.projectId, original
        ? { kind: "register", purchaseOrderId: po.id }
        : { kind: "refund", advanceId: first.id }, key, ctx), isConflict);
      const membership = { userId_tenantId: { tenantId, userId: actorId } };
      try {
        await assert.rejects(interleaveAfterPreview(verify, () => prisma.userMembership.update({
          where: membership, data: { roles: ["VIEWER"] },
        })), denied);
        await assert.rejects(submit(key), denied);
      } finally {
        await prisma.userMembership.update({ where: membership, data: { roles: ["OWNER"] } });
      }
      assert.equal(await prisma.accountMovement.count({ where }), 1);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityType: "SupplierAdvance", entityId: first.id,
        action: original ? "supplier_advance.refunded" : "supplier_advance.registered" } }), 1);

      // Same financial terms are valid for an explicitly separate intent.
      const nextKey = randomUUID();
      const next = await submit(nextKey);
      assert.notEqual(next.movementId, first.movementId);
      assert.equal(await balance(), original ? "490.00" : "440.00");
      await setKey(next, key);
      await assert.rejects(verify(), isConflict);
      await assert.rejects(submit(key), isConflict);
      assert.equal(await prisma.accountMovement.count({ where }), 2);
      await setKey(next, nextKey);

      // The original response was lost, but another session has since reversed it.
      // Resolve the attempt without re-posting the movement or changing the balance.
      await reverseSupplierAdvanceMovement(s.projectId, first.id, first.movementId, "Synthetic correction", ctx);
      assert.deepEqual(await verify(), { ...first, reversed: true });
      assert.equal(await verify(ctx, (await scope()).projectId), null);
      await assert.rejects(submit(key), isConflict);
      assert.equal(await balance(), original ? "480.00" : "470.00");
      assert.equal(await prisma.accountMovement.count({ where }), 2);
      if (!original) {
        await prisma.accountMovement.update({ where: { id: first.movementId }, data: { status: "CONFIRMED" } });
        try { await assert.rejects(verify(), isConflict); }
        finally { await prisma.accountMovement.update({ where: { id: first.movementId }, data: { status: "CANCELLED" } }); }
      }
      const replacement = await submit(randomUUID());
      assert.notEqual(replacement.movementId, first.movementId);
      assert.equal(await balance(), original ? "490.00" : "440.00");
    });
  }

  it("T26 the same intent racing across worksites posts only in one destination", async () => {
    const a = await scope(), b = await scope(), first = await order(a), second = await order(b);
    const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
      name: "Synthetic T26 worksite", type: "CASH", currency: "ARS", openingBalance: "100",
    }), ctx);
    const key = randomUUID();
    const save = (po: Order, idempotencyKey: string) => registerSupplierAdvance({ projectId: po.projectId,
      purchaseOrderId: po.id, supplierContactId: contactId, amount: "20", paymentDate: date, currency: "ARS", accountId: account.id, idempotencyKey }, ctx);
    const results = await Promise.allSettled([save(first, key), save(second, key.toUpperCase())]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.ok(results.some(r => r.status === "rejected" && isConflict(r.reason)));
    assert.equal(await prisma.supplierAdvance.count({ where: { tenantId, accountId: account.id } }), 1);
    assert.equal((await getAccountBalance(account.id)).toFixed(2), "80.00");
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
    assert.equal((await createProjectOrderInvoice(s.projectId, { ...input,
      idempotencyKey: input.idempotencyKey.toUpperCase(), payNow: { ...payNow, idempotencyKey: payNow.idempotencyKey.toUpperCase() },
    }, ctx)).id, issued.id);
    const check = { kind: "ORDERS_PAID" as const, idempotencyKey: input.idempotencyKey,
      paymentKey: payNow.idempotencyKey, sourceSha256: null };
    assert.deepEqual(await recoverSupplierInvoiceAttempt(s.projectId, check, ctx), { id: issued.id });
    await assert.rejects(recoverSupplierInvoiceAttempt(s.projectId, { ...check, paymentKey: randomUUID() }, ctx), isConflict);
    await assert.rejects(recoverSupplierInvoiceAttempt(s.projectId, {
      kind: "ORDERS", idempotencyKey: input.idempotencyKey, sourceSha256: null,
    }, ctx), isConflict);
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
    const supplierQuery = { projectId: s.projectId, supplierContactId: contactId, currency: "ARS" };
    const supplierAccount = await getSupplierAccount(ctx, { ...supplierQuery, view: "movements" });
    assert.deepEqual([supplierAccount.selected?.balance, supplierAccount.selected?.paid, supplierAccount.selected?.applied, supplierAccount.selected?.available],
      ["0.00", "10.29", "10.31", "27.34"]);
    assert.equal(supplierAccount.history.filter(row => row.kind === "APPLICATION").length, 2);
    assert.equal(supplierAccount.history.filter(row => row.kind === "REFUND").length, 1);
    const advances = await getSupplierAdvanceStatement(ctx, { projectId: s.projectId, advanceId: available.id, page: 2 });
    assert.equal(advances.page, 1);
    assert.equal(advances.count, 1);
    assert.equal(advances.rows[0]?.applications[0]?.invoiceId, issued.id);
    assert.equal(advances.rows[0]?.available, "0.00");
    const position = await getProjectCashPositionProjection(s.projectId, { asOfDate: date, currency: "ARS" }, ctx);
    // 6.21 + 30.02 + 12.34 - 25.92 + 10.29. The later 15.00 is outside this date.
    assert.equal(position.currencies[0]!.paymentsMade, "32.94");
    await cancelPayment(payment.id, ctx, s.projectId, "Deshacer pago de prueba");
    const open = await getPayableBySupplierInvoiceId(issued.id, ctx, s.projectId);
    assert.deepEqual([open?.advanceAppliedAmount, open?.paidAmount, open?.balanceDue], ["10.31", "0.00", "10.29"]);
    const afterCancellation = await getSupplierAccount(ctx, supplierQuery);
    assert.deepEqual(afterCancellation.open.map(item => [item.balance,item.orders.length]), [["10.29",2]]);
    assert.equal(afterCancellation.selected?.balance, "10.29");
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
    assert.deepEqual(await recoverSupplierInvoiceAttempt(s.projectId, { ...check, idempotencyKey: fullyCovered.idempotencyKey,
      paymentKey: fullyCovered.payNow.idempotencyKey }, ctx), { id: reissued!.id });
    const prepaid = await getPayableBySupplierInvoiceId(reissued!.id, ctx, s.projectId);
    assert.deepEqual([prepaid?.advanceAppliedAmount, prepaid?.paidAmount, prepaid?.balanceDue], ["20.60", "0.00", "0.00"]);
    assert.equal(await prisma.payment.count({ where: { supplierInvoiceId: reissued!.id } }), 0);
    assert.equal(await prisma.notification.count({ where: { tenantId, linkedEntityId: reissued!.id } }), 0);
    await assert.rejects(createProjectOrderInvoice(s.projectId, { ...fullyCovered, payNow: undefined }, ctx), isConflict);
    await assert.rejects(createProjectOrderInvoice(s.projectId, { ...fullyCovered, payNow: { ...fullyCovered.payNow, reference: "Otra" } }, ctx), isConflict);
    await assert.rejects(createProjectOrderInvoice(s.projectId, { ...fullyCovered, idempotencyKey: randomUUID() }, ctx), isConflict);
  });

  it("rejects a mismatched advance in reads and blocks global mutations for another company's private project", async () => {
    const s = await scope(), po = await order(s);
    const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
      name: "Caja para alcance de anticipo", type: "CASH", currency: "ARS", openingBalance: "100",
    }), ctx);
    const data = { projectId: s.projectId, purchaseOrderId: po.id, supplierContactId: contactId,
      amount: "10.00", currency: "ARS" as const, paymentDate: date, accountId: account.id, idempotencyKey: randomUUID() };
    const advance = await registerSupplierAdvance(data, ctx);
    const filters = { projectId: s.projectId, supplierContactId: contactId };
    const report = await getSupplierAccount(ctx, filters);
    assert.equal(report.selected?.available, "10.00");
    assert.equal(report.selected?.balance, "0.00");
    assert.equal((await getSupplierAccount(other, filters)).total, 0);
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { currency: "USD" } });
    try {
      await assert.rejects(getSupplierAccount(ctx, filters), isConflict);
      await assert.rejects(getSupplierAdvanceStatement(ctx, filters), isConflict);
    } finally {
      await prisma.purchaseOrder.update({ where: { id: po.id }, data: { currency: "ARS" } });
    }
    await prisma.project.update({ where: { id: s.projectId }, data: { companyId: otherCompanyId } });
    try {
      await assert.rejects(registerSupplierAdvance({ ...data, idempotencyKey: randomUUID() }, global), denied);
      await assert.rejects(refundSupplierAdvance(s.projectId, advance.id, { refundDate: date,
        amount: "1.00", reference: "Prueba", idempotencyKey: randomUUID() }, global), denied);
      assert.equal(await prisma.accountMovement.count({ where: { projectId: s.projectId, sourceType: "SUPPLIER_ADVANCE" } }), 1);
    } finally {
      await prisma.project.update({ where: { id: s.projectId }, data: { companyId: null } });
    }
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
    const digest = "9".repeat(64);
    const [result, replayed] = await Promise.all([registerApExpense(input, ctx, digest), registerApExpense(input, ctx, digest)]);
    assert.deepEqual(replayed, result);
    assert.deepEqual(await registerApExpense(input, ctx, digest), result);
    await assert.rejects(registerApExpense(input, ctx, "8".repeat(64)), isConflict);
    assert.equal(result.primaryEntityType, "SupplierInvoice");
    assert.equal(await prisma.payment.count({ where: { supplierInvoiceId: result.primaryEntityId } }), 0);
    assert.equal(await prisma.notification.count({ where: { tenantId, linkedEntityId: result.primaryEntityId } }), 0);
    assert.equal(await prisma.supplierAdvanceApplication.count({ where: { supplierAdvanceId: advance.id } }), 1);
    await assert.rejects(createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: result.primaryEntityId }, ctx), /saldo pendiente/);
    await assert.rejects(registerApExpense({ ...input, payNow: undefined }, ctx, digest), isConflict);
    await assert.rejects(registerApExpense({ ...input, payNow: { ...input.payNow, reference: "Otra" } }, ctx, digest), isConflict);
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

  it("Q-062 rejects a second OC from another company or project before reserving quantities for the same supplier", async () => {
    const a = await scope(), b = await scope({ projectId: a.projectId, companyId: otherCompanyId }), c = await scope();
    const first = await order(a), second = await order(a), otherCompany = await order(b), otherProject = await order(c);
    for (const po of [first, second, otherCompany, otherProject]) {
      const received = await createPurchaseReceipt({
        purchaseOrderId: po.id, receiptDate: date, idempotencyKey: randomUUID(),
        lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "1" }],
      }, global);
      await confirmPurchaseReceipt(received.id, global);
    }
    const where = { tenantId, projectId: { in: [a.projectId, c.projectId] } };
    const counts = () => Promise.all([
      prisma.supplierInvoice.count({ where }),
      prisma.supplierInvoiceOrderAllocation.count({ where: { tenantId, purchaseOrder: where } }),
      prisma.payable.count({ where }), prisma.payment.count({ where }), prisma.accountMovement.count({ where }),
    ]);
    const key = randomUUID();
    const save = (candidate: Order) => createProjectOrderInvoice(a.projectId, {
      idempotencyKey: key, supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A", iibbPerceptionRate: "0", reviewedTotal: "20.00",
      allocations: [first, candidate].map(po => ({ purchaseOrderId: po.id, perceptionAmount: "0.00" })),
      lines: [first, candidate].map(po => ({
        purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id, quantity: "1",
      })),
    }, ctx);
    for (const mismatched of [otherCompany, otherProject]) {
      await assert.rejects(save(mismatched), { code: "CONFLICT", message: /renglón no pertenece/ });
      assert.deepEqual(await counts(), [0, 0, 0, 0, 0]);
    }
    const bill = await save(second);
    assert.deepEqual(await counts(), [1, 2, 0, 0, 0]);
    const saved = await getSupplierInvoiceById(bill.id, ctx, a.projectId);
    assert.equal(saved.companyId, companyId);
    assert.deepEqual(saved.orderShares.map(row => row.purchaseOrderId).sort(), [first.id, second.id].sort());
    for (const po of [first, second, otherCompany, otherProject]) {
      const summary = await getPurchaseOrderBillingSummary(po.id, global);
      assert.equal(summary.draftReservedAmount, po === first || po === second ? "10.00" : "0.00");
    }
  });

  it("Q-062 identifies a partial shared draft and only prepares the remaining quantity from the OC", async () => {
    const s = await scope();
    const first = await order(s), second = await order(s);
    await confirmPurchaseReceipt((await draft(first, ["10"])).id, ctx);
    await confirmPurchaseReceipt((await draft(second, ["1"])).id, ctx);
    const bill = await createProjectOrderInvoice(s.projectId, {
      idempotencyKey: randomUUID(), supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A", iibbPerceptionRate: "0", reviewedTotal: "40.00",
      allocations: [first, second].map(po => ({ purchaseOrderId: po.id, perceptionAmount: "0.00" })),
      lines: [first, second].map(po => ({ purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id,
        quantity: po.id === first.id ? "3" : "1" })),
    }, ctx);
    const { summary, lines } = await getPurchaseOrderInvoiceDraftPreview(first.id, s.projectId, ctx);
    assert.equal(summary.hasConsolidatedInvoice, true);
    assert.equal(summary.hasIssuedConsolidatedInvoice, false);
    assert.deepEqual(summary.sharedPayables, []);
    assert.equal(summary.openDraftInvoiceId, bill.id);
    assert.equal(lines[0]?.quantity, "7");
    assert.equal((await getPurchaseOrderBillingSummary(first.id, ctx, { includeDraftAction: true })).automaticDraft, null);
    const next = await createSupplierInvoiceDraftFromPurchaseOrder({
      projectId: s.projectId, purchaseOrderId: first.id, basis: "received",
    }, ctx, { expectedAutoDraftId: null });
    assert.notEqual(next.id, bill.id);
    assert.equal(next.lines[0]?.quantity, "7.0000");
    const multiple = await getPurchaseOrderBillingSummary(first.id, ctx, { includeDraftAction: true });
    assert.deepEqual(new Set(multiple.draftInvoices?.map(d => d.id)), new Set([bill.id, next.id]));
    assert.equal(new Set(multiple.draftInvoices?.map(d => d.code)).size, 2);
    const inbox = await getMyFieldPendingItems(ctx, { projectId: s.projectId });
    const invoiceActions = inbox.items.filter(item => item.entityType === "PURCHASE_ORDER_INVOICE");
    assert.equal(invoiceActions.find(item => item.entityId === first.id)?.actionLabel, "Revisar borradores");
    assert.equal(invoiceActions.find(item => item.entityId === first.id)?.href,
      `/proyectos/${s.projectId}/ordenes-compra/${first.id}?siguiente=facturar#facturar`);
    assert.equal(invoiceActions.find(item => item.entityId === second.id)?.href,
      `/proyectos/${s.projectId}/facturas-proveedor/${bill.id}`);
    await prisma.projectMembership.create({ data: { tenantId, projectId: s.projectId, userId: actorId } });
    const hidden = await getPurchaseOrderBillingSummary(first.id, { ...ctx, roles: ["WAREHOUSE"] });
    assert.deepEqual(hidden.draftInvoices, []);
    assert.equal(hidden.openDraftInvoiceId, null);
    assert.equal((await getPurchaseOrderBillingSummary(first.id, ctx)).draftReservedAmount, "100.00");
    assert.equal((await getPurchaseOrderBillingSummary(second.id, ctx)).draftReservedAmount, "10.00");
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
    await prisma.projectMembership.create({ data: { tenantId, projectId: s.projectId, userId: pmId, createdBy: actorId } });
    for (const po of orders) {
      const { summary } = await getPurchaseOrderInvoiceDraftPreview(po.id, s.projectId, ctx);
      assert.equal(summary.hasConsolidatedInvoice, true);
      assert.equal(summary.hasIssuedConsolidatedInvoice, true);
      assert.equal(summary.allIssuedInvoicesSettled, true);
      assert.equal(summary.paidAmount, "0.00");
      assert.deepEqual(summary.sharedPayables, [{ payableId: debts[0]!.id, invoiceCode: invoice.code }]);
      const restricted = await getPurchaseOrderBillingSummary(po.id, { ...pm, roles: ["WAREHOUSE"] });
      assert.equal(restricted.hasIssuedConsolidatedInvoice, true);
      assert.deepEqual(restricted.sharedPayables, []);
      await assert.rejects(getPurchaseOrderBillingSummary(po.id, other), denied);
      await assert.rejects(getPurchaseOrderBillingSummary(po.id, foreign), denied);
    }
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
    const payment = { payableId: debt.id, accountId: account.id, amount: "150.00", reviewedBalance: debt.balanceDue, paymentDate: new Date().toISOString().slice(0, 10),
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
      const finalPayment = await createPayment({ ...payment, amount: "160.01", reviewedBalance: "160.01", idempotencyKey: randomUUID() }, ctx, s.projectId);
      assert.deepEqual((await summaries()).map(row => row.allIssuedInvoicesSettled), [true, false]);
      const debitPayment = await createPayment({ ...payment, payableId: debitDebt.id, amount: "11.05", reviewedBalance: "11.05", idempotencyKey: randomUUID() }, ctx, s.projectId);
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
      for (const { summary } of released) {
        assert.equal(summary.hasConsolidatedInvoice, false);
        assert.equal(summary.hasIssuedConsolidatedInvoice, false);
        assert.deepEqual(summary.sharedPayables, []);
      }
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
