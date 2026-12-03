import { Prisma } from "@bloqer/database";
import { productCalendarDateUtc } from "@bloqer/utils";
import { ServiceError } from "../types";

/** Minimum open balance to count in KPIs/alerts (avoids sub-cent false positives). */
export const OBLIGATION_OPEN_BALANCE_EPSILON = new Prisma.Decimal("0.01");

/** Normalizes a calendar date to UTC midnight (@db.Date semantics). */
export function startOfDayUtc(d: Date): Date {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}

/**
 * Reference date for aging / overdue checks.
 * Defaults to “today” in the product timezone (`America/Argentina/Buenos_Aires`),
 * stored as UTC midnight of that calendar day (matches Prisma `@db.Date`).
 */
export function parseObligationAsOfDate(asOfDate?: string): Date {
  if (asOfDate !== undefined) {
    const date = new Date(`${asOfDate}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== asOfDate) {
      throw new ServiceError("VALIDATION", "La fecha de corte debe ser una fecha válida");
    }
    return date;
  }
  return productCalendarDateUtc();
}

/** True when due date is strictly before the as-of calendar day. Due today is NOT overdue. */
export function isObligationOverdue(dueDate: Date, asOf: Date = productCalendarDateUtc()): boolean {
  return startOfDayUtc(dueDate).getTime() < startOfDayUtc(asOf).getTime();
}

export function obligationDaysOverdue(dueDate: Date, asOf: Date = productCalendarDateUtc()): number {
  const dueMs = startOfDayUtc(dueDate).getTime();
  const asOfMs = startOfDayUtc(asOf).getTime();
  return Math.max(0, Math.floor((asOfMs - dueMs) / 86_400_000));
}

export type ObligationDisplayStatus = "OPEN" | "PARTIAL" | "PAID" | "OVERDUE" | "CANCELLED";

/** True when obligation has material open balance (BR-AR-002 / D-053).
 * A real cent (0.01) stays open; only sub-cent legacy dust (&lt; 0.01) is ignored.
 */
export function hasOpenObligationBalance(
  balanceDue: Prisma.Decimal,
  epsilon: Prisma.Decimal = OBLIGATION_OPEN_BALANCE_EPSILON,
): boolean {
  return balanceDue.greaterThanOrEqualTo(epsilon);
}

/**
 * D5 / BR-AR-002: display status derived from balance + due date.
 * Stored PAID/CANCELLED are preserved; zero balance always displays PAID.
 */
export function deriveObligationDisplayStatus(
  storedStatus: string,
  balanceDue: Prisma.Decimal,
  dueDate: Date,
  asOf: Date = productCalendarDateUtc(),
  paidAmount?: Prisma.Decimal,
  creditedAmount?: Prisma.Decimal,
  advanceAppliedAmount?: Prisma.Decimal,
): ObligationDisplayStatus {
  if (storedStatus === "CANCELLED") return "CANCELLED";
  if (storedStatus === "PAID") return "PAID";
  if (!hasOpenObligationBalance(balanceDue)) return "PAID";
  if (isObligationOverdue(dueDate, asOf)) return "OVERDUE";
  if (paidAmount?.greaterThan(0) || creditedAmount?.greaterThan(0) || advanceAppliedAmount?.greaterThan(0)) return "PARTIAL";
  return "OPEN";
}
