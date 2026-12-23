import { createHash } from "node:crypto";
import { Prisma, prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { purchaseOrderClosureInputSchema, type PurchaseOrderClosureInput } from "@bloqer/validators";
import { serializeMoney } from "@bloqer/utils";
import { assertApPayableMatchesInvoice } from "../ap/ap-integrity";
import { orderAllocationInclude } from "../ap/invoice-order-allocations";
import { assertBillingInvoiceScope, coverageForOrder } from "../ap/purchase-order-invoice-coverage";
import { assertProductUnitCompatible } from "../inventory/product-unit";
import { assertProjectAllowsOperationalMutation } from "../project/project-operational-guard";
import { assertCurrentDocumentActor, requireProjectAccess } from "../security/access";
import { assertApTenantModule, assertProcurementTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { ServiceError, type ServiceContext } from "../types";
import { auditProcurement } from "./procurement-audit";
import { canViewProcurementProjectArea } from "./procurement-access";
import { assertCurrentProcurementAccess, getCompanyProcurementSettings, lockProcurementDocumentSettings, type CompanyProcurementSettingsView } from "./company-procurement-settings.service";
import { lockReviewedPurchaseOrder } from "./procurement-document-review";
import { getPurchaseOrderApprovalAvailability } from "./purchase-order-approval-policy";
import { calculatePurchaseOrderClosure, closureLineSnapshotSchema, closureSnapshotSchema } from "./purchase-order-closure-calc";
import { assertPurchaseOrderRelations, procurementOrderParentScopeInclude } from "./procurement-wbs";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const historyInclude = { closedBy: { select: { name: true } }, reopenedBy: { select: { name: true } }, lines: { orderBy: { purchaseOrderLineId: "asc" as const } } } as const;
type HistoryRow = Prisma.PurchaseOrderClosureGetPayload<{ include: typeof historyInclude }>;
function historyView(row: HistoryRow) {
  return {
    id: row.id, closedAt: row.closedAt.toISOString(), closedByName: row.closedBy.name ?? "Usuario", reason: row.reason,
    reopenedAt: row.reopenedAt?.toISOString() ?? null, reopenedByName: row.reopenedBy?.name ?? null, reopenReason: row.reopenReason,
    currency: row.currency, amounts: closureSnapshotSchema.parse(row.amountsSnapshot),
    lines: row.lines.map(l => ({ purchaseOrderLineId: l.purchaseOrderLineId, originalQuantity: l.originalQuantity.toFixed(4), receivedQuantity: l.receivedQuantity.toFixed(4), closedQuantity: l.closedQuantity.toFixed(4), retainedQuantity: l.retainedQuantity.toFixed(4), amounts: closureLineSnapshotSchema.parse(l.amountsSnapshot) })),
  };
}
export type PurchaseOrderClosureHistoryItem = ReturnType<typeof historyView>;

async function loadOrder(id: string, ctx: ServiceContext, db: Prisma.TransactionClient) {
  await assertProcurementTenantModule(ctx);
  if (!canViewProcurementProjectArea(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permisos para consultar esta OC");
  const po = await db.purchaseOrder.findFirst({ where: { id, tenantId: ctx.tenantId, ...(ctx.companyId ? { companyId: ctx.companyId } : {}) }, include: {
    ...procurementOrderParentScopeInclude,
    purchaseRequest: { select: { tenantId: true, companyId: true, projectId: true, requestedByUserId: true } },
    lines: { ...procurementOrderParentScopeInclude.lines, orderBy: { id: "asc" } },
  } });
  if (!po) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  const project = await requireProjectAccess(po.projectId, ctx);
  if (project.companyId && project.companyId !== po.companyId) throw new ServiceError("CONFLICT", "La OC y la obra pertenecen a distintas empresas");
  assertPurchaseOrderRelations(po);
  return po;
}
export async function getPurchaseOrderClosureHistory(id: string, ctx: ServiceContext) {
  const po = await loadOrder(id, ctx, prisma);
  const rows = await prisma.purchaseOrderClosure.findMany({ where: { tenantId: ctx.tenantId, companyId: po.companyId, projectId: po.projectId, purchaseOrderId: po.id }, include: historyInclude, orderBy: [{ closedAt: "desc" }, { id: "desc" }] });
  return rows.map(historyView);
}

async function review(
  id: string,
  action: "close" | "reopen",
  ctx: ServiceContext,
  db: Prisma.TransactionClient,
  lockedSettings?: CompanyProcurementSettingsView,
) {
  const po = await loadOrder(id, ctx, db);
  await assertApTenantModule(ctx);
  if (!ctx.roles.some(r => r === "OWNER" || r === "ADMIN") || !can(ctx.roles, "VIEW", "AP")) throw new ServiceError("FORBIDDEN", "Cerrar o reabrir requiere administración y acceso a las obligaciones de la OC");
  await assertProjectAllowsOperationalMutation(po.projectId, ctx);
  // Mutations already revalidate the actor and the active company while locking settings.
  if (!lockedSettings) await assertCurrentDocumentActor(db, ctx, po);
  const settings = lockedSettings ?? await getCompanyProcurementSettings(po.companyId, ctx, db);
  // Reuse the original approval policy, evaluating authorization rather than its SUBMITTED UI-state gate.
  const policy = getPurchaseOrderApprovalAvailability(settings, { ...po, status: "SUBMITTED", purchaseRequestRequestedByUserId: po.purchaseRequest?.requestedByUserId }, ctx);
  if (!policy.canApprove) throw new ServiceError("FORBIDDEN", policy.approvalBlockedReason ?? "La política actual no permite autorizar esta OC");
  const active = await db.purchaseOrderClosure.findFirst({ where: { tenantId: ctx.tenantId, purchaseOrderId: po.id, reopenedAt: null }, include: historyInclude });
  const receipts = await db.purchaseReceipt.findMany({ where: { purchaseOrderId: po.id }, include: { lines: { orderBy: { id: "asc" } } }, orderBy: { id: "asc" } });
  const received = new Map<string, Prisma.Decimal>();
  const poLines = new Map(po.lines.map(l => [l.id, l]));
  for (const receipt of receipts) {
    if (receipt.tenantId !== po.tenantId || receipt.companyId !== po.companyId || receipt.projectId !== po.projectId || receipt.supplierContactId !== po.supplierContactId) throw new ServiceError("CONFLICT", "Una recepción tiene relaciones inconsistentes con la OC");
    for (const line of receipt.lines) {
      const original = poLines.get(line.purchaseOrderLineId);
      if (!original || !line.quantityReceived.gt(0)) throw new ServiceError("CONFLICT", "Revisá las unidades y líneas de las recepciones de la OC");
      if (receipt.status === "CONFIRMED") received.set(original.id, (received.get(original.id) ?? new Prisma.Decimal(0)).add(line.quantityReceived));
    }
  }
  if (po.lines.some(l => !l.receivedQuantity.equals(received.get(l.id) ?? 0))) throw new ServiceError("CONFLICT", "La cantidad recibida de la OC no coincide con las recepciones confirmadas");
  const products = await db.product.findMany({ where: { id: { in: po.lines.flatMap(l => l.productId ? [l.productId] : []) }, tenantId: ctx.tenantId }, select: { id: true, unit: true, companyId: true } });
  for (const line of po.lines) if (line.productId) {
    const product = products.find(p => p.id === line.productId);
    if (!product || (product.companyId && product.companyId !== po.companyId)) throw new ServiceError("CONFLICT", "El producto no pertenece a la empresa de la OC");
    assertProductUnitCompatible(product.unit, line.unit);
  }
  const snapshot = calculatePurchaseOrderClosure(po);
  const direct = await db.supplierInvoice.findMany({
    where: { tenantId: po.tenantId, purchaseOrderId: po.id }, select: { id: true },
  });
  // A consolidated invoice belongs to every assigned OC. Its notes carry the
  // specific OC, and the shared payable always remains one document-level debt.
  const invoices = await db.supplierInvoice.findMany({
    where: { tenantId: po.tenantId, OR: [
      { purchaseOrderId: po.id },
      { orderAllocations: { some: { tenantId: po.tenantId, purchaseOrderId: po.id } } },
      { referencedSupplierInvoiceId: { in: direct.map(i => i.id) } },
    ] },
    include: {
      lines: { orderBy: { id: "asc" }, include: { purchaseOrderLine: { select: { purchaseOrderId: true } } } },
      orderAllocations: orderAllocationInclude, payable: true,
    },
    orderBy: { id: "asc" },
  });
  for (const invoice of invoices) {
    assertBillingInvoiceScope(invoice, po);
    if (invoice.purchaseOrderId && invoice.purchaseOrderId !== po.id) {
      throw new ServiceError("CONFLICT", "Una factura o nota tiene relaciones inconsistentes con la OC");
    }
    if (invoice.payable) assertApPayableMatchesInvoice(invoice.payable, invoice, invoice.status !== "CANCELLED");
  }
  const activeInvoices = invoices.filter(invoice => invoice.status !== "CANCELLED");
  const billed = activeInvoices.reduce((sum, invoice) =>
    invoice.documentKind === "INVOICE" && invoice.currency === po.currency
      ? sum.plus(coverageForOrder(invoice, po.id).amount)
      : sum, new Prisma.Decimal(0));
  const drafts = receipts.filter(r => r.status === "DRAFT");
  const sharedInvoice = activeInvoices.some(invoice => invoice.orderAllocations.length > 0);
  const blockedReason = sharedInvoice ? "Revisá la factura de varias órdenes antes de cerrar o reabrir el saldo en el piloto." : action === "close"
    ? active ? "El saldo de esta OC ya está cerrado" : !["CONFIRMED", "PARTIALLY_RECEIVED"].includes(po.status) ? "Solo podés cerrar una OC confirmada o parcialmente recibida" : drafts.length ? "Confirmá o anulá las recepciones en borrador antes de cerrar" : !snapshot.lines.some(l => new Prisma.Decimal(l.closedQuantity).gt(0)) ? "Esta OC no tiene cantidades pendientes de entrega" : null
    : !active ? "Esta OC no tiene un cierre vigente" : null;
  const reviewFingerprint = hash({ action, po, active, receipts, invoices, settings, actor: ctx.actorUserId, roles: [...ctx.roles].sort() });
  return {
    po, snapshot, active,
    preview: {
      purchaseOrderId: po.id, action, currency: po.currency, reviewFingerprint, blockedReason,
      amounts: active ? closureSnapshotSchema.parse(active.amountsSnapshot) : snapshot.amountsSnapshot,
      lines: snapshot.lines.map(l => ({ ...l, description: poLines.get(l.purchaseOrderLineId)!.description, unit: poLines.get(l.purchaseOrderLineId)!.unit })),
      draftReceipts: drafts.map(r => ({ id: r.id, number: r.number })),
      warnings: [
        "Las obligaciones se conservan. Revisá los comprobantes aunque el saldo físico quede cerrado.",
        ...(billed.gt(new Prisma.Decimal(snapshot.amountsSnapshot.retained.subtotal).add(snapshot.amountsSnapshot.retained.taxAmount)) ? ["Las facturas y borradores vinculados superan el importe retenido por lo recibido. Cerrar no reduce esa facturación ni su deuda."] : []),
        ...(invoices.some(i => i.status !== "CANCELLED" && i.lines.some(l => !l.purchaseOrderLineId)) ? ["Hay comprobantes sin vínculo completo por renglón; revisá la cobertura de lo recibido."] : []),
      ],
      invoices: activeInvoices.map(i => ({
        id: i.id, number: i.number, documentKind: i.documentKind, status: i.status, currency: i.currency,
        totalAmount: serializeMoney(i.totalAmount.toString()),
        orderAmount: i.orderAllocations.length ? serializeMoney(coverageForOrder(i, po.id).amount.toString()) : null,
        unlinkedLines: i.lines.some(l => !l.purchaseOrderLineId),
        outstandingAmount: i.payable && i.payable.status !== "CANCELLED"
          ? serializeMoney(Prisma.Decimal.max(0, i.payable.originalAmount.sub(i.payable.paidAmount).sub(i.payable.creditedAmount).sub(i.payable.advanceAppliedAmount)).toString())
          : null,
      })),
    },
  };
}
export type PurchaseOrderClosurePreview = Awaited<ReturnType<typeof review>>["preview"];
export async function previewPurchaseOrderClosure(id: string, ctx: ServiceContext): Promise<PurchaseOrderClosurePreview> { return (await review(id, "close", ctx, prisma)).preview; }
export async function previewPurchaseOrderReopening(id: string, ctx: ServiceContext): Promise<PurchaseOrderClosurePreview> { return (await review(id, "reopen", ctx, prisma)).preview; }

async function mutate(raw: PurchaseOrderClosureInput, action: "close" | "reopen", ctx: ServiceContext) {
  const parsed = purchaseOrderClosureInputSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("VALIDATION", parsed.error.issues[0]?.message ?? "Datos inválidos");
  const input = parsed.data;
  const initial = await loadOrder(input.purchaseOrderId, ctx, prisma);
  const requestHash = hash({ ...input, action, actor: ctx.actorUserId });
  try {
    return await prisma.$transaction(async tx => {
      const settings = await lockProcurementDocumentSettings(tx, initial, ctx);
      await lockReviewedPurchaseOrder(tx, initial);
      await assertCurrentProcurementAccess(tx, initial, ctx);
      // Recheck all current authorization even when recovering a prior committed response.
      const current = await review(initial.id, action, ctx, tx, settings);
      const existing = await tx.purchaseOrderClosure.findFirst({ where: { tenantId: ctx.tenantId, ...(action === "close" ? { requestKey: input.requestKey } : { reopenRequestKey: input.requestKey }) }, include: historyInclude });
      if (existing) {
        if (existing.purchaseOrderId !== initial.id || (action === "close" ? existing.requestHash : existing.reopenRequestHash) !== requestHash) throw new ServiceError("CONFLICT", "La clave de operación ya se usó con otra solicitud");
        return { operation: historyView(existing), activeClosureId: current.active?.id ?? null, recovered: true };
      }
      if (current.preview.blockedReason) throw new ServiceError("CONFLICT", current.preview.blockedReason);
      if (input.reviewFingerprint !== current.preview.reviewFingerprint) throw new ServiceError("CONFLICT", "Cambió la OC, sus recepciones, facturas o política. Actualizá la revisión antes de confirmar.");
      const now = new Date();
      let result: HistoryRow;
      if (action === "close") {
        result = await tx.purchaseOrderClosure.create({ data: {
          tenantId: ctx.tenantId, companyId: current.po.companyId, projectId: current.po.projectId, purchaseOrderId: current.po.id,
          requestKey: input.requestKey, requestHash, reviewFingerprint: input.reviewFingerprint, reason: input.reason, closedAt: now, closedByUserId: ctx.actorUserId,
          currency: current.po.currency, fxRate: current.po.fxRate, amountsSnapshot: current.snapshot.amountsSnapshot,
          createdBy: ctx.actorUserId, updatedBy: ctx.actorUserId,
          // Prisma supplies tenantId/purchaseOrderId through the required composite closure relation.
          lines: { create: current.snapshot.lines.map(l => ({ ...l, createdBy: ctx.actorUserId, updatedBy: ctx.actorUserId })) },
        }, include: historyInclude });
      } else {
        result = await tx.purchaseOrderClosure.update({ where: { id: current.active!.id, tenantId: ctx.tenantId, reopenedAt: null }, data: { reopenedAt: now, reopenedByUserId: ctx.actorUserId, reopenReason: input.reason, reopenRequestKey: input.requestKey, reopenRequestHash: requestHash, updatedBy: ctx.actorUserId }, include: historyInclude });
      }
      await tx.purchaseOrder.update({ where: { id: current.po.id, tenantId: ctx.tenantId }, data: { updatedAt: now, updatedBy: ctx.actorUserId } });
      await auditProcurement(ctx, action === "close" ? "purchase_order.balance_closed" : "purchase_order.balance_reopened", "PurchaseOrder", current.po.id, { companyId: current.po.companyId, projectId: current.po.projectId }, { tx, after: { closureId: result.id, released: closureSnapshotSchema.parse(result.amountsSnapshot).released, currency: result.currency } });
      return { operation: historyView(result), activeClosureId: action === "close" ? result.id : null, recovered: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2034", "P2002"].includes(error.code)) throw new ServiceError("CONFLICT", "Hubo otra operación simultánea. Recuperá el resultado con la misma clave o actualizá la revisión.");
    throw error;
  }
}
export async function closePurchaseOrderBalance(input: PurchaseOrderClosureInput, ctx: ServiceContext) { return mutate(input, "close", ctx); }
export async function reopenPurchaseOrderBalance(input: PurchaseOrderClosureInput, ctx: ServiceContext) { return mutate(input, "reopen", ctx); }
