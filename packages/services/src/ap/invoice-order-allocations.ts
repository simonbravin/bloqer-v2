import { createTenantModuleGate } from "../tenant-modules/tenant-module-gate";
import { assertTenantModuleEnabledWithGate } from "../tenant-modules/tenant-module.service";
import { Prisma } from "@bloqer/database";
import { ServiceError, type ServiceContext } from "../types";
import { canViewProcurementProjectArea } from "../procurement/procurement-access";
import { assertPurchaseOrderRelations, procurementOrderParentScopeInclude, procurementOrderLineScopeInclude } from "../procurement/procurement-wbs";
import { PO_INVOICE_LINKABLE_STATUSES } from "../procurement/procurement-constants";

type Scope = { tenantId: string; companyId: string; projectId: string | null; supplierContactId: string; currency: string; purchaseOrderId?: string | null };
export type OrderPerception = { purchaseOrderId: string; perceptionAmount: string | Prisma.Decimal };
type Line = { purchaseOrderLineId?: string | null; wbsNodeId?: string | null; quantity: string | Prisma.Decimal };

export const orderAllocationInclude = {
  select: { tenantId: true, purchaseOrderId: true, perceptionAmount: true, purchaseOrder: {
    select: { id: true, number: true, tenantId: true, companyId: true, projectId: true, supplierContactId: true, currency: true },
  } },
} as const;

export function invoicesForPurchaseOrder(tenantId: string, purchaseOrderId: string): Prisma.SupplierInvoiceWhereInput {
  return { OR: [{ purchaseOrderId }, { orderAllocations: { some: { tenantId, purchaseOrderId } } }] };
}

export function assertReviewedIssueVersion(updatedAt: Date, expectedVersion: string | undefined, consolidated: boolean): void {
  if (expectedVersion ? updatedAt.toISOString() !== expectedVersion : consolidated) {
    throw new ServiceError("CONFLICT", "Volvé a abrir el comprobante y revisá su versión actual antes de emitir.");
  }
}

export function assertAllocationOrigins(scope: Scope, rows: Array<{ tenantId: string; purchaseOrderId: string; purchaseOrder: Scope & { id: string } }>): void {
  if (!rows.length) return;
  if (scope.purchaseOrderId || !scope.projectId || rows.length < 2 || rows.some(row => {
    const order = row.purchaseOrder;
    return row.tenantId !== scope.tenantId || order.id !== row.purchaseOrderId || order.tenantId !== scope.tenantId ||
      order.companyId !== scope.companyId || order.projectId !== scope.projectId ||
      order.supplierContactId !== scope.supplierContactId || order.currency !== scope.currency;
  })) throw new ServiceError("CONFLICT", "Las órdenes de origen deben corresponder a la misma empresa, obra, moneda y proveedor de la factura.");
}

type OriginLine = { purchaseOrderLineId: string | null; purchaseOrderLine?: { purchaseOrderId: string } | null };

export function assertAllocatedLines(allocations: { purchaseOrderId: string }[], lines: OriginLine[]) {
  if (!allocations.length) return;
  const covered = new Set(lines.map(line => line.purchaseOrderLine?.purchaseOrderId));
  if (covered.size !== allocations.length || lines.some(line => !line.purchaseOrderLineId) ||
      allocations.some(row => !covered.has(row.purchaseOrderId))) {
    throw new ServiceError("CONFLICT", "Los ítems de la factura no corresponden exactamente a sus órdenes de origen.");
  }
}

export function assertPerceptionTotal(rows: OrderPerception[], expected: Prisma.Decimal): void {
  let total = new Prisma.Decimal(0);
  for (const row of rows) {
    const amount = new Prisma.Decimal(row.perceptionAmount);
    if (!amount.isFinite() || amount.isNegative() || amount.decimalPlaces() > 2) {
      throw new ServiceError("VALIDATION", "Ingresá una percepción no negativa con hasta dos decimales por orden.");
    }
    total = total.plus(amount);
  }
  if (!total.equals(expected)) throw new ServiceError("CONFLICT", "La suma por OC debe coincidir con la percepción de la factura.");
}

/** Called with the project locked, also used by the automatic draft from a receipt. */
export async function assertConsolidatedCoverage(tx: Prisma.TransactionClient, scope: Scope, allocations: OrderPerception[], lines: Line[], excludeInvoiceId?: string) {
  const ids = allocations.map(row => row.purchaseOrderId).sort();
  if (ids.length < 2 || new Set(ids).size !== ids.length || !scope.projectId || scope.purchaseOrderId) {
    throw new ServiceError("VALIDATION", "Una factura consolidada requiere al menos dos órdenes distintas y un origen por renglón.");
  }
  await assertOrderAllocationModules(tx, scope.tenantId);
  return assertReceiptCoverage(tx, scope, ids, lines, excludeInvoiceId);
}

/** Importing prices and quantities requires the same access as the OC picker.
 * This does not gate the billing summary or editing an existing invoice header. */
export function assertInvoiceOrderSelectionRole(ctx: ServiceContext) {
  if (!canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Necesitás acceso a Compras para seleccionar una orden de compra.");
  }
}

export async function assertInvoiceOrderSelection(tx: Prisma.TransactionClient, ctx: ServiceContext) {
  assertInvoiceOrderSelectionRole(ctx);
  await assertOrderAllocationModules(tx, ctx.tenantId);
}

export async function assertOrderAllocationModules(tx: Prisma.TransactionClient, tenantId: string) {
  const settings = await tx.tenantModuleSetting.findMany({ where: { tenantId }, select: { moduleKey: true, isEnabled: true } });
  const gate = createTenantModuleGate(new Map(settings.map(row => [row.moduleKey, row.isEnabled])));
  assertTenantModuleEnabledWithGate(gate, "AP");
  assertTenantModuleEnabledWithGate(gate, "PROCUREMENT");
}

/** A single-order writer must respect reservations from a consolidated draft or invoice, too. */
export async function assertRemainingSharedCoverage(tx: Prisma.TransactionClient, scope: Scope, lines: Line[], excludeInvoiceId?: string) {
  if (!scope.purchaseOrderId) return;
  const active = await tx.supplierInvoiceOrderAllocation.findFirst({ where: { tenantId: scope.tenantId, purchaseOrderId: scope.purchaseOrderId,
    invoice: { status: { in: ["DRAFT", "ISSUED"] } } }, select: { invoiceId: true } });
  if (active) await assertReceiptCoverage(tx, scope, [scope.purchaseOrderId], lines, excludeInvoiceId);
}

export async function lockBillingOrders(tx: Prisma.TransactionClient, tenantId: string, ids: string[]) {
  await tx.$queryRaw`SELECT id FROM purchase_orders WHERE "tenantId" = ${tenantId} AND id = ANY(${ids}::text[]) ORDER BY id FOR UPDATE`;
}

export async function assertReceiptCoverage(tx: Prisma.TransactionClient, scope: Scope, ids: string[], lines: Line[], excludeInvoiceId?: string) {
  await lockBillingOrders(tx, scope.tenantId, ids);
  const orders = await tx.purchaseOrder.findMany({ where: { id: { in: ids }, tenantId: scope.tenantId }, include: {
    ...procurementOrderParentScopeInclude, lines: { include: procurementOrderLineScopeInclude },
    receipts: { where: { status: "CONFIRMED" }, include: { lines: true } },
  } });
  if (orders.length !== ids.length) throw new ServiceError("NOT_FOUND", "No se encontraron todas las órdenes de origen.");
  if (orders.some(order => order.companyId !== scope.companyId || order.projectId !== scope.projectId ||
      order.currency !== scope.currency || order.supplierContactId !== scope.supplierContactId)) {
    throw new ServiceError("CONFLICT", "Las órdenes deben tener la misma empresa, obra, moneda y proveedor que la factura.");
  }
  const originLines = new Map(orders.flatMap(order => order.lines).map(line => [line.id, line]));
  const requested = new Map<string, Prisma.Decimal>();
  for (const line of lines) {
    const id = line.purchaseOrderLineId;
    const origin = id ? originLines.get(id) : null;
    const quantity = new Prisma.Decimal(line.quantity);
    if (!id || !origin || !quantity.gt(0) || !origin.wbsNodeId || line.wbsNodeId !== origin.wbsNodeId) {
      throw new ServiceError("CONFLICT", "Cada renglón debe identificar un ítem de las órdenes elegidas con su partida y una cantidad positiva.");
    }
    requested.set(id, (requested.get(id) ?? new Prisma.Decimal(0)).plus(quantity));
  }
  const other = { documentKind: "INVOICE" as const, status: { in: ["DRAFT", "ISSUED"] as ("DRAFT" | "ISSUED")[] },
    ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}) };
  const otherInvoices = await tx.supplierInvoice.findMany({ where: { ...other, OR: [
    { purchaseOrderId: { in: ids } }, { orderAllocations: { some: { purchaseOrderId: { in: ids } } } },
    { lines: { some: { purchaseOrderLineId: { in: [...requested.keys()] } } } },
  ] }, select: { ...orderAllocationScopeSelect, orderAllocations: orderAllocationInclude,
    lines: { select: { quantity: true, purchaseOrderLineId: true, purchaseOrderLine: { select: { purchaseOrderId: true } } } } } });
  const used = new Map<string, Prisma.Decimal>();
  for (const invoice of otherInvoices) {
    assertAllocationOrigins(invoice, invoice.orderAllocations);
    assertAllocatedLines(invoice.orderAllocations, invoice.lines);
    if (invoice.tenantId !== scope.tenantId || invoice.companyId !== scope.companyId || invoice.projectId !== scope.projectId ||
        invoice.currency !== scope.currency || invoice.supplierContactId !== scope.supplierContactId) {
      throw new ServiceError("CONFLICT", "La cobertura previa tiene un origen incompatible.");
    }
    const origins = new Set(invoice.orderAllocations.map(row => row.purchaseOrderId));
    if (invoice.purchaseOrderId) origins.add(invoice.purchaseOrderId);
    for (const line of invoice.lines) {
      if (!line.purchaseOrderLineId || !line.purchaseOrderLine || !origins.has(line.purchaseOrderLine.purchaseOrderId)) {
        throw new ServiceError("CONFLICT", "Revisá la factura previa que carece de cobertura comprobable por renglón.");
      }
      const id = line.purchaseOrderLineId;
      used.set(id, (used.get(id) ?? new Prisma.Decimal(0)).plus(line.quantity));
    }
  }
  for (const order of orders) {
    assertPurchaseOrderRelations(order);
    if (!PO_INVOICE_LINKABLE_STATUSES.some(status => status === order.status) || !order.lines.some(item => requested.has(item.id))) {
      throw new ServiceError("CONFLICT", "Cada orden debe estar vigente y aportar al menos un renglón.");
    }
    const received = new Map<string, Prisma.Decimal>();
    for (const receipt of order.receipts) {
      if (receipt.projectId !== scope.projectId || receipt.tenantId !== scope.tenantId || receipt.companyId !== scope.companyId ||
          receipt.supplierContactId !== scope.supplierContactId) throw new ServiceError("CONFLICT", "La recepción tiene un origen incompatible.");
      for (const item of receipt.lines) {
        if (!order.lines.some(line => line.id === item.purchaseOrderLineId)) throw new ServiceError("CONFLICT", "Un renglón de recepción pertenece a otra orden.");
        received.set(item.purchaseOrderLineId, (received.get(item.purchaseOrderLineId) ?? new Prisma.Decimal(0)).plus(item.quantityReceived));
      }
    }
    for (const line of order.lines) {
      const qty = requested.get(line.id);
      if (!qty) continue;
      const confirmed = received.get(line.id) ?? new Prisma.Decimal(0);
      if (!confirmed.eq(line.receivedQuantity) || qty.plus(used.get(line.id) ?? 0).gt(confirmed)) {
        throw new ServiceError("CONFLICT", "La cantidad supera lo recibido disponible después de las facturas emitidas y en borrador.");
      }
    }
  }
}

export const orderAllocationScopeSelect = {
  tenantId: true, companyId: true, projectId: true, supplierContactId: true, currency: true, purchaseOrderId: true,
} as const;
