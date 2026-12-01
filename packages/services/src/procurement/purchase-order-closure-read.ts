import { Prisma, prisma } from "@bloqer/database";
import { ServiceError } from "../types";
import { closureLineSnapshotSchema, closureSnapshotSchema } from "./purchase-order-closure-calc";

/** Internal scoped projection. Callers retain their existing project/module/role gates. */
export async function loadPurchaseOrderClosureProjection(tenantId: string, orderIds: string[], db: Prisma.TransactionClient = prisma) {
  const closures = orderIds.length ? await db.purchaseOrderClosure.findMany({
    where: { tenantId, purchaseOrderId: { in: [...new Set(orderIds)] }, reopenedAt: null, purchaseOrder: { tenantId } },
    include: { lines: { where: { tenantId } } },
  }) : [];
  return {
    orders: new Map(closures.map(c => [c.purchaseOrderId, { ...c, amounts: closureSnapshotSchema.parse(c.amountsSnapshot) }])),
    lines: new Map(closures.flatMap(c => c.lines.map(l => [l.purchaseOrderLineId, { ...l, amounts: closureLineSnapshotSchema.parse(l.amountsSnapshot) }] as const))),
  };
}
export async function assertPurchaseOrderBalanceOpen(tenantId: string, purchaseOrderId: string, db: Prisma.TransactionClient = prisma): Promise<void> {
  if (await db.purchaseOrderClosure.findFirst({ where: { tenantId, purchaseOrderId, reopenedAt: null }, select: { id: true } })) {
    throw new ServiceError("CONFLICT", "Esta OC tiene el saldo cerrado. Administración debe reabrirlo antes de recibir, modificar recepciones o anular la orden.");
  }
}
