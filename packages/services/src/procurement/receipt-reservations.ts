import { Prisma, prisma, type PurchaseOrder } from "@bloqer/database";

import { type ServiceContext, ServiceError } from "../types";

type ReservationOrder = Pick<PurchaseOrder, "id" | "tenantId" | "companyId" | "projectId" | "supplierContactId"> & {
  lines: Array<{ id: string }>;
};

/** Only orders checked against the actor may reach this lookup. Check both ends of
 * the relation before excluding an edited draft, exposing an ID or summing units. */
export async function loadDraftReservations(
  orders: ReservationOrder[],
  ctx: ServiceContext,
  opts?: { excludeReceiptId?: string; db?: Pick<Prisma.TransactionClient, "purchaseReceipt"> },
) {
  const draftIds = new Map<string, string[]>();
  const reserved = new Map<string, Prisma.Decimal>();
  if (!orders.length) return { draftIds, reserved };
  const byId = new Map(orders.map(order => [order.id, order]));
  const orderByLine = new Map(orders.flatMap(order => order.lines.map(line => [line.id, order.id] as const)));
  const ids = [...byId.keys()];
  const drafts = await (opts?.db ?? prisma).purchaseReceipt.findMany({
    where: {
      tenantId: ctx.tenantId,
      status: "DRAFT",
      OR: [
        { purchaseOrderId: { in: ids } },
        { lines: { some: { purchaseOrderLine: { purchaseOrderId: { in: ids } } } } },
      ],
    },
    select: {
      id: true, purchaseOrderId: true, companyId: true, projectId: true, supplierContactId: true,
      lines: { select: { purchaseOrderLineId: true, quantityReceived: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  for (const draft of drafts) {
    const order = byId.get(draft.purchaseOrderId);
    if (!order || order.tenantId !== ctx.tenantId || draft.companyId !== order.companyId ||
        draft.projectId !== order.projectId || draft.supplierContactId !== order.supplierContactId ||
        draft.lines.some(line => orderByLine.get(line.purchaseOrderLineId) !== order.id)) {
      throw new ServiceError("CONFLICT", "Hay una reserva de recepción que no corresponde a la orden, empresa, obra o proveedor. Revisá la recepción.");
    }
    if (draft.lines.some(line => !line.quantityReceived.gt(0))) {
      throw new ServiceError("CONFLICT", "Hay una cantidad reservada inválida. Revisá la recepción.");
    }
    if (draft.id === opts?.excludeReceiptId) continue;
    const active = draftIds.get(order.id) ?? [];
    active.push(draft.id);
    draftIds.set(order.id, active);
    for (const line of draft.lines) {
      const previous = reserved.get(line.purchaseOrderLineId) ?? new Prisma.Decimal(0);
      reserved.set(line.purchaseOrderLineId, previous.plus(line.quantityReceived));
    }
  }
  return { draftIds, reserved };
}
