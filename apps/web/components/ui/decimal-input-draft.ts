import { roundToDecimals, tryParseMeasurementPercentage, tryParseUserDecimal } from "@bloqer/utils";

/** Tracks actual edits, so display rounding cannot become a persisted change. */
export class DecimalInputDraft {
  private edited = false;

  constructor(private readonly options: { percentage?: boolean } = {}) {}

  change(raw: string, precision: number): string | null {
    this.edited = true;
    return this.parse(raw, precision, "live");
  }

  commit(raw: string, precision: number): string | null {
    if (!this.edited) return null;
    const canonical = this.parse(raw, precision, "commit");
    if (canonical !== null) this.edited = false;
    return canonical;
  }

  hasInvalidEdit(raw: string): boolean {
    return this.edited && this.read(raw, "commit") === null;
  }

  reset(): void {
    this.edited = false;
  }

  private read(raw: string, mode: "live" | "commit"): string | null {
    return this.options.percentage
      ? tryParseMeasurementPercentage(raw)
      : tryParseUserDecimal(raw, mode);
  }

  private parse(raw: string, precision: number, mode: "live" | "commit"): string | null {
    const parsed = this.read(raw, mode);
    if (parsed == null || parsed === "") return parsed;
    return roundToDecimals(parsed, precision);
  }
}
