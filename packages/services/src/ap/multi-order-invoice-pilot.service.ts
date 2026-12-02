import { Prisma, prisma } from "@bloqer/database";
import { isPilotDatabase, multiOrderPilotFixture } from "@bloqer/database/multi-order-pilot-fixture";
import type { ConsolidatedCreditLineInput } from "@bloqer/validators";
import { assertApTenantModule, assertProcurementTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { requireProjectAccess } from "../security/access";
import { lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { ServiceError, type ServiceContext } from "../types";
import { computeObligationBalanceDue } from "../finance/obligation-balance";
import { canMutateApForScope, canRegisterApPayment, canViewApProjectArea } from "./ap-access";
import { assertApPayableMatchesInvoice } from "./ap-integrity";
import { auditAp } from "./ap-audit";
import { issueSupplierCreditNote, saveConsolidatedSupplierCredit } from "./credit-debit-note.service";
import { createPayment } from "./payment.service";
import { createSupplierInvoice, getSupplierInvoiceById, issueSupplierInvoice } from "./supplier-invoice.service";
import { getPurchaseOrderBillingSummary } from "./supplier-invoice-from-po.service";
import { assertConsolidatedCoverage, assertPerceptionTotal } from "./invoice-order-allocations";
import { previewMultiOrderInvoiceDemo, type MultiOrderInvoiceDemoInput } from "./multi-order-invoice-demo";

async function pilotOrigins(key: string, ctx: ServiceContext) {
  if (!isPilotDatabase(process.env) || process.env.VERCEL || process.env.VERCEL_ENV ||
      !["test", "development"].includes(process.env.APP_ENV ?? "")) {
    throw new ServiceError("NOT_FOUND", "Este piloto requiere la base local de prueba.");
  }
  const fixture = multiOrderPilotFixture(key);
  await Promise.all([assertApTenantModule(ctx), assertProcurementTenantModule(ctx)]);
  if (!canViewApProjectArea(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permiso para consultar la factura del piloto.");
  const orders = await prisma.purchaseOrder.findMany({ where: { id: { in: fixture.orderIds }, tenantId: ctx.tenantId,
    tenant: { slug: "demo" }, ...(ctx.companyId ? { companyId: ctx.companyId } : {}) },
    include: { lines: { orderBy: { sortOrder: "asc" } } }, orderBy: { id: "asc" } });
  const first = orders[0];
  if (!first || orders.length !== 2 || orders.some((order, i) => order.id !== fixture.orderIds[i] ||
    order.projectId !== first.projectId || order.companyId !== first.companyId || order.supplierContactId !== first.supplierContactId ||
    order.currency !== "ARS" || order.lines.length !== 1 || order.lines[0]?.id !== fixture.lineIds[i])) {
    throw new ServiceError("NOT_FOUND", "No se encontraron las dos órdenes de prueba en la empresa activa.");
  }
  await requireProjectAccess(first.projectId, ctx);
  return { fixture, orders, projectId: first.projectId, companyId: first.companyId, supplierContactId: first.supplierContactId };
}

type Origins = Awaited<ReturnType<typeof pilotOrigins>>;
async function findPilotInvoice(origins: Origins, ctx: ServiceContext, db: Prisma.TransactionClient = prisma) {
  const invoices = await db.supplierInvoice.findMany({ where: { tenantId: ctx.tenantId, companyId: origins.companyId,
    projectId: origins.projectId, supplierContactId: origins.supplierContactId, documentKind: "INVOICE",
    orderAllocations: { some: { tenantId: ctx.tenantId, purchaseOrderId: { in: origins.fixture.orderIds } } } },
    include: { orderAllocations: { orderBy: { purchaseOrderId: "asc" } }, lines: true,
      payable: { include: { payments: { where: { status: "CONFIRMED" } } } } } });
  const invoice = invoices[0];
  if (invoices.length > 1 || (invoice && (invoice.purchaseOrderId || invoice.currency !== "ARS" || invoice.orderAllocations.length !== 2 ||
      invoice.orderAllocations.some((row, i) => row.purchaseOrderId !== origins.fixture.orderIds[i])))) {
    throw new ServiceError("CONFLICT", "Los orígenes del comprobante guardado no coinciden con el piloto.");
  }
  return invoice ?? null;
}

export async function getMultiOrderPilot(key: string, ctx: ServiceContext) {
  const origins = await pilotOrigins(key, ctx);
  const invoice = await findPilotInvoice(origins, ctx);
  if (invoice) await getSupplierInvoiceById(invoice.id, ctx, origins.projectId);
  const payable = invoice?.payable;
  if (payable && invoice) assertApPayableMatchesInvoice(payable, invoice, false);
  const payments = payable?.payments ?? [];
  if (payments.some(p => p.tenantId !== ctx.tenantId || p.projectId !== origins.projectId || p.companyId !== origins.companyId ||
      p.supplierInvoiceId !== invoice?.id || p.supplierContactId !== origins.supplierContactId || p.currency !== invoice?.currency)) {
    throw new ServiceError("CONFLICT", "El pago no corresponde a la factura de prueba.");
  }
  const outflows = payments.length ? await prisma.accountMovement.findMany({ where: { tenantId: ctx.tenantId,
    companyId: origins.companyId, projectId: origins.projectId, accountId: origins.fixture.accountId, status: "CONFIRMED",
    type: "OUTFLOW", sourceType: "PAYMENT", sourceId: { in: payments.map(p => p.id) } }, select: { id: true, amount: true } }) : [];
  const note = invoice ? await prisma.supplierInvoice.findFirst({
    where: { tenantId: ctx.tenantId, companyId: origins.companyId, projectId: origins.projectId,
      supplierContactId: origins.supplierContactId, documentKind: "CREDIT_NOTE", referencedSupplierInvoiceId: invoice.id,
      idempotencyKey: origins.fixture.creditKey },
    include: { lines: true, creditApplicationAsNote: true },
  }) : null;
  const noteLine = note?.lines[0];
  const source = invoice?.lines.find(line => line.purchaseOrderLineId === noteLine?.purchaseOrderLineId);
  const application = note?.creditApplicationAsNote;
  if (note && (!source || note.lines.length !== 1 || !note.purchaseOrderId || !origins.fixture.orderIds.includes(note.purchaseOrderId) ||
      note.currency !== invoice?.currency || !noteLine || origins.fixture.lineIds[origins.fixture.orderIds.indexOf(note.purchaseOrderId)] !== noteLine.purchaseOrderLineId ||
      (note.status === "ISSUED" && (!application || application.status !== "CONFIRMED" || !application.amount.eq(note.totalAmount))) ||
      (application && (application.tenantId !== ctx.tenantId || application.companyId !== origins.companyId || application.payableId !== payable?.id)))) {
    throw new ServiceError("CONFLICT", "La nota no coincide con la factura, la OC o la aplicación de crédito.");
  }
  const credit = note && noteLine && source ? { id: note.id, code: `NC-${String(note.number).padStart(5, "0")}`, status: note.status,
    version: note.updatedAt.toISOString(), sourceId: source.id, quantity: noteLine.quantity.toString(), perception: note.iibbPerceptionAmount.toFixed(2),
    subtotal: note.subtotal.toFixed(2), tax: note.taxAmount.toFixed(2), total: note.totalAmount.toFixed(2) } : null;
  const coverage = await Promise.all(origins.orders.map(async order => {
    const summary = await getPurchaseOrderBillingSummary(order.id, ctx);
    const line = summary.lineMatches[0]!;
    return { orderId: order.id, orderCode: `OC-${String(order.number).padStart(3, "0")}`, ordered: line.orderQty, received: line.receivedQty,
      credited: note?.purchaseOrderId === order.id && application?.status === "CONFIRMED" ? application.amount.toFixed(2) : "0.00",
      billed: invoice?.status === "ISSUED" ? (invoice.lines.find(l => l.purchaseOrderLineId === line.poLineId)?.quantity.toString() ?? "0") : "0",
      goodsIssued: summary.invoicedAmount, reserved: summary.draftReservedAmount };
  }));
  return { projectId: origins.projectId, coverage, credit, canSave: canMutateApForScope(ctx.roles, origins.projectId), canPay: canRegisterApPayment(ctx.roles),
    invoice: invoice ? { id: invoice.id, code: `FP-${String(invoice.number).padStart(5, "0")}`, status: invoice.status,
      version: invoice.updatedAt.toISOString(), total: invoice.totalAmount.toFixed(2),
      shares: invoice.orderAllocations.map(a => a.perceptionAmount.toFixed(2)),
      sources: origins.orders.map((order, i) => {
        const item = invoice.lines.find(line => line.purchaseOrderLineId === order.lines[0]!.id);
        if (!item) throw new ServiceError("CONFLICT", "Falta un renglón de origen en la factura del piloto.");
        return { id: item.id, orderCode: coverage[i]!.orderCode, description: item.description, quantity: item.quantity.toString() };
      }),
      credited: payable?.creditedAmount.toFixed(2) ?? "0.00",
      payableId: payable?.id ?? null, paid: payable?.paidAmount.toFixed(2) ?? "0.00",
      balance: payable ? computeObligationBalanceDue(payable.originalAmount, payable.paidAmount, payable.creditedAmount).toFixed(2) : "0.00",
      paymentCount: payments.length, outflowCount: outflows.length, outflow: outflows.reduce((sum, m) => sum.plus(m.amount.abs()), new Prisma.Decimal(0)).toFixed(2),
    } : null };
}

export async function saveMultiOrderPilot(key: string, input: MultiOrderInvoiceDemoInput, version: string | null, ctx: ServiceContext) {
  const origins = await pilotOrigins(key, ctx);
  if (!canMutateApForScope(ctx.roles, origins.projectId)) throw new ServiceError("FORBIDDEN", "Sin permiso para guardar la factura.");
  const reviewed = previewMultiOrderInvoiceDemo(input);
  if (!reviewed.valid) throw new ServiceError("VALIDATION", reviewed.errors.join(" "));
  const allocations = reviewed.orders.map((o, i) => ({ purchaseOrderId: origins.fixture.orderIds[i]!, perceptionAmount: o.perception }));
  return prisma.$transaction(async tx => {
    await lockProjectForOperationalMutation(tx, origins.projectId, ctx);
    const existing = await findPilotInvoice(origins, ctx, tx);
    if (existing) {
      if (existing.status !== "DRAFT") throw new ServiceError("CONFLICT", "La factura ya fue emitida.");
      await assertConsolidatedCoverage(tx, existing, allocations, existing.lines, existing.id);
      assertPerceptionTotal(allocations, existing.iibbPerceptionAmount);
      if (existing.orderAllocations.every((a, i) => a.perceptionAmount.eq(allocations[i]!.perceptionAmount))) return existing.id;
      if (existing.updatedAt.toISOString() !== version) throw new ServiceError("CONFLICT", "El reparto cambió. Volvé a abrir la factura antes de guardar.");
      for (const row of allocations) {
        await tx.supplierInvoiceOrderAllocation.update({ where: { tenantId_invoiceId_purchaseOrderId: {
          tenantId: ctx.tenantId, invoiceId: existing.id, purchaseOrderId: row.purchaseOrderId } }, data: { perceptionAmount: row.perceptionAmount } });
      }
      await tx.supplierInvoice.update({ where: { id: existing.id }, data: { updatedBy: ctx.actorUserId } });
      await auditAp(ctx, "supplier_invoice.updated", "SupplierInvoice", existing.id, { projectId: origins.projectId, companyId: origins.companyId },
        { before: { allocations: existing.orderAllocations.map(row => ({ purchaseOrderId: row.purchaseOrderId, perceptionAmount: row.perceptionAmount.toFixed(2) })) },
          after: { allocations }, tx });
      return existing.id;
    }
    const lines = origins.orders.map((order, i) => {
      const line = order.lines[0]!;
      return { description: line.description, quantity: reviewed.orders[i]!.invoicedQuantity, unitPrice: line.unitPrice.toString(),
        taxRate: line.taxRate.toString(), discountPct: line.discountPct.toString(), sortOrder: i, wbsNodeId: line.wbsNodeId, purchaseOrderLineId: line.id };
    });
    const created = await createSupplierInvoice({ projectId: origins.projectId, supplierContactId: origins.supplierContactId,
      issueDate: "2026-12-02", dueDate: "2027-01-02", currency: "ARS", invoiceLetter: "A", iibbPerceptionRate: "3", lines }, ctx, { tx, orderAllocations: allocations });
    if (created.totalAmount !== reviewed.invoice.total) throw new ServiceError("CONFLICT", "El total de las órdenes cambió. Revisá las entregas de prueba.");
    return created.id;
  }, { maxWait: 10000, timeout: 30000 });
}

export async function postMultiOrderPilot(key: string, id: string, version: string, operation: "issue" | "pay", ctx: ServiceContext) {
  const origins = await pilotOrigins(key, ctx);
  const invoice = await findPilotInvoice(origins, ctx);
  if (!invoice || invoice.id !== id) throw new ServiceError("NOT_FOUND", "No se encontró esta factura en el piloto.");
  if (operation === "issue") {
    if (!canMutateApForScope(ctx.roles, origins.projectId)) throw new ServiceError("FORBIDDEN", "Sin permiso para emitir la factura.");
    if (invoice.status === "ISSUED") return;
    try { await issueSupplierInvoice(id, ctx, origins.projectId, version); }
    catch (error) {
      if (!(error instanceof ServiceError) || error.code !== "CONFLICT" || (await findPilotInvoice(origins, ctx))?.status !== "ISSUED") throw error;
    }
  } else if (operation === "pay" && invoice.status === "ISSUED" && invoice.payable) {
    await createPayment({ payableId: invoice.payable.id, accountId: origins.fixture.accountId, paymentDate: "2026-12-02",
      amount: "150.00", paymentMethod: "BANK_TRANSFER", reference: null, idempotencyKey: origins.fixture.paymentKey }, ctx, origins.projectId);
  } else throw new ServiceError("CONFLICT", "Emití la factura antes de registrar el pago.");
}

export async function recordMultiOrderPilotCredit(key: string, parentId: string, command:
  | { action: "save"; input: Omit<ConsolidatedCreditLineInput, "idempotencyKey"> }
  | { action: "issue"; noteId: string; version: string }, ctx: ServiceContext) {
  const origins = await pilotOrigins(key, ctx);
  const invoice = await findPilotInvoice(origins, ctx);
  if (!invoice || invoice.id !== parentId || invoice.status !== "ISSUED") {
    throw new ServiceError("NOT_FOUND", "No se encontró la factura emitida del piloto.");
  }
  if (!canMutateApForScope(ctx.roles, origins.projectId)) throw new ServiceError("FORBIDDEN", "Sin permisos para registrar notas de crédito.");
  if (command.action === "save") {
    await saveConsolidatedSupplierCredit(invoice.id, origins.projectId, { ...command.input, idempotencyKey: origins.fixture.creditKey }, ctx);
    return;
  }
  const where = { id: command.noteId, tenantId: ctx.tenantId, companyId: origins.companyId, projectId: origins.projectId,
    supplierContactId: origins.supplierContactId, documentKind: "CREDIT_NOTE" as const, referencedSupplierInvoiceId: parentId, idempotencyKey: origins.fixture.creditKey };
  const note = await prisma.supplierInvoice.findFirst({ where, select: { status: true } });
  if (!note) throw new ServiceError("NOT_FOUND", "La nota no pertenece a la factura del piloto.");
  if (note.status === "ISSUED") return;
  try { await issueSupplierCreditNote(command.noteId, ctx, origins.projectId, command.version); }
  catch (error) {
    if (!(error instanceof ServiceError) || error.code !== "CONFLICT" || !await prisma.supplierInvoice.findFirst({ where: { ...where, status: "ISSUED" }, select: { id: true } })) throw error;
  }
}
