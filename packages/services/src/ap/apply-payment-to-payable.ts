import { Prisma, prisma } from "@bloqer/database";
import { ACTIVE_OBLIGATION_STATUSES } from "../finance/obligation-status";
import { resolveObligationStoredStatus } from "../finance/obligation-stored-status";
import {
  computeObligationBalanceDue,
  effectiveObligationPaidAfterPayment,
  normalizeObligationBalanceDue,
} from "../finance/obligation-balance";
import { assertOptimisticRowUpdate } from "../finance/optimistic-lock";
import { computeDocumentFxAmounts } from "../finance/fx-amount.service";
import { serializeMoneyDecimal, toMoneyDecimal } from "../finance/money-decimal";
import { getAccountBalance } from "../treasury/balance.service";
import { assertTreasuryAccountCurrencyMatches } from "../treasury/treasury-currency-guards";
import {
  assertPeriodOpenUnderCompanyLock,
  lockTreasuryAccountRow,
} from "../treasury/treasury-write-locks";
import { isCrossCompany } from "../company-scope";
import { ServiceContext, ServiceError } from "../types";
import { requireIdempotencyKey } from "../idempotency/idempotency";
import { formatSupplierInvoiceCode } from "../notifications/notification-copy";
import { assertApTransactionModules } from "./ap-integrity";

type TxClient = Omit<
  typeof prisma,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;

export type ApplyPaymentPayableSnapshot = {
  id: string;
  tenantId: string;
  companyId: string;
  projectId: string | null;
  supplierContactId: string;
  supplierInvoiceId: string;
  currency: string;
  originalAmount: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  creditedAmount: Prisma.Decimal;
  advanceAppliedAmount?: Prisma.Decimal;
};

export type ApplyPaymentToPayableInput = {
  payable: ApplyPaymentPayableSnapshot;
  accountId: string;
  amount: Prisma.Decimal;
  /** YYYY-MM-DD */
  paymentDate: string;
  fxRate?: string;
  notes?: string | null;
  paymentMethod?: "CASH" | "BANK_TRANSFER" | "CHECK" | "CARD" | "OTHER" | null;
  reference?: string | null;
  idempotencyKey: string;
  /** Internal supplier invoice number for movement description (FP-#####). */
  supplierInvoiceNumber: number;
  supplierInvoiceDocumentKind?: string;
};

export type ApplyPaymentToPayableResult = {
  paymentId: string;
  movementId: string;
  accountId: string;
  paymentCompanyId: string;
};

/** The audit holds the pay-now intent when an advance covers the entire payable. */
async function lockPaymentIntent(tx: TxClient, tenantId: string, key: string) {
  const lockKey = `ap-payment:${tenantId}:${key}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
  const previous = await tx.auditLog.findFirst({
    where: { tenantId, entityType: "SupplierInvoice", action: "supplier_invoice.registered_expense",
      after: { path: ["coveredPaymentKey"], equals: key } }, select: { id: true },
  });
  if (previous) throw new ServiceError("CONFLICT", "Esta referencia de pago ya se usó en otra factura cubierta con anticipo.");
}

async function loadPaymentAccount(tx: TxClient, accountId: string, payable: ApplyPaymentPayableSnapshot, ctx: ServiceContext) {
  await lockTreasuryAccountRow(tx, accountId, ctx.tenantId);
  const account = await tx.treasuryAccount.findUnique({ where: { id: accountId } });
  if (!account) throw new ServiceError("NOT_FOUND", "Cuenta de tesorería no encontrada");
  if (account.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (account.status !== "ACTIVE") {
    throw new ServiceError("CONFLICT", "La cuenta de tesorería no está activa");
  }
  // Tesorería es tenant-wide: cuentas corporativas (companyId null) son usables.
  // Rechazamos sólo cuentas de OTRA empresa.
  if (isCrossCompany(account.companyId, ctx)) {
    throw new ServiceError(
      "FORBIDDEN",
      "La cuenta de tesorería no pertenece a la empresa activa.",
    );
  }
  if (
    account.companyId
    && payable.companyId
    && account.companyId !== payable.companyId
  ) {
    throw new ServiceError(
      "FORBIDDEN",
      "La cuenta de tesorería pertenece a otra empresa que la cuenta por pagar.",
    );
  }
  assertTreasuryAccountCurrencyMatches(account.currency, payable.currency);

  return account;
}

/** Validate the requested account and reserve its key without creating a zero Payment or moving funds. */
export async function validateAdvanceCoveredPayment(
  tx: TxClient, payable: ApplyPaymentPayableSnapshot, input: { accountId: string; idempotencyKey: string }, ctx: ServiceContext,
) {
  const key = requireIdempotencyKey(input.idempotencyKey);
  await lockPaymentIntent(tx, ctx.tenantId, key);
  const existing = await tx.payment.findFirst({ where: { tenantId: ctx.tenantId, idempotencyKey: key }, select: { id: true } });
  if (existing) throw new ServiceError("CONFLICT", "Esta referencia de pago ya corresponde a otra operación.");
  await loadPaymentAccount(tx, input.accountId, payable, ctx);
}

/**
 * Shared core for Payment + AccountMovement OUTFLOW + Payable balance update.
 * Used by `createPayment` and the AP composite “pay now” flow ([D-052]).
 * Blocks insufficient funds (same rule as InternalTransfer / BR-TRZ-004).
 */
export async function applyPaymentToPayable(
  tx: TxClient,
  input: ApplyPaymentToPayableInput,
  ctx: ServiceContext,
): Promise<ApplyPaymentToPayableResult> {
  const { payable, accountId, paymentDate, notes, paymentMethod, reference } = input;
  const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);

  const balanceDue = normalizeObligationBalanceDue(
    computeObligationBalanceDue(
      payable.originalAmount,
      payable.paidAmount,
      payable.creditedAmount,
      payable.advanceAppliedAmount,
    ),
  );
  // D-053: if caller passes the exact stored balance (payFullBalance), keep it;
  // otherwise quantize partial payments to 2 dp.
  const amountToApply = input.amount.eq(balanceDue)
    ? balanceDue
    : toMoneyDecimal(input.amount);

  if (amountToApply.lessThanOrEqualTo(0)) {
    throw new ServiceError("VALIDATION", "El monto del pago debe ser mayor a 0");
  }

  if (amountToApply.greaterThan(balanceDue)) {
    throw new ServiceError(
      "CONFLICT",
      `El monto (${amountToApply}) supera el saldo pendiente (${balanceDue}). No se permiten sobrepagos.`,
    );
  }

  const paymentCompanyId = payable.companyId;
  if (isCrossCompany(paymentCompanyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La cuenta por pagar no pertenece a la empresa activa");
  }
  // Global order: Project → Company → TreasuryAccount. Composite AP already holds Company.
  await assertPeriodOpenUnderCompanyLock(tx, {
    tenantId: ctx.tenantId, companyId: paymentCompanyId, date: paymentDate,
  });

  await lockPaymentIntent(tx, ctx.tenantId, idempotencyKey);
  const account = await loadPaymentAccount(tx, accountId, payable, ctx);
  await assertApTransactionModules(tx, ctx, true);

  const movementCompanyId = account.companyId ?? ctx.companyId ?? payable.companyId;
  if (!paymentCompanyId) {
    throw new ServiceError(
      "VALIDATION",
      "El pago requiere una empresa activa en el contexto, la cuenta o la CxP",
    );
  }

  // BR-TRZ-004 / D-052: block negative balance on payment source account
  const sourceBalance = await getAccountBalance(account.id, tx);
  if (amountToApply.greaterThan(sourceBalance)) {
    throw new ServiceError(
      "CONFLICT",
      `Saldo insuficiente en la cuenta de pago. Disponible: ${serializeMoneyDecimal(sourceBalance)} ${account.currency}.`,
    );
  }

  const fx = computeDocumentFxAmounts(payable.currency, amountToApply,
    input.fxRate ? new Prisma.Decimal(input.fxRate) : undefined);
  const invoiceCode = input.supplierInvoiceDocumentKind === "DEBIT_NOTE"
    ? `ND-${String(input.supplierInvoiceNumber).padStart(5, "0")}`
    : formatSupplierInvoiceCode(input.supplierInvoiceNumber);

  const payment = await tx.payment.create({
    data: {
      tenantId: ctx.tenantId,
      companyId: paymentCompanyId,
      projectId: payable.projectId,
      supplierContactId: payable.supplierContactId,
      payableId: payable.id,
      supplierInvoiceId: payable.supplierInvoiceId,
      accountId,
      paymentDate: new Date(paymentDate),
      currency: payable.currency,
      amount: amountToApply,
      fxRate: fx.fxRate,
      amountArs: fx.amountArs,
      paymentMethod: paymentMethod ?? null,
      reference: reference ?? null,
      notes: notes ?? null,
      idempotencyKey,
      status: "CONFIRMED",
      createdBy: ctx.actorUserId,
      updatedBy: ctx.actorUserId,
    },
  });

  const movement = await tx.accountMovement.create({
    data: {
      tenantId: ctx.tenantId,
      companyId: movementCompanyId,
      projectId: payable.projectId,
      accountId,
      movementDate: new Date(paymentDate),
      type: "OUTFLOW",
      sourceType: "PAYMENT",
      sourceId: payment.id,
      currency: payable.currency,
      amount: amountToApply,
      fxRate: fx.fxRate,
      amountArs: fx.amountArs,
      description: `Pago factura proveedor ${invoiceCode}`,
      status: "CONFIRMED",
      createdBy: ctx.actorUserId,
    },
  });

  const newPaid = effectiveObligationPaidAfterPayment(
    payable.originalAmount,
    payable.paidAmount.plus(amountToApply),
    payable.creditedAmount,
    payable.advanceAppliedAmount,
  );
  const newStatus = resolveObligationStoredStatus(
    newPaid,
    payable.originalAmount,
    payable.creditedAmount,
    payable.advanceAppliedAmount,
  );
  const payableUpdate = await tx.payable.updateMany({
    where: {
      id: payable.id,
      tenantId: ctx.tenantId,
      paidAmount: payable.paidAmount,
      creditedAmount: payable.creditedAmount,
      advanceAppliedAmount: payable.advanceAppliedAmount,
      status: { in: [...ACTIVE_OBLIGATION_STATUSES] },
    },
    data: { paidAmount: newPaid, status: newStatus, updatedBy: ctx.actorUserId },
  });
  assertOptimisticRowUpdate(
    payableUpdate.count,
    "El saldo cambió mientras registrabas el pago. Revisá el saldo pendiente e intentá de nuevo.",
  );

  return {
    paymentId: payment.id,
    movementId: movement.id,
    accountId,
    paymentCompanyId,
  };
}
