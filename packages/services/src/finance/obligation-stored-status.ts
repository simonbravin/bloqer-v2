import { Prisma } from "@bloqer/database";
import { hasOpenObligationBalance } from "./obligation-date";
import { computeObligationBalanceDue } from "./obligation-balance";

export type ActiveObligationStoredStatus = "OPEN" | "PARTIAL" | "PAID";

const ZERO = new Prisma.Decimal(0);

/**
 * BR-AR-002 / [D-115]: persisted status from amounts only.
 * PARTIAL when a payment, credit note or advance reduced an outstanding balance.
 */
export function resolveObligationStoredStatus(
  paidAmount: Prisma.Decimal,
  originalAmount: Prisma.Decimal,
  creditedAmount: Prisma.Decimal = ZERO,
  advanceAppliedAmount: Prisma.Decimal = ZERO,
): ActiveObligationStoredStatus {
  const balance = computeObligationBalanceDue(originalAmount, paidAmount, creditedAmount, advanceAppliedAmount);
  if (!hasOpenObligationBalance(balance)) return "PAID";
  if (paidAmount.greaterThan(0) || creditedAmount.greaterThan(0) || advanceAppliedAmount.greaterThan(0)) return "PARTIAL";
  return "OPEN";
}
