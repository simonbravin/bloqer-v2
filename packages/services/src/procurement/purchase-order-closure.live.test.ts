import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import * as XLSX from "xlsx";
import { prisma } from "@bloqer/database";
import { createTreasuryAccountSchema, procurementDocumentReview } from "@bloqer/validators";
import { getPayableBySupplierInvoiceId } from "../ap/payable.service";
import { cancelPayment, createPayment, listPaymentsByPayable } from "../ap/payment.service";
import { prepareSupplierInvoiceReplacement, previewSupplierInvoiceReplacementDraft } from "../ap/supplier-invoice-replacement.service";
import { getAccountBalance } from "../treasury/balance.service";
import { getDocumentFileBytes, listEntityDocuments, uploadDocument } from "../documents/document.service";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { withSyntheticStorageObjects } from "../testing/storage-signing-fixture";
import { addBankStatementLine, closeBankReconciliation, createBankReconciliation, getBankReconciliationById, listCandidateMovementsForReconciliation, matchBankReconciliationLine } from "../treasury/bank-reconciliation.service";
import { createTreasuryAccount } from "../treasury/treasury-account.service";
import { clearProjectAccessModeCache } from "../security/access";
import type { ServiceContext } from "../types";
import { cancelPurchaseOrder, confirmPurchaseOrder, createPurchaseOrder, getPurchaseOrderById, submitPurchaseOrder } from "./purchase-order.service";
import { createPurchaseReceipt, cancelPurchaseReceipt, confirmPurchaseReceipt, listReceiptOrderOptions, listReceiptsByPurchaseOrder } from "./purchase-receipt.service";
import { listProcurementQuotesForRequest } from "./procurement-quote.service";
import { previewPurchaseOrderClosure, previewPurchaseOrderReopening, closePurchaseOrderBalance, reopenPurchaseOrderBalance, getPurchaseOrderClosureHistory } from "./purchase-order-closure.service";
import { createSupplierInvoiceDraftFromPurchaseOrder } from "../ap/supplier-invoice-from-po.service";
import { cancelSupplierInvoice, createSupplierInvoice, getSupplierInvoiceById, issueSupplierInvoice, updateSupplierInvoice } from "../ap/supplier-invoice.service";
import { buildPurchaseOrderDocument } from "./purchase-order-document.service";
import { loadPurchaseOrderClosureProjection } from "./purchase-order-closure-read";
import { parseBuiltCsv } from "../report-exports/csv-export.service";
import { exportMultiProjectProcurementCsv, exportMultiProjectProcurementXlsx } from "../report-exports/report-export.service";
import { getMultiProjectProcurementReport } from "../reports/procurement-deviation.service";
import { getProjectSupplierReport } from "../reports/project-supplier-report.service";

describe("D-155 closure on disposable SQL", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  const tenantId = randomUUID(), companyId = randomUUID(), projectId = randomUUID(), supplierId = randomUUID();
  const owner: ServiceContext = { tenantId, companyId, actorUserId: randomUUID(), roles: ["OWNER"] };
  const admin: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["ADMIN"] };
  function projectActor(role: ServiceContext["roles"][number]): ServiceContext {
    return { ...owner, actorUserId: randomUUID(), roles: [role] };
  }
  const buyer = projectActor("PROCUREMENT");
  const warehouse = projectActor("WAREHOUSE");
  const finance = projectActor("FINANCE");
  const treasurer = projectActor("TREASURER");
  const readers = [buyer, projectActor("PROJECT_MANAGER"), projectActor("VIEWER")];
  const actors = [owner, admin, ...readers, warehouse, finance, treasurer];
  let verified = false, number = 1;
  const scope = { tenantId, companyId, projectId, supplierContactId: supplierId };
  before(async () => {
    await assertAuditDatabaseIdentity(prisma); verified = true; clearProjectAccessModeCache();
    await prisma.tenant.create({ data: { id: tenantId, name: "Synthetic closure", slug: `audit-closure-${tenantId}` } });
    await prisma.company.create({ data: { id: companyId, tenantId, name: "Synthetic closure company", country: "AR" } });
    await prisma.user.createMany({ data: actors.map(actor => ({ id: actor.actorUserId, name: "Synthetic closure actor", email: `${actor.actorUserId}@example.invalid`, status: "ACTIVE" as const })) });
    await prisma.userMembership.createMany({ data: actors.map(actor => ({ userId: actor.actorUserId, tenantId, companyId, roles: actor.roles, status: "ACTIVE" })) });
    await prisma.contact.create({ data: { id: supplierId, tenantId, legalName: "Synthetic supplier", country: "AR" } });
    await prisma.contactRole.create({ data: { tenantId, contactId: supplierId, role: "SUPPLIER" } });
    await prisma.project.create({ data: { id: projectId, tenantId, companyId, name: "Synthetic closure project", code: "CLOSURE", country: "AR", clientContactId: supplierId, status: "ACTIVE" } });
    await prisma.projectMembership.createMany({ data: [buyer, warehouse, finance, treasurer].map(actor => ({ tenantId, projectId, userId: actor.actorUserId })) });
    await prisma.companyProcurementSettings.create({ data: { companyId, apPaymentNotificationChannel: "IN_APP", allowSelfApproval: true } });
  });
  after(async () => {
    try {
      if (!verified) return;
      await prisma.$transaction(async tx => {
        await tx.emailDeliveryLog.deleteMany({ where: { tenantId } });
        await tx.notification.deleteMany({ where: { tenantId } }); await tx.auditLog.deleteMany({ where: { tenantId } });
        await tx.documentAttachment.deleteMany({ where: { tenantId } });
        await tx.documentFolder.deleteMany({ where: { tenantId } });
        await tx.stockMovement.deleteMany({ where: { tenantId } });
        await tx.bankReconciliationMatch.deleteMany({ where: { tenantId } });
        await tx.bankStatementLine.deleteMany({ where: { tenantId } });
        await tx.bankReconciliation.deleteMany({ where: { tenantId } });
        await tx.accountMovement.deleteMany({ where: { tenantId } });
        await tx.payment.deleteMany({ where: { tenantId } });
        await tx.treasuryAccount.deleteMany({ where: { tenantId } });
        await tx.purchaseOrderClosureLine.deleteMany({ where: { tenantId } }); await tx.purchaseOrderClosure.deleteMany({ where: { tenantId } });
        await tx.supplierInvoiceLine.deleteMany({ where: { invoice: { tenantId } } }); await tx.payable.deleteMany({ where: { tenantId } }); await tx.supplierInvoice.deleteMany({ where: { tenantId } });
        await tx.purchaseReceiptLine.deleteMany({ where: { purchaseReceipt: { tenantId } } }); await tx.purchaseReceipt.deleteMany({ where: { tenantId } });
        await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrder: { tenantId } } }); await tx.purchaseOrder.deleteMany({ where: { tenantId } });
        await tx.procurementQuote.deleteMany({ where: { tenantId } });
        await tx.purchaseRequest.deleteMany({ where: { tenantId } });
        await tx.costAnalysisLine.deleteMany({ where: { budget: { tenantId } } });
        await tx.costItem.deleteMany({ where: { budget: { tenantId } } });
        await tx.warehouse.deleteMany({ where: { tenantId } });
        await tx.product.deleteMany({ where: { tenantId } });
        await tx.wbsNode.deleteMany({ where: { budget: { tenantId } } });
        await tx.budget.deleteMany({ where: { tenantId } });
        await tx.projectMembership.deleteMany({ where: { tenantId } }); await tx.project.deleteMany({ where: { tenantId } });
        await tx.contactRole.deleteMany({ where: { tenantId } }); await tx.contact.deleteMany({ where: { tenantId } });
        await tx.companyProcurementSettings.deleteMany({ where: { companyId } }); await tx.userMembership.deleteMany({ where: { tenantId } });
        await tx.tenantModuleSetting.deleteMany({ where: { tenantId } }); await tx.company.deleteMany({ where: { tenantId } }); await tx.tenant.delete({ where: { id: tenantId } }); await tx.user.deleteMany({ where: { id: { in: actors.map(actor => actor.actorUserId) } } });
      }, { timeout: 30000 });
    } finally { clearProjectAccessModeCache(); await prisma.$disconnect(); }
  });
  async function fixture(received = "60", draft = false) {
    const n = number++;
    const po = await prisma.purchaseOrder.create({ data: { ...scope, number: n, issueDate: new Date("2026-11-01"), status: received === "0" ? "CONFIRMED" : "PARTIALLY_RECEIVED", currency: "ARS", fxRate: "1", subtotal: "1000", totalAmount: "1000", totalAmountArs: "1000", originRequestedByUserId: owner.actorUserId, createdBy: owner.actorUserId, lines: { create: { description: "Synthetic closure material", unit: "un", quantity: "100", receivedQuantity: received, unitPrice: "10", lineSubtotal: "1000", lineTotal: "1000" } } }, include: { lines: true } });
    const receipt = received !== "0" ? await prisma.purchaseReceipt.create({ data: { ...scope, number: n * 10, purchaseOrderId: po.id, receiptDate: new Date("2026-11-02"), status: "CONFIRMED", lines: { create: { purchaseOrderLineId: po.lines[0]!.id, quantityReceived: received } } } }) : null;
    const draftReceipt = draft ? await createPurchaseReceipt({ purchaseOrderId: po.id, receiptDate: "2026-11-30", idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "1" }] }, owner) : null;
    return { po, receipt, draftReceipt };
  }
  async function closeInput(id: string) { const review = await previewPurchaseOrderClosure(id, owner); return { purchaseOrderId: id, requestKey: randomUUID(), reviewFingerprint: review.reviewFingerprint, reason: "Synthetic remainder no longer required", acknowledgesObligations: true as const }; }
  async function reopen(id: string) { const review = await previewPurchaseOrderReopening(id, owner); return reopenPurchaseOrderBalance({ purchaseOrderId: id, requestKey: randomUUID(), reviewFingerprint: review.reviewFingerprint, reason: "Synthetic late delivery authorized", acknowledgesObligations: true }, owner); }

  it("closes only the unreceived commitment and preserves receipts, payable and original PDF", async () => {
    const { po, receipt } = await fixture();
    async function checkCompanyReport(committed: string, open: boolean) {
      const report = await getMultiProjectProcurementReport(owner, { dateFrom: "2026-11-01", dateTo: "2026-11-30" });
      assert.deepEqual(report.topSuppliers.map(row => [row.committedCost, row.accruedCost, row.paidCost]), [
        [committed, "800.00", "0.00"],
      ]);
      assert.deepEqual(report.openPurchaseOrders.map(row => row.poNumber), open ? [`OC-${po.number}`] : []);
    }
    const invoice = await prisma.supplierInvoice.create({ data: { ...scope, number: number++, purchaseOrderId: po.id, issueDate: new Date("2026-11-03"), dueDate: new Date("2026-12-03"), status: "ISSUED", subtotal: "800", totalAmount: "800", amountArs: "800", lines: { create: { description: "Synthetic billed above retained", quantity: "80", unitPrice: "10", lineSubtotal: "800", lineTotal: "800", purchaseOrderLineId: po.lines[0]!.id } }, payable: { create: { ...scope, issueDate: new Date("2026-11-03"), dueDate: new Date("2026-12-03"), currency: "ARS", originalAmount: "800" } } }, include: { lines: true, payable: true } });
    const review = await previewPurchaseOrderClosure(po.id, owner); assert.ok(review.warnings.some(w => w.includes("superan"))); assert.equal(review.invoices[0]!.outstandingAmount, "800.00");
    assert.equal((await getProjectSupplierReport(projectId, { currency: "ARS" }, owner)).totals.expectedExposure, "1000.00");
    await checkCompanyReport("1000.00", true);
    const closed = await closePurchaseOrderBalance(await closeInput(po.id), owner);
    const report = await getProjectSupplierReport(projectId, { currency: "ARS" }, owner);
    assert.equal(report.totals.committedCost, "600.00"); assert.equal(report.totals.expectedExposure, "800.00"); assert.equal(report.totals.payableBalance, "800.00"); assert.equal(report.rows[0]!.openPoCount, 0);
    assert.equal(closed.operation.amounts.retained.subtotal, "600.00");
    await checkCompanyReport(report.totals.committedCost, false);
    const view = await getPurchaseOrderById(po.id, owner); assert.equal(view.status, "PARTIALLY_RECEIVED"); assert.equal(view.totalAmount, "1000.00"); assert.equal(view.lines[0]!.remainingQuantity, "0.0000"); assert.equal(view.lines[0]!.closedQuantity, "40.0000");
    assert.deepEqual(await prisma.supplierInvoice.findUnique({ where: { id: invoice.id }, include: { lines: true, payable: true } }), invoice);
    assert.deepEqual(await prisma.purchaseReceipt.findUnique({ where: { id: receipt!.id } }), receipt);
    assert.equal(await prisma.stockMovement.count({ where: { tenantId } }), 0); assert.equal(await prisma.payment.count({ where: { tenantId } }), 0);
    const doc = (await buildPurchaseOrderDocument(po.id, projectId, owner)).document;
    assert.ok(doc.balanceClosure); assert.equal(doc.totalAmount, "1.000,00"); assert.ok(!JSON.stringify(doc).includes("Synthetic remainder"));
    const projection = await loadPurchaseOrderClosureProjection(tenantId, [po.id]); assert.equal(projection.lines.get(po.lines[0]!.id)!.retainedQuantity.toFixed(4), "60.0000");
    assert.equal((await listReceiptOrderOptions(projectId, owner)).some(row => row.id === po.id), false);
    await assert.rejects(cancelPurchaseReceipt(receipt!.id, owner), { code: "CONFLICT" });
    await assert.rejects(createPurchaseReceipt({ purchaseOrderId: po.id, receiptDate: "2026-11-30", idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "1" }] }, owner), { code: "CONFLICT" });
    await reopen(po.id);
    assert.equal((await listReceiptOrderOptions(projectId, owner)).some(row => row.id === po.id), true);
    await checkCompanyReport("1000.00", true);
    assert.equal((await getProjectSupplierReport(projectId, { currency: "ARS" }, owner)).totals.expectedExposure, "1000.00");
    await assert.rejects(cancelPurchaseReceipt(receipt!.id, owner), /unidades facturadas sin recepción/);
    await cancelSupplierInvoice(invoice.id, finance, projectId, "Apunte de prueba incorrecto por encima de lo recibido");
    await cancelPurchaseReceipt(receipt!.id, owner);
    assert.equal((await getPurchaseOrderById(po.id, owner)).lines[0]!.receivedQuantity, "0.0000");
  });
  it("GA-AG-12-012: counts 10 retained and 40 replacement bags once in project and company reports and exports", async () => {
    const filters = { dateFrom: "2026-10-01", dateTo: "2026-10-31" };
    const order = { ...scope, currency: "ARS", fxRate: "1", originRequestedByUserId: owner.actorUserId, createdBy: owner.actorUserId };
    const bag = { description: "Cemento", unit: "bolsa", unitPrice: "100", taxRate: "21" };
    const original = await prisma.purchaseOrder.create({
      data: {
        ...order, number: number++, issueDate: new Date("2026-10-05"), status: "PARTIALLY_RECEIVED",
        subtotal: "5000", taxAmount: "1050", totalAmount: "6050", totalAmountArs: "6050",
        lines: { create: [
          { ...bag, quantity: "20", receivedQuantity: "10", lineSubtotal: "2000", lineTax: "420", lineTotal: "2420" },
          { ...bag, quantity: "30", lineSubtotal: "3000", lineTax: "630", lineTotal: "3630" },
        ] },
      }, include: { lines: true },
    });
    const received = original.lines.find(line => line.receivedQuantity.gt(0))!;
    await prisma.purchaseReceipt.create({ data: {
      ...scope, number: original.number * 10, purchaseOrderId: original.id, receiptDate: new Date("2026-10-06"),
      status: "CONFIRMED", lines: { create: { purchaseOrderLineId: received.id, quantityReceived: "10" } },
    } });
    async function compareReports(net: string, openNumber?: number) {
      const [company, project] = await Promise.all([
        getMultiProjectProcurementReport(warehouse, filters),
        getProjectSupplierReport(projectId, { ...filters, currency: "ARS" }, warehouse),
      ]);
      assert.equal(company.apAvailable, false);
      assert.equal(project.totals.committedCost, net);
      assert.deepEqual(company.topSuppliers.map(row => [row.supplierContactId, row.committedCost]).sort(),
        project.rows.map(row => [row.supplierContactId, row.committedCost]).sort());
      assert.deepEqual(company.openPurchaseOrders.map(row => row.poNumber), openNumber ? [`OC-${openNumber}`] : []);
    }
    await compareReports("5000.00", original.number);
    await closePurchaseOrderBalance(await closeInput(original.id), owner);
    await compareReports("1000.00");

    const other = await prisma.contact.create({ data: { tenantId, legalName: "Replacement supplier", country: "AR" } });
    await prisma.contactRole.create({ data: { tenantId, contactId: other.id, role: "SUPPLIER" } });
    const replacement = await prisma.purchaseOrder.create({ data: {
      ...order, supplierContactId: other.id, number: number++, issueDate: new Date("2026-10-08"), status: "CONFIRMED",
      subtotal: "4000", taxAmount: "840", totalAmount: "4840", totalAmountArs: "4840",
      lines: { create: { ...bag, quantity: "40", lineSubtotal: "4000", lineTax: "840", lineTotal: "4840" } },
    } });
    await compareReports("5000.00", replacement.number);
    const { headers, rows } = parseBuiltCsv((await exportMultiProjectProcurementCsv(warehouse, filters)).content);
    assert.deepEqual(rows.filter(row => row[0] === "Proveedores").map(row => row.slice(5, 8)),
      [["4000.00", "", ""], ["1000.00", "", ""]]);
    assert.deepEqual(rows.filter(row => row[0] === "OC abiertas").map(row => row[3]), [`OC-${replacement.number}`]);
    const xlsx = await exportMultiProjectProcurementXlsx(warehouse, filters);
    const workbook = XLSX.read(xlsx.buffer, { type: "buffer" });
    assert.deepEqual(XLSX.utils.sheet_to_json<string[]>(workbook.Sheets.Compras!, { header: 1, defval: "" }), [headers, ...rows]);
  });

  it("GA-AG-12-012: a fully closed OC cannot displace the 200th open OC or trigger a false limit warning", async () => {
    const date = "2026-09-01";
    const order = {
      ...scope, status: "CONFIRMED" as const, issueDate: new Date(date),
      originRequestedByUserId: owner.actorUserId, createdBy: owner.actorUserId,
    };
    const line = { description: "Cemento", unit: "bolsa", quantity: "1", unitPrice: "1", lineSubtotal: "1", lineTotal: "1" };
    // Without the active-closure filter this order ranks first by currency and total.
    const closed = await prisma.purchaseOrder.create({ data: {
      ...order, number: number++, currency: "ARS", subtotal: "50", totalAmount: "50", totalAmountArs: "50",
      lines: { create: { ...line, quantity: "50", lineSubtotal: "50", lineTotal: "50" } },
    } });
    await closePurchaseOrderBalance(await closeInput(closed.id), owner);
    const open = Array.from({ length: 200 }, (_, i) => ({
      ...order, id: randomUUID(), number: number++, subtotal: "1", totalAmount: "1",
      ...(i === 199 ? { currency: "USD", fxRate: "1000", totalAmountArs: "1000" } : { currency: "ARS", fxRate: "1", totalAmountArs: "1" }),
    }));
    await prisma.purchaseOrder.createMany({ data: open });
    await prisma.purchaseOrderLine.createMany({ data: open.map(po => ({ ...line, purchaseOrderId: po.id })) });
    const report = await getMultiProjectProcurementReport(owner, { dateFrom: date, dateTo: date });
    assert.deepEqual(report.topSuppliers.map(row => [row.currency, row.committedCost]), [["ARS", "199.00"], ["USD", "1.00"]]);
    assert.deepEqual(report.openPurchaseOrders.map(po => po.poNumber).sort(), open.map(po => `OC-${po.number}`).sort());
    assert.ok(!report.warnings.some(warning => warning.includes("200")));
  });

  it("blocks draft receipts until explicitly cancelled and rejects PO cancellation while closed", async () => {
    const { po, draftReceipt } = await fixture("0", true);
    assert.match((await previewPurchaseOrderClosure(po.id, owner)).blockedReason!, /borrador/);
    await assert.rejects(closePurchaseOrderBalance(await closeInput(po.id), owner), { code: "CONFLICT" });
    await cancelPurchaseReceipt(draftReceipt!.id, owner); await closePurchaseOrderBalance(await closeInput(po.id), owner);
    const closedOrder = await getPurchaseOrderById(po.id, owner);
    await assert.rejects(cancelPurchaseOrder(po.id, owner, procurementDocumentReview(closedOrder)), { code: "CONFLICT" });
    await assert.rejects(createSupplierInvoiceDraftFromPurchaseOrder({ purchaseOrderId: po.id, projectId, basis: "remaining" }, owner), { code: "CONFLICT" });
  });
  it("recovers the same committed closure after reopen and another close, without repeating effects", async () => {
    const { po } = await fixture(); const input = await closeInput(po.id);
    const first = await closePurchaseOrderBalance(input, owner); assert.equal((await closePurchaseOrderBalance(input, owner)).operation.id, first.operation.id);
    await reopen(po.id); const second = await closePurchaseOrderBalance(await closeInput(po.id), owner);
    const recovered = await closePurchaseOrderBalance(input, owner); assert.equal(recovered.operation.id, first.operation.id); assert.equal(recovered.activeClosureId, second.operation.id); assert.equal(recovered.recovered, true);
    await assert.rejects(closePurchaseOrderBalance({ ...input, reason: "Different reason" }, owner), { code: "CONFLICT" });
    assert.equal((await getPurchaseOrderClosureHistory(po.id, owner)).length, 2);
  });
  it("accepts only one of two tabs and keeps stale financial reviews from closing", async () => {
    const { po } = await fixture(); const one = await closeInput(po.id);
    const results = await Promise.allSettled([closePurchaseOrderBalance(one, owner), closePurchaseOrderBalance({ ...one, requestKey: randomUUID() }, owner)]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1); assert.equal(await prisma.purchaseOrderClosure.count({ where: { purchaseOrderId: po.id, reopenedAt: null } }), 1);
    const fresh = await fixture();
    const invoice = await prisma.supplierInvoice.create({ data: { ...scope, number: number++, purchaseOrderId: fresh.po.id, issueDate: new Date("2026-11-03"), dueDate: new Date("2026-12-03"), status: "DRAFT" } });
    const old = await closeInput(fresh.po.id); await updateSupplierInvoice(invoice.id, { notes: "Changed after review" }, owner);
    await assert.rejects(closePurchaseOrderBalance(old, owner), { code: "CONFLICT" }); assert.equal(await prisma.purchaseOrderClosure.count({ where: { purchaseOrderId: fresh.po.id } }), 0);
  });
  it("serializes a closure against a new receipt without hiding a draft", async () => {
    const { po } = await fixture(); const input = await closeInput(po.id);
    const results = await Promise.allSettled([closePurchaseOrderBalance(input, owner), createPurchaseReceipt({ purchaseOrderId: po.id, receiptDate: "2026-11-30", idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "1" }] }, owner)]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    const closed = await prisma.purchaseOrderClosure.count({ where: { purchaseOrderId: po.id, reopenedAt: null } });
    const drafts = await prisma.purchaseReceipt.count({ where: { purchaseOrderId: po.id, status: "DRAFT" } }); assert.equal(closed + drafts, 1);
  });
  it("enforces tenant/company, administration, original approval policy and active project", async () => {
    const { po } = await fixture();
    await assert.rejects(previewPurchaseOrderClosure(po.id, { ...owner, tenantId: randomUUID() }), { code: "NOT_FOUND" });
    await assert.rejects(previewPurchaseOrderClosure(po.id, { ...owner, companyId: randomUUID() }), { code: "NOT_FOUND" });
    await assert.rejects(previewPurchaseOrderClosure(po.id, { ...owner, roles: ["PROCUREMENT"] }), { code: "FORBIDDEN" });
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { allowSelfApproval: false } });
    await assert.rejects(previewPurchaseOrderClosure(po.id, owner), { code: "FORBIDDEN" });
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { allowSelfApproval: true } });
    await prisma.project.update({ where: { id: projectId }, data: { status: "ON_HOLD" } });
    await assert.rejects(previewPurchaseOrderClosure(po.id, owner), { code: "CONFLICT" });
    await prisma.project.update({ where: { id: projectId }, data: { status: "ACTIVE" } });
  });

  it("D-155 rechecks the actor before closure, reopening and recovery after role revocation", async () => {
    const { po } = await fixture();
    const close = await closeInput(po.id);
    const setRole = (role: "VIEWER" | "OWNER") => prisma.userMembership.update({
      where: { userId_tenantId: { userId: owner.actorUserId, tenantId } }, data: { roles: [role] },
    });
    try {
      await setRole("VIEWER");
      await assert.rejects(previewPurchaseOrderClosure(po.id, owner), { code: "FORBIDDEN" });
      await assert.rejects(closePurchaseOrderBalance(close, owner), { code: "FORBIDDEN" });
      assert.equal(await prisma.purchaseOrderClosure.count({ where: { purchaseOrderId: po.id } }), 0);
      await setRole("OWNER");
      const closed = await closePurchaseOrderBalance(close, owner);
      const preview = await previewPurchaseOrderReopening(po.id, owner);
      const open = { ...close, requestKey: randomUUID(), reviewFingerprint: preview.reviewFingerprint, reason: "Restore pending delivery" };
      await setRole("VIEWER");
      await assert.rejects(closePurchaseOrderBalance(close, owner), { code: "FORBIDDEN" });
      await assert.rejects(reopenPurchaseOrderBalance(open, owner), { code: "FORBIDDEN" });
      assert.equal((await prisma.purchaseOrderClosure.findUniqueOrThrow({ where: { id: closed.operation.id } })).reopenedAt, null);
      await setRole("OWNER");
      assert.equal((await reopenPurchaseOrderBalance(open, owner)).activeClosureId, null);
    } finally { await setRole("OWNER"); }
  });

  it("ADMIN closes and reopens while restricted roles cannot mutate or replay either operation", async () => {
    const { po } = await fixture();
    const preview = await previewPurchaseOrderClosure(po.id, admin);
    const input = { purchaseOrderId: po.id, requestKey: randomUUID(), reviewFingerprint: preview.reviewFingerprint,
      reason: "Synthetic role pilot close", acknowledgesObligations: true as const };
    for (const reader of readers) await assert.rejects(closePurchaseOrderBalance(input, reader), { code: "FORBIDDEN" });
    assert.equal(await prisma.purchaseOrderClosure.count({ where: { purchaseOrderId: po.id } }), 0);
    const closed = await closePurchaseOrderBalance(input, admin);
    for (const reader of readers) await assert.rejects(closePurchaseOrderBalance(input, reader), { code: "FORBIDDEN" });
    const reopening = await previewPurchaseOrderReopening(po.id, admin);
    const reopenInput = { ...input, requestKey: randomUUID(), reviewFingerprint: reopening.reviewFingerprint, reason: "Synthetic role pilot reopen" };
    for (const reader of readers) await assert.rejects(reopenPurchaseOrderBalance(reopenInput, reader), { code: "FORBIDDEN" });
    assert.equal((await prisma.purchaseOrderClosure.findUniqueOrThrow({ where: { id: closed.operation.id } })).reopenedAt, null);
    await reopenPurchaseOrderBalance(reopenInput, admin);
    for (const reader of readers) await assert.rejects(reopenPurchaseOrderBalance(reopenInput, reader), { code: "FORBIDDEN" });
    assert.equal(await prisma.purchaseOrderClosure.count({ where: { purchaseOrderId: po.id } }), 1);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: po.id, actorUserId: { in: readers.map(reader => reader.actorUserId) } } }), 0);
  });

  it("refuses inconsistent physical evidence and rolls back without a closure", async () => {
    const { po } = await fixture(); await prisma.purchaseOrderLine.update({ where: { id: po.lines[0]!.id }, data: { receivedQuantity: "61" } });
    await assert.rejects(previewPurchaseOrderClosure(po.id, owner), { code: "CONFLICT" });
    assert.equal(await prisma.purchaseOrderClosure.count({ where: { purchaseOrderId: po.id } }), 0);
  });

  it("Q-061: leaves an external debit without a matching payment pending for documentary review", async () => {
    const bank = await createTreasuryAccount(createTreasuryAccountSchema.parse({
      name: "Historical statement account", type: "BANK", currency: "ARS", openingBalance: "0",
    }), treasurer);
    const period = await createBankReconciliation({
      accountId: bank.id, periodStart: "2026-10-01", periodEnd: "2026-10-31", openingBalance: "600", closingBalance: "0",
    }, treasurer);
    const documentedPurchases = () => Promise.all([
      prisma.supplierInvoice.count({ where: { tenantId } }),
      prisma.payable.count({ where: { tenantId } }),
      prisma.stockMovement.count({ where: { tenantId } }),
    ]);
    const beforeStatement = await documentedPurchases();
    await addBankStatementLine({
      reconciliationId: period.id, lineDate: "2026-10-07", direction: "DEBIT",
      reference: "EXT-OCT-07", description: "Débito informado por el banco", amount: "600",
    }, treasurer);
    const review = await getBankReconciliationById(period.id, finance);
    assert.equal(review.unmatchedLines, 1);
    assert.deepEqual(review.lines.map(line => [line.lineDate, line.reference, line.amount, line.match]),
      [[new Date("2026-10-07"), "EXT-OCT-07", "600.00", null]]);
    assert.deepEqual(await listCandidateMovementsForReconciliation(period.id, finance), []);
    assert.equal(await prisma.payment.count({ where: { tenantId, accountId: bank.id } }), 0);
    assert.equal(await prisma.accountMovement.count({ where: { tenantId, accountId: bank.id } }), 0);
    assert.deepEqual(await documentedPurchases(), beforeStatement);
  });

  it("Q-061: Compras and Finanzas reverse a documented price error once and preserve the receipt, original file and cash", async () => {
    const budget = await prisma.budget.create({ data: { tenantId, companyId, projectId, versionNumber: 610, name: "Corrección histórica", status: "CLOSED" } });
    const wbs = await prisma.wbsNode.create({ data: { budgetId: budget.id, type: "ITEM", code: "610", name: "Ítem de prueba" } });
    const { po, receipt } = await fixture("4");
    const orderLineId = po.lines[0]!.id;
    await prisma.purchaseOrderLine.update({ where: { id: orderLineId }, data: { wbsNodeId: wbs.id } });
    const draft = await createSupplierInvoiceDraftFromPurchaseOrder({ projectId, purchaseOrderId: po.id, basis: "received" }, finance);
    await updateSupplierInvoice(draft.id, { invoiceLetter: "C", iibbPerceptionRate: "0",
      lines: draft.lines.map(line => ({ ...line, costType: "MATERIAL" as const, unitPrice: "9.99" })) }, finance, projectId);
    const original = await issueSupplierInvoice(draft.id, finance, projectId);
    const payable = await getPayableBySupplierInvoiceId(original.id, finance, projectId);
    assert.equal(payable!.balanceDue, "39.96");
    const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({ name: "Caja corrección Q-061", type: "BANK", currency: "ARS", openingBalance: "200" }), treasurer);
    const opening = await prisma.accountMovement.findFirstOrThrow({ where: { tenantId, accountId: account.id, sourceType: "OPENING_BALANCE" } });
    const paymentDate = new Date(Math.max(opening.movementDate.getTime(), original.issueDate.getTime())).toISOString().slice(0, 10);
    const payment = await createPayment({ payableId: payable!.id, reviewedBalance: payable!.balanceDue, accountId: account.id, amount: "10.01", paymentDate,
      paymentMethod: "BANK_TRANSFER", reference: "Q061-ERROR", idempotencyKey: randomUUID() }, treasurer, projectId);
    const reviewed = { expectedVersion: original.updatedAt.toISOString(), reason: "Precio transcripto incorrectamente", evidence: `RC-${receipt!.number} y factura de prueba 0001-00610` };
    await withSyntheticStorageObjects(async () => {
      const bytes = Buffer.from("%PDF-1.7\nQ-061 factura original 4 x 10");
      const file = await uploadDocument({ projectId, linkedEntityType: "SUPPLIER_INVOICE", linkedEntityId: original.id,
        originalFileName: "q061-factura.pdf", category: "INVOICE", mimeType: "application/pdf", sizeBytes: bytes.length, idempotencyKey: randomUUID() }, bytes, finance);
      await assert.rejects(prepareSupplierInvoiceReplacement(original.id, projectId, reviewed, warehouse), { code: "FORBIDDEN" });
      await assert.rejects(prepareSupplierInvoiceReplacement(original.id, projectId, reviewed, buyer), /pagos confirmados/);
      await assert.rejects(cancelPurchaseReceipt(receipt!.id, buyer), /unidades facturadas sin recepción/);
      assert.equal((await getAccountBalance(account.id)).toFixed(2), "189.99");
      await cancelPayment(payment.id, treasurer, projectId, "Apunte registrado por error, sin transferencia real");
      await assert.rejects(prepareSupplierInvoiceReplacement(original.id, projectId, { ...reviewed, existingDraftNumber: 2147483000, expectedDraftVersion: original.updatedAt.toISOString() }, buyer), { code: "NOT_FOUND" });
      assert.equal((await getSupplierInvoiceById(original.id, finance, projectId)).status, "ISSUED");
      const [first, retry] = await Promise.all([prepareSupplierInvoiceReplacement(original.id, projectId, reviewed, buyer),
        prepareSupplierInvoiceReplacement(original.id, projectId, reviewed, finance)]);
      assert.equal(first.id, retry.id);
      await assert.rejects(prepareSupplierInvoiceReplacement(original.id, projectId, { ...reviewed, evidence: "Otro remito" }, buyer), { code: "CONFLICT" });
      const next = await getSupplierInvoiceById(first.id, finance, projectId);
      assert.equal(next.originalInvoice?.id, original.id);
      const predecessor = await getSupplierInvoiceById(original.id, buyer, projectId);
      assert.equal(predecessor.replacementInvoice?.id, next.id);
      assert.equal(predecessor.totalAmount, "39.96");
      assert.equal(predecessor.status, "CANCELLED");
      assert.deepEqual((await getDocumentFileBytes(file.documentId, buyer)).body, bytes);
      assert.equal((await getPayableBySupplierInvoiceId(original.id, finance, projectId))?.status, "CANCELLED");
      const corrected = await updateSupplierInvoice(next.id, { lines: next.lines.map(line => ({ ...line, costType: "MATERIAL" as const, unitPrice: "10.00" })) }, finance, projectId);
      await assert.rejects(issueSupplierInvoice(next.id, finance, projectId, next.updatedAt.toISOString()), { code: "CONFLICT" });
      await issueSupplierInvoice(next.id, finance, projectId, corrected.updatedAt.toISOString());
      assert.equal((await prepareSupplierInvoiceReplacement(original.id, projectId, reviewed, buyer)).id, next.id);
      assert.equal((await getPayableBySupplierInvoiceId(next.id, finance, projectId))?.balanceDue, "40.00");
      assert.equal(await prisma.payable.count({ where: { tenantId, supplierInvoice: { purchaseOrderId: po.id }, status: { not: "CANCELLED" } } }), 1);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: next.id, action: "supplier_invoice.replacement_prepared" } }), 1);
      assert.equal((await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: orderLineId } })).receivedQuantity.toFixed(4), "4.0000");
      assert.equal((await getAccountBalance(account.id)).toFixed(2), "200.00");
      // A subsequent documented correction may adopt an already reviewed draft.
      const issued = await getSupplierInvoiceById(next.id, finance, projectId);
      const isoDate = issued.issueDate.toISOString().slice(0, 10);
      const followUp = { reason: "Corrección con borrador ya preparado", evidence: "Revisión documentada 610-B", expectedVersion: issued.updatedAt.toISOString() };
      const closed = await prisma.period.create({ data: { tenantId, companyId, periodKey: isoDate.slice(0, 7), startDate: issued.issueDate, endDate: issued.issueDate, status: "CLOSED" } });
      try {
        await assert.rejects(prepareSupplierInvoiceReplacement(next.id, projectId, followUp, finance), /cerrado/i);
      } finally {
        await prisma.period.delete({ where: { id: closed.id } });
      }
      const existing = await createSupplierInvoice({ projectId, supplierContactId: supplierId, purchaseOrderId: po.id, currency: "ARS",
        issueDate: isoDate, dueDate: issued.dueDate.toISOString().slice(0, 10), invoiceLetter: "C", iibbPerceptionRate: "0",
        lines: issued.lines.map(line => ({ ...line, costType: "MATERIAL" as const })) }, finance);
      const preview = await previewSupplierInvoiceReplacementDraft(next.id, projectId, existing.number, buyer);
      assert.equal(preview.total, "40.00");
      await updateSupplierInvoice(existing.id, { notes: "Cotejado nuevamente" }, finance, projectId);
      const select = { ...followUp, existingDraftNumber: existing.number, expectedDraftVersion: preview.version };
      await assert.rejects(prepareSupplierInvoiceReplacement(next.id, projectId, select, buyer), /borrador cambió/i);
      assert.equal((await getSupplierInvoiceById(next.id, finance, projectId)).status, "ISSUED");
      const current = await previewSupplierInvoiceReplacementDraft(next.id, projectId, existing.number, buyer);
      assert.equal((await prepareSupplierInvoiceReplacement(next.id, projectId, { ...select, expectedDraftVersion: current.version }, buyer)).id, existing.id);
      assert.equal((await getSupplierInvoiceById(existing.id, finance, projectId)).originalInvoice?.id, next.id);
    });
  });

  it("preserves the receipt and invoice originals through closure and reopening across purchasing roles", async t => {
    const budget = await prisma.budget.create({ data: { tenantId, companyId, projectId, versionNumber: 1, name: "Pilot budget", status: "APPROVED" } });
    const item = await prisma.wbsNode.create({ data: { budgetId: budget.id, type: "ITEM", code: "1", name: "Pilot cost item" } });
    const product = await prisma.product.create({ data: { tenantId, companyId, sku: randomUUID(), name: "Pilot material", unit: "un" } });
    const cost = await prisma.costItem.create({ data: {
      budgetId: budget.id, wbsNodeId: item.id, unit: "un", quantity: 100,
      unitCostDirect: 10, totalCostDirect: 1000, unitSalePrice: 10, totalSalePrice: 1000,
    } });
    const material = await prisma.costAnalysisLine.create({ data: {
      budgetId: budget.id, costItemId: cost.id, productId: product.id, category: "MATERIAL",
      description: product.name, unit: "un", coefficient: 1, unitCost: 10, totalCost: 10,
    } });
    const depot = await prisma.warehouse.create({ data: { tenantId, companyId, name: "Pilot warehouse" } });
    const po = await createPurchaseOrder({
      projectId, supplierContactId: supplierId, issueDate: "2026-11-01", currency: "ARS", iibbPerceptionRate: "0",
      lines: [{ wbsNodeId: item.id, costAnalysisLineId: material.id, productId: product.id, description: product.name, unit: "un", quantity: "100",
        unitPrice: "10", taxRate: "0", discountPct: "0", sortOrder: 0 }],
    }, buyer);
    const approved = await submitPurchaseOrder(po.id, buyer, { ...procurementDocumentReview(po), willAutoConfirm: false });
    await confirmPurchaseOrder(po.id, buyer, {}, procurementDocumentReview(approved));
    const receipt = await createPurchaseReceipt({
      purchaseOrderId: po.id, warehouseId: depot.id, receiptDate: "2026-11-02",
      idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "60" }],
    }, warehouse);

    await withSyntheticStorageObjects(async () => {
      const receiptBytes = Buffer.from("%PDF-1.7\nPilot delivery note: 60 units");
      const receiptFile = await uploadDocument({
        projectId, linkedEntityType: "PURCHASE_RECEIPT", linkedEntityId: receipt.id,
        originalFileName: "remito.pdf", category: "RECEIPT", mimeType: "application/pdf",
        sizeBytes: receiptBytes.length, idempotencyKey: randomUUID(),
      }, receiptBytes, warehouse);
      await confirmPurchaseReceipt(receipt.id, warehouse);
      assert.deepEqual((await getDocumentFileBytes(receiptFile.documentId, finance)).body, receiptBytes);
      const invoice = await createSupplierInvoiceDraftFromPurchaseOrder({
        projectId, purchaseOrderId: po.id, purchaseReceiptId: receipt.id, basis: "received",
      }, finance);
      assert.equal(invoice.purchaseOrderId, po.id);
      const invoiceBytes = Buffer.from("%PDF-1.7\nPilot supplier invoice: ARS 600");
      const invoiceFile = await uploadDocument({
        projectId, linkedEntityType: "SUPPLIER_INVOICE", linkedEntityId: invoice.id,
        originalFileName: "factura.pdf", category: "INVOICE", mimeType: "application/pdf",
        sizeBytes: invoiceBytes.length, idempotencyKey: randomUUID(),
      }, invoiceBytes, finance);
      await updateSupplierInvoice(invoice.id, {
        invoiceLetter: "C", issueDate: "2026-11-03", dueDate: "2026-12-03",
      }, finance);
      await issueSupplierInvoice(invoice.id, finance, projectId);
      assert.deepEqual((await getDocumentFileBytes(invoiceFile.documentId, treasurer)).body, invoiceBytes);
      const due = await getPayableBySupplierInvoiceId(invoice.id, treasurer, projectId);
      assert.ok(due);
      assert.equal(due.balanceDue, "600.00");
      const payableId = due.id;
      const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
        name: "Pilot bank", type: "BANK", currency: "ARS", openingBalance: "1000",
      }), treasurer);
      const opening = await prisma.accountMovement.findFirstOrThrow({ where: { tenantId, accountId: account.id, sourceType: "OPENING_BALANCE" } });
      const dayAfterOpening = new Date(opening.movementDate);
      dayAfterOpening.setUTCDate(dayAfterOpening.getUTCDate() + 1);
      const paymentDate = new Date(Math.max(dayAfterOpening.getTime(), Date.parse("2026-12-01"))).toISOString().slice(0, 10);
      const payment = await createPayment({
        payableId, reviewedBalance: due.balanceDue, accountId: account.id, amount: "600", paymentDate,
        paymentMethod: "BANK_TRANSFER", reference: "TRF-PILOTO-600", idempotencyKey: randomUUID(),
      }, treasurer, projectId);

      async function checkHandoff(remaining: string) {
        const view = await getPurchaseOrderById(po.id, buyer);
        assert.equal(view.lines[0]!.remainingQuantity, remaining);
        const deliveries = await listEntityDocuments("PURCHASE_RECEIPT", receipt.id, buyer, { projectId });
        assert.deepEqual(deliveries.map(doc => [doc.id, doc.uploadedBy]), [[receiptFile.documentId, warehouse.actorUserId]]);
        assert.deepEqual((await getDocumentFileBytes(receiptFile.documentId, finance)).body, receiptBytes);
        const bills = await listEntityDocuments("SUPPLIER_INVOICE", invoice.id, treasurer, { projectId });
        assert.deepEqual(bills.map(doc => [doc.id, doc.uploadedBy]), [[invoiceFile.documentId, finance.actorUserId]]);
        assert.deepEqual((await getDocumentFileBytes(invoiceFile.documentId, treasurer)).body, invoiceBytes);
        const payable = await getPayableBySupplierInvoiceId(invoice.id, treasurer, projectId);
        assert.equal(payable?.id, payableId);
        assert.equal(payable.balanceDue, "0.00");
        const payments = await prisma.payment.findMany({ where: { tenantId, payableId } });
        assert.deepEqual(payments.map(row => row.id), [payment.id]);
        const debits = await prisma.accountMovement.findMany({ where: { tenantId, accountId: account.id, sourceType: "PAYMENT" } });
        assert.deepEqual(debits.map(row => [row.sourceId, row.type, row.amount.toFixed(2)]), [[payment.id, "OUTFLOW", "600.00"]]);
        const stock = await prisma.stockMovement.findMany({ where: { tenantId, purchaseReceiptId: receipt.id } });
        assert.deepEqual(stock.map(row => [row.productId, row.type, row.quantity.toFixed(4)]), [[product.id, "IN", "60.0000"]]);
      }

      await checkHandoff("40.0000");
      await closePurchaseOrderBalance(await closeInput(po.id), owner);
      await checkHandoff("0.0000");
      await reopen(po.id);
      await checkHandoff("40.0000");
      const reconciliation = await createBankReconciliation({
        accountId: account.id, periodStart: paymentDate, periodEnd: paymentDate, openingBalance: "1000", closingBalance: "400",
      }, treasurer);
      const extract = await addBankStatementLine({
        reconciliationId: reconciliation.id, lineDate: paymentDate, description: "Débito proveedor", amount: "600",
        direction: "DEBIT", reference: "EXT-BANCO-875",
      }, treasurer);
      const debit = await prisma.accountMovement.findFirstOrThrow({ where: { tenantId, accountId: account.id, sourceType: "PAYMENT", sourceId: payment.id } });
      const candidates = await listCandidateMovementsForReconciliation(reconciliation.id, finance);
      assert.deepEqual(candidates.map(m => [m.id, m.amount, m.settlementReference]), [[debit.id, "600.00", "TRF-PILOTO-600"]]);
      await matchBankReconciliationLine({ reconciliationId: reconciliation.id, statementLineId: extract.lines[0]!.id, accountMovementId: debit.id }, treasurer);
      await closeBankReconciliation(reconciliation.id, treasurer);
      const reviewed = await getBankReconciliationById(reconciliation.id, finance);
      assert.equal(reviewed.status, "CLOSED");
      assert.equal(reviewed.systemClosingBalance, "400.00");
      assert.equal(reviewed.bankClosingDifference, "0.00");
      assert.deepEqual(reviewed.lines.map(line => [line.reference, line.match?.movement.id, line.match?.movement.settlementReference]),
        [["EXT-BANCO-875", debit.id, "TRF-PILOTO-600"]]);
      await checkHandoff("40.0000");
      await assert.rejects(getDocumentFileBytes(receiptFile.documentId, treasurer), { code: "FORBIDDEN" });
      await assert.rejects(getDocumentFileBytes(invoiceFile.documentId, warehouse), { code: "FORBIDDEN" });

      await t.test("Q-061: traces an already paid purchase without awarding an expired quote or paying twice", async () => {
        // An old offer from the same supplier is evidence, not the origin of this direct order.
        const request = await prisma.purchaseRequest.create({ data: {
          tenantId, companyId, projectId, number: 1, status: "SUBMITTED",
          submittedAt: new Date("2026-10-01"), requestedByUserId: buyer.actorUserId,
          lines: { create: { wbsNodeId: item.id, productId: product.id, description: product.name, unit: "un", quantity: 100 } },
        }, include: { lines: true } });
        const oldQuote = await prisma.procurementQuote.create({ data: {
          tenantId, purchaseRequestId: request.id, supplierContactId: supplierId, status: "RECEIVED",
          receivedAt: new Date("2026-10-02"), validUntil: new Date("2026-10-15"), subtotal: 900, totalAmount: 900, totalAmountArs: 900,
          lines: { create: { purchaseRequestLineId: request.lines[0]!.id, unitPrice: 9, lineSubtotal: 900, lineTotal: 900 } },
        } });

        const order = await getPurchaseOrderById(po.id, buyer);
        assert.deepEqual(order.issueDate, new Date("2026-11-01"));
        assert.equal(order.selectedProcurementQuoteId, null);
        const deliveries = await listReceiptsByPurchaseOrder(order.id, warehouse);
        assert.deepEqual(deliveries.map(row => [row.id, row.receiptDate, row.status]), [[receipt.id, new Date("2026-11-02"), "CONFIRMED"]]);
        const bill = await getSupplierInvoiceById(invoice.id, finance, projectId);
        assert.equal(bill.purchaseOrderId, order.id);
        assert.equal(bill.supplierContactId, supplierId);
        assert.equal(bill.status, "ISSUED");
        assert.deepEqual(bill.issueDate, new Date("2026-11-03"));
        assert.deepEqual(bill.dueDate, new Date("2026-12-03"));
        const obligation = await getPayableBySupplierInvoiceId(bill.id, finance, projectId);
        assert.ok(obligation);
        assert.equal(obligation.id, payableId);
        assert.deepEqual([obligation.status, obligation.paidAmount, obligation.creditedAmount, obligation.balanceDue], ["PAID", "600.00", "0.00", "0.00"]);
        const payments = await listPaymentsByPayable(obligation.id, treasurer, projectId);
        assert.deepEqual(payments.map(row => [row.id, row.paymentDate, row.reference, row.status, row.amount]),
          [[payment.id, new Date(paymentDate), "TRF-PILOTO-600", "CONFIRMED", "600.00"]]);
        const [statementLine] = (await getBankReconciliationById(reconciliation.id, treasurer)).lines;
        assert.ok(statementLine?.match);
        assert.deepEqual([statementLine.reference, statementLine.lineDate, statementLine.match.movement.movementDate,
          statementLine.match.movement.settlementReference], ["EXT-BANCO-875", new Date(paymentDate), new Date(paymentDate), payments[0]!.reference]);

        await assert.rejects(createPayment({
          payableId, reviewedBalance: due.balanceDue, accountId: account.id, amount: "600", paymentDate, paymentMethod: "BANK_TRANSFER",
          reference: "TRF-PILOTO-600", idempotencyKey: randomUUID(),
        }, treasurer, projectId), { code: "CONFLICT", message: "La cuenta por pagar ya está totalmente pagada" });
        await checkHandoff("40.0000");
        const stock = await prisma.stockMovement.findMany({ where: { tenantId, purchaseReceiptId: receipt.id } });
        assert.deepEqual(stock.map(row => row.movementDate), [new Date("2026-11-02")]);
        assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, purchaseOrderId: order.id } }), 1);
        const offers = await listProcurementQuotesForRequest(request.id, buyer);
        assert.deepEqual(offers.map(q => [q.id, q.status, q.validUntil, q.totalAmount]), [[oldQuote.id, "RECEIVED", "2026-10-15", "900.00"]]);
        assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, purchaseRequestId: request.id } }), 0);
      });
    });
  });
});
