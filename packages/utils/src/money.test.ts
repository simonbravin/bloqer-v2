import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  resolveFxAmounts,
  roundMoney,
  roundToDecimals,
  serializeMoney,
  parseUserDecimal,
  formatGroupedDecimal,
  sumAmountArsStrings,
} from "./index";

describe("roundToDecimals half-up", () => {
  it("rounds 1.005 to 1.01 at 2dp", () => {
    assert.equal(roundToDecimals("1.005", 2), "1.01");
    assert.equal(roundMoney("1.005"), "1.01");
  });

  it("rounds 1.004 to 1.00 at 2dp", () => {
    assert.equal(roundMoney("1.004"), "1.00");
  });

  it("pads serializeMoney", () => {
    assert.equal(serializeMoney("100"), "100.00");
    assert.equal(serializeMoney("100.5"), "100.50");
  });

  it("coerces Decimal-like objects via toString (duplicate decimal.js copies)", () => {
    const foreign = { toString: () => "100.5" };
    assert.equal(serializeMoney(foreign as unknown as string), "100.50");
  });

  it("rejects plain objects and arrays instead of crashing on trim", () => {
    assert.throws(() => serializeMoney({} as unknown as string), /INVALID_AMOUNT/);
    assert.throws(() => serializeMoney([1.5] as unknown as string), /INVALID_AMOUNT/);
  });

  it("handles negatives", () => {
    assert.equal(roundMoney("-1.005"), "-1.01");
  });
});

describe("resolveFxAmounts", () => {
  it("ARS uses fx=1 and amount_ars at 2dp", () => {
    const r = resolveFxAmounts({ currency: "ARS", amount: "10.125" });
    assert.equal(r.fxRate, "1.000000");
    assert.equal(r.amountArs, "10.13");
  });

  it("multiplies without float and rounds amount_ars to 2", () => {
    const r = resolveFxAmounts({ currency: "USD", amount: "100", fxRate: "1180.1234567" });
    assert.equal(r.fxRate, "1180.123457");
    assert.equal(r.amountArs, serializeMoney(multiplyDecimal("100", r.fxRate)));
  });

  it("requires FX for non-ARS", () => {
    assert.throws(() => resolveFxAmounts({ currency: "USD", amount: "1" }), /FX_RATE_REQUIRED/);
  });
});

describe("sumAmountArsStrings", () => {
  it("sums and rounds to 2", () => {
    assert.equal(sumAmountArsStrings([{ amountArs: "1.10" }, { amountArs: "2.01" }]), "3.11");
  });
});

describe("parseUserDecimal and formatGroupedDecimal", () => {
  it("parses es-AR millions", () => {
    assert.equal(parseUserDecimal("1.234.567,89"), "1234567.89");
    assert.equal(formatGroupedDecimal("1234567.89"), "1.234.567,89");
  });

  it("parses US thousands and a plain integer", () => {
    assert.equal(parseUserDecimal("1,234,567.89"), "1234567.89");
    assert.equal(parseUserDecimal("2500000"), "2500000");
  });

  it("treats a single dot with 3 fraction digits as thousands on commit", () => {
    assert.equal(parseUserDecimal("1.234"), "1234");
    assert.equal(parseUserDecimal("1.234", "commit"), "1234");
  });

  it("live mode does not treat in-progress tokens as thousands or cents", () => {
    assert.throws(() => parseUserDecimal("1.234", "live"), /INVALID_AMOUNT/);
    assert.throws(() => parseUserDecimal("2.5", "live"), /INVALID_AMOUNT/);
    assert.throws(() => parseUserDecimal("10.", "live"), /INVALID_AMOUNT/);
    assert.equal(parseUserDecimal("2.50", "live"), "2.50");
    assert.equal(parseUserDecimal("1.234.567", "live"), "1234567");
  });

  it("parses US integers with multiple grouping commas", () => {
    assert.equal(parseUserDecimal("1,234,567"), "1234567");
  });

  it("rejects malformed grouping instead of concatenating decimals into a larger value", () => {
    for (const raw of ["2800,00002800,05", "95000,00001000,10", "2.800.05", "1,23,456.78", "1.23.456,78"]) {
      assert.throws(() => parseUserDecimal(raw, "commit"), /INVALID_AMOUNT/);
    }
    assert.equal(parseUserDecimal("-2.800,0500"), "-2800.0500");
    assert.equal(parseUserDecimal("(1,234,567.8901)"), "-1234567.8901");
  });
});

describe("compareDecimal", () => {
  it("treats padded and unpadded zeros as equal", () => {
    assert.equal(compareDecimal("0.00", "0"), 0);
    assert.equal(compareDecimal("0.0000", "0.00"), 0);
  });

  it("orders by magnitude, not lexicographic string", () => {
    assert.equal(compareDecimal("9.00", "10.00"), -1);
    assert.equal(compareDecimal("10.00", "9.99"), 1);
    assert.equal(compareDecimal("-1", "0"), -1);
    assert.equal(compareDecimal("0.01", "0.010"), 0);
  });
});

describe("divideDecimal half-up single round", () => {
  it("does not double-round 1.2245 / 1 to 2dp", () => {
    assert.equal(divideDecimal("1.2245", "1", 2), "1.22");
  });

  it("matches tax-style division 4.07 * 21 / 100", () => {
    // 85.47 / 100 = 0.8547 → 0.85
    assert.equal(divideDecimal(multiplyDecimal("4.07", "21"), "100", 2), "0.85");
  });
});
