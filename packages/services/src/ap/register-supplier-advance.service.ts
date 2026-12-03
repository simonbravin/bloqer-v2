import { Prisma, prisma, type SupplierAdvance } from "@bloqer/database";
import { productCalendarDateUtc } from "@bloqer/utils";
import {
  refundSupplierAdvanceSchema, registerSupplierAdvanceSchema, type RefundSupplierAdvanceInput, type RegisterSupplierAdvanceInput,
} from "@bloqer/validators";
import { ensureDraftJournalFromTreasuryMovement } from "../accounting/accounting-auto-draft.service";
import { assertJournalAllowsOperationalCancel, cancelDraftJournalOnOperationalCancel } from "../accounting/accounting-cancel-sync.service";
import { log } from "../audit/audit.service";
import { isCrossCompany } from "../company-scope";
import { assertProjectAllowsOperationalMutation, lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { getAccountBalance } from "../treasury/balance.service";
import { computeTreasuryFxSnapshot } from "../treasury/treasury-fx";
import { assertPeriodOpenUnderCompanyLock, assertTreasuryAccountCanReverse, assertTreasuryPeriodsOpenUnderCompanyLocks, lockTreasuryAccountRow } from "../treasury/treasury-write-locks";
import { ServiceError, type ServiceContext } from "../types";
import { canRegisterApPayment } from "./ap-access";
import { parseApInput, requireApCancellationReason } from "./ap-input";
import { assertApTransactionModules } from "./ap-integrity";
import { assertOrderAllocationModules } from "./invoice-order-allocations";
import { assertPurchaseOrderLinkableForAp } from "./supplier-invoice.service";

const txOptions = { maxWait: 10_000, timeout: 30_000 };
const conflict = (message: string) => new ServiceError("CONFLICT", message);
const missing = () => new ServiceError("NOT_FOUND", "No se encontró el anticipo en esta obra y empresa.");
const differentOperation = () => conflict("Esta referencia de envío ya corresponde a otra operación.");

async function authorize(projectId: string, ctx: ServiceContext) {
  if (!canRegisterApPayment(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permiso para operar anticipos a proveedor.");
  await assertProjectAllowsOperationalMutation(projectId, ctx);
}
async function lockScope(tx: Prisma.TransactionClient, projectId: string, ctx: ServiceContext) {
  await lockProjectForOperationalMutation(tx, projectId, ctx);
  await assertOrderAllocationModules(tx, ctx.tenantId);
  await assertApTransactionModules(tx, ctx, true);
}
async function lockAccount(tx: Prisma.TransactionClient, id: string, scope: { tenantId: string; companyId: string; currency: string }) {
  await lockTreasuryAccountRow(tx, id, scope.tenantId);
  const account = await tx.treasuryAccount.findFirst({ where: { id, tenantId: scope.tenantId } });
  if (!account || (account.companyId && account.companyId !== scope.companyId)) throw new ServiceError("NOT_FOUND", "La cuenta no pertenece a la empresa.");
  if (account.status !== "ACTIVE" || account.currency !== scope.currency) throw conflict("La cuenta debe estar activa y tener la moneda de la orden.");
}
async function loadAdvance(tx: Prisma.TransactionClient, projectId: string, id: string, ctx: ServiceContext) {
  const advance = await tx.supplierAdvance.findFirst({
    where: { id, projectId, tenantId: ctx.tenantId, ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      company: { tenantId: ctx.tenantId }, supplierContact: { tenantId: ctx.tenantId }, account: { tenantId: ctx.tenantId },
      purchaseOrder: { tenantId: ctx.tenantId, projectId } },
    include: { purchaseOrder: { select: { number: true, companyId: true, supplierContactId: true, currency: true } } },
  });
  if (!advance || advance.purchaseOrder.companyId !== advance.companyId || advance.purchaseOrder.currency !== advance.currency ||
      advance.purchaseOrder.supplierContactId !== advance.supplierContactId) throw missing();
  return advance;
}
function audit(tx: Prisma.TransactionClient, ctx: ServiceContext, advance: SupplierAdvance, action: string, after: Prisma.InputJsonObject) {
  return log({ action, entityType: "SupplierAdvance", entityId: advance.id, tenantId: ctx.tenantId, projectId: advance.projectId,
    companyId: advance.companyId, actorUserId: ctx.actorUserId, after, ipAddress: ctx.ipAddress }, tx);
}

export async function registerSupplierAdvance(input: RegisterSupplierAdvanceInput, ctx: ServiceContext) {
  const data = parseApInput(registerSupplierAdvanceSchema, input);
  await authorize(data.projectId, ctx);
  const amount = new Prisma.Decimal(data.amount);
  const fx = computeTreasuryFxSnapshot(data.currency, amount, data.fxRate);
  const date = new Date(data.paymentDate);
  const result = await prisma.$transaction(async tx => {
    await lockScope(tx, data.projectId, ctx);
    const order = await tx.purchaseOrder.findFirst({
      where: { id: data.purchaseOrderId, projectId: data.projectId, tenantId: ctx.tenantId, supplierContactId: data.supplierContactId,
        currency: data.currency, company: { tenantId: ctx.tenantId }, supplierContact: { tenantId: ctx.tenantId } },
      select: { companyId: true, status: true, number: true },
    });
    if (!order || isCrossCompany(order.companyId, ctx)) throw new ServiceError("NOT_FOUND", "La OC no corresponde a la obra, empresa, proveedor y moneda indicados.");
    const scope = { tenantId: ctx.tenantId, companyId: order.companyId, projectId: data.projectId };
    const previous = await tx.supplierAdvance.findUnique({ where: { tenantId_idempotencyKey: { tenantId: ctx.tenantId, idempotencyKey: data.idempotencyKey } } });
    if (previous) {
      if (previous.cancelledAt || previous.projectId !== data.projectId || previous.companyId !== order.companyId || previous.purchaseOrderId !== data.purchaseOrderId ||
          previous.supplierContactId !== data.supplierContactId || previous.accountId !== data.accountId || previous.createdBy !== ctx.actorUserId ||
          previous.paymentDate.getTime() !== date.getTime() || previous.currency !== data.currency || !previous.amount.eq(amount) ||
          !previous.fxRate.eq(fx.fxRate) || previous.notes !== (data.notes || null)) throw differentOperation();
      const out = await tx.accountMovement.findFirstOrThrow({ where: { ...scope, sourceType: "SUPPLIER_ADVANCE", sourceId: previous.id,
        type: "OUTFLOW", status: { in: ["CONFIRMED", "RECONCILED"] }, accountId: previous.accountId, amount } });
      return { id: previous.id, movementId: out.id };
    }
    assertPurchaseOrderLinkableForAp(order.status);
    await assertPeriodOpenUnderCompanyLock(tx, { ...scope, date });
    await lockAccount(tx, data.accountId, { ...scope, currency: data.currency });
    if ((await getAccountBalance(data.accountId, tx)).lt(amount)) throw conflict("Saldo insuficiente en la cuenta de origen.");
    const advance = await tx.supplierAdvance.create({ data: { ...scope, purchaseOrderId: data.purchaseOrderId, supplierContactId: data.supplierContactId,
      accountId: data.accountId, paymentDate: date, currency: data.currency, amount, ...fx, notes: data.notes || null, idempotencyKey: data.idempotencyKey,
      createdBy: ctx.actorUserId, updatedBy: ctx.actorUserId } });
    const movement = await tx.accountMovement.create({ data: { ...scope, accountId: data.accountId, sourceType: "SUPPLIER_ADVANCE", sourceId: advance.id,
      type: "OUTFLOW", status: "CONFIRMED", movementDate: date, currency: data.currency, amount, ...fx, createdBy: ctx.actorUserId,
      description: `Anticipo a proveedor · OC-${String(order.number).padStart(3, "0")}` } });
    await audit(tx, ctx, advance, "supplier_advance.registered", { movementId: movement.id, purchaseOrderId: data.purchaseOrderId, amount: amount.toFixed(2) });
    return { id: advance.id, movementId: movement.id };
  }, txOptions);
  await ensureDraftJournalFromTreasuryMovement(result.movementId, ctx);
  return result;
}

export async function refundSupplierAdvance(projectId: string, id: string, input: RefundSupplierAdvanceInput, ctx: ServiceContext) {
  const data = parseApInput(refundSupplierAdvanceSchema, input);
  await authorize(projectId, ctx);
  const date = new Date(data.refundDate);
  const amount = new Prisma.Decimal(data.amount);
  const result = await prisma.$transaction(async tx => {
    await lockScope(tx, projectId, ctx);
    const advance = await loadAdvance(tx, projectId, id, ctx);
    const scope = { tenantId: ctx.tenantId, companyId: advance.companyId, projectId };
    const fx = computeTreasuryFxSnapshot(advance.currency, amount, data.fxRate);
    const description = `Devolución de anticipo OC-${String(advance.purchaseOrder.number).padStart(3, "0")} · ${data.reference}`;
    const previous = await tx.accountMovement.findFirst({ where: { tenantId: ctx.tenantId, idempotencyKey: data.idempotencyKey } });
    if (previous) {
      if (previous.sourceType !== "SUPPLIER_ADVANCE" || previous.sourceId !== id || previous.type !== "INFLOW" || previous.status === "CANCELLED" ||
          previous.companyId !== advance.companyId || previous.projectId !== projectId || previous.accountId !== advance.accountId ||
          previous.createdBy !== ctx.actorUserId || previous.movementDate.getTime() !== date.getTime() || previous.description !== description ||
          !previous.amount.eq(amount) || !previous.fxRate?.eq(fx.fxRate)) throw differentOperation();
      return { id, movementId: previous.id };
    }
    if (advance.cancelledAt || date < advance.paymentDate) throw conflict("Revisá la fecha y el estado del anticipo.");
    if (advance.amount.minus(advance.appliedAmount).minus(advance.refundedAmount).lt(amount)) throw conflict("La devolución supera el saldo disponible del anticipo.");
    await assertPeriodOpenUnderCompanyLock(tx, { ...scope, date });
    await lockAccount(tx, advance.accountId, advance);
    const movement = await tx.accountMovement.create({ data: { ...scope, accountId: advance.accountId, sourceType: "SUPPLIER_ADVANCE", sourceId: id,
      type: "INFLOW", status: "CONFIRMED", movementDate: date, currency: advance.currency, amount, ...fx, description,
      createdBy: ctx.actorUserId, idempotencyKey: data.idempotencyKey } });
    await tx.supplierAdvance.update({ where: { id }, data: { refundedAmount: { increment: amount }, updatedBy: ctx.actorUserId } });
    await audit(tx, ctx, advance, "supplier_advance.refunded", { movementId: movement.id, amount: amount.toFixed(2), reference: data.reference });
    return { id, movementId: movement.id };
  }, txOptions);
  await ensureDraftJournalFromTreasuryMovement(result.movementId, ctx);
  return result;
}

/** Reverses an erroneous registration or refund; a real bank refund has its own confirmed inflow. */
export async function reverseSupplierAdvanceMovement(projectId: string, id: string, movementId: string, reason: string, ctx: ServiceContext) {
  await authorize(projectId, ctx);
  const motive = requireApCancellationReason("CONFIRMED", reason)!;
  if (motive.length > 2000) throw new ServiceError("VALIDATION", "El motivo admite hasta 2000 caracteres.");
  return prisma.$transaction(async tx => {
    await lockScope(tx, projectId, ctx);
    const advance = await loadAdvance(tx, projectId, id, ctx);
    const scope = { companyId: advance.companyId, projectId, tenantId: ctx.tenantId };
    const movement = await tx.accountMovement.findFirst({ where: { ...scope, id: movementId, accountId: advance.accountId, currency: advance.currency,
      sourceType: "SUPPLIER_ADVANCE", sourceId: id, type: { in: ["INFLOW", "OUTFLOW"] } }, include: { reconciliationMatches: { select: { id: true }, take: 1 } } });
    if (!movement) throw missing();
    if (movement.status === "CANCELLED") return { id };
    await assertTreasuryPeriodsOpenUnderCompanyLocks(tx, ctx.tenantId, [
      { companyId: advance.companyId, date: movement.movementDate },
      { companyId: advance.companyId, date: productCalendarDateUtc() },
    ]);
    await assertTreasuryAccountCanReverse(tx, advance.accountId, ctx.tenantId);
    if (movement.status === "RECONCILED" || movement.reconciliationMatches.length) throw conflict("La conciliación bancaria vincula este movimiento. Revisá el extracto antes de revertirlo.");
    const out = movement.type === "OUTFLOW";
    if (out && (!advance.appliedAmount.isZero() || !advance.refundedAmount.isZero())) throw conflict("Revertí las aplicaciones y devoluciones vigentes antes de anular el anticipo.");
    if (!out && (advance.refundedAmount.lt(movement.amount) || (await getAccountBalance(advance.accountId, tx)).lt(movement.amount))) throw conflict("El saldo disponible no permite revertir esta devolución.");
    const journal = { ...scope, sourceType: out ? "TREASURY_OUTFLOW" as const : "TREASURY_INFLOW" as const, sourceId: movementId, sourceLabel: "anticipo" };
    await assertJournalAllowsOperationalCancel(ctx, journal, tx);
    const changed = await tx.accountMovement.updateMany({ where: { id: movementId, status: "CONFIRMED", reconciliationMatches: { none: {} } }, data: { status: "CANCELLED" } });
    if (changed.count !== 1) throw conflict("El movimiento cambió durante la reversión.");
    await tx.supplierAdvance.update({ where: { id }, data: out ? { cancelledAt: new Date(), cancelledBy: ctx.actorUserId, cancellationReason: motive, updatedBy: ctx.actorUserId } :
      { refundedAmount: { decrement: movement.amount }, updatedBy: ctx.actorUserId } });
    await cancelDraftJournalOnOperationalCancel(ctx, journal, tx);
    await audit(tx, ctx, advance, out ? "supplier_advance.cancelled" : "supplier_advance.refund_reversed", { movementId, reason: motive });
    return { id };
  }, txOptions);
}
