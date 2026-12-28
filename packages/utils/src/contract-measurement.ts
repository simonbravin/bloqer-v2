import { divideDecimal, MONEY_DECIMALS, multiplyDecimal } from "./money";

/** D-168. Apply the period percentage to the awarded line, rounding only once. */
export function contractMeasurementAmount(awardedAmount: string, periodPct: string): string {
  return divideDecimal(multiplyDecimal(awardedAmount, periodPct), "100", MONEY_DECIMALS);
}
