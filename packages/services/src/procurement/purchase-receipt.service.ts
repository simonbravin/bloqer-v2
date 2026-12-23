import { checkProcurementGuard, procurementDenied, type ProcurementChatGuard } from "./procurement-chat-access";
import { procurementSearchLimit } from "./procurement-search";
import { assertPurchaseOrderBalanceOpen } from "./purchase-order-closure-read";
import { Prisma, prisma, PurchaseReceipt, PurchaseReceiptStatus, PurchaseOrderStatus } from "@bloqer/database";
import type { CreatePurchaseReceiptInput, UpdatePurchaseReceiptInput } from "@bloqer/validators";
import { auditProcurement } from "./procurement-audit";
import { assertPoEligibleForReceipt, assertReceiptQtyWithinRemaining } from "./purchase-receipt-guards";
import { loadDraftReservations } from "./receipt-reservations";
import { assertCurrentProcurementAccess, lockProcurementDocumentSettings } from "./company-procurement-settings.service";
import { createReceiptStockMovement, cancelReceiptStockMovements } from "../inventory/stock-movement.service";
import { lockStockBalanceKeys } from "../inventory/stock-balance.service";
import { assertProductUnitCompatible } from "../inventory/product-unit";
import { assertProcurementTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceContext, ServiceError } from "../types";
import { isCrossCompany } from "../company-scope";
import { procurementHubFilters } from "./procurement-hub-filters";
import { procurementCompany, procurementCompanyName, procurementDocumentScope } from "./procurement-company";
import { assertPurchaseOrderRelations, procurementOrderParentScopeInclude } from "./procurement-wbs";
import {
  canEditPurchaseReceipts,
  canUseProcurementInventory,
  canViewProcurementProjectArea,
} from "./procurement-access";
import { assertProjectAllowsOperationalMutation } from "../project/project-operational-guard";
import { requireProjectAccess, requireProjectAccessIfPresent } from "../security/access";
import { assertOptimisticRowUpdate } from "../finance/optimistic-lock";

import { serializeQtyDecimal } from "../finance/money-decimal";
import {
  resolveUserDisplayNames,
  userDisplayNameFromMap,
} from "../user/resolve-user-display-names";
import {
  purchaseReceiptReplayMatches,
  requireIdempotencyKey,
  withIdempotentCreate,
} from "../idempotency/idempotency";
import { completeMilestonesFromPurchaseReceipt } from "../schedule/schedule-milestone-from-receipt";
import type { PurchaseOrderLineView } from "./purchase-order.service";

/** Confirmer is stored on confirm as `updatedBy`; after cancel that field is the canceller. */
function receiptActorUserId(r: {
  status: string;
  createdBy: string | null;
  updatedBy: string | null;
}): string | null {
  if (r.status === PurchaseReceiptStatus.CONFIRMED) {
    return r.updatedBy ?? r.createdBy;
  }
  return r.createdBy;
}

// ─── View types ───────────────────────────────────────────────────────────────

export type PurchaseReceiptLineView = {
  id: string;
  purchaseReceiptId: string;
  purchaseOrderLineId: string;
  lineDescription: string;
  unit: string;
  quantityReceived: string;
  notes: string | null;
};

export type PurchaseReceiptView = Omit<PurchaseReceipt, never> & {
  /** Null for historical receipts, which keep their UUID without backfilling a number (D-127). */
  number: number | null;
  code: string;
  supplierName: string;
  companyName?: string | null;
  purchaseOrderCode: string;
  receivedByName: string | null;
  lines: PurchaseReceiptLineView[];
  /**
   * [D-108] Non-blocking warning when auto-draft AP failed after confirm.
   * Only set on the confirm mutation response (not on subsequent reads).
   */
  autoDraftApWarning?: string | null;
};

// ─── Serializer ───────────────────────────────────────────────────────────────

function serializeReceipt(
  r: Prisma.PurchaseReceiptGetPayload<{ include: typeof receiptInclude }>,
  receivedByName: string | null = null,
): PurchaseReceiptView {
  assertReceiptRelations(r);
  const { supplierContact, purchaseOrder, lines, warehouse, ...header } = r;
  void warehouse; // Checked relation metadata is deliberately excluded from the DTO.
  return {
    ...header,
    number: r.number ?? null,
    code: r.number != null ? `RC-${String(r.number).padStart(3, "0")}` : `Recepción histórica ${r.id}`,
    supplierName:      supplierContact.fantasyName ?? supplierContact.legalName,
    purchaseOrderCode: `OC-${String(purchaseOrder.number).padStart(3, "0")}`,
    receivedByName,
    lines: lines.map((l) => ({
      id:                  l.id,
      purchaseReceiptId:   l.purchaseReceiptId,
      purchaseOrderLineId: l.purchaseOrderLineId,
      lineDescription:     l.purchaseOrderLine.description,
      unit:                l.purchaseOrderLine.unit,
      quantityReceived:    serializeQtyDecimal(l.quantityReceived),
      notes:               l.notes,
    })),
  };
}

async function toPurchaseReceiptView(
  r: Parameters<typeof serializeReceipt>[0],
): Promise<PurchaseReceiptView> {
  assertReceiptRelations(r);
  const actorId = receiptActorUserId(r);
  let receivedByName: string | null = null;
  try {
    receivedByName = userDisplayNameFromMap(await resolveUserDisplayNames([actorId]), actorId);
  } catch {
    console.warn("[purchase-receipt] actor label unavailable", { tenantId: r.tenantId, receiptId: r.id });
  }
  return serializeReceipt(r, receivedByName);
}

const receiptInclude = {
  supplierContact: { select: { legalName: true, fantasyName: true, tenantId: true } },
  purchaseOrder: { include: procurementOrderParentScopeInclude },
  warehouse: { select: { tenantId: true, companyId: true, projectId: true } },
  lines: {
    include: { purchaseOrderLine: true },
    orderBy: { createdAt: "asc" as const },
  },
};

function assertReceiptRelations(receipt: Prisma.PurchaseReceiptGetPayload<{ include: typeof receiptInclude }>): void {
  const order = receipt.purchaseOrder;
  if (receipt.status === "DRAFT" && receipt.lines.some(line => !line.quantityReceived.gt(0))) {
    throw new ServiceError("CONFLICT", "Hay una cantidad reservada inválida. Revisá la recepción.");
  }
  if (order.tenantId !== receipt.tenantId || order.companyId !== receipt.companyId || order.projectId !== receipt.projectId ||
      order.supplierContactId !== receipt.supplierContactId || receipt.supplierContact.tenantId !== receipt.tenantId ||
      receipt.lines.some((line) => !order.lines.some((orderLine) => orderLine.id === line.purchaseOrderLineId)) ||
      (receipt.warehouse && (receipt.warehouse.tenantId !== receipt.tenantId || receipt.warehouse.companyId !== receipt.companyId ||
        (receipt.warehouse.projectId && receipt.warehouse.projectId !== receipt.projectId)))) {
    throw new ServiceError("CONFLICT", "La recepción contiene relaciones inconsistentes con su orden, empresa u obra");
  }
  assertPurchaseOrderRelations(order);
}

/** D-158: an issued single-order invoice must keep enough confirmed units after a receipt reversal. */
async function assertReceiptRetainsInvoicedUnits(tx: Prisma.TransactionClient, receipt: Prisma.PurchaseReceiptGetPayload<{ include: typeof receiptInclude }>) {
  const invoices = await tx.supplierInvoice.findMany({ where: {
    tenantId: receipt.tenantId, purchaseOrderId: receipt.purchaseOrderId, documentKind: "INVOICE", status: "ISSUED",
  }, select: { companyId: true, projectId: true, supplierContactId: true, currency: true,
    lines: { select: { purchaseOrderLineId: true, quantity: true } } } });
  if (!invoices.length) return;
  const retained = new Map(receipt.purchaseOrder.lines.map(line => [line.id, line.receivedQuantity]));
  for (const line of receipt.lines) {
    retained.set(line.purchaseOrderLineId, retained.get(line.purchaseOrderLineId)!.minus(line.quantityReceived));
  }
  const affected = new Set(receipt.lines.map(line => line.purchaseOrderLineId));
  for (const invoice of invoices) {
    if (invoice.companyId !== receipt.companyId || invoice.projectId !== receipt.projectId ||
        invoice.supplierContactId !== receipt.supplierContactId || invoice.currency !== receipt.purchaseOrder.currency || !invoice.lines.length) {
      throw new ServiceError("CONFLICT", "Una factura emitida tiene un origen incompatible. Revisá la cadena de la compra.");
    }
    for (const line of invoice.lines) {
      const id = line.purchaseOrderLineId;
      if (!id || !retained.has(id)) throw new ServiceError("CONFLICT", "Una factura emitida de esta OC carece de vínculo verificable por renglón. Revisá el original antes de anular el remito.");
      if (!affected.has(id)) continue;
      const left = retained.get(id)!.minus(line.quantity);
      if (left.lt(0)) throw new ServiceError("CONFLICT", "La anulación dejaría unidades facturadas sin recepción. Regularizá la factura antes de revertir el remito.");
      retained.set(id, left);
    }
  }
}

async function orderForReceiptRead(id: string, ctx: ServiceContext) {
  const order = await prisma.purchaseOrder.findUnique({ where: { id }, include: procurementOrderParentScopeInclude });
  if (!order || order.tenantId !== ctx.tenantId || isCrossCompany(order.companyId, ctx)) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  await requireProjectAccessIfPresent(order.projectId, ctx);
  assertPurchaseOrderRelations(order);
  return order;
}

/** Duplicate PO-line entries are valid only when their aggregate fits BR-PUR-006. */
function assertReceiptLinesFit(
  inputLines: Array<{ purchaseOrderLineId: string; quantityReceived: string | Prisma.Decimal }>,
  orderLines: Array<{ id: string; description: string; quantity: Prisma.Decimal; receivedQuantity: Prisma.Decimal }>,
  tolerancePct: Prisma.Decimal,
  reserved = new Map<string, Prisma.Decimal>(),
): void {
  if (inputLines.length === 0) throw new ServiceError("VALIDATION", "Debe incluir al menos una línea");
  const totals = new Map<string, Prisma.Decimal>();
  for (const input of inputLines) {
    const quantity = new Prisma.Decimal(serializeQtyDecimal(input.quantityReceived));
    if (!quantity.isFinite() || quantity.lte(0)) throw new ServiceError("VALIDATION", "La cantidad recibida debe ser mayor a cero");
    totals.set(input.purchaseOrderLineId, (totals.get(input.purchaseOrderLineId) ?? new Prisma.Decimal(0)).plus(quantity));
  }
  for (const [id, total] of totals) {
    const line = orderLines.find((row) => row.id === id);
    if (!line) throw new ServiceError("CONFLICT", "Una línea de recepción no pertenece a la orden de compra");
    const alreadyReceived = line.receivedQuantity.plus(reserved.get(id) ?? 0);
    assertReceiptQtyWithinRemaining(total, line.quantity.minus(alreadyReceived), line.description, { orderQuantity: line.quantity, alreadyReceived, tolerancePct });
  }
}

// ─── Status recompute ─────────────────────────────────────────────────────────

type TxClient = Omit<typeof prisma, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;

async function recomputePOStatus(tx: TxClient, purchaseOrderId: string): Promise<void> {
  const lines = await tx.purchaseOrderLine.findMany({
    where: { purchaseOrderId },
    select: { quantity: true, receivedQuantity: true },
  });

  const allReceived   = lines.every((l) => l.receivedQuantity.greaterThanOrEqualTo(l.quantity));
  const anyReceived   = lines.some((l) => l.receivedQuantity.greaterThan(0));
  const newStatus: PurchaseOrderStatus = allReceived
    ? PurchaseOrderStatus.RECEIVED
    : anyReceived
      ? PurchaseOrderStatus.PARTIALLY_RECEIVED
      : PurchaseOrderStatus.CONFIRMED;

  // Never resurrect CANCELLED / DRAFT / SUBMITTED / APPROVED via receipt recompute.
  await tx.purchaseOrder.updateMany({
    where: {
      id: purchaseOrderId,
      status: {
        in: [
          PurchaseOrderStatus.CONFIRMED,
          PurchaseOrderStatus.PARTIALLY_RECEIVED,
          PurchaseOrderStatus.RECEIVED,
        ],
      },
    },
    data: { status: newStatus },
  });
}

// ─── Draft reservation helpers ────────────────────────────────────────────────

/**
 * Active DRAFT receipt for a PO (at most one is enforced on create).
 * Used to resume the same ficha instead of opening /recepciones/nueva again.
 */
export async function findActiveDraftReceiptId(
  purchaseOrderId: string,
  ctx: ServiceContext,
): Promise<string | null> {
  await assertProcurementTenantModule(ctx);
  if (!canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver recepciones");
  }
  const po = await orderForReceiptRead(purchaseOrderId, ctx);

  const { draftIds } = await loadDraftReservations([po], ctx);
  return draftIds.get(po.id)?.[0] ?? null;
}

/** How many DRAFT receipts exist for a PO (optionally excluding one). */
export async function countActiveDraftReceiptsForPo(
  purchaseOrderId: string,
  ctx: ServiceContext,
  opts?: { excludeReceiptId?: string },
): Promise<number> {
  await assertProcurementTenantModule(ctx);
  if (!canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver recepciones");
  }
  const po = await orderForReceiptRead(purchaseOrderId, ctx);
  const { draftIds } = await loadDraftReservations([po], ctx, opts);
  return draftIds.get(po.id)?.length ?? 0;
}

/**
 * Patch PO line `remainingQuantity` so receipt forms match server create/update
 * (confirmed received + other DRAFT reservations).
 */
export function withDraftAwareRemainingQuantity(
  lines: PurchaseOrderLineView[],
  draftReservedByLine: Map<string, Prisma.Decimal>,
): PurchaseOrderLineView[] {
  return lines.map((line) => {
    const ordered = new Prisma.Decimal(line.quantity);
    const confirmed = new Prisma.Decimal(line.receivedQuantity);
    const draftReserved = draftReservedByLine.get(line.id) ?? new Prisma.Decimal(0);
    const available = ordered.minus(confirmed).minus(draftReserved);
    return {
      ...line,
      remainingQuantity: available.lessThan(0)
        ? serializeQtyDecimal(0)
        : serializeQtyDecimal(available),
    };
  });
}

/** Load draft-aware remaining for receipt create/edit forms. */
export async function getPoLinesForReceiptForm(
  purchaseOrderId: string,
  poLines: PurchaseOrderLineView[],
  ctx: ServiceContext,
  opts?: { excludeReceiptId?: string },
): Promise<PurchaseOrderLineView[]> {
  await assertProcurementTenantModule(ctx);
  if (!canViewProcurementProjectArea(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permisos para ver recepciones");
  const po = await orderForReceiptRead(purchaseOrderId, ctx);
  const byId = new Map(po.lines.map(line => [line.id, line]));
  const currentLines = poLines.map(line => {
    const current = byId.get(line.id);
    if (!current) throw new ServiceError("CONFLICT", "Las líneas no pertenecen a la orden de compra");
    return { ...line, quantity: serializeQtyDecimal(current.quantity), receivedQuantity: serializeQtyDecimal(current.receivedQuantity) };
  });
  const { reserved } = await loadDraftReservations([po], ctx, opts);
  return withDraftAwareRemainingQuantity(currentLines, reserved);
}

async function assertWarehouseOkForPo(
  warehouseId: string,
  po: { companyId: string; projectId: string },
  ctx: ServiceContext,
  db: TxClient = prisma,
): Promise<void> {
  if (!canUseProcurementInventory(ctx.roles, await getTenantModuleGate(ctx, db))) {
    throw new ServiceError("FORBIDDEN", "Revisá el acceso a Inventario para usar un depósito.");
  }
  const warehouse = await db.warehouse.findFirst({
    where: {
      id: warehouseId,
      tenantId: ctx.tenantId,
      status: "ACTIVE",
    },
    select: { id: true, companyId: true, projectId: true },
  });
  if (!warehouse) {
    throw new ServiceError("NOT_FOUND", "Depósito no encontrado o inactivo");
  }
  if (warehouse.companyId !== po.companyId) {
    throw new ServiceError("CONFLICT", "El depósito no pertenece a la misma empresa que la orden");
  }
  if (warehouse.projectId && warehouse.projectId !== po.projectId) {
    throw new ServiceError("CONFLICT", "El depósito está asignado a otra obra");
  }
}

// ─── Read ─────────────────────────────────────────────────────────────────────

export async function getPurchaseReceiptById(id: string, ctx: ServiceContext): Promise<PurchaseReceiptView> {
  await assertProcurementTenantModule(ctx);
  if (!canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver recepciones");
  }
  const r = await prisma.purchaseReceipt.findUnique({ where: { id }, include: { ...receiptInclude, company: procurementCompany } });
  if (!r) throw new ServiceError("NOT_FOUND", "Recepción no encontrada");
  if (r.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(r.companyId, ctx)) throw new ServiceError("FORBIDDEN", "La recepción no pertenece a la empresa activa");
  const project = await requireProjectAccess(r.projectId, ctx);
  if (project.companyId && r.companyId !== project.companyId) throw new ServiceError("CONFLICT", "La recepción no pertenece a la empresa de la obra");
  const { company, ...document } = r;
  return { ...await toPurchaseReceiptView(document), companyName: procurementCompanyName(company, ctx) };
}

/** Same open orders as Compras → Por recibir. Only send identification and delivery data. */
export async function listReceiptOrderOptions(projectId: string, ctx: ServiceContext) {
  await assertProcurementTenantModule(ctx);
  if (!canViewProcurementProjectArea(ctx.roles) || !canEditPurchaseReceipts(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para registrar recepciones");
  }
  const project = await assertProjectAllowsOperationalMutation(projectId, ctx);
  const filters = procurementHubFilters(projectId, ctx, project.companyId);
  const orders = await prisma.purchaseOrder.findMany({
    where: filters.awaitingReceipt,
    orderBy: [{ number: "desc" }, { id: "asc" }],
    include: {
      ...procurementOrderParentScopeInclude,
      company: procurementCompany,
      supplierContact: { select: { tenantId: true, legalName: true, fantasyName: true } },
    },
  });
  for (const order of orders) assertPurchaseOrderRelations(order);
  const { draftIds } = await loadDraftReservations(orders, ctx);
  return orders.map((order) => {
    return {
      id: order.id,
      code: `OC-${String(order.number).padStart(3, "0")}`,
      supplierName: order.supplierContact.fantasyName ?? order.supplierContact.legalName,
      companyName: procurementCompanyName(order.company, ctx),
      partial: order.status === "PARTIALLY_RECEIVED",
      draftId: draftIds.get(order.id)?.[0] ?? null,
    };
  });
}

export async function listReceiptsByProject(
  projectId: string,
  ctx: ServiceContext,
  filters: { search?: string; status?: PurchaseReceiptStatus; limit?: number; purchaseOrderId?: string } = {},
): Promise<PurchaseReceiptView[]> {
  await assertProcurementTenantModule(ctx);
  if (!canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver recepciones");
  }
  const project = await requireProjectAccess(projectId, ctx);

  const receipts = await prisma.purchaseReceipt.findMany({
    where: { ...procurementDocumentScope(projectId, ctx, project.companyId), ...(filters.status ? { status: filters.status } : {}),
      ...(filters.purchaseOrderId ? { purchaseOrderId: filters.purchaseOrderId } : {}) },
    ...(filters.limit && !filters.search ? { take: procurementSearchLimit(filters.limit) } : {}),
    include: { ...receiptInclude, company: procurementCompany },
    orderBy: [{ receiptDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
  });
  for (const receipt of receipts) assertReceiptRelations(receipt);
  const actorIds = receipts.map((row) => receiptActorUserId(row));
  const nameById = await resolveUserDisplayNames(actorIds);
  const rows = receipts.map(({ company, ...row }) => ({
    ...serializeReceipt(row, userDisplayNameFromMap(nameById, receiptActorUserId(row))),
    companyName: procurementCompanyName(company, ctx),
  }));
  const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const search = normalize(filters.search ?? "");
  return search
    ? rows.filter((row) => [row.code, row.purchaseOrderCode, row.supplierName, row.companyName, row.receivedByName]
        .some((value) => value && normalize(value).includes(search)))
    : rows;
}

export async function listReceiptsByPurchaseOrder(
  purchaseOrderId: string,
  ctx: ServiceContext,
): Promise<PurchaseReceiptView[]> {
  await assertProcurementTenantModule(ctx);
  if (!canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver recepciones");
  }
  const po = await orderForReceiptRead(purchaseOrderId, ctx);

  // A scoped history alone would silently hide a draft whose header points elsewhere.
  await loadDraftReservations([po], ctx);
  const receipts = await prisma.purchaseReceipt.findMany({
    where: { purchaseOrderId, tenantId: ctx.tenantId, projectId: po.projectId, companyId: po.companyId },
    include: receiptInclude,
    orderBy: { receiptDate: "desc" },
  });
  const actorIds = receipts.map((row) => receiptActorUserId(row));
  const nameById = await resolveUserDisplayNames(actorIds);
  return receipts.map((row) =>
    serializeReceipt(row, userDisplayNameFromMap(nameById, receiptActorUserId(row))),
  );
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createPurchaseReceipt(
  input: CreatePurchaseReceiptInput,
  ctx: ServiceContext,
  chat?: ProcurementChatGuard,
): Promise<PurchaseReceiptView> {
  await assertProcurementTenantModule(ctx);
  if (!canEditPurchaseReceipts(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para crear recepciones");
  }

  const po = await orderForReceiptRead(input.purchaseOrderId, ctx);
  if (!po) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  if (po.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  await assertProjectAllowsOperationalMutation(po.projectId, ctx);

  const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);
  if (chat) {
    if (chat.key !== idempotencyKey) throw procurementDenied();
    await checkProcurementGuard(prisma, chat, "receipt", ctx, po.projectId, po.companyId);
  }
  const checkedReplay = (existing: Prisma.PurchaseReceiptGetPayload<{ include: typeof receiptInclude }>) => {
    if (chat && existing.createdBy !== ctx.actorUserId) throw procurementDenied();
    if (existing.companyId !== po.companyId || existing.projectId !== po.projectId) throw new ServiceError("CONFLICT", "La operación ya está registrada en otro contexto");
    assertReceiptRelations(existing);
    if (existing.status === "CANCELLED") {
      throw new ServiceError("CONFLICT", "Esta operación ya se registró y la recepción fue anulada. Recargá la página e intentá de nuevo.");
    }
    if (!purchaseReceiptReplayMatches(existing, input)) {
      throw new ServiceError("CONFLICT", "Esta operación ya se registró con datos distintos. Recargá e intentá de nuevo.");
    }
    return existing;
  };
  const existingByKey = await prisma.purchaseReceipt.findFirst({
    where: { tenantId: ctx.tenantId, idempotencyKey },
    include: receiptInclude,
  });
  if (existingByKey) {
    return toPurchaseReceiptView(checkedReplay(existingByKey));
  }

  // BR-PUR-004 applies to a new receipt; a matching replay may already be confirmed.
  assertPoEligibleForReceipt(po.status);

  if (input.warehouseId) {
    await assertWarehouseOkForPo(input.warehouseId, po, ctx);
  }

  const receipt = await withIdempotentCreate({
    findExisting: () =>
      prisma.purchaseReceipt.findFirst({
        where: { tenantId: ctx.tenantId, idempotencyKey },
        include: receiptInclude,
      }),
    payloadsMatch: (existing) => Boolean(checkedReplay(existing)),
    create: async () => {
      const created = await prisma.$transaction(async (tx) => {
        const settings = await lockProcurementDocumentSettings(tx, po, ctx);
        const tolerancePct = new Prisma.Decimal(settings.overReceiptTolerancePct);
        // Serialize draft creation per PO (closes double-tab race).
        await tx.$queryRaw`
          SELECT id FROM purchase_orders
          WHERE id = ${po.id} AND "tenantId" = ${ctx.tenantId}
          FOR UPDATE
        `;
        const currentPo = await tx.purchaseOrder.findFirst({ where: { id: po.id, tenantId: ctx.tenantId, companyId: po.companyId, projectId: po.projectId }, include: procurementOrderParentScopeInclude });
        if (!currentPo) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
        assertPurchaseOrderRelations(currentPo);
        if (chat) await checkProcurementGuard(tx, chat, "receipt", ctx, po.projectId, po.companyId);
        const racedReplay = await tx.purchaseReceipt.findFirst({ where: { tenantId: ctx.tenantId, idempotencyKey }, include: receiptInclude });
        if (racedReplay) return checkedReplay(racedReplay);
        if (chat && currentPo.updatedAt.toISOString() !== chat.orderUpdatedAt) {
          throw new ServiceError("CONFLICT", "Cambió la orden. Revisá el saldo antes de continuar.");
        }
        assertPoEligibleForReceipt(currentPo.status);
        await assertPurchaseOrderBalanceOpen(ctx.tenantId, currentPo.id, tx);
        if (input.warehouseId) await assertWarehouseOkForPo(input.warehouseId, currentPo, ctx, tx);
        if (currentPo.supplierContactId !== po.supplierContactId) throw new ServiceError("CONFLICT", "Cambió el proveedor de la orden. Revisá la recepción.");
        const { draftIds, reserved } = await loadDraftReservations([currentPo], ctx, { db: tx });
        assertReceiptLinesFit(input.lines, currentPo.lines, tolerancePct, reserved);
        if (draftIds.has(po.id)) {
          throw new ServiceError(
            "CONFLICT",
            "Ya hay una recepción en borrador para esta orden. Continuá o anulá esa recepción antes de crear otra.",
          );
        }

        // D-127: all new receipts share a company sequence; cancellation never releases a number.
        const sequence = await tx.purchaseReceipt.aggregate({ where: { tenantId: ctx.tenantId, companyId: po.companyId }, _max: { number: true } });
        const number = (sequence._max.number ?? 0) + 1;

        const row = await tx.purchaseReceipt.create({
          data: {
            tenantId:         ctx.tenantId,
            companyId:        po.companyId,
            number,
            projectId:        po.projectId,
            purchaseOrderId:  po.id,
            supplierContactId: po.supplierContactId,
            warehouseId:      input.warehouseId ?? null,
            receiptDate:      new Date(input.receiptDate),
            status:           PurchaseReceiptStatus.DRAFT,
            notes:            input.notes ?? null,
            idempotencyKey,
            createdBy:        ctx.actorUserId,
            updatedBy:        ctx.actorUserId,
          },
        });

        for (const inputLine of input.lines) {
          await tx.purchaseReceiptLine.create({
            data: {
              purchaseReceiptId:   row.id,
              purchaseOrderLineId: inputLine.purchaseOrderLineId,
              quantityReceived:    new Prisma.Decimal(serializeQtyDecimal(inputLine.quantityReceived)),
              notes:               inputLine.notes ?? null,
            },
          });
        }

        const full = await tx.purchaseReceipt.findUniqueOrThrow({
          where: { id: row.id },
          include: receiptInclude,
        });
        await auditProcurement(
          ctx,
          "purchase_receipt.created",
          "PurchaseReceipt",
          full.id,
          { projectId: full.projectId, companyId: full.companyId },
          { after: { purchaseOrderId: po.id, number: po.number, ...(chat ? { source: "procurement_chat" } : {}) }, tx },
        );
        if (chat) await checkProcurementGuard(tx, chat, "receipt", ctx, po.projectId, po.companyId);
        else await assertCurrentProcurementAccess(tx, full, ctx, { inventory: !!full.warehouseId });
        return full;
      }, { maxWait: 10_000, timeout: 30_000 });
      return created;
    },
  });

  return toPurchaseReceiptView(receipt);
}

// A web user can have an older draft open, even before the service takes its own snapshot.
function assertReviewedReceipt(receipt: { updatedAt: Date }, expectedUpdatedAt?: string) {
  if (expectedUpdatedAt !== undefined && receipt.updatedAt.toISOString() !== expectedUpdatedAt) {
    throw new ServiceError("CONFLICT", "La recepción cambió. Recargá la página y revisá los datos antes de continuar.");
  }
}

export async function updatePurchaseReceipt(
  id: string,
  input: UpdatePurchaseReceiptInput,
  ctx: ServiceContext,
  expectedUpdatedAt?: string,
): Promise<PurchaseReceiptView> {
  await assertProcurementTenantModule(ctx);
  if (!canEditPurchaseReceipts(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para editar recepciones");
  }

  const existing = await prisma.purchaseReceipt.findUnique({
    where: { id },
    include: { lines: true },
  });
  if (!existing) throw new ServiceError("NOT_FOUND", "Recepción no encontrada");
  if (existing.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(existing.companyId, ctx)) throw new ServiceError("FORBIDDEN", "La recepción no pertenece a la empresa activa");
  await assertProjectAllowsOperationalMutation(existing.projectId, ctx);
  assertReviewedReceipt(existing, expectedUpdatedAt);
  if (existing.status !== "DRAFT") {
    throw new ServiceError("CONFLICT", `La recepción en estado "${existing.status}" no puede editarse.`);
  }

  const po = await orderForReceiptRead(existing.purchaseOrderId, ctx);
  if (po.companyId !== existing.companyId || po.projectId !== existing.projectId || po.supplierContactId !== existing.supplierContactId) throw new ServiceError("CONFLICT", "La recepción no corresponde a su orden de compra");
  if (!po) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  assertPoEligibleForReceipt(po.status);

  if (input.warehouseId) {
    await assertWarehouseOkForPo(input.warehouseId, po, ctx);
  }

  const receipt = await prisma.$transaction(async (tx) => {
    const settings = await lockProcurementDocumentSettings(tx, existing, ctx);
    const tolerancePct = new Prisma.Decimal(settings.overReceiptTolerancePct);
    await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${po.id} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
    const currentPo = await tx.purchaseOrder.findFirst({ where: { id: po.id, tenantId: ctx.tenantId, projectId: existing.projectId, companyId: existing.companyId }, include: procurementOrderParentScopeInclude });
    if (!currentPo) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
    assertPurchaseOrderRelations(currentPo);
    assertPoEligibleForReceipt(currentPo.status);
    await assertPurchaseOrderBalanceOpen(ctx.tenantId, currentPo.id, tx);
    await tx.$queryRaw`
      SELECT id FROM purchase_receipts
      WHERE id = ${id} AND "tenantId" = ${ctx.tenantId}
      FOR UPDATE
    `;
    const currentReceipt = await tx.purchaseReceipt.findFirst({ where: { id, tenantId: ctx.tenantId, companyId: existing.companyId, projectId: existing.projectId, purchaseOrderId: existing.purchaseOrderId }, include: receiptInclude });
    if (!currentReceipt || currentReceipt.updatedAt.getTime() !== existing.updatedAt.getTime()) throw new ServiceError("CONFLICT", "La recepción cambió durante la edición. Recargá e intentá de nuevo.");
    assertReceiptRelations(currentReceipt);
    if (input.warehouseId) await assertWarehouseOkForPo(input.warehouseId, currentPo, ctx, tx);
    const { reserved } = await loadDraftReservations([currentPo], ctx, { excludeReceiptId: id, db: tx });
    assertReceiptLinesFit(input.lines, currentPo.lines, tolerancePct, reserved);
    const claimed = await tx.purchaseReceipt.updateMany({
      where: { id, tenantId: ctx.tenantId, status: "DRAFT" },
      data: {
        warehouseId: input.warehouseId ?? null,
        receiptDate: new Date(input.receiptDate),
        notes: input.notes ?? null,
        updatedBy: ctx.actorUserId,
      },
    });
    assertOptimisticRowUpdate(claimed.count, "La recepción ya no está en borrador");

    await tx.purchaseReceiptLine.deleteMany({ where: { purchaseReceiptId: id } });
    for (const inputLine of input.lines) {
      await tx.purchaseReceiptLine.create({
        data: {
          purchaseReceiptId: id,
          purchaseOrderLineId: inputLine.purchaseOrderLineId,
          quantityReceived: new Prisma.Decimal(serializeQtyDecimal(inputLine.quantityReceived)),
          notes: inputLine.notes ?? null,
        },
      });
    }

    const full = await tx.purchaseReceipt.findUniqueOrThrow({
      where: { id },
      include: receiptInclude,
    });
    await auditProcurement(
      ctx,
      "purchase_receipt.updated",
      "PurchaseReceipt",
      id,
      { projectId: full.projectId, companyId: full.companyId },
      { after: { purchaseOrderId: po.id, number: po.number }, tx },
    );
    await assertCurrentProcurementAccess(tx, full, ctx, { inventory: !!full.warehouseId });
    return full;
  }, { maxWait: 10_000, timeout: 30_000 });

  return toPurchaseReceiptView(receipt);
}

export async function confirmPurchaseReceipt(id: string, ctx: ServiceContext, expectedUpdatedAt?: string): Promise<PurchaseReceiptView> {
  await assertProcurementTenantModule(ctx);
  if (!canEditPurchaseReceipts(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para confirmar recepciones");
  }

  const existing = await prisma.purchaseReceipt.findUnique({
    where: { id },
    include: receiptInclude,
  });
  if (!existing) throw new ServiceError("NOT_FOUND", "Recepción no encontrada");
  if (existing.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (ctx.companyId && existing.companyId !== ctx.companyId) throw new ServiceError("FORBIDDEN", "El documento no pertenece a la empresa activa");
  await assertProjectAllowsOperationalMutation(existing.projectId, ctx);
  assertReviewedReceipt(existing, expectedUpdatedAt);
  assertReceiptRelations(existing);
  if (existing.status !== "DRAFT") {
    throw new ServiceError("CONFLICT", `La recepción en estado "${existing.status}" no puede confirmarse.`);
  }

  const snapshot = existing;
  const { receipt, autoDraftApInvoiceOnReceipt } = await prisma.$transaction(async (tx) => {
    const settings = await lockProcurementDocumentSettings(tx, snapshot, ctx);
    const tolerancePct = new Prisma.Decimal(settings.overReceiptTolerancePct);
    // Match the order → receipt lock order used by edits and cancellations.
    await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${snapshot.purchaseOrderId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
    await tx.$queryRaw`
      SELECT id FROM purchase_receipts
      WHERE id = ${id} AND "tenantId" = ${ctx.tenantId}
      FOR UPDATE
    `;
    const existing = await tx.purchaseReceipt.findFirst({
      where: { id, tenantId: ctx.tenantId, projectId: snapshot.projectId, companyId: snapshot.companyId, purchaseOrderId: snapshot.purchaseOrderId },
      include: receiptInclude,
    });
    if (!existing || existing.updatedAt.getTime() !== snapshot.updatedAt.getTime()) {
      throw new ServiceError("CONFLICT", "La recepción cambió durante la confirmación. Recargá e intentá de nuevo.");
    }
    const currentOrder = await tx.purchaseOrder.findFirst({ where: { id: existing.purchaseOrderId, tenantId: ctx.tenantId, projectId: existing.projectId, companyId: existing.companyId } });
    if (!currentOrder) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada en esta obra y empresa");
    assertPoEligibleForReceipt(currentOrder.status);
    await assertPurchaseOrderBalanceOpen(ctx.tenantId, currentOrder.id, tx);
    if (currentOrder.supplierContactId !== existing.supplierContactId || existing.lines.length === 0 || existing.lines.some((line) => line.purchaseOrderLine.purchaseOrderId !== existing.purchaseOrderId)) {
      throw new ServiceError("CONFLICT", "Las líneas o el proveedor de la recepción no corresponden a su orden de compra");
    }
    assertReceiptRelations(existing);
    if (existing.lines.some((line) => line.purchaseOrderLine.productId) && !existing.warehouseId) {
      throw new ServiceError("VALIDATION", "Seleccioná un depósito antes de confirmar una recepción con productos");
    }
    if (existing.warehouseId) await assertWarehouseOkForPo(existing.warehouseId, currentOrder, ctx, tx);
    if (existing.warehouseId) {
      const productIds = [...new Set(existing.lines.flatMap((line) => line.purchaseOrderLine.productId ? [line.purchaseOrderLine.productId] : []))];
      await lockStockBalanceKeys(tx, productIds.map((productId) => ({ warehouseId: existing.warehouseId!, productId })));
      // Product.unit can only be trusted after its lock; compare before any quantity/status effect.
      const products = await tx.product.findMany({
        where: { id: { in: productIds }, tenantId: ctx.tenantId, status: "ACTIVE" },
        select: { id: true, companyId: true, unit: true },
      });
      for (const line of existing.lines) {
        if (!line.purchaseOrderLine.productId) continue;
        const product = products.find((row) => row.id === line.purchaseOrderLine.productId);
        if (!product || isCrossCompany(product.companyId, { ...ctx, companyId: existing.companyId })) {
          throw new ServiceError("CONFLICT", "El producto no está disponible para la empresa de la recepción.");
        }
        assertProductUnitCompatible(product.unit, line.purchaseOrderLine.unit);
      }
      await assertWarehouseOkForPo(existing.warehouseId, currentOrder, ctx, tx);
    }
    const { reserved } = await loadDraftReservations([existing.purchaseOrder], ctx, { excludeReceiptId: id, db: tx });
    const confirmed = await tx.purchaseReceipt.updateMany({
      where: { id, tenantId: ctx.tenantId, status: "DRAFT" },
      data: { status: PurchaseReceiptStatus.CONFIRMED, updatedBy: ctx.actorUserId },
    });
    if (confirmed.count !== 1) {
      throw new ServiceError("CONFLICT", "La recepción ya no está en borrador");
    }

    // Lock each line once and validate the aggregate, including repeated entries.
    const lockedLines = [];
    for (const lineId of [...new Set(existing.lines.map((line) => line.purchaseOrderLineId))].sort()) {
      await tx.$queryRaw`SELECT id FROM purchase_order_lines WHERE id = ${lineId} FOR UPDATE`;
      lockedLines.push(await tx.purchaseOrderLine.findUniqueOrThrow({ where: { id: lineId }, select: { id: true, description: true, quantity: true, receivedQuantity: true } }));
    }
    assertReceiptLinesFit(existing.lines, lockedLines, tolerancePct, reserved);

    // Increment receivedQuantity on each PO line
    for (const line of existing.lines) {
      await tx.purchaseOrderLine.update({
        where: { id: line.purchaseOrderLineId },
        data: { receivedQuantity: { increment: line.quantityReceived } },
      });
    }

    // D-104 / BR-SCH-005 — complete linked milestones after quantities land
    const receiptWbsIds = existing.lines
      .map((l) => l.purchaseOrderLine.wbsNodeId)
      .filter((id): id is string => Boolean(id));
    if (receiptWbsIds.length > 0) {
      await completeMilestonesFromPurchaseReceipt({
        projectId: existing.projectId,
        wbsNodeIds: receiptWbsIds,
        receiptId: existing.id,
        receiptDate: existing.receiptDate,
        ctx,
        tx,
      });
    }

    // Recompute PO status
    await recomputePOStatus(tx, existing.purchaseOrderId);

    // Create StockMovement IN for product-linked lines when warehouseId is set
    if (existing.warehouseId) {
      for (const line of existing.lines) {
        const productId = line.purchaseOrderLine.productId;
        if (!productId) continue;
        await createReceiptStockMovement(tx, {
          tenantId:              existing.tenantId,
          companyId:             existing.companyId,
          warehouseId:           existing.warehouseId,
          productId,
          projectId:             existing.projectId ?? null,
          wbsNodeId:             line.purchaseOrderLine.wbsNodeId,
          purchaseReceiptId:     existing.id,
          purchaseReceiptLineId: line.id,
          quantity:              line.quantityReceived,
          unitCost:              line.purchaseOrderLine.unitPrice,
          movementDate:          existing.receiptDate,
          createdBy:             ctx.actorUserId,
        });
      }
    }

    const receipt = await tx.purchaseReceipt.findUniqueOrThrow({
      where: { id },
      include: receiptInclude,
    });

    const po = await tx.purchaseOrder.findUnique({
      where: { id: existing.purchaseOrderId },
      select: { number: true },
    });
    await auditProcurement(
      ctx,
      "purchase_receipt.confirmed",
      "PurchaseReceipt",
      id,
      { projectId: existing.projectId, companyId: existing.companyId },
      { after: { purchaseOrderId: existing.purchaseOrderId, number: po?.number ?? null }, tx },
    );
    await assertCurrentProcurementAccess(tx, receipt, ctx, { inventory: !!receipt.warehouseId });
    return { receipt, autoDraftApInvoiceOnReceipt: settings.autoDraftApInvoiceOnReceipt };
  }, { maxWait: 10_000, timeout: 30_000 });

  // [D-108] Best-effort AP draft after confirm — never rolls back the receipt.
  let autoDraftApWarning: string | null = null;
  if (autoDraftApInvoiceOnReceipt) {
    try {
      const { isTenantModuleEnabled } = await import("../tenant-modules/tenant-module.service");
      const apEnabled = await isTenantModuleEnabled(ctx, "AP");
      if (!apEnabled) {
        autoDraftApWarning =
          "La recepción quedó confirmada, pero el módulo CxP está deshabilitado: no se creó el borrador de factura.";
      } else {
        const { createSupplierInvoiceDraftFromPurchaseOrder, getPurchaseOrderBillingSummary } =
          await import("../ap/supplier-invoice-from-po.service");
        const billing = await getPurchaseOrderBillingSummary(existing.purchaseOrderId, ctx);
        const pendingLines = new Set(billing.pendingInvoiceLineIds);
        if (receipt.lines.some((line) => pendingLines.has(line.purchaseOrderLineId))) {
          await createSupplierInvoiceDraftFromPurchaseOrder(
            {
              projectId: existing.projectId,
              purchaseOrderId: existing.purchaseOrderId,
              purchaseReceiptId: id,
              basis: "received",
            },
            ctx,
            { asSystemFromReceiptPolicy: true },
          );
        }
      }
    } catch (err) {
      // Receipt already confirmed; Finance can still use Pendientes / panel billing.
      const detail = err instanceof ServiceError
        ? err.message
        : "Abrí Facturación de la OC para completar la factura o volver a intentar.";
      console.warn("[D-108] auto-draft AP after receipt failed", {
        receiptId: id,
        purchaseOrderId: existing.purchaseOrderId,
        code: err instanceof ServiceError ? err.code : "UNEXPECTED",
      });
      autoDraftApWarning = `La recepción quedó confirmada, pero no se pudo preparar el borrador de factura. ${detail}`;
    }
  }

  const view = await toPurchaseReceiptView(receipt);
  return autoDraftApWarning ? { ...view, autoDraftApWarning } : view;
}

export async function cancelPurchaseReceipt(id: string, ctx: ServiceContext, expectedUpdatedAt?: string): Promise<PurchaseReceiptView> {
  await assertProcurementTenantModule(ctx);
  if (!canEditPurchaseReceipts(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para anular recepciones");
  }

  const existing = await prisma.purchaseReceipt.findUnique({
    where: { id },
    include: receiptInclude,
  });
  if (!existing) throw new ServiceError("NOT_FOUND", "Recepción no encontrada");
  if (existing.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");

  if (isCrossCompany(existing.companyId, ctx)) throw new ServiceError("FORBIDDEN", "La recepción no pertenece a la empresa activa");
  await assertProjectAllowsOperationalMutation(existing.projectId, ctx);
  assertReviewedReceipt(existing, expectedUpdatedAt);
  assertReceiptRelations(existing);
  if (existing.status === "CANCELLED") {
    throw new ServiceError("CONFLICT", "La recepción ya está anulada");
  }
  const receipt = await prisma.$transaction(async (tx) => {
    await lockProcurementDocumentSettings(tx, existing, ctx);
    await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${existing.purchaseOrderId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM purchase_receipts WHERE id = ${id} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
    const before = await tx.purchaseReceipt.findFirst({
      where: { id, tenantId: ctx.tenantId, companyId: existing.companyId, projectId: existing.projectId, purchaseOrderId: existing.purchaseOrderId },
      include: receiptInclude,
    });
    if (!before) throw new ServiceError("NOT_FOUND", "Recepción no encontrada");
    assertReceiptRelations(before);
    assertReviewedReceipt(before, existing.updatedAt.toISOString());
    if (before.status === "CANCELLED") {
      throw new ServiceError("CONFLICT", "La recepción ya está anulada");
    }

    if (before.status === "CONFIRMED") {
      await assertPurchaseOrderBalanceOpen(ctx.tenantId, before.purchaseOrderId, tx);
      const allocated = await tx.supplierInvoice.findFirst({ where: { tenantId: ctx.tenantId, status: { not: "CANCELLED" },
        orderAllocations: { some: { tenantId: ctx.tenantId, purchaseOrderId: before.purchaseOrderId } },
        lines: { some: { purchaseOrderLineId: { in: before.lines.map(line => line.purchaseOrderLineId) } } },
      }, select: { id: true } });
      if (allocated) throw new ServiceError("CONFLICT", "La recepción respalda una factura consolidada activa del piloto.");
      await assertReceiptRetainsInvoicedUnits(tx, before);
    }
    const cancelled = await tx.purchaseReceipt.updateMany({
      where: { id, tenantId: ctx.tenantId, status: before.status },
      data: { status: PurchaseReceiptStatus.CANCELLED, updatedBy: ctx.actorUserId },
    });
    if (cancelled.count !== 1) {
      throw new ServiceError("CONFLICT", "La recepción ya no se puede anular (estado cambió)");
    }

    if (before.status === "CONFIRMED") {
      for (const line of [...before.lines].sort((left, right) => left.purchaseOrderLineId.localeCompare(right.purchaseOrderLineId))) {
        await tx.$queryRaw`
          SELECT id FROM purchase_order_lines WHERE id = ${line.purchaseOrderLineId} FOR UPDATE
        `;
        const poLine = await tx.purchaseOrderLine.findUniqueOrThrow({
          where: { id: line.purchaseOrderLineId },
        });
        const newQty = poLine.receivedQuantity.minus(line.quantityReceived);
        if (newQty.lessThan(0)) {
          throw new ServiceError(
            "CONFLICT",
            `Error de integridad: la reversión de cantidades resultaría en valor negativo para "${poLine.description}". Contacte soporte.`,
          );
        }
        await tx.purchaseOrderLine.update({
          where: { id: line.purchaseOrderLineId },
          data: { receivedQuantity: { decrement: line.quantityReceived } },
        });
      }
      await recomputePOStatus(tx, existing.purchaseOrderId);
      await cancelReceiptStockMovements(tx, existing.id, existing.tenantId);
    }

    const receipt = await tx.purchaseReceipt.findUniqueOrThrow({
      where: { id },
      include: receiptInclude,
    });

    const po = await tx.purchaseOrder.findUnique({
      where: { id: existing.purchaseOrderId },
      select: { number: true },
    });
    await auditProcurement(
      ctx,
      "purchase_receipt.cancelled",
      "PurchaseReceipt",
      id,
      { projectId: existing.projectId, companyId: existing.companyId },
      {
        after: {
          purchaseOrderId: existing.purchaseOrderId,
          number: po?.number ?? null,
          wasConfirmed: before.status === "CONFIRMED",
        },
        tx,
      },
    );
    // A reversal may wait on stock locks. Retain the right to undo a prior
    // movement without requiring a currently selectable catalog or warehouse.
    await assertCurrentProcurementAccess(tx, before, ctx);
    return receipt;
  }, { maxWait: 10_000, timeout: 30_000 });

  return toPurchaseReceiptView(receipt);
}
