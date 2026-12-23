import { formatQtyFromString, formatQtyWithUnit } from "@/lib/format-money";

/** @deprecated Use formatQtyFromString — kept so field screens share the platform formatter. */
export function formatMaterialsFieldQty(raw: string | null): string {
  if (raw == null) return "—";
  return formatQtyFromString(raw);
}

export function formatMaterialsFieldQtyWithUnit(raw: string | null, unit: string | null): string {
  return formatQtyWithUnit(raw, unit);
}
