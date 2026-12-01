import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { prisma } from "@bloqer/database";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { clearProjectAccessModeCache } from "../security/access";
import type { ServiceContext } from "../types";
import { getPurchaseOrderById, cancelPurchaseOrder } from "./purchase-order.service";
import { createPurchaseReceipt, cancelPurchaseReceipt } from "./purchase-receipt.service";
import { previewPurchaseOrderClosure, previewPurchaseOrderReopening, closePurchaseOrderBalance, reopenPurchaseOrderBalance, getPurchaseOrderClosureHistory } from "./purchase-order-closure.service";
import { createSupplierInvoiceDraftFromPurchaseOrder } from "../ap/supplier-invoice-from-po.service";
import { updateSupplierInvoice } from "../ap/supplier-invoice.service";
import { buildPurchaseOrderDocument } from "./purchase-order-document.service";
import { loadPurchaseOrderClosureProjection } from "./purchase-order-closure-read";
import { getProjectSupplierReport } from "../reports/project-supplier-report.service";

describe("D-155 closure on disposable SQL", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  const tenantId = randomUUID(), companyId = randomUUID(), projectId = randomUUID(), supplierId = randomUUID();
  const owner: ServiceContext = { tenantId, companyId, actorUserId: randomUUID(), roles: ["OWNER"] };
  const admin: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["ADMIN"] };
  const readers: ServiceContext[] = ["PROCUREMENT", "PROJECT_MANAGER", "VIEWER"].map(role => ({
    ...owner, actorUserId: randomUUID(), roles: [role as ServiceContext["roles"][number]],
  }));
  const actors = [owner, admin, ...readers];
  let verified = false, number = 1;
  const scope = { tenantId, companyId, projectId, supplierContactId: supplierId };
  before(async () => {
    await assertAuditDatabaseIdentity(prisma); verified = true; clearProjectAccessModeCache();
    await prisma.tenant.create({ data: { id: tenantId, name: "Synthetic closure", slug: `audit-closure-${tenantId}` } });
    await prisma.company.create({ data: { id: companyId, tenantId, name: "Synthetic closure company", country: "AR" } });
    await prisma.user.createMany({ data: actors.map(actor => ({ id: actor.actorUserId, name: "Synthetic closure actor", email: `${actor.actorUserId}@example.invalid` })) });
    await prisma.userMembership.createMany({ data: actors.map(actor => ({ userId: actor.actorUserId, tenantId, companyId, roles: actor.roles, status: "ACTIVE" })) });
    await prisma.contact.create({ data: { id: supplierId, tenantId, legalName: "Synthetic supplier", country: "AR" } });
    await prisma.contactRole.create({ data: { tenantId, contactId: supplierId, role: "SUPPLIER" } });
    await prisma.project.create({ data: { id: projectId, tenantId, companyId, name: "Synthetic closure project", code: "CLOSURE", country: "AR", clientContactId: supplierId, status: "ACTIVE" } });
    await prisma.companyProcurementSettings.create({ data: { companyId, apPaymentNotificationChannel: "IN_APP", allowSelfApproval: true } });
  });
  after(async () => {
    try {
      if (!verified) return;
      await prisma.$transaction(async tx => {
        await tx.notification.deleteMany({ where: { tenantId } }); await tx.auditLog.deleteMany({ where: { tenantId } });
        await tx.purchaseOrderClosureLine.deleteMany({ where: { tenantId } }); await tx.purchaseOrderClosure.deleteMany({ where: { tenantId } });
        await tx.supplierInvoiceLine.deleteMany({ where: { invoice: { tenantId } } }); await tx.payable.deleteMany({ where: { tenantId } }); await tx.supplierInvoice.deleteMany({ where: { tenantId } });
        await tx.purchaseReceiptLine.deleteMany({ where: { purchaseReceipt: { tenantId } } }); await tx.purchaseReceipt.deleteMany({ where: { tenantId } });
        await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrder: { tenantId } } }); await tx.purchaseOrder.deleteMany({ where: { tenantId } });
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
    const invoice = await prisma.supplierInvoice.create({ data: { ...scope, number: number++, purchaseOrderId: po.id, issueDate: new Date("2026-11-03"), dueDate: new Date("2026-12-03"), status: "ISSUED", subtotal: "800", totalAmount: "800", amountArs: "800", lines: { create: { description: "Synthetic billed above retained", quantity: "80", unitPrice: "10", lineSubtotal: "800", lineTotal: "800", purchaseOrderLineId: po.lines[0]!.id } }, payable: { create: { ...scope, issueDate: new Date("2026-11-03"), dueDate: new Date("2026-12-03"), currency: "ARS", originalAmount: "800" } } }, include: { lines: true, payable: true } });
    const review = await previewPurchaseOrderClosure(po.id, owner); assert.ok(review.warnings.some(w => w.includes("superan"))); assert.equal(review.invoices[0]!.outstandingAmount, "800.00");
    assert.equal((await getProjectSupplierReport(projectId, { currency: "ARS" }, owner)).totals.expectedExposure, "1000.00");
    const closed = await closePurchaseOrderBalance(await closeInput(po.id), owner);
    const report = await getProjectSupplierReport(projectId, { currency: "ARS" }, owner);
    assert.equal(report.totals.committedCost, "600.00"); assert.equal(report.totals.expectedExposure, "800.00"); assert.equal(report.totals.payableBalance, "800.00"); assert.equal(report.rows[0]!.openPoCount, 0);
    assert.equal(closed.operation.amounts.retained.subtotal, "600.00");
    const view = await getPurchaseOrderById(po.id, owner); assert.equal(view.status, "PARTIALLY_RECEIVED"); assert.equal(view.totalAmount, "1000.00"); assert.equal(view.lines[0]!.remainingQuantity, "0.0000"); assert.equal(view.lines[0]!.closedQuantity, "40.0000");
    assert.deepEqual(await prisma.supplierInvoice.findUnique({ where: { id: invoice.id }, include: { lines: true, payable: true } }), invoice);
    assert.deepEqual(await prisma.purchaseReceipt.findUnique({ where: { id: receipt!.id } }), receipt);
    assert.equal(await prisma.stockMovement.count({ where: { tenantId } }), 0); assert.equal(await prisma.payment.count({ where: { tenantId } }), 0);
    const doc = (await buildPurchaseOrderDocument(po.id, projectId, owner)).document;
    assert.ok(doc.balanceClosure); assert.equal(doc.totalAmount, "1.000,00"); assert.ok(!JSON.stringify(doc).includes("Synthetic remainder"));
    const projection = await loadPurchaseOrderClosureProjection(tenantId, [po.id]); assert.equal(projection.lines.get(po.lines[0]!.id)!.retainedQuantity.toFixed(4), "60.0000");
    await assert.rejects(cancelPurchaseReceipt(receipt!.id, owner), { code: "CONFLICT" });
    await assert.rejects(createPurchaseReceipt({ purchaseOrderId: po.id, receiptDate: "2026-11-30", idempotencyKey: randomUUID(), lines: [{ purchaseOrderLineId: po.lines[0]!.id, quantityReceived: "1" }] }, owner), { code: "CONFLICT" });
    await reopen(po.id);
    assert.equal((await getProjectSupplierReport(projectId, { currency: "ARS" }, owner)).totals.expectedExposure, "1000.00");
    await cancelPurchaseReceipt(receipt!.id, owner);
    assert.equal((await getPurchaseOrderById(po.id, owner)).lines[0]!.receivedQuantity, "0.0000");
  });
  it("blocks draft receipts until explicitly cancelled and rejects PO cancellation while closed", async () => {
    const { po, draftReceipt } = await fixture("0", true);
    assert.match((await previewPurchaseOrderClosure(po.id, owner)).blockedReason!, /borrador/);
    await assert.rejects(closePurchaseOrderBalance(await closeInput(po.id), owner), { code: "CONFLICT" });
    await cancelPurchaseReceipt(draftReceipt!.id, owner); await closePurchaseOrderBalance(await closeInput(po.id), owner);
    await assert.rejects(cancelPurchaseOrder(po.id, owner), { code: "CONFLICT" });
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
});
