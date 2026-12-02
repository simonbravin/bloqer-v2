import { Prisma } from "@bloqer/database";
import { resolveInvoiceLineMoney } from "../finance/invoice-line-money";
import { toMoneyDecimal } from "../finance/money-decimal";
import { ServiceError } from "../types";
import { assertStoredNoteLine, consolidatedSourceLine, type ConsolidatedNoteParent, type StoredConsolidatedNote } from "./consolidated-note-line";

export async function prepareConsolidatedCredit(tx: Prisma.TransactionClient, parent: ConsolidatedNoteParent, sourceId: string,
  quantity: Prisma.Decimal, perception: Prisma.Decimal, excludeId?: string) {
  const source = consolidatedSourceLine(parent, sourceId);
  const orderId = source.purchaseOrderLine!.purchaseOrderId;
  const allocation = parent.orderAllocations.find(row => row.purchaseOrderId === orderId);
  if (!allocation) throw new ServiceError("CONFLICT", "El renglón no pertenece al reparto guardado de la factura.");
  const previous = await tx.supplierInvoice.findMany({ where: {
    referencedSupplierInvoiceId: parent.id, documentKind: "CREDIT_NOTE", status: { in: ["DRAFT", "ISSUED"] },
    ...(excludeId ? { id: { not: excludeId } } : {}),
  }, select: { tenantId: true, companyId: true, projectId: true, supplierContactId: true, currency: true,
    purchaseOrderId: true, iibbPerceptionAmount: true, lines: { select: { purchaseOrderLineId: true, quantity: true, lineSubtotal: true, lineTax: true } } } });
  let remainingQty = source.quantity, remainingNet = source.lineSubtotal, remainingTax = source.lineTax;
  let remainingPerception = allocation.perceptionAmount;
  for (const note of previous) {
    const item = note.lines[0];
    const origin = parent.lines.find(line => line.purchaseOrderLineId === item?.purchaseOrderLineId);
    if (note.tenantId !== parent.tenantId || note.companyId !== parent.companyId || note.projectId !== parent.projectId ||
        note.currency !== parent.currency || note.supplierContactId !== parent.supplierContactId || note.lines.length !== 1 ||
        !item || !origin?.purchaseOrderLine || origin.purchaseOrderLine.purchaseOrderId !== note.purchaseOrderId ||
        !item.quantity.gt(0) || item.lineSubtotal.isNegative() || item.lineTax.isNegative() || note.iibbPerceptionAmount.isNegative()) {
      throw new ServiceError("CONFLICT", "Revisá el origen y los importes de las notas anteriores de esta factura.");
    }
    if (note.purchaseOrderId === orderId) remainingPerception = remainingPerception.minus(note.iibbPerceptionAmount);
    if (source.purchaseOrderLineId === item.purchaseOrderLineId) {
      remainingQty = remainingQty.minus(item.quantity);
      remainingNet = remainingNet.minus(item.lineSubtotal);
      remainingTax = remainingTax.minus(item.lineTax);
    }
  }
  if (!quantity.gt(0) || quantity.decimalPlaces() > 4 || quantity.gt(remainingQty)) {
    throw new ServiceError("CONFLICT", "La cantidad a acreditar supera la disponible en el renglón de la factura.");
  }
  if (perception.isNegative() || perception.decimalPlaces() > 2 || perception.gt(remainingPerception)) {
    throw new ServiceError("CONFLICT", "La percepción a acreditar supera el importe disponible de esa OC.");
  }
  if (remainingNet.isNegative() || remainingTax.isNegative()) throw new ServiceError("CONFLICT", "Los créditos previos superan el importe del renglón.");
  const calculated = resolveInvoiceLineMoney({ quantity, unitPrice: source.unitPrice, taxRate: source.taxRate, discountPct: source.discountPct });
  // The last fraction takes the exact stored remainder, including cents from tax-inclusive prices.
  const last = quantity.eq(remainingQty);
  const lineSubtotal = last ? remainingNet : Prisma.Decimal.min(calculated.lineSubtotal, remainingNet);
  const lineTax = last ? remainingTax : Prisma.Decimal.min(calculated.lineTax, remainingTax);
  const lineTotal = lineSubtotal.plus(lineTax);
  const total = toMoneyDecimal(lineTotal.plus(perception));
  if (!total.gt(0)) throw new ServiceError("CONFLICT", "El importe de la nota debe ser mayor a cero.");
  return { orderId, perception, total, line: { description: source.description, purchaseOrderLineId: source.purchaseOrderLineId!,
    wbsNodeId: source.wbsNodeId, costAnalysisLineId: source.costAnalysisLineId, costType: source.costType,
    quantity, unitPrice: source.unitPrice, discountPct: source.discountPct, taxRate: source.taxRate,
    lineSubtotal, lineTax, lineTotal, sortOrder: 0 } };
}

export async function validateStoredConsolidatedCredit(tx: Prisma.TransactionClient, parent: ConsolidatedNoteParent,
  note: StoredConsolidatedNote) {
  const line = note.lines[0];
  const source = parent.lines.find(row => row.purchaseOrderLineId === line?.purchaseOrderLineId);
  if (!source || !line || note.lines.length !== 1 || !note.iibbPerceptionRate.isZero()) {
    throw new ServiceError("CONFLICT", "La nota parcial debe identificar un único renglón de la factura y su percepción manual.");
  }
  const expected = await prepareConsolidatedCredit(tx, parent, source.id, line.quantity, note.iibbPerceptionAmount, note.id);
  assertStoredNoteLine(note, expected);
}
