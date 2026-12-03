import type { DocumentIntakeItem, Prisma } from "@bloqer/database";
import { createSupplierInvoiceSchema, fxRateString, intakeHasOrderAllocations, reviewedOrderLineAmountsSchema,
  reviewedOrderRateSchema, type DocumentIntakeReview } from "@bloqer/validators";
import { ServiceError, type ServiceContext } from "../types";
import { apInvoiceLineParents, apInvoiceParents, assertApInvoiceLineParents, assertApReadRoot } from "./ap-integrity";
import { parseApInput } from "./ap-input";
import { createNoteDraft, createReviewedConsolidatedNote } from "./credit-debit-note.service";
import { createSupplierInvoice } from "./supplier-invoice.service";
import type { confirmedIntakeAllocations } from "./document-intake-order-links";

type Scope = Pick<DocumentIntakeItem, "id" | "companyId" | "tenantId" | "projectId">;
const headerSchema = createSupplierInvoiceSchema.omit({ lines: true });
const zero = /^0(?:\.0+)?$/;

export async function intakeParentDetails(tx: Prisma.TransactionClient, item: Scope, id: string, ctx: ServiceContext) {
  const parent = await tx.supplierInvoice.findFirst({ where: { id, tenantId: item.tenantId, companyId: item.companyId,
    projectId: item.projectId, status: "ISSUED", documentKind: "INVOICE" },
    include: { ...apInvoiceParents, lines: { include: apInvoiceLineParents, orderBy: { sortOrder: "asc" } } } });
  if (!parent) throw new ServiceError("NOT_FOUND", "La factura emitida no está disponible en este ingreso.");
  assertApReadRoot(parent, ctx);
  assertApInvoiceLineParents(parent, parent.lines);
  return { id: parent.id, code: `FP-${String(parent.number).padStart(5, "0")}`, currency: parent.currency,
    supplierContactId: parent.supplierContactId, invoiceLetter: parent.invoiceLetter, consolidated: parent.orderAllocations.length > 0,
    lines: parent.orderAllocations.length ? parent.lines.map(line => ({ id: line.id, description: line.description,
      quantity: line.quantity.toString(), unitPrice: line.unitPrice.toString(), taxRate: line.taxRate.toString() })) : [] };
}

export async function checkIntakeFiscalLinks(tx: Prisma.TransactionClient, item: Scope, review: DocumentIntakeReview, ctx: ServiceContext) {
  if (review.version !== 3) return;
  if (review.documentKind === "INVOICE") {
    if (review.parentInvoiceId || review.consolidatedNote || (!intakeHasOrderAllocations(review) && review.invoice.lines.some(line => line.purchaseOrderId))) {
      throw new ServiceError("VALIDATION", "Revisá el tipo de comprobante y los vínculos a sus órdenes.");
    }
    return;
  }
  if (review.invoice.purchaseOrderId || intakeHasOrderAllocations(review) || review.invoice.lines.some(line => line.purchaseOrderId || line.purchaseOrderLineId)) {
    throw new ServiceError("VALIDATION", "Vinculá la nota con la factura emitida y su renglón de origen.");
  }
  if (!review.parentInvoiceId) {
    if (review.consolidatedNote) throw new ServiceError("VALIDATION", "Seleccioná la factura de la corrección.");
    return;
  }
  const parent = await intakeParentDetails(tx, item, review.parentInvoiceId, ctx);
  if (parent.supplierContactId !== review.invoice.supplierContactId || parent.currency !== review.currency ||
      (review.invoice.invoiceLetter && parent.invoiceLetter !== review.invoice.invoiceLetter)) {
    throw new ServiceError("CONFLICT", "La factura debe coincidir con el proveedor, la moneda y la letra de la nota.");
  }
  if (parent.consolidated !== Boolean(review.consolidatedNote)) throw new ServiceError("CONFLICT", "Revisá el renglón de origen de la nota.");
  if (review.consolidatedNote) {
    const source = review.consolidatedNote;
    if (review.invoice.lines.length || review.invoice.pricesIncludeTax || !zero.test(review.invoice.iibbPerceptionRate) ||
        (source.sourceInvoiceLineId && !parent.lines.some(line => line.id === source.sourceInvoiceLineId)) ||
        (review.documentKind === "CREDIT_NOTE" ? Boolean(source.unitPriceDifference) : Boolean(source.quantity || source.perception))) {
      throw new ServiceError("VALIDATION", "Revisá los campos de la corrección y el renglón de la factura.");
    }
  }
}

export async function createIntakeFiscalDraft(tx: Prisma.TransactionClient, item: Scope, review: DocumentIntakeReview,
  ctx: ServiceContext, orderAllocations: ReturnType<typeof confirmedIntakeAllocations> | undefined) {
  let fxRate = "1";
  if (review.version === 3) {
    if (!review.invoice.invoiceLetter) throw new ServiceError("VALIDATION", "Completá la letra del comprobante.");
    if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(review.fxRate)) throw new ServiceError("VALIDATION", "Ingresá el tipo de cambio manual positivo con hasta seis decimales.");
    fxRate = parseApInput(fxRateString, review.fxRate);
    if (review.currency === "ARS" && fxRate !== "1.000000") throw new ServiceError("VALIDATION", "El tipo de cambio para ARS debe ser 1.");
    parseApInput(reviewedOrderRateSchema, review.invoice.iibbPerceptionRate);
    for (const line of review.invoice.lines) {
      if (!line.description.trim()) throw new ServiceError("VALIDATION", "Completá la descripción de cada renglón.");
      if (item.projectId && !line.costType && !line.purchaseOrderLineId) throw new ServiceError("VALIDATION", "Elegí el tipo de costo de cada renglón de obra.");
      const row = parseApInput(reviewedOrderLineAmountsSchema, line);
      if ((review.invoice.invoiceLetter === "C" || review.invoice.invoiceLetter === "E") && (!zero.test(row.taxRate) || review.invoice.pricesIncludeTax)) {
        throw new ServiceError("VALIDATION", "Los comprobantes C/E requieren renglones sin IVA.");
      }
    }
  }
  const header = parseApInput(headerSchema, { ...review.invoice, projectId: item.projectId,
    currency: review.version === 3 ? review.currency : "ARS", fxRate, purchaseOrderId: review.invoice.purchaseOrderId || null });
  if (review.version === 3 && review.documentKind !== "INVOICE") {
    if (!review.parentInvoiceId) throw new ServiceError("VALIDATION", "Seleccioná la factura emitida que origina la nota.");
    if (review.consolidatedNote) {
      if (!item.projectId || !review.consolidatedNote.sourceInvoiceLineId) throw new ServiceError("VALIDATION", "Seleccioná el renglón de la factura que origina la nota.");
      const origin = { sourceInvoiceLineId: review.consolidatedNote.sourceInvoiceLineId, idempotencyKey: item.id, expectedVersion: null };
      return createReviewedConsolidatedNote(review.parentInvoiceId, item.projectId, review.documentKind === "CREDIT_NOTE"
        ? { ...origin, kind: review.documentKind, quantity: review.consolidatedNote.quantity, perception: review.consolidatedNote.perception }
        : { ...origin, kind: review.documentKind, unitPriceDifference: review.consolidatedNote.unitPriceDifference }, ctx,
        { tx, issueDate: header.issueDate, dueDate: header.dueDate, notes: review.invoice.notes, fxRate });
    }
  }
  const input = parseApInput(createSupplierInvoiceSchema, { ...header, lines: review.invoice.lines.map((line, sortOrder) => ({
    ...line, sortOrder, wbsNodeId: line.wbsNodeId || null, purchaseOrderLineId: line.purchaseOrderLineId || null, costAnalysisLineId: line.costAnalysisLineId || null })) });
  if (review.version === 3 && review.documentKind !== "INVOICE" && review.parentInvoiceId) {
    return createNoteDraft(review.documentKind, { parentSupplierInvoiceId: review.parentInvoiceId, issueDate: input.issueDate,
      dueDate: input.dueDate, notes: input.notes, lines: input.lines }, ctx, { tx, fxRate,
      iibbPerceptionRate: review.invoice.iibbPerceptionRate, pricesIncludeTax: Boolean(input.pricesIncludeTax) });
  }
  return createSupplierInvoice(input, ctx, { tx, orderAllocations });
}
