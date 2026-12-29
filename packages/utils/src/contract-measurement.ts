import { divideDecimal, MONEY_DECIMALS, multiplyDecimal } from "./money";

/** Measurement percentages cannot have thousands groups. "0.050%" means 0.05 percent. */
export function tryParseMeasurementPercentage(raw: string): string | null {
  const text = raw.trim();
  if (!text) return "";
  if (text.length > 48 || !/^\d+(?:[.,]\d+)?\s*%?$/.test(text)) return null;
  return text.replace(/\s*%$/, "").replace(",", ".");
}

/** D-168. Apply the period percentage to the awarded line, rounding only once. */
export function contractMeasurementAmount(awardedAmount: string, periodPct: string): string {
  return divideDecimal(multiplyDecimal(awardedAmount, periodPct), "100", MONEY_DECIMALS);
}
