import { Prisma, prisma } from "@bloqer/database";
import { prepareSupplierInvoiceReplacementSchema, type PrepareSupplierInvoiceReplacementInput } from "@bloqer/validators";
import { cancelDraftJournalOnOperationalCancel } from "../accounting/accounting-cancel-sync.service";
import { isCrossCompany } from "../company-scope";
import { assertProjectAllowsOperationalMutation, lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { assertPeriodOpenUnderCompanyLock } from "../treasury/treasury-write-locks";
import { ServiceError, type ServiceContext } from "../types";
import { auditAp } from "./ap-audit";
import { parseApInput } from "./ap-input";
import { assertApDocumentAuthority, assertApInvoiceLineParents, assertApPayableMatchesInvoice, assertApReadRoot, apInvoiceLineParents, apInvoiceParents } from "./ap-integrity";
import { assertOrderAllocationModules } from "./invoice-order-allocations";
import { canRegularizeSupplierInvoice, invoiceReplacementLink, replacementLinkSelect } from "./supplier-invoice-replacement-guards";
import { cancelSupplierInvoice, createSupplierInvoice, getSupplierInvoiceById } from "./supplier-invoice.service";

export { canRegularizeSupplierInvoice } from "./supplier-invoice-replacement-guards";

const correctionInclude = {
  ...apInvoiceParents, payable: true, replacementSupplierInvoice: { select: replacementLinkSelect },
  lines: { orderBy: { sortOrder: "asc" }, include: apInvoiceLineParents },
} as const;
type CorrectionInvoice = Prisma.SupplierInvoiceGetPayload<{ include: typeof correctionInclude }>;
const conflict = (message: string) => new ServiceError("CONFLICT", message);
const originOrders = (invoice: CorrectionInvoice) =>
  invoice.purchaseOrderId ? [invoice.purchaseOrderId] : invoice.orderAllocations.map(row => row.purchaseOrderId);

async function validateDraft(tx: Prisma.TransactionClient, original: CorrectionInvoice, draft: CorrectionInvoice, ctx: ServiceContext) {
  assertApReadRoot(draft, ctx);
  assertApInvoiceLineParents(draft, draft.lines);
  invoiceReplacementLink(original, draft);
  if (draft.status !== "DRAFT" || draft.payable || draft.replacesSupplierInvoiceId || draft.subcontractCertificationId) {
    throw conflict("El comprobante de reemplazo debe ser un borrador sin deuda y disponible para vincular.");
  }
  const current = new Set(originOrders(draft));
  const former = originOrders(original);
  const removed = former.filter(id => !current.has(id));
  if (former.length > 0 && current.size === 0) throw conflict("El reemplazo debe identificar la compra que respalda sus renglones.");
  if (removed.length) {
    const reversed = await tx.purchaseOrder.count({ where: { tenantId: original.tenantId, companyId: original.companyId,
      projectId: original.projectId!, supplierContactId: original.supplierContactId, id: { in: removed }, status: "CANCELLED" } });
    if (reversed !== removed.length) throw conflict("La OC original sigue vigente. Conservá su vínculo o completá la reversión documentada de Compras.");
  }
}

export async function previewSupplierInvoiceReplacementDraft(originalId: string, projectId: string, number: number, ctx: ServiceContext) {
  if (!canRegularizeSupplierInvoice(ctx.roles)) throw new ServiceError("FORBIDDEN", "Necesitás permisos de Compras o Finanzas sobre la obra.");
  if (!Number.isInteger(number) || number < 1 || number > 2147483647) throw new ServiceError("VALIDATION", "Revisá el código FP del borrador.");
  const original = await getSupplierInvoiceById(originalId, ctx, projectId);
  await assertOrderAllocationModules(prisma, ctx.tenantId);
  const draft = await prisma.supplierInvoice.findFirst({ where: { tenantId: ctx.tenantId, companyId: original.companyId, projectId,
    documentKind: "INVOICE", status: "DRAFT", supplierContactId: original.supplierContactId, currency: original.currency, number,
    replacesSupplierInvoiceId: null, subcontractCertificationId: null }, select: { id: true } });
  if (!draft) throw new ServiceError("NOT_FOUND", "No se encontró un borrador disponible para esta obra, proveedor y moneda.");
  const candidate = await getSupplierInvoiceById(draft.id, ctx, projectId);
  return { id: candidate.id, code: candidate.code, number, issueDate: candidate.issueDate.toISOString().slice(0, 10),
    total: candidate.totalAmount, currency: candidate.currency, version: candidate.updatedAt.toISOString() };
}

/** D-158: cancellation, draft and provenance commit together. A replay returns the same successor even after issue. */
export async function prepareSupplierInvoiceReplacement(
  originalId: string, projectId: string, input: PrepareSupplierInvoiceReplacementInput, ctx: ServiceContext,
) {
  if (!canRegularizeSupplierInvoice(ctx.roles)) throw new ServiceError("FORBIDDEN", "Necesitás permisos de Compras o Finanzas sobre la obra.");
  const data = parseApInput(prepareSupplierInvoiceReplacementSchema, input);
  await assertProjectAllowsOperationalMutation(projectId, ctx);
  return prisma.$transaction(async tx => {
    const project = await lockProjectForOperationalMutation(tx, projectId, ctx);
    if (isCrossCompany(project.companyId, ctx)) throw new ServiceError("FORBIDDEN", "La obra pertenece a otra empresa.");
    await assertOrderAllocationModules(tx, ctx.tenantId);
    const original = await tx.supplierInvoice.findFirst({
      where: { id: originalId, projectId, tenantId: ctx.tenantId, ...(ctx.companyId ? { companyId: ctx.companyId } : {}), documentKind: "INVOICE" },
      include: correctionInclude,
    });
    if (!original) throw new ServiceError("NOT_FOUND", "No se encontró la factura original en esta obra.");
    await assertApDocumentAuthority(tx, ctx, original, { procurement: true });
    assertApReadRoot(original, ctx);
    assertApInvoiceLineParents(original, original.lines);
    const previous = original.replacementSupplierInvoice;
    if (previous) {
      invoiceReplacementLink(original, previous);
      if (previous.replacementReason !== data.reason || previous.replacementEvidence !== data.evidence ||
          (data.existingDraftNumber !== undefined && previous.number !== data.existingDraftNumber)) {
        throw conflict("La factura ya tiene un reemplazo. Abrilo desde su ficha para consultar el motivo y el respaldo.");
      }
      return { id: previous.id, number: previous.number };
    }
    if (original.updatedAt.toISOString() !== data.expectedVersion) throw conflict("La factura cambió. Volvé a abrirla antes de preparar el reemplazo.");
    if (original.subcontractCertificationId || (original.status !== "ISSUED" && original.status !== "CANCELLED") ||
        (!original.payable && !(original.status === "CANCELLED" && original.replacesSupplierInvoiceId))) {
      throw conflict("Para regularizar se necesita una factura emitida de compra o un reemplazo anulado.");
    }
    if (original.payable) {
      assertApPayableMatchesInvoice(original.payable, original, original.status === "ISSUED");
      if (original.status === "CANCELLED" && (original.payable.status !== "CANCELLED" || !original.payable.paidAmount.isZero() ||
          !original.payable.creditedAmount.isZero() || !original.payable.advanceAppliedAmount.isZero())) {
        throw conflict("La cuenta por pagar original conserva efectos financieros. Revisá los documentos posteriores.");
      }
    }
    await assertPeriodOpenUnderCompanyLock(tx, { tenantId: ctx.tenantId, companyId: original.companyId, date: original.issueDate });
    let draft: { id: string; number: number } | undefined;
    if (data.existingDraftNumber !== undefined) {
      const candidate = await tx.supplierInvoice.findFirst({ where: { tenantId: ctx.tenantId, companyId: original.companyId,
        projectId, supplierContactId: original.supplierContactId, currency: original.currency, documentKind: "INVOICE",
        number: data.existingDraftNumber }, include: correctionInclude });
      if (!candidate) throw new ServiceError("NOT_FOUND", "No se encontró ese borrador para la misma obra, proveedor y moneda.");
      await validateDraft(tx, original, candidate, ctx);
      if (candidate.updatedAt.toISOString() !== data.expectedDraftVersion) throw conflict("El borrador cambió. Volvé a revisar su fecha e importe.");
      await assertPeriodOpenUnderCompanyLock(tx, { tenantId: ctx.tenantId, companyId: original.companyId, date: candidate.issueDate });
      draft = candidate;
    }
    if (original.status === "ISSUED") {
      await cancelSupplierInvoice(original.id, ctx, projectId, data.reason, { tx });
    } else {
      const [payment, note] = await Promise.all([
        tx.payment.findFirst({ where: { tenantId: ctx.tenantId, supplierInvoiceId: originalId, status: "CONFIRMED" }, select: { id: true } }),
        tx.supplierInvoice.findFirst({ where: { tenantId: ctx.tenantId, referencedSupplierInvoiceId: originalId, status: "ISSUED" }, select: { id: true } }),
      ]);
      if (payment || note) throw conflict("La factura anulada conserva un pago o una nota vigente. Revisá el original y los documentos posteriores.");
      await cancelDraftJournalOnOperationalCancel(ctx, { companyId: original.companyId, projectId, sourceType: "SUPPLIER_INVOICE",
        sourceId: originalId, sourceLabel: "la factura de proveedor" }, tx);
    }
    if (!draft) {
      if (!original.lines.length) throw conflict("Prepará un borrador con los renglones del comprobante y elegí su número FP.");
      const allocations = original.orderAllocations.map(row => ({ purchaseOrderId: row.purchaseOrderId, perceptionAmount: row.perceptionAmount }));
      draft = await createSupplierInvoice({
        projectId, purchaseOrderId: original.purchaseOrderId, supplierContactId: original.supplierContactId,
        currency: original.currency, fxRate: original.fxRate.toFixed(6), invoiceLetter: original.invoiceLetter,
        issueDate: original.issueDate.toISOString().slice(0, 10), dueDate: original.dueDate.toISOString().slice(0, 10),
        iibbPerceptionRate: original.iibbPerceptionRate.toFixed(4), notes: original.notes,
        lines: original.lines.map(line => ({ description: line.description, wbsNodeId: line.wbsNodeId, costAnalysisLineId: line.costAnalysisLineId,
          purchaseOrderLineId: line.purchaseOrderLineId, costType: line.costType, quantity: line.quantity.toFixed(4), unitPrice: line.unitPrice.toFixed(4),
          taxRate: line.taxRate.toFixed(4), discountPct: line.discountPct.toFixed(4), sortOrder: line.sortOrder })),
      }, { ...ctx, companyId: original.companyId }, { tx, ...(allocations.length ? { orderAllocations: allocations } : {}) });
    }
    const linked = await tx.supplierInvoice.updateMany({
      where: { id: draft.id, tenantId: ctx.tenantId, projectId, companyId: original.companyId, status: "DRAFT", replacesSupplierInvoiceId: null },
      data: { replacesSupplierInvoiceId: original.id, replacementReason: data.reason, replacementEvidence: data.evidence, updatedBy: ctx.actorUserId },
    });
    if (linked.count !== 1) throw conflict("El borrador cambió al vincular el reemplazo.");
    await auditAp(ctx, "supplier_invoice.replacement_prepared", "SupplierInvoice", draft.id, { projectId, companyId: original.companyId }, {
      before: { originalId, number: original.number, total: original.totalAmount.toFixed(2), currency: original.currency, status: original.status },
      after: { replacementId: draft.id, number: draft.number, reason: data.reason, evidence: data.evidence }, tx,
    });
    // Linking an existing draft may wait even after the original was cancelled.
    await assertApDocumentAuthority(tx, ctx, original, { procurement: true });
    return { id: draft.id, number: draft.number };
  }, { maxWait: 10000, timeout: 30000 });
}
