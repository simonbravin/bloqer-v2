import { Prisma } from "@bloqer/database";
import { hasOpenObligationBalance, OBLIGATION_OPEN_BALANCE_EPSILON } from "./obligation-date";

const ZERO = new Prisma.Decimal(0);

/**
 * Balance due on Receivable/Payable ([D-115]):
 * Cash payments, credit notes and supplier advances remain separate amounts.
 */
export function computeObligationBalanceDue(
  originalAmount: Prisma.Decimal,
  paidAmount: Prisma.Decimal,
  creditedAmount: Prisma.Decimal = ZERO,
  advanceAppliedAmount: Prisma.Decimal = ZERO,
): Prisma.Decimal {
  return originalAmount.minus(paidAmount).minus(creditedAmount).minus(advanceAppliedAmount);
}

/** MONEY_MODEL / D-053: saldo &lt; 0.01 (polvo sub-centavo) se trata como saldado.
 * Un centavo real (0.01) permanece abierto — no write-off de pagos parciales a 2 dp. */
export function normalizeObligationBalanceDue(balanceDue: Prisma.Decimal): Prisma.Decimal {
  return hasOpenObligationBalance(balanceDue) ? balanceDue : ZERO;
}

/** A cancelled payable keeps its face value for audit and has no outstanding debt. */
export function outstandingPayableBalance(payable: {
  status: string; originalAmount: Prisma.Decimal; paidAmount: Prisma.Decimal; creditedAmount: Prisma.Decimal;
  advanceAppliedAmount?: Prisma.Decimal;
}): Prisma.Decimal {
  if (payable.status === "CANCELLED") return ZERO;
  return normalizeObligationBalanceDue(computeObligationBalanceDue(payable.originalAmount, payable.paidAmount, payable.creditedAmount, payable.advanceAppliedAmount));
}

/**
 * After a payment/collection, write off sub-cent dust so paidAmount settles the
 * remaining open slice after credits ([D-053] / [D-115]).
 */
export function effectiveObligationPaidAfterPayment(
  originalAmount: Prisma.Decimal,
  newPaidAmount: Prisma.Decimal,
  creditedAmount: Prisma.Decimal = ZERO,
  advanceAppliedAmount: Prisma.Decimal = ZERO,
): Prisma.Decimal {
  const balance = computeObligationBalanceDue(originalAmount, newPaidAmount, creditedAmount, advanceAppliedAmount);
  if (!hasOpenObligationBalance(balance)) {
    return originalAmount.minus(creditedAmount).minus(advanceAppliedAmount);
  }
  return newPaidAmount;
}

/**
 * After applying a credit note, write off sub-cent dust onto creditedAmount
 * so the obligation settles cleanly ([D-115]).
 */
export function effectiveObligationCreditedAfterCredit(
  originalAmount: Prisma.Decimal,
  paidAmount: Prisma.Decimal,
  newCreditedAmount: Prisma.Decimal,
  advanceAppliedAmount: Prisma.Decimal = ZERO,
): Prisma.Decimal {
  const balance = computeObligationBalanceDue(originalAmount, paidAmount, newCreditedAmount, advanceAppliedAmount);
  if (!hasOpenObligationBalance(balance)) {
    return originalAmount.minus(paidAmount).minus(advanceAppliedAmount);
  }
  return newCreditedAmount;
}

export { OBLIGATION_OPEN_BALANCE_EPSILON };
