import { Prisma, type SupplierInvoiceLine } from "@bloqer/database";
import { resolveInvoiceLineMoney } from "../finance/invoice-line-money";
import { toMoneyDecimal } from "../finance/money-decimal";
import { ServiceError, type ServiceContext } from "../types";
import { apInvoiceLineParents, apInvoiceParents, assertApInvoiceLineParents, assertApReadRoot, assertApPayableMatchesInvoice } from "./ap-integrity";
import { assertPerceptionTotal } from "./invoice-order-allocations";

export const creditParentInclude = {
  ...apInvoiceParents, payable: true, lines: { include: apInvoiceLineParents },
} as const satisfies Prisma.SupplierInvoiceInclude;
export type CreditParent = Prisma.SupplierInvoiceGetPayload<{ include: typeof creditParentInclude }>;

export function assertCreditParent(parent: CreditParent, ctx: ServiceContext) {
  assertApReadRoot(parent, ctx);
  assertApInvoiceLineParents(parent, parent.lines);
  if (!parent.projectId || parent.documentKind !== "INVOICE" || parent.status !== "ISSUED" ||
      parent.orderAllocations.length < 2 || !parent.payable || parent.payable.status === "CANCELLED") {
    throw new ServiceError("CONFLICT", "La nota parcial requiere una factura consolidada emitida con su cuenta por pagar activa.");
  }
  assertPerceptionTotal(parent.orderAllocations, parent.iibbPerceptionAmount);
  assertApPayableMatchesInvoice(parent.payable, parent);
}

/** The origin is uniquely recoverable from the referenced invoice and the original OC item. */
export function creditSourceLine(parent: CreditParent, sourceId: string) {
  const source = parent.lines.find(line => line.id === sourceId);
  if (!source?.purchaseOrderLineId || !source.purchaseOrderLine || !source.quantity.gt(0) ||
      parent.lines.filter(line => line.purchaseOrderLineId === source.purchaseOrderLineId).length !== 1) {
    throw new ServiceError("CONFLICT", "Elegí un renglón de la factura con un único origen identificable en la OC.");
  }
  return source;
}

type LineAmount = Pick<SupplierInvoiceLine, "quantity" | "lineSubtotal" | "lineTax" | "lineTotal">;

export async function prepareConsolidatedCredit(tx: Prisma.TransactionClient, parent: CreditParent, sourceId: string,
  quantity: Prisma.Decimal, perception: Prisma.Decimal, excludeId?: string) {
  const source = creditSourceLine(parent, sourceId);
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

export async function validateStoredConsolidatedCredit(tx: Prisma.TransactionClient, parent: CreditParent,
  note: { id: string; purchaseOrderId: string | null; iibbPerceptionAmount: Prisma.Decimal; iibbPerceptionRate: Prisma.Decimal;
    lines: (LineAmount & Pick<SupplierInvoiceLine, "wbsNodeId" | "costAnalysisLineId" | "costType" | "purchaseOrderLineId" | "unitPrice" | "discountPct" | "taxRate">)[] }) {
  const line = note.lines[0];
  const source = parent.lines.find(row => row.purchaseOrderLineId === line?.purchaseOrderLineId);
  if (!source || !line || note.lines.length !== 1 || !note.iibbPerceptionRate.isZero()) {
    throw new ServiceError("CONFLICT", "La nota parcial debe identificar un único renglón de la factura y su percepción manual.");
  }
  const expected = await prepareConsolidatedCredit(tx, parent, source.id, line.quantity, note.iibbPerceptionAmount, note.id);
  const target = expected.line;
  if (expected.orderId !== note.purchaseOrderId || line.wbsNodeId !== target.wbsNodeId || line.costAnalysisLineId !== target.costAnalysisLineId ||
      line.costType !== target.costType || !line.unitPrice.eq(target.unitPrice) || !line.discountPct.eq(target.discountPct) ||
      !line.taxRate.eq(target.taxRate) || !line.lineSubtotal.eq(target.lineSubtotal) || !line.lineTax.eq(target.lineTax) ||
      !line.lineTotal.eq(target.lineTotal)) {
    throw new ServiceError("CONFLICT", "La nota ya no coincide con el renglón o sus importes disponibles. Revisá el borrador.");
  }
}
