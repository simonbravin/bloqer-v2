import type { DocumentIntakeItem, Prisma } from "@bloqer/database";
import { createProjectOrderInvoiceSchema, invoiceOrderSharesSchema, reviewedOrderLineAmountsSchema, reviewedOrderRateSchema, intakeCurrency,
  type DocumentIntakeOrderReview } from "@bloqer/validators";
import { ServiceError } from "../types";
import { parseApInput } from "./ap-input";
import { assertOrderAllocationModules } from "./invoice-order-allocations";

type IntakeScope = Pick<DocumentIntakeItem, "tenantId" | "companyId" | "projectId">;

/** A saved review can be unfinished, but every selected origin must belong to this supplier and worksite. */
export async function checkIntakeOrderLinks(tx: Prisma.TransactionClient, item: IntakeScope, review: DocumentIntakeOrderReview) {
  if (!item.projectId || review.invoice.purchaseOrderId) {
    throw new ServiceError("VALIDATION", "La factura con varias OC requiere una obra y un origen por renglón.");
  }
  await assertOrderAllocationModules(tx, item.tenantId);
  const orderIds = review.orderAllocations.map(row => row.purchaseOrderId);
  const ids = new Set(orderIds);
  const links = review.invoice.lines.filter(line => line.purchaseOrderId || line.purchaseOrderLineId);
  if (orderIds.length !== ids.size || links.some(line => !line.purchaseOrderId || !line.purchaseOrderLineId || !ids.has(line.purchaseOrderId)) ||
      new Set(links.map(line => line.purchaseOrderLineId)).size !== links.length ||
      new Set(links.map(line => line.purchaseOrderId)).size !== ids.size) {
    throw new ServiceError("VALIDATION", "Revisá los vínculos. Cada renglón recibido se elige una vez y cada OC aporta al menos un renglón.");
  }
  if (!links.length) return;
  if (!review.invoice.supplierContactId) throw new ServiceError("VALIDATION", "Elegí el proveedor de las órdenes.");
  const origins = await tx.purchaseOrderLine.findMany({
    where: { id: { in: links.map(line => line.purchaseOrderLineId!) }, purchaseOrder: {
      tenantId: item.tenantId, companyId: item.companyId, projectId: item.projectId,
      supplierContactId: review.invoice.supplierContactId, currency: intakeCurrency(review), id: { in: orderIds },
    } },
    select: { id: true, purchaseOrderId: true, wbsNodeId: true, costAnalysisLineId: true, costType: true },
  });
  const byId = new Map(origins.map(row => [row.id, row]));
  for (const line of links) {
    const origin = byId.get(line.purchaseOrderLineId!);
    if (!origin || origin.purchaseOrderId !== line.purchaseOrderId || !origin.wbsNodeId || origin.wbsNodeId !== line.wbsNodeId ||
        origin.costAnalysisLineId !== (line.costAnalysisLineId || null) || (origin.costType ?? "MATERIAL") !== line.costType) {
      throw new ServiceError("CONFLICT", "El renglón recibido o su imputación no coinciden con la orden, el proveedor y la obra. Volvé a vincularlo.");
    }
  }
}

export function confirmedIntakeAllocations(review: DocumentIntakeOrderReview) {
  parseApInput(reviewedOrderRateSchema, review.invoice.iibbPerceptionRate);
  for (const line of review.invoice.lines) parseApInput(reviewedOrderLineAmountsSchema, line);
  parseApInput(createProjectOrderInvoiceSchema.shape.lines, review.invoice.lines.map(line => ({
    purchaseOrderId: line.purchaseOrderId, purchaseOrderLineId: line.purchaseOrderLineId, quantity: line.quantity,
  })));
  return parseApInput(invoiceOrderSharesSchema, review.orderAllocations);
}
