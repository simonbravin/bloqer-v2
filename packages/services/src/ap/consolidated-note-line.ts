import { Prisma, type SupplierInvoiceLine } from "@bloqer/database";
import { resolveInvoiceLineMoney } from "../finance/invoice-line-money";
import { ServiceError, type ServiceContext } from "../types";
import { apInvoiceLineParents, apInvoiceParents, assertApInvoiceLineParents, assertApReadRoot, assertApPayableMatchesInvoice } from "./ap-integrity";
import { assertPerceptionTotal } from "./invoice-order-allocations";

export const consolidatedParentInclude = {
  ...apInvoiceParents, payable: true, lines: { include: apInvoiceLineParents },
} as const satisfies Prisma.SupplierInvoiceInclude;
export type ConsolidatedNoteParent = Prisma.SupplierInvoiceGetPayload<{ include: typeof consolidatedParentInclude }>;

export function assertConsolidatedNoteParent(parent: ConsolidatedNoteParent, ctx: ServiceContext) {
  assertApReadRoot(parent, ctx);
  assertApInvoiceLineParents(parent, parent.lines);
  if (!parent.projectId || parent.documentKind !== "INVOICE" || parent.status !== "ISSUED" ||
      parent.orderAllocations.length < 2 || !parent.payable || parent.payable.status === "CANCELLED") {
    throw new ServiceError("CONFLICT", "La nota requiere una factura consolidada emitida con su cuenta por pagar activa.");
  }
  assertPerceptionTotal(parent.orderAllocations, parent.iibbPerceptionAmount);
  assertApPayableMatchesInvoice(parent.payable, parent);
}

/** The origin is uniquely recoverable from the referenced invoice and the original OC item. */
export function consolidatedSourceLine(parent: ConsolidatedNoteParent, sourceId: string) {
  const source = parent.lines.find(line => line.id === sourceId);
  if (!source?.purchaseOrderLineId || !source.purchaseOrderLine || !source.quantity.gt(0) ||
      parent.lines.filter(line => line.purchaseOrderLineId === source.purchaseOrderLineId).length !== 1) {
    throw new ServiceError("CONFLICT", "Elegí un renglón de la factura con un único origen identificable en la OC.");
  }
  return source;
}

type StoredLine = Pick<SupplierInvoiceLine, "purchaseOrderLineId" | "wbsNodeId" | "costAnalysisLineId" | "costType" |
  "quantity" | "unitPrice" | "discountPct" | "taxRate" | "lineSubtotal" | "lineTax" | "lineTotal">;
export type StoredConsolidatedNote = {
  id: string; purchaseOrderId: string | null; iibbPerceptionAmount: Prisma.Decimal;
  iibbPerceptionRate: Prisma.Decimal; lines: StoredLine[];
};

export function matchesStoredNoteLine(note: StoredConsolidatedNote, expected: { orderId: string; line: StoredLine }): boolean {
  const [line] = note.lines;
  const target = expected.line;
  return note.lines.length === 1 && !!line && note.purchaseOrderId === expected.orderId &&
    line.purchaseOrderLineId === target.purchaseOrderLineId && line.wbsNodeId === target.wbsNodeId &&
    line.costAnalysisLineId === target.costAnalysisLineId && line.costType === target.costType &&
    line.quantity.eq(target.quantity) && line.unitPrice.eq(target.unitPrice) && line.discountPct.eq(target.discountPct) &&
    line.taxRate.eq(target.taxRate) && line.lineSubtotal.eq(target.lineSubtotal) &&
    line.lineTax.eq(target.lineTax) && line.lineTotal.eq(target.lineTotal);
}

export function assertStoredNoteLine(note: StoredConsolidatedNote, expected: { orderId: string; line: StoredLine }) {
  if (!matchesStoredNoteLine(note, expected)) {
    throw new ServiceError("CONFLICT", "La nota ya no coincide con el renglón o sus importes disponibles. Revisá el borrador.");
  }
}

export function prepareConsolidatedPriceDebit(parent: ConsolidatedNoteParent, sourceId: string, difference: Prisma.Decimal) {
  const source = consolidatedSourceLine(parent, sourceId);
  const orderId = source.purchaseOrderLine!.purchaseOrderId;
  if (!parent.orderAllocations.some(row => row.purchaseOrderId === orderId)) {
    throw new ServiceError("CONFLICT", "El renglón no pertenece a las órdenes de esta factura.");
  }
  // The adjustment is already net of discounts. Only the original VAT rate applies to this pilot document.
  const zero = new Prisma.Decimal(0);
  const { lineSubtotal, lineTax, lineTotal } = resolveInvoiceLineMoney({
    quantity: source.quantity, unitPrice: difference, taxRate: source.taxRate,
  });
  if (!difference.gt(0) || difference.decimalPlaces() > 4 || !lineTotal.gt(0) || lineTotal.gte("100000000000000")) {
    throw new ServiceError("VALIDATION", "La diferencia debe producir un importe positivo dentro de la precisión del comprobante.");
  }
  return { orderId, perception: zero, total: lineTotal, line: {
    description: source.description, purchaseOrderLineId: source.purchaseOrderLineId!, wbsNodeId: source.wbsNodeId,
    costAnalysisLineId: source.costAnalysisLineId, costType: source.costType, quantity: source.quantity, unitPrice: difference,
    taxRate: source.taxRate, discountPct: zero, lineSubtotal, lineTax, lineTotal, sortOrder: 0,
  } };
}

export function validateStoredPriceDebit(parent: ConsolidatedNoteParent, note: StoredConsolidatedNote) {
  const [line] = note.lines;
  const source = parent.lines.find(item => item.purchaseOrderLineId === line?.purchaseOrderLineId);
  if (!line || !source || !note.iibbPerceptionRate.isZero() || !note.iibbPerceptionAmount.isZero()) {
    throw new ServiceError("CONFLICT", "Revisá el renglón de origen y los impuestos de la nota por diferencia de precio.");
  }
  assertStoredNoteLine(note, prepareConsolidatedPriceDebit(parent, source.id, line.unitPrice));
}
