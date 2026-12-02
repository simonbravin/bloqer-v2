import { Prisma, prisma } from "@bloqer/database";
import { isPilotDatabase, multiOrderPilotFixture } from "@bloqer/database/multi-order-pilot-fixture";
import type { ConsolidatedCreditLineInput } from "@bloqer/validators";
import { assertTenantModuleEnabledWithGate, getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { requireProjectAccess } from "../security/access";
import { lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { ServiceError, type ServiceContext } from "../types";
import { outstandingPayableBalance } from "../finance/obligation-balance";
import { canViewCompanyTreasury } from "../finance/finance-access";
import { canMutateApForScope, canRegisterApPayment, canViewApProjectArea } from "./ap-access";
import { assertApPayableMatchesInvoice } from "./ap-integrity";
import { auditAp } from "./ap-audit";
import { issueSupplierCreditNote, issueSupplierDebitNote, saveConsolidatedSupplierCredit, saveConsolidatedSupplierPriceDebit } from "./credit-debit-note.service";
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
  const modules = await getTenantModuleGate(ctx);
  assertTenantModuleEnabledWithGate(modules, "AP");
  assertTenantModuleEnabledWithGate(modules, "PROCUREMENT");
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
  return { fixture, orders, projectId: first.projectId, companyId: first.companyId, supplierContactId: first.supplierContactId,
    treasuryEnabled: modules.isEnabled("TREASURY") };
}

type Origins = Awaited<ReturnType<typeof pilotOrigins>>;
async function findPilotInvoices(origins: Origins, ctx: ServiceContext, db: Prisma.TransactionClient = prisma) {
  const invoices = await db.supplierInvoice.findMany({ where: { tenantId: ctx.tenantId, companyId: origins.companyId,
    projectId: origins.projectId, supplierContactId: origins.supplierContactId, documentKind: "INVOICE",
    orderAllocations: { some: { tenantId: ctx.tenantId, purchaseOrderId: { in: origins.fixture.orderIds } } } },
    orderBy: { number: "desc" },
    include: { orderAllocations: { orderBy: { purchaseOrderId: "asc" } }, lines: { orderBy: { sortOrder: "asc" } },
      payable: { include: { payments: true } } } });
  const active = invoices.filter(row => row.status !== "CANCELLED");
  if (active.length > 1 || invoices.some(row => row.purchaseOrderId || row.currency !== "ARS" ||
      row.orderAllocations.length !== 2 || row.lines.length !== 2 ||
      row.orderAllocations.some((a, i) => a.purchaseOrderId !== origins.fixture.orderIds[i]) ||
      row.lines.some((line, i) => line.purchaseOrderLineId !== origins.fixture.lineIds[i]))) {
    throw new ServiceError("CONFLICT", "Los orígenes del comprobante guardado no coinciden con el piloto.");
  }
  const cancelled = invoices.filter(row => row.status === "CANCELLED").map(row => ({
    id: row.id, code: `FP-${String(row.number).padStart(5, "0")}`,
  }));
  const current = active[0];
  // Replacements have their own payment and note intents. The first bill keeps its seeded keys.
  const invoice = current ? { ...current,
    paymentKey: cancelled.length ? current.id : origins.fixture.paymentKey,
    creditKey: cancelled.length ? current.lines[0]!.id : origins.fixture.creditKey,
    debitKey: cancelled.length ? current.lines[1]!.id : origins.fixture.debitKey,
  } : null;
  return { invoice, cancelled };
}

async function readPilotPriceDebit(origins: Origins, invoice: NonNullable<Awaited<ReturnType<typeof findPilotInvoices>>["invoice"]>, ctx: ServiceContext) {
  const note = await prisma.supplierInvoice.findFirst({
    where: { tenantId: ctx.tenantId, companyId: origins.companyId, projectId: origins.projectId,
      supplierContactId: origins.supplierContactId, documentKind: "DEBIT_NOTE", referencedSupplierInvoiceId: invoice.id,
      idempotencyKey: invoice.debitKey },
    include: { lines: true, payable: true },
  });
  if (!note) return null;
  const [line] = note.lines;
  const source = invoice.lines.find(item => item.purchaseOrderLineId === origins.fixture.lineIds[1]);
  if (!source || !line || note.lines.length !== 1 || note.purchaseOrderId !== origins.fixture.orderIds[1] ||
      line.purchaseOrderLineId !== source.purchaseOrderLineId || note.currency !== invoice.currency ||
      (note.status === "ISSUED" && (!note.payable || note.payable.status === "CANCELLED")) ||
      (note.status === "DRAFT" && note.payable)) {
    throw new ServiceError("CONFLICT", "La nota de débito no coincide con el origen o con el estado de su deuda.");
  }
  if (note.payable) assertApPayableMatchesInvoice(note.payable, note, note.status === "ISSUED");
  const debt = note.payable;
  return { id: note.id, code: `ND-${String(note.number).padStart(5, "0")}`, status: note.status,
    version: note.updatedAt.toISOString(), difference: line.unitPrice.toString(), subtotal: note.subtotal.toFixed(2),
    tax: note.taxAmount.toFixed(2), total: note.totalAmount.toFixed(2), payableId: debt?.id ?? null,
    balance: debt ? outstandingPayableBalance(debt).toFixed(2) : null };
}

export async function getMultiOrderPilot(key: string, ctx: ServiceContext) {
  const origins = await pilotOrigins(key, ctx);
  const { invoice, cancelled } = await findPilotInvoices(origins, ctx);
  if (invoice) await getSupplierInvoiceById(invoice.id, ctx, origins.projectId);
  const payable = invoice?.payable;
  if (payable && invoice) assertApPayableMatchesInvoice(payable, invoice, false);
  const payments = payable?.payments.filter(p => p.status === "CONFIRMED") ?? [];
  if (payments.some(p => p.tenantId !== ctx.tenantId || p.projectId !== origins.projectId || p.companyId !== origins.companyId ||
      p.supplierInvoiceId !== invoice?.id || p.supplierContactId !== origins.supplierContactId || p.currency !== invoice?.currency)) {
    throw new ServiceError("CONFLICT", "El pago no corresponde a la factura de prueba.");
  }
  const canViewTreasury = origins.treasuryEnabled && canViewCompanyTreasury(ctx.roles);
  const outflows = canViewTreasury && payments.length ? await prisma.accountMovement.findMany({
    where: {
      tenantId: ctx.tenantId, type: "OUTFLOW", sourceType: "PAYMENT", status: { in: ["CONFIRMED", "RECONCILED"] },
      OR: payments.map(payment => ({ sourceId: payment.id, accountId: payment.accountId, currency: payment.currency })),
      // Older movements can inherit the company or project from their payment.
      AND: [
        { OR: [{ companyId: origins.companyId }, { companyId: null }] },
        { OR: [{ projectId: origins.projectId }, { projectId: null }] },
      ],
      account: { tenantId: ctx.tenantId, OR: [{ companyId: origins.companyId }, { companyId: null }] },
    },
    select: { amount: true },
  }) : [];
  const [note, debit] = invoice ? await Promise.all([prisma.supplierInvoice.findFirst({
    where: { tenantId: ctx.tenantId, companyId: origins.companyId, projectId: origins.projectId,
      supplierContactId: origins.supplierContactId, documentKind: "CREDIT_NOTE", referencedSupplierInvoiceId: invoice.id,
      idempotencyKey: invoice.creditKey },
    include: { lines: true, creditApplicationAsNote: true },
  }), readPilotPriceDebit(origins, invoice, ctx)]) : [null, null];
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
      billed: line.issuedQty,
      goodsIssued: summary.invoicedAmount, reserved: summary.draftReservedAmount, available: summary.pendingToInvoice };
  }));
  return { projectId: origins.projectId, cancelled, coverage, credit, debit, canViewTreasury,
    canSave: canMutateApForScope(ctx.roles, origins.projectId), canPay: origins.treasuryEnabled && canRegisterApPayment(ctx.roles),
    invoice: invoice ? { id: invoice.id, code: `FP-${String(invoice.number).padStart(5, "0")}`, status: invoice.status,
      version: invoice.updatedAt.toISOString(), total: invoice.totalAmount.toFixed(2),
      shares: invoice.orderAllocations.map(a => a.perceptionAmount.toFixed(2)),
      sources: origins.orders.map((order, i) => {
        const item = invoice.lines.find(line => line.purchaseOrderLineId === order.lines[0]!.id);
        if (!item) throw new ServiceError("CONFLICT", "Falta un renglón de origen en la factura del piloto.");
        return { id: item.id, orderCode: coverage[i]!.orderCode, description: item.description, quantity: item.quantity.toString(), taxRate: item.taxRate.toString() };
      }),
      credited: payable?.creditedAmount.toFixed(2) ?? "0.00",
      payableId: payable?.id ?? null, paid: payable?.paidAmount.toFixed(2) ?? "0.00",
      balance: payable ? outstandingPayableBalance(payable).toFixed(2) : "0.00",
      paymentIds: payments.map(p => p.id), hasPilotPayment: payable?.payments.some(p => p.idempotencyKey === invoice.paymentKey) ?? false,
      paymentCount: payments.length, outflowCount: canViewTreasury ? outflows.length : null,
      outflow: canViewTreasury ? outflows.reduce((sum, m) => sum.plus(m.amount.abs()), new Prisma.Decimal(0)).toFixed(2) : null,
    } : null };
}

export async function saveMultiOrderPilot(key: string, input: MultiOrderInvoiceDemoInput, version: string | null, ctx: ServiceContext, afterCancellationId: string | null = null) {
  const origins = await pilotOrigins(key, ctx);
  if (!canMutateApForScope(ctx.roles, origins.projectId)) throw new ServiceError("FORBIDDEN", "Sin permiso para guardar la factura.");
  if (!input) throw new ServiceError("VALIDATION", "Confirmá el reparto de percepción de las dos OC antes de guardar la factura.");
  const reviewed = previewMultiOrderInvoiceDemo(input);
  if (!reviewed.valid) throw new ServiceError("VALIDATION", reviewed.errors.join(" "));
  const allocations = reviewed.orders.map((o, i) => ({ purchaseOrderId: origins.fixture.orderIds[i]!, perceptionAmount: o.perception }));
  const id = await prisma.$transaction(async tx => {
    await lockProjectForOperationalMutation(tx, origins.projectId, ctx);
    const { invoice: existing, cancelled } = await findPilotInvoices(origins, ctx, tx);
    if ((cancelled[0]?.id ?? null) !== afterCancellationId || (!existing && version !== null)) {
      throw new ServiceError("CONFLICT", "La factura cambió. Volvé a abrir el caso antes de guardar el borrador.");
    }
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
  return { id, projectId: origins.projectId };
}

export async function postMultiOrderPilot(key: string, id: string, version: string, operation: "issue" | "pay", ctx: ServiceContext) {
  const origins = await pilotOrigins(key, ctx);
  const { invoice } = await findPilotInvoices(origins, ctx);
  if (!invoice || invoice.id !== id) throw new ServiceError("NOT_FOUND", "No se encontró esta factura en el piloto.");
  if (operation === "issue") {
    if (!canMutateApForScope(ctx.roles, origins.projectId)) throw new ServiceError("FORBIDDEN", "Sin permiso para emitir la factura.");
    if (typeof version !== "string" || !version.trim()) throw new ServiceError("VALIDATION", "Abrí el borrador guardado antes de emitir la factura.");
    if (invoice.status === "ISSUED") return { projectId: origins.projectId };
    try { await issueSupplierInvoice(id, ctx, origins.projectId, version); }
    catch (error) {
      if (!(error instanceof ServiceError) || error.code !== "CONFLICT") throw error;
      const current = (await findPilotInvoices(origins, ctx)).invoice;
      if (current?.id !== id || current.status !== "ISSUED") throw error;
    }
  } else if (operation === "pay" && invoice.status === "ISSUED" && invoice.payable) {
    await createPayment({ payableId: invoice.payable.id, accountId: origins.fixture.accountId, paymentDate: "2026-12-02",
      amount: "150.00", paymentMethod: "BANK_TRANSFER", reference: null, idempotencyKey: invoice.paymentKey }, ctx, origins.projectId);
  } else throw new ServiceError("CONFLICT", "Emití la factura antes de registrar el pago.");
  return { projectId: origins.projectId };
}

type IssuePilotNote = { action: "issue"; noteId: string; version: string };
type SavePilotCredit = { action: "save"; input: Omit<ConsolidatedCreditLineInput, "idempotencyKey"> };
type SavePilotDebit = { action: "save"; unitPriceDifference: string; expectedVersion: string | null };

export function recordMultiOrderPilotCredit(key: string, parentId: string, command: SavePilotCredit | IssuePilotNote, ctx: ServiceContext) {
  return recordPilotCorrection(key, parentId, { ...command, kind: "CREDIT_NOTE" }, ctx);
}

export function recordMultiOrderPilotPriceDebit(key: string, parentId: string, command: SavePilotDebit | IssuePilotNote, ctx: ServiceContext) {
  return recordPilotCorrection(key, parentId, { ...command, kind: "DEBIT_NOTE" }, ctx);
}

async function recordPilotCorrection(key: string, parentId: string, command:
  | ({ kind: "CREDIT_NOTE" } & (SavePilotCredit | IssuePilotNote))
  | ({ kind: "DEBIT_NOTE" } & (SavePilotDebit | IssuePilotNote)), ctx: ServiceContext) {
  const origins = await pilotOrigins(key, ctx);
  const { invoice } = await findPilotInvoices(origins, ctx);
  if (!invoice || invoice.id !== parentId || invoice.status !== "ISSUED") {
    throw new ServiceError("NOT_FOUND", "No se encontró la factura emitida del piloto.");
  }
  if (!canMutateApForScope(ctx.roles, origins.projectId)) throw new ServiceError("FORBIDDEN", "Sin permisos para registrar notas de proveedor.");
  const noteKey = command.kind === "CREDIT_NOTE" ? invoice.creditKey : invoice.debitKey;
  if (command.action === "save") {
    if (command.kind === "CREDIT_NOTE") {
      await saveConsolidatedSupplierCredit(invoice.id, origins.projectId, { ...command.input, idempotencyKey: noteKey }, ctx);
    } else {
      const source = invoice.lines.find(line => line.purchaseOrderLineId === origins.fixture.lineIds[1]);
      if (!source) throw new ServiceError("CONFLICT", "Falta el renglón de la segunda OC en la factura de prueba.");
      await saveConsolidatedSupplierPriceDebit(invoice.id, origins.projectId, { sourceInvoiceLineId: source.id,
        unitPriceDifference: command.unitPriceDifference, expectedVersion: command.expectedVersion, idempotencyKey: noteKey }, ctx);
    }
    return { projectId: origins.projectId };
  }
  if (command.action !== "issue" || typeof command.noteId !== "string" || !command.noteId ||
      typeof command.version !== "string" || !command.version) {
    throw new ServiceError("VALIDATION", "Abrí el borrador guardado antes de emitir la nota.");
  }
  const where = { id: command.noteId, tenantId: ctx.tenantId, companyId: origins.companyId, projectId: origins.projectId,
    supplierContactId: origins.supplierContactId, documentKind: command.kind, referencedSupplierInvoiceId: parentId, idempotencyKey: noteKey };
  const note = await prisma.supplierInvoice.findFirst({ where, select: { status: true } });
  if (!note) throw new ServiceError("NOT_FOUND", "La nota no pertenece a la factura del piloto.");
  if (note.status === "ISSUED") return { projectId: origins.projectId };
  const issue = command.kind === "CREDIT_NOTE" ? issueSupplierCreditNote : issueSupplierDebitNote;
  try { await issue(command.noteId, ctx, origins.projectId, command.version); }
  catch (error) {
    if (!(error instanceof ServiceError) || error.code !== "CONFLICT" || !await prisma.supplierInvoice.findFirst({ where: { ...where, status: "ISSUED" }, select: { id: true } })) throw error;
  }
  return { projectId: origins.projectId };
}
