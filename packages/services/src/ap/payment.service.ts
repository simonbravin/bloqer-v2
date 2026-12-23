import { assertAllocationOrigins, orderAllocationInclude } from "./invoice-order-allocations";
import { Prisma, prisma, Payment } from "@bloqer/database";
import { createPaymentSchema, type CreatePaymentInput } from "@bloqer/validators";
import { parseApInput, requireApCancellationReason } from "./ap-input";
import { apPaymentParents, apInvoiceLineParents, assertApInvoiceLineParents, assertApPaymentReadParents, assertApInvoiceParents, assertApPayableMatchesInvoice, assertApCashAuthority, requireApProjectReadScope, stripApParents } from "./ap-integrity";
import { auditAp } from "./ap-audit";
import { applyPaymentToPayable } from "./apply-payment-to-payable";
import { serializeFxRateDecimal, serializeMoneyDecimal, toMoneyDecimal } from "../finance/money-decimal";
import { resolveObligationStoredStatus } from "../finance/obligation-stored-status";
import { outstandingPayableBalance } from "../finance/obligation-balance";
import { assertOptimisticRowUpdate } from "../finance/optimistic-lock";
import { resolvePagination } from "../finance/pagination";
import { assertApTenantModule, assertTreasuryTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { isCrossCompany } from "../company-scope";
import { ServiceContext, ServiceError } from "../types";
import { canRegisterApPayment, canViewApProjectArea, canViewCompanyAp } from "./ap-access";
import { notifySavedApPayment } from "./ap-notifications.service";
import { assertProjectAllowsOperationalMutation, lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { lockProjectForMutation } from "../project/project-write-lock";
import { requireProjectAccessIfPresent } from "../security/access";

import { ensureDraftJournalFromPayment } from "../accounting/accounting-auto-draft.service";
import { lockAccountingCompany } from "../accounting/accounting-company-context";
import {
  assertJournalAllowsOperationalCancel,
  cancelDraftJournalOnOperationalCancel,
} from "../accounting/accounting-cancel-sync.service";
import { assertFinancialPeriodOpen } from "../finance/period-lock.service";
import { lockTreasuryAccountRow } from "../treasury/treasury-write-locks";
import { assertResourceTenant } from "../security/tenant-isolation";
import {
  directPaymentReplayMatches,
  isIdempotencyUniqueConflict,
  requireIdempotencyKey,
} from "../idempotency/idempotency";

export type PaymentView = Omit<Payment, "amount" | "fxRate" | "amountArs"> & {
  amount: string;
  fxRate: string;
  amountArs: string;
  accountName: string;
};

// ─── Read ─────────────────────────────────────────────────────────────────────

export async function getPaymentById(
  id: string,
  ctx: ServiceContext,
  /** When set (project workspace routes), corporate payments and cross-project IDs are rejected. */
  projectScopeId?: string,
): Promise<PaymentView> {
  await assertApTenantModule(ctx);
  if (!canViewApProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver pagos");
  }
  const p = await prisma.payment.findUnique({
    where: { id },
    include: apPaymentParents,
  });
  if (!p) throw new ServiceError("NOT_FOUND", "Pago no encontrado");
  if (p.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(p.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "El pago no pertenece a la empresa activa");
  }
  if (projectScopeId !== undefined && p.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "El pago no pertenece a este proyecto");
  }
  if (p.projectId === null && !canViewCompanyAp(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver pagos a nivel empresa");
  }
  await requireProjectAccessIfPresent(p.projectId, ctx);
  assertApPaymentReadParents(p, ctx);
  return serialize(p);
}

/** Payment for corporate AP (`projectId` null). VIEW AP only. */
export async function getCompanyPaymentById(id: string, ctx: ServiceContext): Promise<PaymentView> {
  await assertApTenantModule(ctx);
  if (!canViewCompanyAp(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver pagos a nivel empresa");
  }
  const p = await prisma.payment.findUnique({
    where: { id },
    include: apPaymentParents,
  });
  if (!p) throw new ServiceError("NOT_FOUND", "Pago no encontrado");
  if (p.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (p.projectId !== null) {
    throw new ServiceError("FORBIDDEN", "Este pago pertenece a un proyecto; usá el espacio de trabajo del proyecto");
  }
  if (isCrossCompany(p.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "El pago no pertenece a la empresa activa");
  }
  assertApPaymentReadParents(p, ctx);
  return serialize(p);
}

export type ProjectPaymentListFilters = {
  page?: number;
  pageSize?: number;
};

export async function listPaymentsByProject(
  projectId: string,
  ctx: ServiceContext,
  filters?: ProjectPaymentListFilters,
): Promise<{ data: PaymentView[]; total: number }> {
  await assertApTenantModule(ctx);
  if (!canViewApProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver pagos");
  }
  const where = await requireApProjectReadScope(projectId, ctx);

  const { skip, take } = resolvePagination({
    page: filters?.page,
    pageSize: filters?.pageSize,
  });

  const [rows, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      include: apPaymentParents,
      orderBy: [{ paymentDate: "desc" }, { id: "desc" }],
      skip,
      take,
    }),
    prisma.payment.count({ where }),
  ]);
  return { data: rows.map(p => { assertApPaymentReadParents(p, ctx); return serialize(p); }), total };
}

export async function listPaymentsByPayable(
  payableId: string,
  ctx: ServiceContext,
  projectScopeId?: string,
): Promise<PaymentView[]> {
  await assertApTenantModule(ctx);
  if (!canViewApProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver pagos");
  }
  const payable = await prisma.payable.findUnique({
    where: { id: payableId },
    select: { tenantId: true, companyId: true, projectId: true },
  });
  if (!payable) throw new ServiceError("NOT_FOUND", "Cuenta por pagar no encontrada");
  assertResourceTenant(payable.tenantId, ctx.tenantId);
  if (isCrossCompany(payable.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La cuenta por pagar no pertenece a la empresa activa");
  }
  if (projectScopeId !== undefined && payable.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "La cuenta por pagar no pertenece a este proyecto");
  }
  if (payable.projectId === null && !canViewCompanyAp(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver pagos a nivel empresa");
  }
  await requireProjectAccessIfPresent(payable.projectId, ctx);

  const rows = await prisma.payment.findMany({
    where: { payableId, tenantId: ctx.tenantId },
    include: apPaymentParents,
    orderBy: { paymentDate: "desc" },
  });
  return rows.map(p => { assertApPaymentReadParents(p, ctx); return serialize(p); });
}

export type CompanyPaymentListFilters = {
  status?:           "CONFIRMED" | "CANCELLED";
  paymentDateFrom?:  string;
  paymentDateTo?:    string;
  page?:             number;
  pageSize?:         number;
};

/** Payments for corporate AP (`projectId` null). Requires VIEW AP only. */
export async function listCompanyPayments(
  ctx: ServiceContext,
  filters?: CompanyPaymentListFilters,
): Promise<{ data: PaymentView[]; total: number }> {
  await assertApTenantModule(ctx);
  if (!canViewCompanyAp(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver pagos a nivel empresa");
  }

  const { skip, take } = resolvePagination({
    page: filters?.page,
    pageSize: filters?.pageSize,
  });

  const where: Prisma.PaymentWhereInput = {
    tenantId:  ctx.tenantId,
    projectId: null,
    // Payment.companyId es NOT NULL → scope directo por empresa.
    ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
    ...(filters?.status ? { status: filters.status } : {}),
    ...(filters?.paymentDateFrom || filters?.paymentDateTo
      ? {
          paymentDate: {
            ...(filters.paymentDateFrom ? { gte: new Date(filters.paymentDateFrom) } : {}),
            ...(filters.paymentDateTo ? { lte: new Date(filters.paymentDateTo) } : {}),
          },
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      include: apPaymentParents,
      orderBy: [{ paymentDate: "desc" }, { id: "desc" }],
      skip,
      take,
    }),
    prisma.payment.count({ where }),
  ]);

  const data = rows.map(p => { assertApPaymentReadParents(p, ctx); return serialize(p); });
  return { data, total };
}

// ─── Mutations ────────────────────────────────────────────────────────────────

/** The attempted debit was rejected. Only reveal the balance after checking
 * the current payment authority for this company and worksite. */
export class PayableBalanceChangedError extends ServiceError {
  constructor(public readonly currentBalance: string) {
    super("CONFLICT", currentBalance === "0.00"
      ? "La cuenta por pagar ya está totalmente pagada"
      : "El saldo cambió. Revisá el importe y volvé a confirmar el pago.");
  }
}

export async function createPayment(
  input: CreatePaymentInput,
  ctx: ServiceContext,
  /** When set, blocks paying corporate payables from a project workspace action. */
  projectScopeId?: string,
): Promise<PaymentView> {
  await assertApTenantModule(ctx);
  await assertTreasuryTenantModule(ctx);

  const payablePreview = await prisma.payable.findUnique({
    where: { id: input.payableId },
    select: { tenantId: true, projectId: true, companyId: true },
  });
  if (!payablePreview) throw new ServiceError("NOT_FOUND", "Cuenta por pagar no encontrada");
  if (payablePreview.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(payablePreview.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La cuenta por pagar no pertenece a la empresa activa");
  }
  if (!canRegisterApPayment(ctx.roles)) {
    throw new ServiceError(
      "FORBIDDEN",
      "Sin permisos para registrar pagos (requiere finanzas de empresa o tesorería)",
    );
  }
  if (projectScopeId !== undefined && payablePreview.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "La cuenta por pagar no pertenece a este proyecto");
  }
  if (payablePreview.projectId) {
    await assertProjectAllowsOperationalMutation(payablePreview.projectId, ctx);
  }

  input = parseApInput(createPaymentSchema, input);

  const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);
  const paymentInclude = apPaymentParents;

  const conflict = () => new ServiceError("CONFLICT", "El intento de pago ya se registró con otros datos. Revisá los pagos de la cuenta antes de volver a pagar.");
  const { result: payment, supplierInvoice } = await prisma.$transaction(async (tx) => {
    if (payablePreview.projectId) await lockProjectForOperationalMutation(tx, payablePreview.projectId, ctx);
    // Read the intent after the writer's locks and before checking the remaining
    // funds or debt. A successful full payment can have exhausted both.
    await lockAccountingCompany(tx, ctx.tenantId, payablePreview.companyId);
    const existing = await tx.payment.findFirst({
      where: { tenantId: ctx.tenantId, idempotencyKey },
      select: { id: true, companyId: true, projectId: true, createdBy: true, payableId: true },
    });
    if (existing) {
      if (existing.companyId !== payablePreview.companyId || existing.projectId !== payablePreview.projectId ||
          existing.createdBy !== ctx.actorUserId || existing.payableId !== input.payableId) throw conflict();
      await assertApCashAuthority(tx, ctx, payablePreview);
      const result = await tx.payment.findUniqueOrThrow({ where: { id: existing.id }, include: paymentInclude });
      assertApPaymentReadParents(result, ctx);
      if (input.payFullBalance && input.reviewedBalance !== serializeMoneyDecimal(result.amount)) throw conflict();
      const confirmation = await tx.auditLog.findFirst({
        where: { ...payablePreview, actorUserId: ctx.actorUserId, entityId: result.id, entityType: "Payment", action: "payment.confirmed" },
        select: { after: true },
      });
      if (!directPaymentReplayMatches(result, {
        ...input, amount: input.amount, payFullBalance: Boolean(input.payFullBalance),
      }, confirmation?.after)) throw conflict();
      return { result, supplierInvoice: null };
    }

    // A replay above returns the original payment, even if it settled the debt.
    // Take a fresh snapshot after waiting and keep it stable through the debit.
    await tx.$queryRaw`SELECT id FROM payables WHERE id = ${input.payableId}
      AND "tenantId" = ${ctx.tenantId} AND "companyId" = ${payablePreview.companyId} FOR UPDATE`;
    const payable = await tx.payable.findUnique({ where: { id: input.payableId } });
    if (!payable) throw new ServiceError("NOT_FOUND", "Cuenta por pagar no encontrada");
    assertResourceTenant(payable.tenantId, ctx.tenantId);
    if (payable.companyId !== payablePreview.companyId || payable.projectId !== payablePreview.projectId) {
      throw new ServiceError("CONFLICT", "Cambió la empresa o la obra de la cuenta por pagar. Volvé a abrirla.");
    }
    await assertApCashAuthority(tx, ctx, payable);
    if (payable.status === "CANCELLED") {
      throw new ServiceError("CONFLICT", "No se puede pagar una cuenta por pagar cancelada");
    }
    const balanceDue = outstandingPayableBalance(payable);
    const currentBalance = payable.status === "PAID" ? "0.00" : serializeMoneyDecimal(balanceDue);
    if (input.reviewedBalance !== currentBalance) throw new PayableBalanceChangedError(currentBalance);
    // D-053: payFullBalance applies stored balance; never round-then-reapply from UI.
    // Also treat amount that rounds to the same 2dp as balance as full (API clients).
    let amount: Prisma.Decimal;
    if (input.payFullBalance) {
      amount = balanceDue;
    } else {
      const partial = toMoneyDecimal(input.amount ?? "0");
      amount = partial.eq(toMoneyDecimal(balanceDue)) ? balanceDue : partial;
    }
    if (amount.lessThanOrEqualTo(0)) {
      throw new ServiceError("VALIDATION", "El monto debe ser mayor a 0");
    }

    const supplierInvoice = await tx.supplierInvoice.findUnique({
      where: { id: payable.supplierInvoiceId },
      include: { lines: { include: apInvoiceLineParents }, orderAllocations: orderAllocationInclude },
    });
    if (!supplierInvoice) {
      throw new ServiceError("CONFLICT", "La factura de proveedor asociada no existe");
    }
    if (supplierInvoice.status === "CANCELLED") {
      throw new ServiceError("CONFLICT", "No se puede pagar una factura de proveedor cancelada");
    }
    assertApPayableMatchesInvoice(payable, supplierInvoice);
    await assertApInvoiceParents(supplierInvoice, tx);
    assertAllocationOrigins(supplierInvoice, supplierInvoice.orderAllocations ?? []);
    assertApInvoiceLineParents(supplierInvoice, supplierInvoice.lines);

    const applied = await applyPaymentToPayable(
      tx,
      {
        payable,
        accountId: input.accountId,
        amount,
        paymentDate: input.paymentDate,
        fxRate: input.fxRate,
        notes: input.notes ?? null,
        paymentMethod: input.paymentMethod ?? null,
        reference: input.reference ?? null,
        idempotencyKey,
        supplierInvoiceNumber: supplierInvoice.number,
        supplierInvoiceDocumentKind: supplierInvoice.documentKind,
      },
      ctx,
    );

    const result = await tx.payment.findUniqueOrThrow({
      where: { id: applied.paymentId },
      include: paymentInclude,
    });
    assertApPaymentReadParents(result, ctx);

    await auditAp(
      ctx,
      "payment.confirmed",
      "Payment",
      result.id,
      { projectId: result.projectId, companyId: result.companyId },
      {
        after: {
          payableId: input.payableId,
          amount: serializeMoneyDecimal(amount),
          payFullBalance: Boolean(input.payFullBalance),
          number: supplierInvoice.number,
        },
        tx,
      },
    );

    await assertApCashAuthority(tx, ctx, payable);
    return { result, supplierInvoice };
  }, { maxWait: 10_000, timeout: 30_000 }).catch((error: unknown) => {
    // A different company in this tenant can race with the same UUID.
    if (isIdempotencyUniqueConflict(error)) throw conflict();
    throw error;
  });

  if (supplierInvoice) {
    await notifySavedApPayment(payment.id, ctx).catch(() => undefined);
  }

  await ensureDraftJournalFromPayment(payment.id, ctx);
  return serialize(payment);
}

export async function cancelPayment(
  id: string,
  ctx: ServiceContext,
  /** When set, rejects cancelling corporate payments from a project workspace action. */
  projectScopeId?: string,
  reason?: string,
): Promise<Payment> {
  await assertApTenantModule(ctx);
  await assertTreasuryTenantModule(ctx);

  const paymentPreview = await prisma.payment.findUnique({
    where: { id },
    select: {
      tenantId: true,
      projectId: true,
      companyId: true,
      paymentDate: true,
      status: true,
    },
  });
  if (!paymentPreview) throw new ServiceError("NOT_FOUND", "Pago no encontrado");
  if (paymentPreview.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(paymentPreview.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "El pago no pertenece a la empresa activa");
  }
  if (!canRegisterApPayment(ctx.roles)) {
    throw new ServiceError(
      "FORBIDDEN",
      "Sin permisos para cancelar pagos (requiere finanzas de empresa o tesorería)",
    );
  }
  if (projectScopeId !== undefined && paymentPreview.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "El pago no pertenece a este proyecto");
  }
  await requireProjectAccessIfPresent(paymentPreview.projectId, ctx);

  const glParams = {
    companyId: paymentPreview.companyId,
    sourceType: "PAYMENT" as const,
    sourceId: id,
    sourceLabel: "el pago",
  };

  if (paymentPreview.status === "CANCELLED") {
    await cancelDraftJournalOnOperationalCancel(ctx, glParams);
    return prisma.payment.findUniqueOrThrow({ where: { id } });
  }
  const cancellationReason = requireApCancellationReason(paymentPreview.status, reason);

  await assertFinancialPeriodOpen({
    tenantId: ctx.tenantId,
    companyId: paymentPreview.companyId,
    date: paymentPreview.paymentDate,
  });

  // Hard stops before GL cancel — avoid orphaning DRAFT journals on RECONCILED conflict.
  const linkedMovementPreview = await prisma.accountMovement.findFirst({
    where: { tenantId: ctx.tenantId, sourceType: "PAYMENT", sourceId: id, status: { in: ["CONFIRMED", "RECONCILED"] } },
    select: { id: true, status: true },
  });
  if (linkedMovementPreview?.status === "RECONCILED") {
    throw new ServiceError(
      "CONFLICT",
      "El movimiento de tesorería está conciliado. Desconciliá antes de cancelar el pago.",
    );
  }

  await assertJournalAllowsOperationalCancel(ctx, glParams);

  const updated = await prisma.$transaction(async (tx) => {
    if (paymentPreview.projectId) await lockProjectForMutation(tx, paymentPreview.projectId, ctx.tenantId);
    await lockAccountingCompany(tx, ctx.tenantId, paymentPreview.companyId);
    const p = await tx.payment.findUnique({ where: { id } });
    if (!p) throw new ServiceError("NOT_FOUND", "Pago no encontrado");
    if (p.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    if (projectScopeId !== undefined && p.projectId !== projectScopeId) {
      throw new ServiceError("FORBIDDEN", "El pago no pertenece a este proyecto");
    }
    if (p.companyId !== paymentPreview.companyId || p.projectId !== paymentPreview.projectId) {
      throw new ServiceError("CONFLICT", "El alcance del pago cambió. Recargá e intentá de nuevo.");
    }
    if (p.status === "CANCELLED") {
      return p;
    }

    await assertFinancialPeriodOpen({
      tenantId: ctx.tenantId,
      companyId: p.companyId,
      date: p.paymentDate,
    }, tx);
    await lockTreasuryAccountRow(tx, p.accountId, ctx.tenantId);
    await assertApCashAuthority(tx, ctx, p);
    const account = await tx.treasuryAccount.findFirst({
      where: { id: p.accountId, tenantId: ctx.tenantId },
      select: { status: true, companyId: true, currency: true },
    });
    if (!account || account.currency !== p.currency || (account.companyId && account.companyId !== p.companyId)) {
      throw new ServiceError("CONFLICT", "La cuenta de tesorería del pago es inconsistente");
    }
    if (account.status === "CLOSED") {
      throw new ServiceError("CONFLICT", "No se puede cancelar un pago en una cuenta de tesorería cerrada");
    }

    const linkedMovements = await tx.accountMovement.findMany({
      where: { tenantId: ctx.tenantId, sourceType: "PAYMENT", sourceId: id, status: { in: ["CONFIRMED", "RECONCILED"] } },
      take: 2,
    });
    if (linkedMovements.length !== 1) {
      throw new ServiceError("CONFLICT", "El pago debe tener un único movimiento de tesorería activo");
    }
    const linkedMovement = linkedMovements[0]!;
    if (linkedMovement?.status === "RECONCILED") {
      throw new ServiceError(
        "CONFLICT",
        "El movimiento de tesorería está conciliado. Desconciliá antes de cancelar el pago.",
      );
    }
    const payable = await tx.payable.findUnique({ where: { id: p.payableId } });
    const invoice = await tx.supplierInvoice.findUnique({ where: { id: p.supplierInvoiceId } });
    if (!payable) throw new ServiceError("CONFLICT", "El pago no tiene cuenta por pagar asociada");
    assertApPayableMatchesInvoice(payable, invoice);
    if (p.tenantId !== payable.tenantId || p.companyId !== payable.companyId || p.projectId !== payable.projectId ||
        p.supplierContactId !== payable.supplierContactId || p.supplierInvoiceId !== payable.supplierInvoiceId ||
        p.currency !== payable.currency || !p.amount.greaterThan(0) || payable.status === "CANCELLED" ||
        payable.paidAmount.lessThan(p.amount) || linkedMovement.tenantId !== p.tenantId ||
        linkedMovement.accountId !== p.accountId || linkedMovement.projectId !== p.projectId ||
        linkedMovement.movementDate.getTime() !== p.paymentDate.getTime() ||
        linkedMovement.currency !== p.currency || !linkedMovement.amount.equals(p.amount) ||
        linkedMovement.type !== "OUTFLOW" ||
        (linkedMovement.companyId !== null && linkedMovement.companyId !== p.companyId)) {
      throw new ServiceError("CONFLICT", "El pago y sus documentos o movimiento de tesorería tienen relaciones o importes inconsistentes");
    }
    await assertApInvoiceParents(payable, tx);

    const paymentCancel = await tx.payment.updateMany({
      where: { id, tenantId: ctx.tenantId, status: "CONFIRMED" },
      data: { status: "CANCELLED", updatedBy: ctx.actorUserId },
    });
    assertOptimisticRowUpdate(
      paymentCancel.count,
      "El pago ya fue cancelado o modificado. Revisá e intentá de nuevo.",
    );

    // Cancel linked AccountMovement (tenant + optimistic claim if present)
    if (linkedMovement) {
      const movementCancel = await tx.accountMovement.updateMany({
        where: {
          id: linkedMovement.id,
          tenantId: ctx.tenantId,
          sourceType: "PAYMENT",
          sourceId: id,
          status: "CONFIRMED",
        },
        data: { status: "CANCELLED" },
      });
      assertOptimisticRowUpdate(
        movementCancel.count,
        "El movimiento de tesorería cambió (p. ej. conciliado). Recargá e intentá de nuevo.",
      );
    }

    // Reverse Payable.paidAmount
    {
      const newPaid    = payable.paidAmount.minus(p.amount);
      const newStatus  = resolveObligationStoredStatus(
        newPaid,
        payable.originalAmount,
        payable.creditedAmount,
        payable.advanceAppliedAmount,
      );
      const payableReverse = await tx.payable.updateMany({
        where: {
          id: payable.id,
          tenantId: ctx.tenantId,
          paidAmount: payable.paidAmount,
          creditedAmount: payable.creditedAmount,
          advanceAppliedAmount: payable.advanceAppliedAmount,
          status: { not: "CANCELLED" },
        },
        data: { paidAmount: newPaid, status: newStatus, updatedBy: ctx.actorUserId },
      });
      assertOptimisticRowUpdate(
        payableReverse.count,
        "El saldo cambió mientras cancelabas el pago. Revisá e intentá de nuevo.",
      );
    }

    const updated = await tx.payment.findUniqueOrThrow({ where: { id } });

    await auditAp(
      ctx,
      "payment.cancelled",
      "Payment",
      id,
      { projectId: updated.projectId, companyId: updated.companyId },
      { after: { status: "CANCELLED", number: invoice?.number ?? null, cancellationReason }, tx },
    );
    await cancelDraftJournalOnOperationalCancel(ctx, glParams, tx);
    // The payment, movement or journal update can wait after the account lock.
    await assertApCashAuthority(tx, ctx, p);

    return updated;
  }, { maxWait: 10_000, timeout: 30_000 });

  await cancelDraftJournalOnOperationalCancel(ctx, glParams);

  return updated;
}

// ─── Serialization ────────────────────────────────────────────────────────────

type RawPayment = Payment & { account: { name: string } };

function serialize(p: RawPayment): PaymentView {
  return { ...stripApParents(p), amount: serializeMoneyDecimal(p.amount),
    fxRate: serializeFxRateDecimal(p.fxRate), amountArs: serializeMoneyDecimal(p.amountArs), accountName: p.account.name };
}
