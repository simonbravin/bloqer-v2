import { Prisma } from "@bloqer/database";
import {
  assertAllocatedLines,
  assertAllocationOrigins,
  orderAllocationInclude,
  orderAllocationScopeSelect,
} from "../ap/invoice-order-allocations";
import { ServiceError } from "../types";

export const invoiceOrderAccrualSelect = {
  ...orderAllocationScopeSelect,
  documentKind: true,
  subtotal: true,
  orderAllocations: orderAllocationInclude,
  lines: {
    select: {
      purchaseOrderLineId: true,
      purchaseOrderLine: { select: { purchaseOrderId: true } },
      lineSubtotal: true,
    },
  },
} as const;

type Invoice = Prisma.SupplierInvoiceGetPayload<{ select: typeof invoiceOrderAccrualSelect }>;

/** Net commitment consumed on each order. Historical documents use their header or referenced invoice. */
export function getInvoiceOrderAccrual(invoice: Invoice, singleOrderId: string | null): Map<string, Prisma.Decimal> {
  const sign = invoice.documentKind === "CREDIT_NOTE" ? -1 : 1;
  if (!invoice.orderAllocations.length) {
    return singleOrderId ? new Map([[singleOrderId, invoice.subtotal.mul(sign)]]) : new Map();
  }

  assertAllocationOrigins(invoice, invoice.orderAllocations);
  assertAllocatedLines(invoice.orderAllocations, invoice.lines);
  const byOrder = new Map<string, Prisma.Decimal>();
  let total = new Prisma.Decimal(0);
  for (const line of invoice.lines) {
    const orderId = line.purchaseOrderLine!.purchaseOrderId;
    const net = line.lineSubtotal.mul(sign);
    byOrder.set(orderId, (byOrder.get(orderId) ?? new Prisma.Decimal(0)).add(net));
    total = total.add(line.lineSubtotal);
  }
  if (!total.equals(invoice.subtotal)) {
    throw new ServiceError("CONFLICT", "El neto de los renglones de las órdenes difiere del subtotal de la factura.");
  }
  return byOrder;
}
