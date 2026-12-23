import { z } from "zod";
import { Prisma, prisma, type SupplierAdvance } from "@bloqer/database";
import { productCalendarDateUtc } from "@bloqer/utils";
import {
  idempotencyKeySchema, refundSupplierAdvanceSchema, registerSupplierAdvanceSchema, type RefundSupplierAdvanceInput, type RegisterSupplierAdvanceInput,
} from "@bloqer/validators";
import { ensureDraftJournalFromTreasuryMovement } from "../accounting/accounting-auto-draft.service";
import { assertJournalAllowsOperationalCancel, cancelDraftJournalOnOperationalCancel } from "../accounting/accounting-cancel-sync.service";
import { log } from "../audit/audit.service";
import { isCrossCompany } from "../company-scope";
import { assertProjectAllowsOperationalMutation, lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { lockProjectForMutation } from "../project/project-write-lock";
import { requireProjectAccess } from "../security/access";
import { getAccountBalance } from "../treasury/balance.service";
import { computeTreasuryFxSnapshot, treasuryFxReplayMatches } from "../treasury/treasury-fx";
import { assertPeriodOpenUnderCompanyLock, assertTreasuryAccountCanReverse, assertTreasuryPeriodsOpenUnderCompanyLocks, lockTreasuryAccountRow } from "../treasury/treasury-write-locks";
import { ServiceError, type ServiceContext } from "../types";
import { canRegisterApPayment } from "./ap-access";
import { parseApInput, requireApCancellationReason } from "./ap-input";
import { assertApCashAuthority, assertApTransactionModules } from "./ap-integrity";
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
  const project = await lockProjectForOperationalMutation(tx, projectId, ctx);
  await assertApTransactionModules(tx, ctx, { procurement: true, treasury: true });
  return { ...ctx, companyId: ctx.companyId ?? project.companyId };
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
    include: { account: { select: { companyId: true, currency: true } }, purchaseOrder: { select: { number: true, companyId: true, supplierContactId: true, currency: true } } },
  });
  if (!advance || (advance.account.companyId !== null && advance.account.companyId !== advance.companyId) ||
      advance.account.currency !== advance.currency || advance.purchaseOrder.companyId !== advance.companyId || advance.purchaseOrder.currency !== advance.currency ||
      advance.purchaseOrder.supplierContactId !== advance.supplierContactId) throw missing();
  return advance;
}
function audit(tx: Prisma.TransactionClient, ctx: ServiceContext, advance: SupplierAdvance, action: string, after: Prisma.InputJsonObject) {
  return log({ action, entityType: "SupplierAdvance", entityId: advance.id, tenantId: ctx.tenantId, projectId: advance.projectId,
    companyId: advance.companyId, actorUserId: ctx.actorUserId, after, ipAddress: ctx.ipAddress }, tx);
}

const attemptSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("register"), purchaseOrderId: z.string().guid() }).strict(),
  z.object({ kind: z.literal("refund"), advanceId: z.string().guid() }).strict(),
]);
type AdvanceOperation = z.infer<typeof attemptSchema>;
type AdvanceScope = { tenantId: string; companyId: string; projectId: string };

async function assertAdvanceAuthority(tx: Prisma.TransactionClient, ctx: ServiceContext, scope: AdvanceScope) {
  await assertApCashAuthority(tx, ctx, scope, { procurement: true });
}

/** Called under the project lock. An advance stores its UUID on the document,
 * a refund on the inflow. Serialize even when two requests disagree on the
 * operation or worksite. Historical mixed-case keys are never rewritten. */
async function previousAttempt(
  tx: Prisma.TransactionClient, ctx: ServiceContext, scope: AdvanceScope, operation: AdvanceOperation, key: string,
  mode: "verify" | "post",
) {
  const intent = JSON.stringify(["supplier-advance", scope.tenantId, key]);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${intent}, 0))`;
  await assertAdvanceAuthority(tx, ctx, scope);
  // A read-only check must not disclose whether another operator or worksite
  // used the key. Posting must still reject any collision in this tenant.
  const where = {
    tenantId: scope.tenantId, idempotencyKey: { equals: key, mode: "insensitive" as const },
    ...(mode === "verify" ? { companyId: scope.companyId, projectId: scope.projectId, createdBy: ctx.actorUserId } : {}),
  };
  const [advances, movements] = await Promise.all([
    tx.supplierAdvance.findMany({ where, take: 2, select: { id: true, purchaseOrderId: true, createdBy: true, companyId: true, projectId: true } }),
    tx.accountMovement.findMany({ where, take: 2, select: {
      id: true, companyId: true, projectId: true, createdBy: true, accountId: true, movementDate: true,
      sourceId: true, sourceType: true, type: true, status: true, currency: true, amount: true,
      fxRate: true, amountArs: true, description: true,
    } }),
  ]);
  if (advances.length + movements.length === 0) return null;
  // Never guess which historic posting the operator meant if multiple rows match.
  if (advances.length + movements.length !== 1) throw differentOperation();
  const prior = advances[0] ?? movements[0]!;
  if (prior.companyId !== scope.companyId || prior.projectId !== scope.projectId || prior.createdBy !== ctx.actorUserId) throw differentOperation();
  const scopedCtx = { ...ctx, companyId: scope.companyId };
  if (operation.kind === "register") {
    const match = advances[0];
    if (!match || match.purchaseOrderId !== operation.purchaseOrderId) throw differentOperation();
    const advance = await loadAdvance(tx, scope.projectId, match.id, scopedCtx);
    const outflows = await tx.accountMovement.findMany({
      where: { ...scope, sourceType: "SUPPLIER_ADVANCE", sourceId: advance.id, type: "OUTFLOW" }, take: 2,
    });
    const movement = outflows[0];
    // A cancelled movement settles a lost acknowledgement only on an explicit
    // read. Reusing its key to post again must always be rejected.
    if (outflows.length !== 1 || !movement || !!advance.cancelledAt !== (movement.status === "CANCELLED") ||
        (movement.status === "CANCELLED" && (mode === "post" || !advance.appliedAmount.isZero() || !advance.refundedAmount.isZero())) ||
        movement.accountId !== advance.accountId || movement.createdBy !== ctx.actorUserId || movement.currency !== advance.currency ||
        movement.movementDate.getTime() !== advance.paymentDate.getTime() || !movement.amount.eq(advance.amount) ||
        !treasuryFxReplayMatches(movement, advance)) throw differentOperation();
    return { advance, movement };
  }
  const movement = movements[0];
  if (!movement || movement.sourceType !== "SUPPLIER_ADVANCE" || movement.sourceId !== operation.advanceId ||
      movement.type !== "INFLOW" || (mode === "post" && movement.status === "CANCELLED")) throw differentOperation();
  const advance = await loadAdvance(tx, scope.projectId, operation.advanceId, scopedCtx);
  if ((advance.cancelledAt && movement.status !== "CANCELLED") ||
      movement.accountId !== advance.accountId || movement.currency !== advance.currency) throw differentOperation();
  return { advance, movement };
}

/** Resolve a lost response without posting cash, even if the order has since
 * left the list of selectable orders. The action supplies the effective company. */
export async function verifySupplierAdvanceAttempt(projectId: string, operation: AdvanceOperation, key: string, ctx: ServiceContext) {
  if (!ctx.companyId || !canRegisterApPayment(ctx.roles)) throw new ServiceError("FORBIDDEN", "Revisá la empresa y los permisos de pago.");
  parseApInput(z.string().guid(), projectId);
  const scope = { tenantId: ctx.tenantId, companyId: ctx.companyId, projectId };
  const target = parseApInput(attemptSchema, operation);
  const idempotencyKey = parseApInput(idempotencyKeySchema, key).toLowerCase();
  await requireProjectAccess(projectId, ctx);
  return prisma.$transaction(async tx => {
    await lockProjectForMutation(tx, projectId, ctx.tenantId);
    const previous = await previousAttempt(tx, ctx, scope, target, idempotencyKey, "verify");
    await assertAdvanceAuthority(tx, ctx, scope);
    return previous ? { id: previous.advance.id, movementId: previous.movement.id,
      ...(previous.movement.status === "CANCELLED" ? { reversed: true } : {}) } : null;
  }, txOptions);
}

export async function registerSupplierAdvance(input: RegisterSupplierAdvanceInput, ctx: ServiceContext) {
  const data = parseApInput(registerSupplierAdvanceSchema, input);
  const idempotencyKey = data.idempotencyKey.toLowerCase();
  await authorize(data.projectId, ctx);
  const amount = new Prisma.Decimal(data.amount);
  const fx = computeTreasuryFxSnapshot(data.currency, amount, data.fxRate);
  const date = new Date(data.paymentDate);
  const result = await prisma.$transaction(async tx => {
    const lockedScope = await lockScope(tx, data.projectId, ctx);
    const order = await tx.purchaseOrder.findFirst({
      where: { id: data.purchaseOrderId, projectId: data.projectId, tenantId: ctx.tenantId, supplierContactId: data.supplierContactId,
        currency: data.currency, company: { tenantId: ctx.tenantId }, supplierContact: { tenantId: ctx.tenantId } },
      select: { companyId: true, status: true, number: true },
    });
    if (!order || isCrossCompany(order.companyId, lockedScope)) throw new ServiceError("NOT_FOUND", "La OC no corresponde a la obra, empresa, proveedor y moneda indicados.");
    const scope = { tenantId: ctx.tenantId, companyId: order.companyId, projectId: data.projectId };
    const prior = await previousAttempt(tx, ctx, scope, { kind: "register", purchaseOrderId: data.purchaseOrderId }, idempotencyKey, "post");
    if (prior) {
      const { advance, movement } = prior;
      if (advance.supplierContactId !== data.supplierContactId || advance.accountId !== data.accountId ||
          advance.paymentDate.getTime() !== date.getTime() || advance.currency !== data.currency || !advance.amount.eq(amount) ||
          !treasuryFxReplayMatches(advance, fx) || advance.notes !== (data.notes || null)) throw differentOperation();
      await assertAdvanceAuthority(tx, ctx, scope);
      return { id: advance.id, movementId: movement.id };
    }
    assertPurchaseOrderLinkableForAp(order.status);
    await assertPeriodOpenUnderCompanyLock(tx, { ...scope, date });
    await lockAccount(tx, data.accountId, { ...scope, currency: data.currency });
    await assertAdvanceAuthority(tx, ctx, scope);
    if ((await getAccountBalance(data.accountId, tx)).lt(amount)) throw conflict("Saldo insuficiente en la cuenta de origen.");
    const advance = await tx.supplierAdvance.create({ data: { ...scope, purchaseOrderId: data.purchaseOrderId, supplierContactId: data.supplierContactId,
      accountId: data.accountId, paymentDate: date, currency: data.currency, amount, ...fx, notes: data.notes || null, idempotencyKey,
      createdBy: ctx.actorUserId, updatedBy: ctx.actorUserId } });
    const movement = await tx.accountMovement.create({ data: { ...scope, accountId: data.accountId, sourceType: "SUPPLIER_ADVANCE", sourceId: advance.id,
      type: "OUTFLOW", status: "CONFIRMED", movementDate: date, currency: data.currency, amount, ...fx, createdBy: ctx.actorUserId,
      description: `Anticipo a proveedor · OC-${String(order.number).padStart(3, "0")}` } });
    await audit(tx, ctx, advance, "supplier_advance.registered", { movementId: movement.id, purchaseOrderId: data.purchaseOrderId, amount: amount.toFixed(2) });
    await assertAdvanceAuthority(tx, ctx, scope);
    return { id: advance.id, movementId: movement.id };
  }, txOptions);
  await ensureDraftJournalFromTreasuryMovement(result.movementId, ctx);
  return result;
}

export async function refundSupplierAdvance(projectId: string, id: string, input: RefundSupplierAdvanceInput, ctx: ServiceContext) {
  const data = parseApInput(refundSupplierAdvanceSchema, input);
  const idempotencyKey = data.idempotencyKey.toLowerCase();
  await authorize(projectId, ctx);
  const date = new Date(data.refundDate);
  const amount = new Prisma.Decimal(data.amount);
  const result = await prisma.$transaction(async tx => {
    const lockedScope = await lockScope(tx, projectId, ctx);
    const advance = await loadAdvance(tx, projectId, id, lockedScope);
    const scope = { tenantId: ctx.tenantId, companyId: advance.companyId, projectId };
    const fx = computeTreasuryFxSnapshot(advance.currency, amount, data.fxRate);
    const description = `Devolución de anticipo OC-${String(advance.purchaseOrder.number).padStart(3, "0")} · ${data.reference}`;
    const prior = await previousAttempt(tx, ctx, scope, { kind: "refund", advanceId: id }, idempotencyKey, "post");
    if (prior) {
      const { movement } = prior;
      if (movement.movementDate.getTime() !== date.getTime() || movement.description !== description ||
          !movement.amount.eq(amount) || !treasuryFxReplayMatches(movement, fx)) throw differentOperation();
      await assertAdvanceAuthority(tx, ctx, scope);
      return { id, movementId: movement.id };
    }
    if (advance.cancelledAt || date < advance.paymentDate) throw conflict("Revisá la fecha y el estado del anticipo.");
    if (advance.amount.minus(advance.appliedAmount).minus(advance.refundedAmount).lt(amount)) throw conflict("La devolución supera el saldo disponible del anticipo.");
    await assertPeriodOpenUnderCompanyLock(tx, { ...scope, date });
    await lockAccount(tx, advance.accountId, advance);
    await assertAdvanceAuthority(tx, ctx, scope);
    const movement = await tx.accountMovement.create({ data: { ...scope, accountId: advance.accountId, sourceType: "SUPPLIER_ADVANCE", sourceId: id,
      type: "INFLOW", status: "CONFIRMED", movementDate: date, currency: advance.currency, amount, ...fx, description,
      createdBy: ctx.actorUserId, idempotencyKey } });
    await tx.supplierAdvance.update({ where: { id }, data: { refundedAmount: { increment: amount }, updatedBy: ctx.actorUserId } });
    await audit(tx, ctx, advance, "supplier_advance.refunded", { movementId: movement.id, amount: amount.toFixed(2), reference: data.reference });
    await assertAdvanceAuthority(tx, ctx, scope);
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
    const lockedScope = await lockScope(tx, projectId, ctx);
    const advance = await loadAdvance(tx, projectId, id, lockedScope);
    const scope = { companyId: advance.companyId, projectId, tenantId: ctx.tenantId };
    const movement = await tx.accountMovement.findFirst({ where: { ...scope, id: movementId, accountId: advance.accountId, currency: advance.currency,
      sourceType: "SUPPLIER_ADVANCE", sourceId: id, type: { in: ["INFLOW", "OUTFLOW"] } }, include: { reconciliationMatches: { select: { id: true }, take: 1 } } });
    if (!movement) throw missing();
    if (movement.status === "CANCELLED") {
      await assertAdvanceAuthority(tx, ctx, scope);
      return { id };
    }
    await assertTreasuryPeriodsOpenUnderCompanyLocks(tx, ctx.tenantId, [
      { companyId: advance.companyId, date: movement.movementDate },
      { companyId: advance.companyId, date: productCalendarDateUtc() },
    ]);
    await assertTreasuryAccountCanReverse(tx, advance.accountId, ctx.tenantId);
    await assertAdvanceAuthority(tx, ctx, scope);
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
    // A movement or journal lock may have delayed this write after the account check.
    await assertAdvanceAuthority(tx, ctx, scope);
    return { id };
  }, txOptions);
}
