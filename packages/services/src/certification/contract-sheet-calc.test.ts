import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Prisma } from "@bloqer/database";
import { contractMeasurementAmount } from "@bloqer/utils";
import { publishContractSheetSchema } from "@bloqer/validators";
import {
  checkSheetDistribution,
  contractLineValues,
  emptyContractTotals,
} from "./contract-sheet-calc";

const d = (value: string) => new Prisma.Decimal(value);
const item = {
  code: "10.10",
  name: "Partida",
  unit: "m2",
  quantity: "999",
  amount: "160.00",
  incidencePct: "80",
};
const second = { ...item, code: "10.1", quantity: "1", amount: "40.00", incidencePct: "20" };
const line = { ...item, quantity: d(item.quantity), amount: d(item.amount) };

describe("D-168 adjudicated totals", () => {
  it("rounds each period once, independently of the rounded unit price and physical progress", () => {
    const measured = contractLineValues(line, emptyContractTotals(), d("62.5"), d("21"));
    assert.equal(measured.periodAmount.toFixed(2), "100.00");
    assert.equal(measured.physicalPct.toString(), "21");
    assert.equal(measured.unitSalePriceSnapshot.times(measured.currentQty).toFixed(2), "100.02");
    assert.equal(contractMeasurementAmount("0.01", "50"), "0.01");
    assert.equal(contractMeasurementAmount("99999999999999.99", "100"), "99999999999999.99");
  });
  it("retains codes as text and allows only demonstrable rounding residues", () => {
    assert.equal(checkSheetDistribution([item, second], d("200")).difference, "0.00");
    const parts = [item, second].map((i) => ({ ...i, amount: "0.51", incidencePct: "50" }));
    const result = checkSheetDistribution(parts, d("1.01"));
    assert.equal(result.distributedAmount, "1.02");
    assert.equal(result.difference, "-0.01");
    assert.ok(result.warnings.length);
    assert.throws(
      () => checkSheetDistribution([{ ...item, amount: "159.99" }, second], d("200")),
      /concilian/,
    );
  });
  it("rejects duplicates, missing incidence, inconsistent chapters and invalid units or amounts", () => {
    assert.throws(() => checkSheetDistribution([item, item], d("200")), /repite/);
    assert.throws(() => checkSheetDistribution([item], d("160")), /100/);
    assert.throws(
      () => checkSheetDistribution([{ ...item, groupCode: "10" }, second], d("200")),
      /rubro/,
    );
    for (const invalid of [
      { quantity: "0" },
      { amount: "-1" },
      { amount: "0.001" },
      { incidencePct: "100.01" },
      { unit: "" },
    ])
      assert.equal(
        publishContractSheetSchema.shape.items.safeParse([{ ...item, ...invalid }]).success,
        false,
      );
  });
  it("rejects independently the economic, amount and physical cumulative limits", () => {
    for (const prior of [{ pct: d("90") }, { amount: d("130") }, { physical: d("95") }]) {
      assert.throws(
        () => contractLineValues(line, { ...emptyContractTotals(), ...prior }, d("25"), d("10")),
        /supera/,
      );
    }
  });
});
