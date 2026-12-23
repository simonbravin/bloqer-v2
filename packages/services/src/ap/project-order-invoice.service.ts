import { Prisma, prisma } from "@bloqer/database";
import { createProjectOrderInvoiceSchema, updateInvoiceOrderSharesSchema, type CreateProjectOrderInvoiceInput, type UpdateInvoiceOrderSharesInput } from "@bloqer/validators";
import { ensureDraftJournalFromPayment, ensureDraftJournalFromSupplierInvoice } from "../accounting/accounting-auto-draft.service";
import { ensureAdvanceDraftsAfterCommit } from "../accounting/supplier-advance-journal.service";
import { lockInvoiceAttempt } from "../idempotency/manual-draft";
import { lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { assertTreasuryTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { ServiceError, type ServiceContext } from "../types";
import { canMutateApForScope, canRegisterApPayment } from "./ap-access";
import { auditAp } from "./ap-audit";
import { invoiceOriginalSha256 } from "./invoice-original";
import { parseApInput } from "./ap-input";
import { assertApDocumentAuthority } from "./ap-integrity";
import { notifySavedApPayment } from "./ap-notifications.service";
import { assertConsolidatedCoverage, assertInvoiceOrderSelectionRole, assertPerceptionTotal, lockBillingOrders } from "./invoice-order-allocations";
import { createSupplierInvoice, lockNewInvoiceCompany, resolveCompanyIdForAp } from "./supplier-invoice.service";
import { issueAndPayProjectOrderInvoice, replayProjectOrderPayment } from "./project-order-payment";

const transactionOptions = { maxWait: 10_000, timeout: 30_000 };

async function authorizeProjectInvoice(projectId: string, ctx: ServiceContext) {
  if (!canMutateApForScope(ctx.roles, projectId)) throw new ServiceError("FORBIDDEN", "Sin permiso para modificar facturas de esta obra.");
  return { tenantId: ctx.tenantId, projectId, companyId: await resolveCompanyIdForAp(projectId, ctx) };
}

const savedOrigins = {
  lines: { select: { purchaseOrderLineId: true, quantity: true, wbsNodeId: true, purchaseOrderLine: { select: { purchaseOrderId: true } } } },
  orderAllocations: { select: { tenantId: true, purchaseOrderId: true, perceptionAmount: true } },
} as const;

type SavedInvoice = Prisma.SupplierInvoiceGetPayload<{ include: typeof savedOrigins }>;
type DraftWithShares = Omit<SavedInvoice, "lines"> & {
  lines: Pick<SavedInvoice["lines"][number], "purchaseOrderLineId" | "quantity" | "wbsNodeId">[];
};
type ReviewedShares = UpdateInvoiceOrderSharesInput["allocations"];

function sameShares(invoice: Pick<SavedInvoice, "tenantId" | "orderAllocations">, shares: ReviewedShares) {
  const byOrder = new Map(shares.map(row => [row.purchaseOrderId, row.perceptionAmount]));
  return invoice.orderAllocations.length === shares.length && invoice.orderAllocations.every(row => {
    const amount = byOrder.get(row.purchaseOrderId);
    return row.tenantId === invoice.tenantId && amount !== undefined && row.perceptionAmount.eq(amount);
  });
}

function sameCreation(invoice: SavedInvoice, input: CreateProjectOrderInvoiceInput) {
  const requested = new Map(input.lines.map(row => [row.purchaseOrderLineId, row]));
  return invoice.documentKind === "INVOICE" && invoice.status !== "CANCELLED" &&
    invoice.currency === "ARS" && invoice.supplierContactId === input.supplierContactId &&
    invoice.issueDate.toISOString().slice(0, 10) === input.issueDate && invoice.dueDate.toISOString().slice(0, 10) === input.dueDate &&
    (!input.invoiceLetter || input.invoiceLetter === invoice.invoiceLetter) && (input.notes ?? null) === invoice.notes &&
    invoice.iibbPerceptionRate.eq(input.iibbPerceptionRate) && invoice.totalAmount.eq(input.reviewedTotal) &&
    sameShares(invoice, input.allocations) && requested.size === invoice.lines.length &&
    invoice.lines.every(line => {
      const selected = line.purchaseOrderLineId ? requested.get(line.purchaseOrderLineId) : undefined;
      return selected && selected.purchaseOrderId === line.purchaseOrderLine?.purchaseOrderId && line.quantity.eq(selected.quantity);
    });
}

/** Commit the reviewed receipt lines and their tax allocation in the same transaction. */
export async function createProjectOrderInvoice(projectId: string, input: CreateProjectOrderInvoiceInput, ctx: ServiceContext,
  originalDigest?: string | null) {
  const data = parseApInput(createProjectOrderInvoiceSchema, input);
  data.idempotencyKey = data.idempotencyKey.toLowerCase();
  if (data.payNow) data.payNow.idempotencyKey = data.payNow.idempotencyKey.toLowerCase();
  const sourceSha256 = invoiceOriginalSha256(originalDigest);
  const scope = await authorizeProjectInvoice(projectId, ctx);
  if (data.payNow) {
    if (!canRegisterApPayment(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permiso para registrar el pago.");
    await assertTreasuryTenantModule(ctx);
  }
  const result = await prisma.$transaction(async tx => {
    await lockNewInvoiceCompany(tx, projectId, scope.companyId, ctx);
    await lockInvoiceAttempt(tx, ctx.tenantId, data.idempotencyKey);
    assertInvoiceOrderSelectionRole(ctx);
    await assertApDocumentAuthority(tx, ctx, scope, { procurement: true, treasury: Boolean(data.payNow) });
    const previous = await tx.supplierInvoice.findFirst({
      where: { tenantId: ctx.tenantId, idempotencyKey: data.idempotencyKey }, include: savedOrigins,
    });
    if (previous) {
      if (previous.projectId !== projectId || previous.companyId !== scope.companyId || previous.createdBy !== ctx.actorUserId || !sameCreation(previous, data)) {
        throw new ServiceError("CONFLICT", "Este guardado ya corresponde a otro comprobante o revisión. Revisá el listado de facturas.");
      }
      const registration = await tx.auditLog.findFirst({ where: { ...scope, actorUserId: ctx.actorUserId,
        action: "supplier_invoice.created", entityType: "SupplierInvoice", entityId: previous.id }, select: { after: true } });
      const after = registration?.after;
      if (!after || typeof after !== "object" || Array.isArray(after) || (after.sourceSha256 ?? null) !== sourceSha256) {
        throw new ServiceError("CONFLICT", "El original cambió. Revisá la factura ya guardada antes de continuar.");
      }
      const paymentId = await replayProjectOrderPayment(tx, previous, data.payNow, ctx);
      return { id: previous.id, paymentId, created: false };
    }
    if (await tx.supplierInvoice.findFirst({ where: { tenantId: ctx.tenantId, id: data.idempotencyKey }, select: { id: true } })) {
      throw new ServiceError("CONFLICT", "Este intento corresponde a otro guardado. Revisá las facturas y sus pagos.");
    }
    const orderIds = data.allocations.map(row => row.purchaseOrderId);
    await lockBillingOrders(tx, ctx.tenantId, orderIds);
    const source = await tx.purchaseOrderLine.findMany({
      where: { id: { in: data.lines.map(row => row.purchaseOrderLineId) },
        purchaseOrder: { ...scope, id: { in: orderIds }, supplierContactId: data.supplierContactId, currency: "ARS" } },
      select: { id: true, purchaseOrderId: true, wbsNodeId: true, costAnalysisLineId: true, costType: true,
        description: true, unitPrice: true, taxRate: true, discountPct: true },
    });
    const byId = new Map(source.map(line => [line.id, line]));
    const lines = data.lines.map((selected, sortOrder) => {
      const line = byId.get(selected.purchaseOrderLineId);
      if (!line || line.purchaseOrderId !== selected.purchaseOrderId) throw new ServiceError("CONFLICT", "El renglón no pertenece a la orden, proveedor y obra elegidos.");
      return { sortOrder, description: line.description, wbsNodeId: line.wbsNodeId, costAnalysisLineId: line.costAnalysisLineId,
        costType: line.costType, purchaseOrderLineId: line.id, quantity: selected.quantity,
        unitPrice: line.unitPrice.toFixed(4), taxRate: line.taxRate.toFixed(4), discountPct: line.discountPct.toFixed(4) };
    });
    const invoice = await createSupplierInvoice({ projectId, supplierContactId: data.supplierContactId, currency: "ARS",
      issueDate: data.issueDate, dueDate: data.dueDate, invoiceLetter: data.invoiceLetter, notes: data.notes,
      iibbPerceptionRate: data.iibbPerceptionRate, pricesIncludeTax: false, lines }, ctx, { tx, orderAllocations: data.allocations, sourceSha256 });
    if (invoice.totalAmount !== data.reviewedTotal) throw new ServiceError("CONFLICT", "Cambió el total de los renglones. Volvé a cargar las órdenes y confirmá el reparto.");
    const saved = await tx.supplierInvoice.update({ where: { id: invoice.id }, data: { idempotencyKey: data.idempotencyKey },
      select: { id: true, updatedAt: true } });
    const paymentId = data.payNow ? await issueAndPayProjectOrderInvoice(tx, scope, saved, data.payNow, ctx) : null;
    // Even a fully prepaid invoice may have waited for the selected account.
    await assertApDocumentAuthority(tx, ctx, scope, { procurement: true, treasury: Boolean(data.payNow) });
    return { id: invoice.id, paymentId, created: true };
  }, transactionOptions);
  if (data.payNow) {
    if (result.created && result.paymentId) await notifySavedApPayment(result.paymentId, ctx).catch(() => {
      console.warn("[AP] No se pudo notificar el pago de la factura.");
    });
    await ensureDraftJournalFromSupplierInvoice(result.id, ctx);
    await ensureAdvanceDraftsAfterCommit(result.id, ctx);
    if (result.paymentId) await ensureDraftJournalFromPayment(result.paymentId, ctx);
  }
  return { id: result.id };
}

/** Change only the split reviewed by Finance. The received quantities and fiscal header stay fixed. */
export async function updateProjectInvoiceOrderShares(projectId: string, id: string, input: UpdateInvoiceOrderSharesInput, ctx: ServiceContext) {
  const data = parseApInput(updateInvoiceOrderSharesSchema, input);
  const scope = await authorizeProjectInvoice(projectId, ctx);
  return prisma.$transaction(async tx => {
    await lockProjectForOperationalMutation(tx, projectId, ctx);
    const invoice = await tx.supplierInvoice.findFirst({ where: { ...scope, id }, include: savedOrigins });
    if (!invoice) throw new ServiceError("NOT_FOUND", "No se encontró la factura en esta obra.");
    await saveLockedInvoiceOrderShares(tx, invoice, data.allocations, data.expectedVersion, ctx);
    return { id };
  }, transactionOptions);
}

/** Both entry points have already authorized the actor and locked the invoice's project. */
export async function saveLockedInvoiceOrderShares(
  tx: Prisma.TransactionClient, invoice: DraftWithShares, allocations: ReviewedShares,
  expectedVersion: string | null, ctx: ServiceContext,
) {
  if (invoice.documentKind !== "INVOICE" || invoice.status !== "DRAFT") {
    throw new ServiceError("CONFLICT", "El reparto se modifica en borrador.");
  }
  const savedIds = new Set(invoice.orderAllocations.map(row => row.purchaseOrderId));
  if (savedIds.size !== allocations.length || allocations.some(row => !savedIds.has(row.purchaseOrderId))) {
    throw new ServiceError("CONFLICT", "El reparto debe corresponder a las órdenes guardadas.");
  }
  await assertConsolidatedCoverage(tx, invoice, allocations, invoice.lines, invoice.id);
  await assertApDocumentAuthority(tx, ctx, invoice);
  assertPerceptionTotal(allocations, invoice.iibbPerceptionAmount);
  if (sameShares(invoice, allocations)) return;
  if (invoice.updatedAt.toISOString() !== expectedVersion) {
    throw new ServiceError("CONFLICT", "El reparto cambió. Volvé a abrir la factura antes de guardar.");
  }
  for (const { purchaseOrderId, perceptionAmount } of allocations) {
    await tx.supplierInvoiceOrderAllocation.update({
      where: { tenantId_invoiceId_purchaseOrderId: { tenantId: ctx.tenantId, invoiceId: invoice.id, purchaseOrderId } },
      data: { perceptionAmount },
    });
  }
  await tx.supplierInvoice.update({ where: { id: invoice.id }, data: { updatedBy: ctx.actorUserId } });
  await auditAp(ctx, "supplier_invoice.updated", "SupplierInvoice", invoice.id, invoice, {
    before: { allocations: invoice.orderAllocations.map(row => ({
      purchaseOrderId: row.purchaseOrderId, perceptionAmount: row.perceptionAmount.toFixed(2),
    })) },
    after: { allocations }, tx,
  });
  await assertApDocumentAuthority(tx, ctx, invoice, { procurement: true });
}
