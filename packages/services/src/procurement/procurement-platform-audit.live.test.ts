/** Maintained AG-06 integrations for policy, hub, notification audience and the AP boundary. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import * as XLSX from "xlsx";

import { createFakeAiProvider, getBloqerAiEnv } from "@bloqer/ai";
import { Prisma, prisma } from "@bloqer/database";
import { productCalendarDateUtc } from "@bloqer/utils";
import { buildAiExecutionContext } from "../ai/context";
import { createDefaultBloqerAiToolRegistry } from "../ai/create-default-registry";
import { confirmProcurementDraft, interpretProcurementRequest, procurementChatDestinations, ProcurementBudgetsDisabledError, reviewProcurementDraft } from "./procurement-chat.service";
import { createPurchaseOrderSchema } from "@bloqer/validators";

import {
  createSupplierInvoiceDraftFromPurchaseOrder, getPurchaseOrderBillingSummary,
  getPurchaseOrderInvoiceDraftPreview,
  getSupplierInvoicePurchaseOrderWarnings, listSupplierInvoicesByPurchaseOrder,
} from "../ap/supplier-invoice-from-po.service";
import { getProjectDocumentDeliveryIndex } from "../documents/document-delivery-index.service";
import { getDocumentPageCitation, searchProjectDocumentPages } from "../documents/document-search.service";
import {
  getDocumentById, getDocumentDownloadUrl, getDocumentFileBytes, listEntityDocuments,
  listProjectDocuments, openDocumentPdfStream, uploadDocument,
} from "../documents/document.service";
import { getProjectOverviewDashboard } from "../project/project-overview-dashboard.service";
import { buildProjectOperationalListExport, exportProjectOperationalListXlsx } from "../report-exports/operational-list-export.service";
import { clearProjectAccessModeCache } from "../security/access";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { withSyntheticStorageObjects } from "../testing/storage-signing-fixture";
import { ServiceError, type ServiceContext } from "../types";
import { createSupplierInvoice, updateSupplierInvoice, issueSupplierInvoice } from "../ap/supplier-invoice.service";
import { createPayment } from "../ap/payment.service";
import {
  getCompanyProcurementSettings, getCompanyProcurementSettingsForProject, upsertCompanyProcurementSettings,
} from "./company-procurement-settings.service";
import { canViewProcurementProjectArea, canViewPurchaseRequests } from "./procurement-access";
import { filterProcurementNotificationRecipients } from "./procurement-notification-audience";
import { notifyPurchaseRequestSubmitted, runProcurementSlaReminders } from "./procurement-notifications.service";
import { getProjectProcurementHub } from "./project-procurement-hub.service";
import { getProjectProcurementFollowUp } from "./project-procurement-follow-up.service";
import { createPurchaseOrder, getPurchaseOrderById, listPurchaseOrdersByProject } from "./purchase-order.service";
import { getPurchaseRequestById, listPurchaseRequestsByProject } from "./purchase-request.service";
import { listProcurementSuppliers } from "./procurement-supplier-options.service";
import { confirmPurchaseReceipt, createPurchaseReceipt, getPurchaseReceiptById, listReceiptOrderOptions, listReceiptsByProject } from "./purchase-receipt.service";

const live = process.env.BLOQER_AUDIT_LIVE === "1";
const isError = (code: string) => (error: unknown) => error instanceof ServiceError && error.code === code;

describe("AG-06 procurement platform connections on isolated SQL", { skip: !live, concurrency: false }, () => {
  const tenantId = randomUUID(), foreignTenantId = randomUUID();
  const companyId = randomUUID(), otherCompanyId = randomUUID(), foreignCompanyId = randomUUID();
  const ownerId = randomUUID(), otherOwnerId = randomUUID(), procurementId = randomUUID();
  const globalOwnerId = randomUUID(), foremanId = randomUUID(), inactiveUserId = randomUUID();
  const contactId = randomUUID();
  const userIds = [ownerId, otherOwnerId, procurementId, globalOwnerId, foremanId, inactiveUserId];
  const ctx: ServiceContext = { tenantId, companyId, actorUserId: ownerId, roles: ["OWNER"] };
  const foreman: ServiceContext = { tenantId, companyId, actorUserId: foremanId, roles: ["SITE_FOREMAN"] };
  const today = new Date("2026-11-04T00:00:00.000Z");
  let verified = false, number = 0;

  before(async () => {
    await assertAuditDatabaseIdentity(prisma);
    verified = true;
    clearProjectAccessModeCache();
    await prisma.$transaction(async (tx) => {
      await tx.tenant.createMany({ data: [tenantId, foreignTenantId].map((id) => ({
        id, name: "Synthetic AG06 platform", slug: `audit-ag06-platform-${id}`, projectAccessMode: "MEMBERSHIP_SCOPED" as const,
      })) });
      await tx.company.createMany({ data: [
        { id: companyId, tenantId, name: "Synthetic AG06 company A", legalName: "Empresa A SA" },
        { id: otherCompanyId, tenantId, name: "Synthetic AG06 company B" },
        { id: foreignCompanyId, tenantId: foreignTenantId, name: "Synthetic AG06 foreign company" },
      ] });
      await tx.user.createMany({ data: userIds.map((id) => ({ id, email: `audit-ag06-${id}@example.test`, status: id === inactiveUserId ? "INACTIVE" as const : "ACTIVE" as const })) });
      await tx.userMembership.createMany({ data: [
        { tenantId, companyId, userId: ownerId, roles: ["OWNER"] },
        { tenantId, companyId: otherCompanyId, userId: otherOwnerId, roles: ["OWNER"] },
        { tenantId, companyId, userId: procurementId, roles: ["PROCUREMENT"] },
        { tenantId, companyId: null, userId: globalOwnerId, roles: ["OWNER"] },
        { tenantId, companyId, userId: foremanId, roles: ["SITE_FOREMAN"] },
        { tenantId, companyId, userId: inactiveUserId, roles: ["PROCUREMENT"] },
      ] });
      await tx.contact.create({ data: { id: contactId, tenantId, legalName: "Synthetic AG06 supplier" } });
      await tx.contactRole.createMany({ data: ["SUPPLIER", "CLIENT"].map((role) => ({ tenantId, contactId, role: role as "SUPPLIER" | "CLIENT" })) });
    }, { timeout: 30_000 });
  });

  after(async () => {
    clearProjectAccessModeCache();
    if (!verified) return;
    try {
      await prisma.$transaction(async (tx) => {
        const tenants = { in: [tenantId, foreignTenantId] };
        await tx.emailDeliveryLog.deleteMany({ where: { tenantId: tenants } });
        await tx.notification.deleteMany({ where: { tenantId: tenants } });
        await tx.documentAttachment.deleteMany({ where: { tenantId: tenants } });
        await tx.documentFolder.deleteMany({ where: { tenantId: tenants } });
        await tx.userNotificationEmailPreference.deleteMany({ where: { tenantId: tenants } });
        await tx.tenantNotificationEmailPolicy.deleteMany({ where: { tenantId: tenants } });
        await tx.accountMovement.deleteMany({ where: { tenantId: tenants } });
        await tx.payment.deleteMany({ where: { tenantId: tenants } });
        await tx.payable.deleteMany({ where: { tenantId: tenants } });
        await tx.supplierInvoiceLine.deleteMany({ where: { invoice: { tenantId: tenants } } });
        await tx.supplierInvoice.deleteMany({ where: { tenantId: tenants, documentKind: { not: "INVOICE" } } });
        await tx.supplierInvoice.deleteMany({ where: { tenantId: tenants } });
        await tx.purchaseReceiptLine.deleteMany({ where: { purchaseReceipt: { tenantId: tenants } } });
        await tx.purchaseReceipt.deleteMany({ where: { tenantId: tenants } });
        await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrder: { tenantId: tenants } } });
        await tx.purchaseOrder.deleteMany({ where: { tenantId: tenants } });
        await tx.procurementQuoteLine.deleteMany({ where: { procurementQuote: { tenantId: tenants } } });
        await tx.procurementQuote.deleteMany({ where: { tenantId: tenants } });
        await tx.purchaseRequestLine.deleteMany({ where: { purchaseRequest: { tenantId: tenants } } });
        await tx.purchaseRequest.deleteMany({ where: { tenantId: tenants } });
        await tx.auditLog.deleteMany({ where: { tenantId: tenants } });
        await tx.costAnalysisLine.deleteMany({ where: { budget: { tenantId: tenants } } });
        await tx.costItem.deleteMany({ where: { budget: { tenantId: tenants } } });
        await tx.wbsNode.deleteMany({ where: { budget: { tenantId: tenants } } });
        await tx.budget.deleteMany({ where: { tenantId: tenants } });
        await tx.projectMembership.deleteMany({ where: { tenantId: tenants } });
        await tx.project.deleteMany({ where: { tenantId: tenants } });
        await tx.treasuryAccount.deleteMany({ where: { tenantId: tenants } });
        await tx.contactRole.deleteMany({ where: { tenantId: tenants } });
        await tx.contact.deleteMany({ where: { tenantId: tenants } });
        await tx.companyProcurementSettings.deleteMany({ where: { companyId: { in: [companyId, otherCompanyId, foreignCompanyId] } } });
        await tx.userMembership.deleteMany({ where: { tenantId: tenants } });
        await tx.tenantModuleSetting.deleteMany({ where: { tenantId: tenants } });
        await tx.company.deleteMany({ where: { tenantId: tenants } });
        await tx.tenant.deleteMany({ where: { id: tenants } });
        await tx.user.deleteMany({ where: { id: { in: userIds } } });
      }, { timeout: 30_000 });
    } finally { await prisma.$disconnect(); }
  });

  async function scope(currency = "ARS") {
    const projectId = randomUUID(), budgetId = randomUUID(), wbsNodeId = randomUUID();
    await prisma.$transaction(async (tx) => {
      await tx.project.create({ data: { id: projectId, tenantId, companyId: null, clientContactId: contactId, name: "Synthetic AG06 shared project", code: randomUUID(), status: "ACTIVE", country: "AR" } });
      await tx.projectMembership.createMany({ data: userIds.map((userId) => ({ tenantId, projectId, userId })) });
      await tx.budget.create({ data: { id: budgetId, tenantId, companyId: null, projectId, name: "Synthetic AG06 shared budget", versionNumber: 1, currency, status: "APPROVED" } });
      await tx.wbsNode.create({ data: { id: wbsNodeId, budgetId, code: "1", name: "Synthetic AG06 item", type: "ITEM" } });
      await tx.costItem.create({ data: { budgetId, wbsNodeId, unit: "un", quantity: 10, unitCostDirect: 10, totalCostDirect: 100, unitSalePrice: 15, totalSalePrice: 150 } });
    }, { timeout: 30_000 });
    return { projectId, budgetId, wbsNodeId, currency };
  }
  type Scope = Awaited<ReturnType<typeof scope>>;

  async function po(s: Scope, options: { company?: string; status?: "DRAFT" | "SUBMITTED" | "CONFIRMED" | "PARTIALLY_RECEIVED"; received?: number; documentNumber?: number } = {}) {
    return prisma.purchaseOrder.create({ data: {
      tenantId, companyId: options.company ?? companyId, projectId: s.projectId, supplierContactId: contactId,
      number: options.documentNumber ?? ++number, issueDate: today, currency: s.currency, fxRate: s.currency === "ARS" ? 1 : "1234.567890",
      subtotal: 100, totalAmount: 100, totalAmountArs: s.currency === "ARS" ? "100" : "123456.79", status: options.status ?? "CONFIRMED",
      lines: { create: { wbsNodeId: s.wbsNodeId, description: "Synthetic AG06 purchase", unit: "un", quantity: 10, unitPrice: 10, lineSubtotal: 100, lineTotal: 100, receivedQuantity: options.received ?? 4 } },
    }, include: { lines: true } });
  }
  type Order = Awaited<ReturnType<typeof po>>;

  async function invoice(order: Order, options: { company?: string; currency?: string; linkedLineId?: string | null; amount?: number } = {}) {
    const amount = options.amount ?? 10, currency = options.currency ?? order.currency;
    return prisma.supplierInvoice.create({ data: {
      tenantId, companyId: options.company ?? order.companyId, projectId: order.projectId, supplierContactId: contactId,
      purchaseOrderId: order.id, number: ++number, issueDate: today, dueDate: today, status: "ISSUED", currency,
      fxRate: currency === "ARS" ? 1 : 1400, amountArs: new Prisma.Decimal(amount).mul(currency === "ARS" ? 1 : 1400).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP), subtotal: amount, totalAmount: amount,
      lines: { create: { wbsNodeId: order.lines[0]!.wbsNodeId, purchaseOrderLineId: options.linkedLineId === undefined ? order.lines[0]!.id : options.linkedLineId, description: "Synthetic AG06 invoice", quantity: 1, unitPrice: amount, lineSubtotal: amount, lineTotal: amount } },
    } });
  }

  async function request(s: Scope, company = companyId, options: { quote?: boolean; stale?: boolean; documentNumber?: number } = {}) {
    const row = await prisma.purchaseRequest.create({ data: {
      tenantId, companyId: company, projectId: s.projectId, number: options.documentNumber ?? ++number, status: "SUBMITTED", requestedByUserId: ownerId,
      neededByDate: today,
      submittedAt: options.stale ? new Date(Date.now() - 5 * 86_400_000) : new Date(),
      lines: { create: { wbsNodeId: s.wbsNodeId, description: "Synthetic AG06 request", unit: "un", quantity: 1, budgetUnitCostSnapshot: 10 } },
    }, include: { lines: true } });
    if (options.quote) await prisma.procurementQuote.create({ data: {
      tenantId, purchaseRequestId: row.id, supplierContactId: contactId, status: "RECEIVED", currency: s.currency, subtotal: 10, totalAmount: 10, totalAmountArs: 10,
      lines: { create: { purchaseRequestLineId: row.lines[0]!.id, unitPrice: 10, lineSubtotal: 10, lineTotal: 10 } },
    } });
    return row;
  }

  async function receipt(order: Order, quantities = [4, 4], company = order.companyId, receiptDate = today) {
    return prisma.purchaseReceipt.create({ data: {
      tenantId, companyId: company, projectId: order.projectId, purchaseOrderId: order.id, supplierContactId: contactId, receiptDate, status: "CONFIRMED",
      lines: { create: quantities.map((quantityReceived) => ({ purchaseOrderLineId: order.lines[0]!.id, quantityReceived })) },
    } });
  }

  for (const automatic of [false, true]) {
    it(`AG-14 D-108 ${automatic ? "creates the automatic draft" : "suggests the pending manual lines"} despite a zero monetary gap`, async () => {
      const s = await scope();
      const order = await po(s, { received: 1, status: "PARTIALLY_RECEIVED" });
      const firstLine = order.lines[0]!;
      await prisma.purchaseOrderLine.update({ where: { id: firstLine.id }, data: {
        quantity: 1, unitPrice: 100, lineSubtotal: 100, lineTotal: 100,
      } });
      const secondLine = await prisma.purchaseOrderLine.create({ data: {
        purchaseOrderId: order.id, wbsNodeId: s.wbsNodeId, description: "Synthetic second billed item",
        unit: "un", quantity: 1, unitPrice: 100, lineSubtotal: 100, lineTotal: 100, sortOrder: 1,
      } });
      await prisma.purchaseOrder.update({ where: { id: order.id }, data: {
        subtotal: 200, totalAmount: 200, totalAmountArs: 200,
      } });
      await receipt(order, [1]);
      await invoice(order, { amount: 200 });
      const draftReceipt = await createPurchaseReceipt({
        purchaseOrderId: order.id, receiptDate: "2026-11-04", idempotencyKey: randomUUID(),
        lines: [{ purchaseOrderLineId: secondLine.id, quantityReceived: "1" }],
      }, ctx);
      await upsertCompanyProcurementSettings(companyId, { autoDraftApInvoiceOnReceipt: automatic }, ctx);
      try {
        const confirmed = await confirmPurchaseReceipt(draftReceipt.id, ctx);
        assert.equal(confirmed.status, "CONFIRMED");
        assert.equal(confirmed.autoDraftApWarning, undefined);
        const summary = await getPurchaseOrderBillingSummary(order.id, ctx);
        assert.equal(summary.pendingToInvoice, "0.00");
        assert.equal(summary.allReceivedAmountIssued, true);
        assert.equal(summary.allReceivedInvoiceLinesIssued, false);
        const preview = await getPurchaseOrderInvoiceDraftPreview(order.id, s.projectId, ctx);
        if (automatic) {
          const draft = await prisma.supplierInvoice.findFirstOrThrow({
            where: { purchaseOrderId: order.id, status: "DRAFT" }, include: { lines: true, payable: true },
          });
          assert.equal(draft.payable, null);
          assert.deepEqual(draft.lines.map((line) => [line.purchaseOrderLineId, line.quantity.toFixed(4)]),
            [[secondLine.id, "1.0000"]]);
          assert.deepEqual(summary.pendingInvoiceLineIds, []);
          assert.deepEqual(preview.lines, []);

          await updateSupplierInvoice(draft.id, { invoiceLetter: "A" }, ctx, s.projectId);
          const issued = await issueSupplierInvoice(draft.id, ctx, s.projectId);
          assert.equal(issued.status, "ISSUED");
          assert.equal((await getPurchaseOrderBillingSummary(order.id, ctx)).allReceivedInvoiceLinesIssued, true);
          const obligation = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: draft.id } });
          const bank = await prisma.treasuryAccount.create({ data: {
            tenantId, companyId, type: "BANK", currency: "ARS", openingBalance: "1000", name: "Synthetic AG14 cash account",
          } });
          const paymentInput = {
            payableId: obligation.id, reviewedBalance: obligation.originalAmount.toFixed(2), accountId: bank.id, paymentDate: "2026-11-05",
            payFullBalance: true, idempotencyKey: randomUUID(), reference: null,
          };
          const payment = await createPayment(paymentInput, ctx, s.projectId);
          assert.equal((await createPayment(paymentInput, ctx, s.projectId)).id, payment.id);
          const movement = await prisma.accountMovement.findMany({ where: { tenantId, sourceType: "PAYMENT", sourceId: payment.id } });
          assert.equal(movement.length, 1);
          assert.equal(movement[0]?.type, "OUTFLOW");
          assert.equal(movement[0]?.amount.toFixed(2), obligation.originalAmount.toFixed(2));
          assert.equal((await prisma.payable.findUniqueOrThrow({ where: { id: obligation.id } })).status, "PAID");
        } else {
          assert.deepEqual(summary.pendingInvoiceLineIds, [secondLine.id]);
          assert.deepEqual(preview.lines.map((line) => [line.purchaseOrderLineId, line.quantity]), [[secondLine.id, "1"]]);
          // Legacy coverage that lacks an item link stays unproven and uses its existing monetary guard.
          await invoice(order, { amount: 10, linkedLineId: null });
          const ambiguous = await getPurchaseOrderInvoiceDraftPreview(order.id, s.projectId, ctx);
          assert.equal(ambiguous.summary.unlinkedInvoiceCount, 1);
          assert.deepEqual(ambiguous.lines, []);
          await assert.rejects(() => createSupplierInvoiceDraftFromPurchaseOrder({
            projectId: s.projectId, purchaseOrderId: order.id, purchaseReceiptId: draftReceipt.id, basis: "received",
          }, ctx), isError("CONFLICT"));
          assert.equal(await prisma.supplierInvoice.count({ where: { purchaseOrderId: order.id, status: "DRAFT" } }), 0);
        }
      } finally {
        await upsertCompanyProcurementSettings(companyId, { autoDraftApInvoiceOnReceipt: false }, ctx);
      }
    });
  }

  it("AG-14 D-108 preserves an edited automatic invoice when another receipt is confirmed", async () => {
    const s = await scope();
    const order = await po(s, { received: 1, status: "PARTIALLY_RECEIVED" });
    const firstReceipt = await receipt(order, [1]);
    const source = { purchaseOrderId: order.id, projectId: s.projectId, basis: "received" as const };
    const draft = await createSupplierInvoiceDraftFromPurchaseOrder({ ...source, purchaseReceiptId: firstReceipt.id }, ctx);
    const firstLine = draft.lines[0]!;
    const edited = await updateSupplierInvoice(draft.id, { lines: [{
      id: firstLine.id, description: firstLine.description, purchaseOrderLineId: firstLine.purchaseOrderLineId,
      wbsNodeId: firstLine.wbsNodeId, costAnalysisLineId: firstLine.costAnalysisLineId,
      costType: "MATERIAL", quantity: firstLine.quantity, unitPrice: "12", taxRate: firstLine.taxRate,
      discountPct: firstLine.discountPct, sortOrder: firstLine.sortOrder,
    }] }, ctx, s.projectId);
    const unchanged = await createSupplierInvoiceDraftFromPurchaseOrder(source, ctx);
    assert.equal(unchanged.id, edited.id);
    assert.deepEqual(unchanged.lines, edited.lines);

    const secondReceipt = await createPurchaseReceipt({
      purchaseOrderId: order.id, receiptDate: "2026-11-04", idempotencyKey: randomUUID(),
      lines: [{ purchaseOrderLineId: order.lines[0]!.id, quantityReceived: "1" }],
    }, ctx);
    await upsertCompanyProcurementSettings(companyId, { autoDraftApInvoiceOnReceipt: true }, ctx);
    try {
      const confirmed = await confirmPurchaseReceipt(secondReceipt.id, ctx);
      assert.equal(confirmed.status, "CONFIRMED");
      assert.match(confirmed.autoDraftApWarning ?? "", /ya tiene ediciones guardadas/);
      const panel = await getPurchaseOrderBillingSummary(order.id, ctx, { includeDraftAction: true });
      assert.deepEqual(panel.automaticDraft, { id: draft.id, hasSavedEdits: true });
      assert.equal((await getPurchaseOrderBillingSummary(order.id, ctx)).automaticDraft, null);
      await assert.rejects(() => createSupplierInvoiceDraftFromPurchaseOrder(source, ctx),
        (err: unknown) => isError("CONFLICT")(err) && err instanceof Error && /Completar factura/.test(err.message));
      const drafts = await prisma.supplierInvoice.findMany({
        where: { purchaseOrderId: order.id, status: "DRAFT" }, include: { lines: true, payable: true },
      });
      assert.equal(drafts.length, 1);
      const saved = drafts[0]!;
      assert.equal(saved.id, edited.id);
      assert.equal(saved.totalAmount.toFixed(2), edited.totalAmount);
      assert.equal(saved.lines[0]?.id, edited.lines[0]?.id);
      assert.equal(saved.lines[0]?.unitPrice.toFixed(4), "12.0000");
      assert.equal(saved.lines[0]?.quantity.toFixed(4), "1.0000");
      assert.equal(saved.payable, null);
    } finally {
      await upsertCompanyProcurementSettings(companyId, { autoDraftApInvoiceOnReceipt: false }, ctx);
    }
  });

  it("rejects invalid direct policy input before replacing stored values", async () => {
    await upsertCompanyProcurementSettings(companyId, { minQuotesRequired: 2, maxQuotesAllowed: 3 }, ctx);
    await assert.rejects(() => upsertCompanyProcurementSettings(companyId, { minQuotesRequired: 0 }, ctx), isError("VALIDATION"));
    assert.equal((await getCompanyProcurementSettings(companyId, ctx)).minQuotesRequired, 2);
  });

  it("validates partial policy changes against the stored complementary limit", async () => {
    await assert.rejects(() => upsertCompanyProcurementSettings(companyId, { maxQuotesAllowed: 1 }, ctx), isError("VALIDATION"));
    assert.equal((await getCompanyProcurementSettings(companyId, ctx)).maxQuotesAllowed, 3);
  });

  it("serializes concurrent individually valid policy changes without storing min greater than max", async () => {
    const results = await Promise.allSettled([
      upsertCompanyProcurementSettings(companyId, { minQuotesRequired: 3 }, ctx),
      upsertCompanyProcurementSettings(companyId, { maxQuotesAllowed: 2 }, ctx),
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    const rejected = results.find((result) => result.status === "rejected");
    assert.ok(rejected?.status === "rejected" && isError("VALIDATION")(rejected.reason));
    const saved = await getCompanyProcurementSettings(companyId, ctx);
    assert.ok(saved.minQuotesRequired <= saved.maxQuotesAllowed);
  });

  it("rounds policy money and records a scoped before/after audit atomically", async () => {
    const saved = await upsertCompanyProcurementSettings(companyId, { poApprovalThresholdArs: "100.005" }, ctx);
    assert.equal(saved.poApprovalThresholdArs, "100.01");
    const row = await prisma.companyProcurementSettings.findUniqueOrThrow({ where: { companyId } });
    assert.equal(row.poApprovalThresholdArs?.toFixed(4), "100.0100");
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, entityId: row.id, action: "company_procurement_settings.updated" }, orderBy: { createdAt: "desc" } });
    assert.equal(audit.companyId, companyId);
    assert.equal(audit.actorUserId, ownerId);
    assert.equal((audit.after as Record<string, unknown>).poApprovalThresholdArs, "100.01");
  });

  it("rolls policy changes back when audit insertion fails", async () => {
    const beforeRow = await prisma.companyProcurementSettings.findUniqueOrThrow({ where: { companyId } });
    const originalTransaction = prisma.$transaction;
    const transaction = originalTransaction.bind(prisma);
    const failingTransaction = async (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options: object) => transaction(async (tx) => {
      const failingAudit = new Proxy(tx.auditLog, { get(target, key) { return key === "create" ? async () => { throw new Error("synthetic audit failure"); } : Reflect.get(target, key); } });
      const wrapped = new Proxy(tx, { get(target, key) { return key === "auditLog" ? failingAudit : Reflect.get(target, key); } });
      return work(wrapped);
    }, options);
    prisma.$transaction = failingTransaction as typeof prisma.$transaction;
    try {
      await assert.rejects(() => upsertCompanyProcurementSettings(companyId, { allowDirectPo: !beforeRow.allowDirectPo }, ctx), /synthetic audit failure/);
    } finally {
      prisma.$transaction = originalTransaction;
    }
    const afterRow = await prisma.companyProcurementSettings.findUniqueOrThrow({ where: { companyId } });
    assert.equal(afterRow.allowDirectPo, beforeRow.allowDirectPo);
    assert.equal(afterRow.updatedAt.getTime(), beforeRow.updatedAt.getTime());
  });

  it("preserves company isolation even for an owner changing policies", async () => {
    await assert.rejects(() => upsertCompanyProcurementSettings(otherCompanyId, {}, ctx), isError("FORBIDDEN"));
  });

  it("resolves shared-project policy from the selected company without guessing for a global context", async () => {
    const s = await scope();
    assert.equal((await getCompanyProcurementSettingsForProject(s.projectId, ctx)).companyId, companyId);
    await assert.rejects(() => getCompanyProcurementSettingsForProject(s.projectId, { ...ctx, companyId: null, actorUserId: globalOwnerId }), isError("CONFLICT"));
  });

  it("counts only own-company requests, quotes, orders and receipts in a shared-project hub", async () => {
    const s = await scope();
    await request(s, companyId, { quote: true }); await request(s); await request(s, otherCompanyId, { quote: true });
    await po(s, { status: "DRAFT" }); await po(s, { company: otherCompanyId, status: "DRAFT" });
    const received = await po(s); await receipt(received, [4], companyId, productCalendarDateUtc());
    const hub = await getProjectProcurementHub(s.projectId, ctx);
    assert.equal(hub.purchaseRequests.submitted, 2); assert.equal(hub.purchaseRequests.awaitingQuotes, 1);
    assert.equal(hub.purchaseOrders.draft, 1); assert.equal(hub.receipts.recentConfirmed, 1);
    assert.equal(hub.canViewOrders, true);
  });

  it("keeps repeated request and order numbers distinct across two companies in a shared project", async () => {
    const s = await scope();
    const other = { ...ctx, companyId: otherCompanyId, actorUserId: otherOwnerId };
    const global = { ...ctx, companyId: null, actorUserId: globalOwnerId };
    const a = await request(s);
    const b = await request(s, otherCompanyId, { documentNumber: a.number, quote: true });
    const draftA = await po(s, { status: "DRAFT" });
    const draftB = await po(s, { company: otherCompanyId, status: "DRAFT", documentNumber: draftA.number });
    const orderA = await po(s);
    const orderB = await po(s, { company: otherCompanyId, documentNumber: orderA.number });
    const deliveryA = await receipt(orderA, [4]);
    const deliveryB = await receipt(orderB, [4]);
    await invoice(orderA, { amount: 40, linkedLineId: null });
    const requests = { kind: "requests", metric: "submitted", page: 1 } as const;
    const orders = { kind: "orders", metric: "draft", page: 1 } as const;
    for (const [session, sc, draft, order, missing] of [[ctx, a, draftA, orderA, 1], [other, b, draftB, orderB, 0]] as const) {
      const hub = await getProjectProcurementHub(s.projectId, session, requests);
      assert.equal(hub.consolidated, false);
      assert.equal(hub.purchaseRequests.awaitingQuotes, missing);
      assert.deepEqual(hub.documents?.rows.map(r => r.id), [sc.id]);
      const drafts = await getProjectProcurementHub(s.projectId, session, orders);
      assert.equal(drafts.documents?.total, 1);
      assert.deepEqual(drafts.documents?.rows.map(r => r.id), [draft.id]);
      const deliveries = await getProjectProcurementFollowUp(s.projectId, session, 1, true);
      assert.deepEqual(deliveries.rows.map(r => r.id), [order.id]);
      const options = await listReceiptOrderOptions(s.projectId, session);
      assert.deepEqual(options.map(r => r.id), [order.id]);
      assert.equal(options[0]?.companyName, null);
      assert.ok(!Object.hasOwn(options[0]!, "totalAmount"));
      const matching = await listReceiptsByProject(s.projectId, session, { search: options[0]!.code, status: "CONFIRMED" });
      assert.deepEqual(matching.map(row => row.purchaseOrderId), [order.id]);
      assert.equal(deliveries.rows[0]?.billing?.hasUnlinkedIssuedInvoice, session === ctx);
      assert.equal(deliveries.rows[0]?.billing?.invoicedAmount, session === ctx ? "40.00" : "0.00");
    }
    for (const [selection, left, right] of [[requests, a, b], [orders, draftA, draftB]] as const) {
      const hub = await getProjectProcurementHub(s.projectId, global, selection);
      assert.equal(hub.consolidated, true);
      assert.equal(hub.documents?.total, 2);
      assert.equal(hub.documents?.rows[0]?.code, hub.documents?.rows[1]?.code);
      assert.deepEqual(new Map(hub.documents?.rows.map(row => [row.id, row.companyName])),
        new Map([[left.id, "Empresa A SA"], [right.id, "Synthetic AG06 company B"]]));
    }
    const all = await getProjectProcurementFollowUp(s.projectId, global);
    assert.deepEqual(new Map(all.rows.map(row => [row.id, row.companyName])),
      new Map([[orderA.id, "Empresa A SA"], [orderB.id, "Synthetic AG06 company B"]]));
    const requestRows = await listPurchaseRequestsByProject(s.projectId, global);
    const orderRows = await listPurchaseOrdersByProject(s.projectId, global);
    const receiptRows = await listReceiptsByProject(s.projectId, global);
    const choices = await listReceiptOrderOptions(s.projectId, global);
    assert.deepEqual(new Map(choices.map(option => [option.id, option.companyName])),
      new Map([[orderA.id, "Empresa A SA"], [orderB.id, "Synthetic AG06 company B"]]));
    assert.equal(choices[0]!.code, choices[1]!.code);
    assert.deepEqual((await listReceiptsByProject(s.projectId, global, { search: "Emprésa A" })).map(row => row.id), [deliveryA.id]);
    assert.deepEqual(await listReceiptsByProject(s.projectId, ctx, { search: "Synthetic AG06 company B" }), []);
    assert.deepEqual(await listReceiptsByProject(s.projectId, global, { status: "DRAFT" }), []);
    await assert.rejects(listReceiptOrderOptions(s.projectId, { ...ctx, roles: [] }), isError("FORBIDDEN"));
    for (const [sc, oc, rc, label] of [[a, orderA, deliveryA, "Empresa A SA"], [b, orderB, deliveryB, "Synthetic AG06 company B"]] as const) {
      assert.equal(requestRows.find(r => r.id === sc.id)?.companyName, label);
      assert.equal(orderRows.find(r => r.id === oc.id)?.companyName, label);
      assert.equal(receiptRows.find(r => r.id === rc.id)?.companyName, label);
      assert.equal((await getPurchaseRequestById(sc.id, global)).companyName, label);
      assert.equal((await getPurchaseOrderById(oc.id, global)).companyName, label);
      assert.equal((await getPurchaseReceiptById(rc.id, global)).companyName, label);
    }
    await assert.rejects(getPurchaseReceiptById(deliveryB.id, ctx), isError("FORBIDDEN"));
    await assert.rejects(getPurchaseOrderById(orderB.id, ctx), isError("FORBIDDEN"));
    await assert.rejects(getPurchaseRequestById(a.id, other), isError("FORBIDDEN"));
    await assert.rejects(getProjectProcurementHub(s.projectId, { ...global, tenantId: foreignTenantId }, orders), isError("FORBIDDEN"));
    await assert.rejects(getProjectProcurementHub(s.projectId, { ...foreman, actorUserId: randomUUID() }, requests), isError("FORBIDDEN"));
  });

  it("filters before paging and never repeats or drops same-number orders across companies", async () => {
    const s = await scope();
    const other = { ...ctx, actorUserId: otherOwnerId, companyId: otherCompanyId };
    const global = { ...ctx, actorUserId: globalOwnerId, companyId: null };
    const ownIds: string[] = [], otherIds: string[] = [];
    for (let pair = 0; pair < 11; pair++) {
      const first = await po(s, { status: "SUBMITTED", received: 0 });
      const second = await po(s, { status: "SUBMITTED", received: 0, company: otherCompanyId, documentNumber: first.number });
      ownIds.push(first.id);
      otherIds.push(second.id);
    }
    await po(await scope(), { status: "SUBMITTED", received: 0 });
    for (const [session, expected] of [[ctx, ownIds], [other, otherIds], [global, [...ownIds, ...otherIds]]] as const) {
      const ids: string[] = [];
      for (let page = 1; page <= Math.ceil(expected.length / 10); page++) {
        const hub = await getProjectProcurementHub(s.projectId, session, { kind: "orders", metric: "submitted", page });
        assert.equal(hub.purchaseOrders.submitted, expected.length);
        assert.equal(hub.documents?.total, expected.length);
        assert.ok(hub.documents);
        ids.push(...hub.documents.rows.map(row => row.id));
      }
      assert.deepEqual(ids.sort(), [...expected].sort());
    }
  });

  it("rejects a direct OC without a unique company before writing anything", async () => {
    const s = await scope();
    const input = createPurchaseOrderSchema.parse({
      projectId: s.projectId, supplierContactId: contactId, issueDate: "2026-12-15",
      lines: [{ wbsNodeId: s.wbsNodeId, description: "Material", quantity: "1", unitPrice: "10" }],
    });
    await assert.rejects(createPurchaseOrder(input, { ...ctx, companyId: null, actorUserId: globalOwnerId }), isError("CONFLICT"));
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: s.projectId } }), 0);
  });

  it("limits the supplier picker and draft links to authorized destinations", async () => {
    const s = await scope();
    const manager: ServiceContext = { ...ctx, actorUserId: procurementId, roles: ["PROJECT_MANAGER"] };
    const warehouse: ServiceContext = { ...manager, roles: ["WAREHOUSE"] };
    assert.deepEqual(await listProcurementSuppliers(s.projectId, manager), [
      { id: contactId, legalName: "Synthetic AG06 supplier", fantasyName: null },
    ]);
    await assert.rejects(listProcurementSuppliers(s.projectId, warehouse), isError("FORBIDDEN"));
    const order = await po(s);
    const draft = await invoice(order);
    await prisma.supplierInvoice.update({ where: { id: draft.id }, data: { status: "DRAFT" } });
    for (const [session, visible] of [[warehouse, false], [manager, true]] as const) {
      const [row] = (await getProjectProcurementFollowUp(s.projectId, session)).rows;
      assert.equal((await getPurchaseOrderBillingSummary(order.id, session)).openDraftInvoiceId, visible ? draft.id : null);
      assert.equal(row?.canViewInvoice, visible);
      assert.equal(row?.billing?.draftInvoiceCount, 1);
      assert.equal(row?.billing?.openDraftInvoiceId, visible ? draft.id : null);
    }
  });

  it("counts just today and the preceding thirteen calendar dates within the selected company", async () => {
    const s = await scope();
    const order = await po(s);
    const date = productCalendarDateUtc();
    for (const delta of [-14, -13, 0, 1]) {
      const value = new Date(date);
      value.setUTCDate(value.getUTCDate() + delta);
      await receipt(order, [1], companyId, value);
    }
    await receipt(await po(s, { company: otherCompanyId }), [1], otherCompanyId, date);
    assert.equal((await getProjectProcurementHub(s.projectId, ctx)).receipts.recentConfirmed, 2);
  });

  it("keeps SC-only hub access without consulting hidden orders or receipts", async () => {
    assert.equal(canViewPurchaseRequests(foreman.roles), true); assert.equal(canViewProcurementProjectArea(foreman.roles), false);
    const s = await scope(); await request(s); await po(s);
    const orderCount = prisma.purchaseOrder.count, receiptCount = prisma.purchaseReceipt.count;
    prisma.purchaseOrder.count = (async () => { throw new Error("hidden PO source read"); }) as typeof orderCount;
    prisma.purchaseReceipt.count = (async () => { throw new Error("hidden receipt source read"); }) as typeof receiptCount;
    try {
      const hub = await getProjectProcurementHub(s.projectId, foreman);
      assert.equal(hub.purchaseRequests.submitted, 1); assert.equal(hub.canViewOrders, false);
    } finally {
      prisma.purchaseOrder.count = orderCount; prisma.purchaseReceipt.count = receiptCount;
    }
  });

  it("T01 keeps quote files and indexed prices private while the foreman can still read request evidence", async () => {
    const s = await scope(), pr = await request(s, companyId, { quote: true });
    const { projectId } = s;
    const quote = await prisma.procurementQuote.findFirstOrThrow({ where: { tenantId, purchaseRequestId: pr.id } });
    const buyer: ServiceContext = { tenantId, companyId, actorUserId: procurementId, roles: ["PROCUREMENT"] };
    const prices = Buffer.from("%PDF-1.7\nOferta comercial ARS 123");
    const details = Buffer.from("%PDF-1.7\nMedidas del pedido");
    await withSyntheticStorageObjects(async () => {
      const upload = { projectId, mimeType: "application/pdf", category: "OTHER" } as const;
      const { documentId: offerId } = await uploadDocument({
        ...upload, originalFileName: "oferta.pdf", sizeBytes: prices.length, idempotencyKey: randomUUID(),
        linkedEntityType: "PROCUREMENT_QUOTE", linkedEntityId: quote.id,
      }, prices, buyer);
      const { documentId: requestId } = await uploadDocument({
        ...upload, originalFileName: "medidas.pdf", sizeBytes: details.length, idempotencyKey: randomUUID(),
        linkedEntityType: "PURCHASE_REQUEST", linkedEntityId: pr.id,
      }, details, foreman);
      await prisma.documentSearchPage.create({ data: {
        tenantId, documentId: offerId, pageNumber: 1, text: "Oferta comercial ARS 123",
      } });

      const ids = (rows: { id: string }[]) => rows.map(row => row.id);
      assert.deepEqual(ids(await listEntityDocuments("PURCHASE_REQUEST", pr.id, foreman, { projectId })), [requestId]);
      assert.deepEqual((await getDocumentFileBytes(requestId, foreman)).body, details);
      assert.deepEqual(ids(await listProjectDocuments(projectId, {}, foreman)), [requestId]);
      assert.equal((await getProjectOverviewDashboard(foreman, projectId)).activity.documentsCount, 1);
      assert.deepEqual(ids((await getProjectDocumentDeliveryIndex(projectId, {}, foreman)).rows), [requestId]);
      assert.deepEqual(await listProjectDocuments(projectId, { search: "oferta" }, foreman), []);
      assert.deepEqual(await searchProjectDocumentPages(projectId, "comercial", false, foreman), { indexedDocuments: 0, hits: [] });
      await assert.rejects(listEntityDocuments("PROCUREMENT_QUOTE", quote.id, foreman, { projectId }), isError("FORBIDDEN"));
      await assert.rejects(getDocumentPageCitation(projectId, offerId, 1, foreman), isError("FORBIDDEN"));
      await assert.rejects(getDocumentById(offerId, foreman), isError("FORBIDDEN"));
      await assert.rejects(getDocumentFileBytes(offerId, foreman), isError("FORBIDDEN"));
      await assert.rejects(openDocumentPdfStream(offerId, foreman, "bytes=0-5"), isError("FORBIDDEN"));
      for (const disposition of ["inline", "attachment"] as const) {
        await assert.rejects(getDocumentDownloadUrl(offerId, foreman, { disposition }), isError("FORBIDDEN"));
        const url = new URL(await getDocumentDownloadUrl(offerId, buyer, { disposition }));
        assert.ok(url.searchParams.get("response-content-disposition")?.startsWith(disposition));
      }
      assert.deepEqual(ids(await listEntityDocuments("PROCUREMENT_QUOTE", quote.id, buyer, { projectId })), [offerId]);
      assert.deepEqual(ids(await listProjectDocuments(projectId, { search: "oferta" }, buyer)), [offerId]);
      assert.equal((await getProjectOverviewDashboard(buyer, projectId)).activity.documentsCount, 2);
      assert.deepEqual((await searchProjectDocumentPages(projectId, "comercial", false, buyer)).hits.map(hit => hit.documentId), [offerId]);
      assert.equal((await getDocumentById(offerId, buyer)).relatedEntityId, pr.id);
      assert.deepEqual((await getDocumentFileBytes(offerId, buyer)).body, prices);
    });
  });

  it("honors the project module gate before hub source reads", async () => {
    const s = await scope();
    await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "PROJECTS", isEnabled: false } });
    try { await assert.rejects(() => getProjectProcurementHub(s.projectId, ctx), isError("FORBIDDEN")); }
    finally { await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "PROJECTS" } }); }
  });

  it("filters shared-project procurement audiences by document company and active user", async () => {
    const s = await scope();
    const recipients = await filterProcurementNotificationRecipients({ tenantId, companyId, projectId: s.projectId, candidateUserIds: userIds });
    assert.ok(recipients.includes(procurementId)); assert.ok(recipients.includes(globalOwnerId));
    assert.ok(!recipients.includes(otherOwnerId)); assert.ok(!recipients.includes(inactiveUserId));
  });

  it("creates SC submission notices only for eligible own-company and global recipients", async () => {
    const s = await scope(), pr = await request(s);
    await notifyPurchaseRequestSubmitted({ ctx, purchaseRequestId: pr.id, projectId: s.projectId, companyId, code: `SC-${pr.number}` });
    const notices = await prisma.notification.findMany({ where: { tenantId, linkedEntityId: pr.id } });
    assert.ok(notices.some((row) => row.recipientUserId === procurementId));
    assert.ok(notices.some((row) => row.recipientUserId === globalOwnerId));
    assert.ok(!notices.some((row) => row.recipientUserId === otherOwnerId || row.recipientUserId === inactiveUserId));
  });

  it("runs manual SLA reminders only within the active company", async () => {
    const s = await scope(), own = await request(s, companyId, { stale: true }), other = await request(s, otherCompanyId, { stale: true });
    const result = await runProcurementSlaReminders(ctx);
    assert.ok(result.createdCount > 0);
    assert.ok(await prisma.notification.count({ where: { tenantId, linkedEntityId: own.id, type: "PROCUREMENT_SLA_REMINDER" } }) > 0);
    assert.equal(await prisma.notification.count({ where: { tenantId, linkedEntityId: other.id, type: "PROCUREMENT_SLA_REMINDER" } }), 0);
  });

  it("keeps billing in the PO native currency rather than relabeling USD as ARS", async () => {
    const s = await scope("USD"), order = await po(s), inv = await invoice(order);
    await prisma.payable.create({ data: { tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, supplierInvoiceId: inv.id, issueDate: today, dueDate: today, currency: "USD", originalAmount: 10, paidAmount: 5, status: "PARTIAL" } });
    const billing = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(billing.currency, "USD"); assert.equal(billing.receivedAmount, "40.00");
    assert.equal(billing.invoicedAmount, "10.00"); assert.equal(billing.paidAmount, "5.00"); assert.equal(billing.pendingToInvoice, "30.00");
  });

  it("rejects a mixed-currency billing calculation while retaining readable original documents", async () => {
    const s = await scope("USD"), order = await po(s); await invoice(order, { currency: "ARS" });
    await assert.rejects(() => getPurchaseOrderBillingSummary(order.id, ctx), isError("VALIDATION"));
    await assert.rejects(() => createSupplierInvoiceDraftFromPurchaseOrder({
      projectId: s.projectId, purchaseOrderId: order.id, basis: "received",
    }, ctx), isError("VALIDATION"));
    assert.equal(await prisma.supplierInvoice.count({ where: { purchaseOrderId: order.id, status: "DRAFT" } }), 0);
    const documents = await listSupplierInvoicesByPurchaseOrder(order.id, ctx);
    assert.equal(documents.length, 1); assert.equal(documents[0]!.currency, "ARS");
    assert.equal(documents[0]!.totalAmount, "10.00"); assert.equal(documents[0]!.fxRate, "1.000000"); assert.equal(documents[0]!.amountArs, "10.00");
  });

  it("rejects contradictory invoice-company parents before billing or listing them", async () => {
    const s = await scope(), order = await po(s); await invoice(order, { company: otherCompanyId });
    for (const read of [getPurchaseOrderBillingSummary, listSupplierInvoicesByPurchaseOrder]) await assert.rejects(() => read(order.id, ctx), isError("CONFLICT"));
  });

  it("rejects a foreign PO-line FK even within the same company and project", async () => {
    const s = await scope(), order = await po(s), other = await po(s); await invoice(order, { linkedLineId: other.lines[0]!.id });
    await assert.rejects(() => getPurchaseOrderBillingSummary(order.id, ctx), isError("CONFLICT"));
  });

  it("rejects an inconsistent payable before using its paid amount", async () => {
    const s = await scope(), order = await po(s), inv = await invoice(order);
    await prisma.payable.create({ data: { tenantId, companyId: otherCompanyId, projectId: s.projectId, supplierContactId: contactId, supplierInvoiceId: inv.id, issueDate: today, dueDate: today, currency: "ARS", originalAmount: 10, paidAmount: 5, status: "PARTIAL" } });
    await assert.rejects(() => getPurchaseOrderBillingSummary(order.id, ctx), isError("CONFLICT"));
  });

  it("keeps fiscal NC and ND separate from physical receipt coverage", async () => {
    const s = await scope(), order = await po(s), parent = await invoice(order), beforeSummary = await getPurchaseOrderBillingSummary(order.id, ctx);
    for (const documentKind of ["CREDIT_NOTE", "DEBIT_NOTE"] as const) await prisma.supplierInvoice.create({ data: {
      tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, number: ++number, issueDate: today, dueDate: today, status: "ISSUED", currency: "ARS", subtotal: 5, totalAmount: 5, amountArs: 5,
      documentKind, referencedSupplierInvoiceId: parent.id,
      lines: { create: { wbsNodeId: s.wbsNodeId, description: "Synthetic fiscal adjustment", quantity: 1, unitPrice: 5, lineSubtotal: 5, lineTotal: 5 } },
    } });
    assert.deepEqual(await getPurchaseOrderBillingSummary(order.id, ctx), beforeSummary);
  });

  it("sums repeated receipt lines when creating the real automatic AP draft", async () => {
    const s = await scope(), order = await po(s, { received: 8, status: "PARTIALLY_RECEIVED" }), received = await receipt(order);
    const draft = await createSupplierInvoiceDraftFromPurchaseOrder({ projectId: s.projectId, purchaseOrderId: order.id, purchaseReceiptId: received.id, basis: "received" }, ctx);
    assert.equal(draft.status, "DRAFT"); assert.equal(draft.lines.length, 1); assert.equal(draft.lines[0]!.quantity, "8.0000");
    assert.equal(await prisma.payable.count({ where: { supplierInvoiceId: draft.id } }), 0);
  });

  it("rejects a foreign-budget OC in AP preview and generation without creating an invoice", async () => {
    const s = await scope(), order = await po(s);
    await prisma.budget.update({ where: { id: s.budgetId }, data: { companyId: otherCompanyId } });
    const count = await prisma.supplierInvoice.count({ where: { tenantId } });
    await assert.rejects(() => getPurchaseOrderInvoiceDraftPreview(order.id, s.projectId, ctx), isError("CONFLICT"));
    await assert.rejects(() => createSupplierInvoiceDraftFromPurchaseOrder({ projectId: s.projectId, purchaseOrderId: order.id, basis: "received" }, ctx), isError("CONFLICT"));
    assert.equal(await prisma.supplierInvoice.count({ where: { tenantId } }), count);
  });

  it("rejects cross-company OC headers in manual invoice creation, editing and issue", async () => {
    const s = await scope(), foreignOrder = await po(s, { company: otherCompanyId });
    const count = await prisma.supplierInvoice.count({ where: { tenantId } });
    await assert.rejects(() => createSupplierInvoice({ projectId: s.projectId, supplierContactId: contactId,
      purchaseOrderId: foreignOrder.id, issueDate: "2026-11-04", dueDate: "2026-12-04", currency: "ARS", invoiceLetter: "C", iibbPerceptionRate: "0",
      lines: [{ description: "Synthetic manual", sortOrder: 0, quantity: "1", unitPrice: "10", taxRate: "0", discountPct: "0", wbsNodeId: s.wbsNodeId }],
    }, ctx), isError("FORBIDDEN"));
    assert.equal(await prisma.supplierInvoice.count({ where: { tenantId } }), count);
    const ownOrder = await po(s), inv = await invoice(ownOrder);
    await prisma.supplierInvoice.update({ where: { id: inv.id }, data: { status: "DRAFT" } });
    await assert.rejects(() => updateSupplierInvoice(inv.id, { purchaseOrderId: foreignOrder.id }, ctx), isError("FORBIDDEN"));
    assert.equal((await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: inv.id } })).purchaseOrderId, ownOrder.id);
    await prisma.supplierInvoice.update({ where: { id: inv.id }, data: { purchaseOrderId: foreignOrder.id } });
    await assert.rejects(() => issueSupplierInvoice(inv.id, ctx), isError("FORBIDDEN"));
    assert.equal((await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: inv.id } })).status, "DRAFT");
  });

  it("rejects a stale partial invoice edit after another edit changes its OC and supplier", async () => {
    const s = await scope(), originalOrder = await po(s), targetOrder = await po(s), inv = await invoice(originalOrder);
    const targetSupplierId = randomUUID();
    await prisma.contact.create({ data: { id: targetSupplierId, tenantId, legalName: "Synthetic AG06 second supplier", country: "AR" } });
    await prisma.contactRole.create({ data: { tenantId, contactId: targetSupplierId, role: "SUPPLIER", status: "ACTIVE" } });
    await prisma.purchaseOrder.update({ where: { id: targetOrder.id }, data: { supplierContactId: targetSupplierId } });
    await prisma.supplierInvoice.update({ where: { id: inv.id }, data: { status: "DRAFT" } });
    const original = prisma.$transaction, transact = original.bind(prisma);
    let release!: () => void, reached!: () => void, intercepted = false;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const atTransaction = new Promise<void>((resolve) => { reached = resolve; });
    prisma.$transaction = (async (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options: object) => {
      if (!intercepted) { intercepted = true; reached(); await gate; }
      return transact(work, options);
    }) as typeof prisma.$transaction;
    const staleEdit = updateSupplierInvoice(inv.id, { supplierContactId: contactId }, ctx);
    try {
      await Promise.race([atTransaction, staleEdit.then(() => { throw new Error("Expected transaction boundary"); })]);
      await updateSupplierInvoice(inv.id, { supplierContactId: targetSupplierId, purchaseOrderId: targetOrder.id,
        lines: [{ description: "Synthetic retarget", quantity: "1", unitPrice: "10", taxRate: "0", discountPct: "0", sortOrder: 0,
          wbsNodeId: s.wbsNodeId, purchaseOrderLineId: targetOrder.lines[0]!.id }],
      }, ctx);
      release();
      await assert.rejects(staleEdit, isError("CONFLICT"));
      const saved = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: inv.id }, include: { lines: true } });
      assert.equal(saved.purchaseOrderId, targetOrder.id); assert.equal(saved.supplierContactId, targetSupplierId);
      assert.equal(saved.lines[0]!.purchaseOrderLineId, targetOrder.lines[0]!.id);
    } finally { release(); prisma.$transaction = original; await staleEdit.catch(() => undefined); }
  });

  it("rejects a receipt-company contradiction before creating an AP draft", async () => {
    const s = await scope(), order = await po(s), received = await receipt(order, [4], otherCompanyId);
    await assert.rejects(() => createSupplierInvoiceDraftFromPurchaseOrder({ projectId: s.projectId, purchaseOrderId: order.id, purchaseReceiptId: received.id, basis: "received" }, ctx), isError("CONFLICT"));
    assert.equal(await prisma.supplierInvoice.count({ where: { purchaseOrderId: order.id } }), 0);
  });

  it("does not overwrite a native-priced automatic draft after its currency changes", async () => {
    const s = await scope("USD"), order = await po(s);
    const created = await createSupplierInvoiceDraftFromPurchaseOrder({ projectId: s.projectId, purchaseOrderId: order.id, basis: "received" }, ctx);
    await prisma.supplierInvoice.update({ where: { id: created.id }, data: { currency: "ARS", fxRate: 1 } });
    const beforeDraft = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: created.id }, include: { lines: true } });
    await assert.rejects(() => createSupplierInvoiceDraftFromPurchaseOrder({ projectId: s.projectId, purchaseOrderId: order.id, basis: "received" }, ctx), isError("CONFLICT"));
    assert.deepEqual(await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: created.id }, include: { lines: true } }), beforeDraft);
  });

  it("does not claim an amount over-receipt from incompatible invoice and PO currencies", async () => {
    const s = await scope("USD"), order = await po(s), inv = await invoice(order, { currency: "ARS", amount: 1_000_000 });
    const warnings = await getSupplierInvoicePurchaseOrderWarnings(inv.id, ctx);
    assert.ok(warnings.some((warning) => warning.includes("moneda")));
    assert.ok(!warnings.some((warning) => warning.startsWith("El neto+IVA")));
  });

  async function invoiceWithIibb(order: Order) {
    return prisma.supplierInvoice.create({ data: {
      tenantId, companyId: order.companyId, projectId: order.projectId, supplierContactId: contactId,
      purchaseOrderId: order.id, number: ++number, issueDate: today, dueDate: today, status: "ISSUED", currency: "ARS",
      fxRate: "1", amountArs: "124", subtotal: "100", taxAmount: "21", totalAmount: "124",
      iibbPerceptionRate: "3", iibbPerceptionAmount: "3",
      lines: { create: {
        wbsNodeId: order.lines[0]!.wbsNodeId, purchaseOrderLineId: order.lines[0]!.id,
        description: "Synthetic AG06 invoice with IIBB", quantity: "1", unitPrice: "100", taxRate: "21",
        lineSubtotal: "100", lineTax: "21", lineTotal: "121",
      } },
    } });
  }

  it("does not settle an OC at neto+IVA while its issued invoice still owes IIBB", async () => {
    const s = await scope(), order = await po(s);
    assert.equal((await getPurchaseOrderBillingSummary(order.id, ctx)).allIssuedInvoicesSettled, false);
    const inv = await invoiceWithIibb(order);
    assert.equal((await getPurchaseOrderBillingSummary(order.id, ctx)).allIssuedInvoicesSettled, false);
    const payable = await prisma.payable.create({ data: {
      tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, supplierInvoiceId: inv.id,
      issueDate: today, dueDate: today, currency: "ARS", originalAmount: "124", paidAmount: "121", creditedAmount: "0", status: "PARTIAL",
    } });
    const partial = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(partial.invoicedAmount, "121.00"); assert.equal(partial.paidAmount, "121.00");
    assert.equal(partial.allIssuedInvoicesSettled, false);
    await prisma.payable.update({ where: { id: payable.id }, data: { status: "PAID" } });
    assert.equal((await getPurchaseOrderBillingSummary(order.id, ctx)).allIssuedInvoicesSettled, false);
    await prisma.payable.update({ where: { id: payable.id }, data: { paidAmount: "124", status: "PAID" } });
    const settled = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(settled.invoicedAmount, "121.00"); assert.equal(settled.paidAmount, "124.00");
    assert.equal(settled.allIssuedInvoicesSettled, true);
  });

  it("settles every issued invoice through canonical credits without claiming a cash payment", async () => {
    const s = await scope(), order = await po(s), inv = await invoiceWithIibb(order);
    await prisma.payable.create({ data: {
      tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, supplierInvoiceId: inv.id,
      issueDate: today, dueDate: today, currency: "ARS", originalAmount: "124", paidAmount: "0", creditedAmount: "124", status: "PAID",
    } });
    const credited = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(credited.allIssuedInvoicesSettled, true); assert.equal(credited.paidAmount, "0.00");
    const legacy = await invoiceWithIibb(order);
    assert.equal((await getPurchaseOrderBillingSummary(order.id, ctx)).allIssuedInvoicesSettled, false);
    const cancelled = await prisma.payable.create({ data: {
      tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, supplierInvoiceId: legacy.id,
      issueDate: today, dueDate: today, currency: "ARS", originalAmount: "124", paidAmount: "0", creditedAmount: "124", status: "CANCELLED",
    } });
    assert.equal((await getPurchaseOrderBillingSummary(order.id, ctx)).allIssuedInvoicesSettled, false);
    await prisma.payable.update({ where: { id: cancelled.id }, data: { status: "PAID" } });
    const allSettled = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(allSettled.allIssuedInvoicesSettled, true); assert.equal(allSettled.paidAmount, "0.00");
  });

  it("keeps draft reservations separate from issued coverage when deriving OC completion", async () => {
    const s = await scope(), order = await po(s);
    await prisma.purchaseOrder.update({ where: { id: order.id }, data: {
      status: "RECEIVED", subtotal: "200", totalAmount: "200", totalAmountArs: "200",
      lines: { update: { where: { id: order.lines[0]!.id }, data: {
        quantity: "20", receivedQuantity: "20", lineSubtotal: "200", lineTotal: "200",
      } } },
    } });
    assert.equal((await getPurchaseOrderBillingSummary(order.id, ctx)).allReceivedAmountIssued, false);
    const issued = await invoice(order, { amount: 100 }), draft = await invoice(order, { amount: 100 });
    await prisma.supplierInvoiceLine.updateMany({ where: { invoiceId: { in: [issued.id, draft.id] } }, data: { quantity: "10", unitPrice: "10" } });
    await prisma.supplierInvoice.update({ where: { id: draft.id }, data: { status: "DRAFT" } });
    await prisma.payable.create({ data: {
      tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, supplierInvoiceId: issued.id,
      issueDate: today, dueDate: today, currency: "ARS", originalAmount: "100", paidAmount: "100", status: "PAID",
    } });
    const reserved = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(reserved.receivedAmount, "200.00"); assert.equal(reserved.invoicedAmount, "100.00");
    assert.equal(reserved.draftReservedAmount, "100.00"); assert.equal(reserved.pendingToInvoice, "0.00");
    assert.equal(reserved.allReceivedAmountIssued, false); assert.equal(reserved.allIssuedInvoicesSettled, true);
    await prisma.supplierInvoice.update({ where: { id: draft.id }, data: { status: "ISSUED" } });
    const invoiced = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(invoiced.invoicedAmount, "200.00"); assert.equal(invoiced.draftReservedAmount, "0.00");
    assert.equal(invoiced.allReceivedAmountIssued, true); assert.equal(invoiced.allIssuedInvoicesSettled, false);
    await prisma.payable.create({ data: {
      tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, supplierInvoiceId: draft.id,
      issueDate: today, dueDate: today, currency: "ARS", originalAmount: "100", paidAmount: "100", status: "PAID",
    } });
    const complete = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(complete.allReceivedAmountIssued, true); assert.equal(complete.allIssuedInvoicesSettled, true);
  });

  it("keeps issued debit-note debt in OC settlement without altering physical coverage", async () => {
    const s = await scope(), order = await po(s), inv = await invoiceWithIibb(order);
    const invoicePayable = await prisma.payable.create({ data: {
      tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, supplierInvoiceId: inv.id,
      issueDate: today, dueDate: today, currency: "ARS", originalAmount: "124", paidAmount: "0", creditedAmount: "124", status: "PAID",
    } });
    const beforeSummary = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(beforeSummary.allIssuedInvoicesSettled, true);
    const note = await prisma.supplierInvoice.create({ data: {
      tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, number: ++number,
      documentKind: "DEBIT_NOTE", referencedSupplierInvoiceId: inv.id, purchaseOrderId: null,
      issueDate: today, dueDate: today, status: "ISSUED", currency: "ARS", fxRate: "1", amountArs: "12", subtotal: "12", totalAmount: "12",
      lines: { create: { wbsNodeId: s.wbsNodeId, description: "Synthetic AG06 debit adjustment", quantity: "1", unitPrice: "12", lineSubtotal: "12", lineTotal: "12" } },
    } });
    assert.equal((await getPurchaseOrderBillingSummary(order.id, ctx)).allIssuedInvoicesSettled, false);
    const payable = await prisma.payable.create({ data: {
      tenantId, companyId, projectId: s.projectId, supplierContactId: contactId, supplierInvoiceId: note.id,
      issueDate: today, dueDate: today, currency: "ARS", originalAmount: "12", paidAmount: "0", status: "OPEN",
    } });
    const withOpenNote = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(withOpenNote.allIssuedInvoicesSettled, false);
    assert.deepEqual(withOpenNote, { ...beforeSummary, allIssuedInvoicesSettled: false });
    await prisma.payable.update({ where: { id: invoicePayable.id }, data: { paidAmount: "100", creditedAmount: "24" } });
    const withInvoiceCash = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(withInvoiceCash.paidAmount, "100.00"); assert.equal(withInvoiceCash.allIssuedInvoicesSettled, false);
    await prisma.payable.update({ where: { id: payable.id }, data: { paidAmount: "12", status: "CANCELLED" } });
    const cancelledNote = await getPurchaseOrderBillingSummary(order.id, ctx);
    assert.equal(cancelledNote.allIssuedInvoicesSettled, false); assert.equal(cancelledNote.paidAmount, "100.00");
    await prisma.payable.update({ where: { id: payable.id }, data: { paidAmount: "12", status: "PAID" } });
    assert.deepEqual(await getPurchaseOrderBillingSummary(order.id, ctx), { ...beforeSummary, paidAmount: "112.00" });
    await prisma.supplierInvoice.update({ where: { id: note.id }, data: { purchaseOrderId: order.id } });
    assert.equal((await getPurchaseOrderBillingSummary(order.id, ctx)).allIssuedInvoicesSettled, true);
    const other = await po(s);
    await prisma.supplierInvoice.update({ where: { id: note.id }, data: { purchaseOrderId: other.id } });
    await assert.rejects(() => getPurchaseOrderBillingSummary(order.id, ctx), isError("CONFLICT"));
    await prisma.supplierInvoice.update({ where: { id: note.id }, data: { purchaseOrderId: null, companyId: otherCompanyId } });
    await assert.rejects(() => getPurchaseOrderBillingSummary(order.id, ctx), isError("CONFLICT"));
  });

  it("keeps the manual draft separate and never changes the automatic target of a stale OC panel", async () => {
    const s = await scope(), order = await po(s, { received: 8, status: "PARTIALLY_RECEIVED" });
    const first = await receipt(order, [4]);
    await receipt(order, [4]);
    const manual = await invoice(order);
    await prisma.supplierInvoice.update({ where: { id: manual.id }, data: { status: "DRAFT" } });
    const panel = (session: ServiceContext = ctx) => getPurchaseOrderBillingSummary(order.id, session, { includeDraftAction: true });
    const before = await panel();
    assert.equal(before.openDraftInvoiceId, manual.id);
    assert.equal(before.automaticDraft, null);
    assert.equal(before.hasConsolidatedInvoice, false);
    const source = { purchaseOrderId: order.id, projectId: s.projectId, basis: "received" as const };
    await assert.rejects(createSupplierInvoiceDraftFromPurchaseOrder(source, ctx, { expectedAutoDraftId: manual.id }), isError("CONFLICT"));
    const auto = await createSupplierInvoiceDraftFromPurchaseOrder({ ...source, purchaseReceiptId: first.id }, ctx, { expectedAutoDraftId: null });
    assert.notEqual(auto.id, manual.id);
    assert.equal(auto.lines[0]?.quantity, "4.0000");
    const pending = await panel();
    assert.equal(pending.draftInvoiceCount, 2);
    assert.deepEqual(pending.automaticDraft, { id: auto.id, hasSavedEdits: false });
    const restricted = await panel({ ...ctx, actorUserId: procurementId, roles: ["WAREHOUSE"] });
    assert.equal(restricted.openDraftInvoiceId, null);
    assert.equal(restricted.automaticDraft, null);
    assert.equal((await getPurchaseOrderInvoiceDraftPreview(order.id, s.projectId, ctx)).summary.automaticDraft, null);
    await assert.rejects(createSupplierInvoiceDraftFromPurchaseOrder(source, ctx, { expectedAutoDraftId: null }), isError("CONFLICT"));
    assert.equal((await panel()).draftReservedAmount, "50.00");
    const refreshed = await createSupplierInvoiceDraftFromPurchaseOrder(source, ctx, { expectedAutoDraftId: auto.id });
    assert.equal(refreshed.id, auto.id);
    assert.equal(refreshed.lines[0]?.quantity, "7.0000");
    assert.equal((await panel()).draftReservedAmount, "80.00");
    assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, projectId: s.projectId } }), 2);
  });

  describe("Compras in web chat · signed reviews and READ tools", { concurrency: false }, () => {
    const original = Object.fromEntries(["AUTH_SECRET", "BLOQER_AI_ENABLED", "BLOQER_AI_PROCUREMENT_CHAT_ENABLED"].map(k => [k, process.env[k]]));
    before(() => { Object.assign(process.env, { AUTH_SECRET: randomUUID(), BLOQER_AI_ENABLED: "true", BLOQER_AI_PROCUREMENT_CHAT_ENABLED: "true" }); });
    after(() => {
      for (const [k, v] of Object.entries(original)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    });
    const companyB = { ...ctx, actorUserId: otherOwnerId, companyId: otherCompanyId };
    const global = { ...ctx, actorUserId: globalOwnerId, companyId: null };
    const agent = createDefaultBloqerAiToolRegistry();
    const tool = (actor: ServiceContext, project: Scope, name: string, args: object = {}) => agent.execute(
      buildAiExecutionContext({ service: actor, currentProjectId: project.projectId }),
      { id: randomUUID(), name, argumentsJson: JSON.stringify(args) });
    const draft = (s: Scope) => ({ kind: "request" as const, projectId: s.projectId, companyId,
      date: "2026-12-22", notes: "Synthetic request", lines: [{ description: "Synthetic material", lineType: "MATERIAL" as const,
        unit: "bolsas", wbsNodeId: s.wbsNodeId, quantity: "1,25" }] });
    const confirm = (token: string, actor = ctx) => confirmProcurementDraft({ token, confirmed: true }, actor);
    const delivery = (order: Order) => ({ kind: "receipt" as const, projectId: order.projectId, companyId, date: "2026-12-19",
      purchaseOrderId: order.id, warehouseId: null, notes: "", lines: [{ purchaseOrderLineId: order.lines[0]!.id, quantity: "2" }] });

    it("pins company and project for lookup by human code, supplier, quotes and receipt details", async () => {
      const site = await scope(), different = await scope();
      const a = await po(site), b = await po(site, { company: otherCompanyId, documentNumber: a.number });
      const elsewhere = await po(different);
      const pr = await request(site, companyId, { quote: true });
      await request(site, otherCompanyId, { documentNumber: pr.number });
      await receipt(a, [4]);
      await receipt(b, [3], otherCompanyId);
      const result = await tool(ctx, site, "get_purchase_order", { number: a.number });
      assert.ok(!result.isError, result.content);
      assert.equal(JSON.parse(result.content).data.id, a.id);
      assert.equal(JSON.parse(result.content).data.lines[0].availableToReceive, "6.0000");
      const billing = await tool(ctx, site, "get_purchase_order_billing", { number: a.number });
      assert.ok(!billing.isError, billing.content);
      assert.equal(JSON.parse(billing.content).data.receivedAmount, "40.00");
      assert.equal(JSON.parse(billing.content).data.invoicedAmount, "0.00");
      assert.ok(!billing.content.includes("payableId"));
      const off = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "AP", isEnabled: false } });
      try {
        assert.equal((await tool(ctx, site, "get_purchase_order_billing", { number: a.number })).isError, true);
        assert.ok(!(await tool(ctx, site, "get_purchase_order", { number: a.number })).isError);
      } finally { await prisma.tenantModuleSetting.delete({ where: { id: off.id } }); }
      const second = await tool(companyB, site, "get_purchase_order", { number: a.number });
      assert.equal(JSON.parse(second.content).data.id, b.id);
      assert.ok(!result.content.includes(b.id));
      for (const args of [{ purchaseOrderId: b.id }, { purchaseOrderId: elsewhere.id }, { number: a.number, projectId: different.projectId },
          { number: a.number, companyId: otherCompanyId }, { number: a.number, tenantId: foreignTenantId }, { number: a.number, purchaseOrderId: a.id }]) {
        assert.equal((await tool(ctx, site, "get_purchase_order", args)).isError, true);
      }
      const orders = await tool(ctx, site, "search_purchase_orders", { supplier: "AG06" });
      assert.equal(JSON.parse(orders.content).data.total, 1);
      const rc = await tool(ctx, site, "search_purchase_receipts", { orderNumber: a.number, status: "CONFIRMED" });
      assert.equal(JSON.parse(rc.content).data.receipts.length, 1);
      assert.equal(JSON.parse(rc.content).data.receipts[0].lines[0].quantity, "4.0000");
      const quotes = await tool(ctx, site, "get_purchase_request", { number: pr.number });
      assert.equal(JSON.parse(quotes.content).data.quotes[0].totalAmount, "10.00");
      const limited = await tool(foreman, site, "get_purchase_request", { number: pr.number });
      assert.ok(!limited.isError, limited.content);
      assert.ok(!limited.content.includes("quotes") && !limited.content.includes("supplier"));
      assert.equal((await tool(foreman, site, "search_purchase_receipts")).isError, true);
      assert.equal((await tool(global, site, "get_pending_purchase_orders")).isError, true);
      assert.equal((await tool(ctx, site, "confirm_procurement_draft", { confirmed: true })).isError, true);
    });

    it("withholds request text from the provider if project access changes during quota admission", async () => {
      const { projectId } = await scope();
      const input = { companyId, projectId, text: "Necesito 15 bolsas de cemento" };
      const provider = createFakeAiProvider();
      provider.capabilities.supportsStructuredOutput = true;
      let reads = 0, admissions = 0;
      provider.generateResponse = async () => { reads++; throw new Error("Unexpected request"); };
      await assert.rejects(interpretProcurementRequest(input, foreman, {
        config: () => getBloqerAiEnv({ BLOQER_AI_ENABLED: "true", BLOQER_AI_PROVIDER: "fake" }),
        createProvider: () => provider,
        admit: async () => {
          admissions++;
          const removed = await prisma.projectMembership.deleteMany({ where: { tenantId, userId: foremanId, projectId } });
          assert.equal(removed.count, 1);
        },
      }), isError("FORBIDDEN"));
      assert.equal(admissions, 1);
      assert.equal(reads, 0);
      assert.equal(await prisma.purchaseRequest.count({ where: { tenantId, projectId } }), 0);
    });

    it("interprets only the selected text and withholds a proposal if access changed while reading", async () => {
      const s = await scope();
      const input = { companyId, projectId: s.projectId, text: "Necesito 15 bolsas de cemento" };
      const proposal = { neededByDate: null, observations: null, lines: [{ description: "cemento", quantity: "15", unit: "bolsas" }] };
      const provider = createFakeAiProvider();
      provider.capabilities.supportsStructuredOutput = true;
      let reads = 0, revoke = false;
      provider.generateResponse = async req => {
        reads++;
        assert.deepEqual(req.messages, [{ role: "user", content: input.text }]);
        assert.equal(req.tools, undefined);
        if (revoke) await prisma.projectMembership.deleteMany({ where: { tenantId, userId: foremanId, projectId: s.projectId } });
        return { message: { role: "assistant", content: JSON.stringify(proposal) }, finishReason: "stop", usage: {} };
      };
      const dependencies = { createProvider: () => provider, config: () => getBloqerAiEnv({ BLOQER_AI_ENABLED: "true", BLOQER_AI_PROVIDER: "fake" }),
        admit: async (actor: ServiceContext) => { assert.equal(actor.actorUserId, foremanId); assert.equal(actor.companyId, companyId); } };
      await assert.rejects(interpretProcurementRequest({ ...input, companyId: otherCompanyId }, foreman, dependencies));
      assert.equal(reads, 0);
      assert.deepEqual(await interpretProcurementRequest(input, foreman, dependencies), proposal);
      revoke = true;
      await assert.rejects(interpretProcurementRequest(input, foreman, dependencies), isError("FORBIDDEN"));
      assert.equal(reads, 2);
      assert.equal(await prisma.purchaseRequest.count({ where: { tenantId, projectId: s.projectId } }), 0);
    });

    it("keeps previews ephemeral, rejects forged or moved confirmations and replays one SC under concurrency", async () => {
      const s = await scope(), otherSite = await scope();
      const where = { tenantId, projectId: s.projectId };
      const data = draft(s);
      const review = await reviewProcurementDraft(data, ctx);
      assert.equal(review.preview.lines[0]!.quantity, "1.25");
      assert.equal(review.preview.destination.company, "Empresa A SA");
      await assert.rejects(reviewProcurementDraft({ ...data, companyId: otherCompanyId }, ctx));
      await assert.rejects(reviewProcurementDraft({ ...data, projectId: otherSite.projectId }, ctx));
      await assert.rejects(reviewProcurementDraft({ ...data, actorUserId: ownerId }, ctx));
      await assert.rejects(reviewProcurementDraft(data, global));
      await assert.rejects(reviewProcurementDraft(data, { ...ctx, tenantId: foreignTenantId }));
      await assert.rejects(reviewProcurementDraft(data, { ...ctx, actorUserId: inactiveUserId, roles: ["PROCUREMENT"] }));
      await assert.rejects(confirmProcurementDraft({ token: review.token, confirmed: false }, ctx));
      await assert.rejects(confirmProcurementDraft({ token: review.token }, ctx));
      await assert.rejects(confirmProcurementDraft({ token: review.token, confirmed: true, ...data }, ctx));
      await assert.rejects(confirm("a" + review.token));
      await assert.rejects(confirm(review.token, companyB));
      await assert.rejects(confirm(review.token, foreman));
      await assert.rejects(confirm(review.token, { ...ctx, companyId: otherCompanyId }));
      assert.equal(await prisma.purchaseRequest.count({ where }), 0);
      const outputs = await Promise.all([confirm(review.token), confirm(review.token)]);
      assert.equal(outputs[0].href, outputs[1].href);
      assert.equal(await prisma.purchaseRequest.count({ where }), 1);
      const saved = await prisma.purchaseRequest.findFirstOrThrow({ where, include: { lines: true } });
      assert.equal(saved.status, "DRAFT");
      assert.equal(saved.companyId, companyId);
      assert.equal(saved.lines[0]?.quantity.toFixed(4), "1.2500");
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: saved.id, action: "purchase_request.created" } }), 1);
    });

    it("revokes access on project membership, role, module or feature loss even for an already signed request", async () => {
      const site = await scope();
      const data = draft(site);
      const token = (await reviewProcurementDraft(data, foreman)).token;
      const relation = { tenantId, projectId: site.projectId, userId: foremanId };
      await prisma.projectMembership.deleteMany({ where: relation });
      try {
        await assert.rejects(confirm(token, foreman));
        assert.deepEqual(await procurementChatDestinations({ kind: "request", currentProjectId: site.projectId }, foreman), []);
        assert.equal((await tool(foreman, site, "search_purchase_requests")).isError, true);
      } finally { await prisma.projectMembership.create({ data: relation }); }
      const member = { userId_tenantId: { tenantId, userId: foremanId } };
      await prisma.userMembership.update({ where: member, data: { roles: ["VIEWER"] } });
      try { await assert.rejects(confirm(token, foreman)); }
      finally { await prisma.userMembership.update({ where: member, data: { roles: ["SITE_FOREMAN"] } }); }
      const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "PROCUREMENT", isEnabled: false } });
      try { await assert.rejects(confirm(token, foreman)); }
      finally { await prisma.tenantModuleSetting.delete({ where: { id: gate.id } }); }
      process.env.BLOQER_AI_PROCUREMENT_CHAT_ENABLED = "false";
      try { await assert.rejects(confirm(token, foreman)); }
      finally { process.env.BLOQER_AI_PROCUREMENT_CHAT_ENABLED = "true"; }
      assert.equal(await prisma.purchaseRequest.count({ where: { tenantId, projectId: site.projectId } }), 0);
      assert.equal((await confirm(token, foreman)).status, "DRAFT");
    });

    it("T28 disabling budgets invalidates an existing SC review and new requests without losing receipts and reads", async () => {
      const site = await scope(), data = draft(site);
      const review = await reviewProcurementDraft(data, ctx);
      const order = await po(site);
      const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "BUDGETS", isEnabled: false } });
      try {
        await assert.rejects(procurementChatDestinations({ kind: "request", currentProjectId: site.projectId }, ctx), ProcurementBudgetsDisabledError);
        await assert.rejects(reviewProcurementDraft(data, ctx), ProcurementBudgetsDisabledError);
        await assert.rejects(confirm(review.token), { code: "FORBIDDEN", message: /Presupuestos está desactivado/ });
        const generic = (e: unknown) => isError("FORBIDDEN")(e) && !(e instanceof ProcurementBudgetsDisabledError);
        await assert.rejects(reviewProcurementDraft({ ...data, companyId: otherCompanyId }, ctx), generic);
        await assert.rejects(reviewProcurementDraft({ ...data, projectId: randomUUID() }, ctx), generic);
        await assert.rejects(procurementChatDestinations({ kind: "request", currentProjectId: randomUUID() }, ctx), generic);
        assert.equal(await prisma.purchaseRequest.count({ where: { tenantId, projectId: site.projectId } }), 0);
        assert.ok(!(await tool(ctx, site, "search_purchase_requests")).isError);
        assert.equal((await procurementChatDestinations({ kind: "receipt", currentProjectId: site.projectId }, ctx)).length, 1);
        const receive = await reviewProcurementDraft(delivery(order), ctx);
        assert.equal((await confirm(receive.token)).status, "DRAFT");
      } finally {
        await prisma.tenantModuleSetting.delete({ where: { id: gate.id } });
      }
      assert.equal((await confirm(review.token)).status, "DRAFT");
    });

    it("resolves a private site for a global member but never lets the client switch its company", async () => {
      const s = await scope();
      await prisma.project.update({ where: { id: s.projectId }, data: { companyId } });
      const choices = await procurementChatDestinations({ kind: "request", currentProjectId: s.projectId }, global);
      assert.equal(choices.length, 1);
      assert.equal(choices[0]!.companyId, companyId);
      const proposal = await reviewProcurementDraft(draft(s), global);
      await assert.rejects(reviewProcurementDraft({ ...draft(s), companyId: otherCompanyId }, global));
      assert.deepEqual(await procurementChatDestinations({ kind: "request", currentProjectId: s.projectId }, companyB), []);
      const result = await confirm(proposal.token, global);
      assert.equal(result.status, "DRAFT");
      assert.equal(await prisma.purchaseRequest.count({ where: { tenantId, companyId, projectId: s.projectId, createdBy: globalOwnerId } }), 1);
    });

    for (const access of ["membership", "BUDGETS"]) it(`T28 checks ${access} again after waiting for the worksite lock and refuses an expired review`, async t => {
      const s = await scope();
      const proposal = await reviewProcurementDraft(draft(s), foreman);
      const expired = Date.now() + 31 * 60_000;
      const clock = t.mock.method(Date, "now", () => expired);
      try { await assert.rejects(confirm(proposal.token, foreman), isError("CONFLICT")); }
      finally { clock.mock.restore(); }
      let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
      await prisma.$transaction(async db => {
        const [blocker] = await db.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid FROM projects
          WHERE "tenantId" = ${tenantId} AND id = ${s.projectId} FOR UPDATE`;
        assert.ok(blocker);
        outcome = Promise.allSettled([confirm(proposal.token, foreman)]);
        const deadline = Date.now() + 8_000;
        while (true) {
          const [state] = await db.$queryRaw<Array<{ waiting: boolean }>>`
            SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
          if (state?.waiting) break;
          assert.ok(Date.now() < deadline, "the chat confirmation never reached the project lock");
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        if (access === "BUDGETS") {
          await db.tenantModuleSetting.create({ data: { tenantId, moduleKey: "BUDGETS", isEnabled: false } });
        } else {
          await db.projectMembership.deleteMany({ where: { tenantId, userId: foremanId, projectId: s.projectId } });
        }
      }, { timeout: 15_000 });
      assert.ok(outcome);
      const [attempt] = await outcome;
      if (access === "BUDGETS") await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "BUDGETS" } });
      assert.ok(attempt?.status === "rejected");
      assert.equal(attempt.reason.code, "FORBIDDEN");
      assert.equal(attempt.reason instanceof ProcurementBudgetsDisabledError, access === "BUDGETS");
      assert.equal(await prisma.purchaseRequest.count({ where: { tenantId, projectId: s.projectId } }), 0);
    });

    it("limits partial and full deliveries to the reviewed order without confirming receipt or affecting stock", async () => {
      const site = await scope(), elsewhere = await scope();
      const order = await po(site), wrong = await po(elsewhere), other = await po(site, { company: otherCompanyId });
      const input = delivery(order);
      const where = { tenantId, projectId: site.projectId };
      const review = await reviewProcurementDraft(input, ctx);
      await assert.rejects(reviewProcurementDraft({ ...input, lines: [{ ...input.lines[0], quantity: "1000" }] }, ctx));
      await assert.rejects(reviewProcurementDraft(input, foreman));
      await assert.rejects(reviewProcurementDraft({ ...input, purchaseOrderId: other.id }, ctx));
      await assert.rejects(reviewProcurementDraft({ ...input, lines: delivery(wrong).lines }, ctx));
      await assert.rejects(reviewProcurementDraft({ ...input, warehouseId: randomUUID() }, ctx));
      await assert.rejects(reviewProcurementDraft({ ...input, lines: [...input.lines, ...input.lines] }, ctx));
      await assert.rejects(confirm(review.token, companyB));
      assert.equal(await prisma.purchaseReceipt.count({ where }), 0);
      const created = await Promise.all([confirm(review.token), confirm(review.token)]);
      assert.equal(created[0].href, created[1].href);
      assert.equal(await prisma.purchaseReceipt.count({ where }), 1);
      assert.equal(created[0].status, "DRAFT");
      assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: order.lines[0]!.id } })).receivedQuantity.toString(), "4");
      assert.equal(await prisma.supplierInvoice.count({ where }), 0);
      const result = await tool(ctx, site, "get_purchase_order", { number: order.number });
      assert.equal(JSON.parse(result.content).data.lines[0].availableToReceive, "4.0000");
      await assert.rejects(reviewProcurementDraft(input, ctx));
      const second = await po(site);
      const full = delivery(second);
      full.lines[0]!.quantity = "6";
      const stale = await reviewProcurementDraft(full, ctx);
      await prisma.purchaseOrder.update({ where: { id: second.id }, data: { updatedAt: new Date(Date.now() + 1000) } });
      await assert.rejects(confirm(stale.token), isError("CONFLICT"));
      const current = await reviewProcurementDraft(full, ctx);
      assert.equal((await confirm(current.token)).status, "DRAFT");
      assert.equal(await prisma.purchaseReceipt.count({ where }), 2);
    });
  });

  it("T18 disambiguates equal SC and OC numbers by company in a shared project and its workbook", async () => {
    const s = await scope(), otherSite = await scope();
    const global = { ...ctx, companyId: null, actorUserId: globalOwnerId };
    const a = await po(s);
    await po(s, { company: otherCompanyId, documentNumber: a.number });
    const sc = await request(s);
    await request(s, otherCompanyId, { documentNumber: sc.number });
    await request(otherSite);
    await po(otherSite);
    const kinds = ["purchase-requests", "purchase-orders"] as const;
    const tables = await Promise.all(kinds.map(kind => buildProjectOperationalListExport(s.projectId, kind, {}, global)));
    assert.deepEqual(tables.map(table => table.rows.length), [2, 2]);
    assert.deepEqual(tables.map(table => table.rows.map(row => row.company).sort()), [
      ["Empresa A SA", "Synthetic AG06 company B"], ["Empresa A SA", "Synthetic AG06 company B"],
    ]);
    for (const [i, kind] of kinds.entries()) {
      const table = tables[i]!;
      assert.equal(table.companyDisplayName, null);
      assert.equal(table.columns[1]?.key, "company");
      assert.match(table.filterLine, /Consolidado de empresas/);
      assert.equal(table.rows[0]!.code, table.rows[1]!.code);
      const file = await exportProjectOperationalListXlsx(s.projectId, kind, { companyId, projectId: otherSite.projectId }, global);
      const workbook = XLSX.read(file.buffer, { type: "buffer" });
      const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[workbook.SheetNames[0]!]!, { header: 1 });
      assert.ok(rows.some(row => row[0] === table.projectLabel));
      assert.ok(rows.some(row => row[0] === "Código" && row[1] === "Empresa"));
      assert.deepEqual(rows.filter(row => row[0] === table.rows[0]!.code).map(row => row[1]).sort(),
        ["Empresa A SA", "Synthetic AG06 company B"]);
      for (const session of [ctx, { ...ctx, companyId: otherCompanyId, actorUserId: otherOwnerId }]) {
        const scoped = await buildProjectOperationalListExport(s.projectId, kind, { companyId: foreignCompanyId }, session);
        assert.equal(scoped.rows.length, 1);
        assert.equal(scoped.companyDisplayName, session === ctx ? "Empresa A SA" : "Synthetic AG06 company B");
        assert.equal(scoped.rows[0]!.company, scoped.companyDisplayName);
        assert.ok(!scoped.columns.some(column => column.key === "company"));
        assert.doesNotMatch(scoped.filterLine, /Consolidado/);
      }
      await assert.rejects(buildProjectOperationalListExport(s.projectId, kind, {}, { ...ctx, tenantId: foreignTenantId, companyId: foreignCompanyId }));
    }
  });

  it("T18 private company B reports retain the authorized company and project even for an empty result", async () => {
    const s = await scope();
    const global = { ...ctx, companyId: null, actorUserId: globalOwnerId };
    await prisma.project.update({ where: { id: s.projectId }, data: { companyId: otherCompanyId } });
    await prisma.budget.update({ where: { id: s.budgetId }, data: { companyId: otherCompanyId } });
    const order = await po(s, { company: otherCompanyId });
    await request(s, otherCompanyId);
    await receipt(order, [4]);
    await invoice(order);
    for (const kind of ["purchase-requests", "purchase-orders", "purchase-receipts", "supplier-invoices"] as const) {
      await assert.rejects(buildProjectOperationalListExport(s.projectId, kind, {}, ctx), isError("FORBIDDEN"));
      const table = await buildProjectOperationalListExport(s.projectId, kind, {}, global);
      assert.deepEqual(table.rows.map(row => row.company), ["Synthetic AG06 company B"]);
      assert.equal(table.companyDisplayName, "Synthetic AG06 company B");
      assert.ok(!table.columns.some(column => column.key === "company"));
      const empty = await buildProjectOperationalListExport(s.projectId, kind, { search: "no-such-row" }, global);
      assert.equal(empty.rows.length, 0);
      assert.equal(empty.companyDisplayName, table.companyDisplayName);
      const file = await exportProjectOperationalListXlsx(s.projectId, kind, {}, global);
      const workbook = XLSX.read(file.buffer, { type: "buffer" });
      const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[workbook.SheetNames[0]!]!, { header: 1 });
      assert.ok(rows.some(row => row[0] === "Empresa: Synthetic AG06 company B"));
      assert.ok(rows.some(row => row[0] === table.projectLabel));
      assert.doesNotMatch(JSON.stringify(rows), /Empresa A SA|Consolidado de empresas/);
    }
  });
});
