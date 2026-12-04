import type { ProjectProgressFilters } from "@bloqer/services";
import { computeDateRangePreset } from "@bloqer/utils";

export function scheduleProgressReportScope(
  { dateFrom, dateTo, budgetId, currency }: ProjectProgressFilters,
  visibleBudgetId?: string | null,
): ProjectProgressFilters {
  if (dateTo) return { dateFrom, dateTo, budgetId, currency };
  const week = computeDateRangePreset("week");
  if (visibleBudgetId) return { ...week, budgetId: visibleBudgetId };
  return { ...week, budgetId, currency };
}

export function progressScopeQuery({
  dateFrom,
  dateTo,
  currency,
  budgetId,
}: ProjectProgressFilters) {
  const query = new URLSearchParams();
  if (dateFrom) query.set("dateFrom", dateFrom);
  if (dateTo) query.set("dateTo", dateTo);
  if (currency) query.set("currency", currency);
  if (budgetId) query.set("budgetId", budgetId);
  return query.toString();
}
