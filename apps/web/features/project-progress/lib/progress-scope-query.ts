import type { ProjectProgressFilters } from "@bloqer/services";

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
