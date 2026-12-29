import assert from "node:assert/strict";
import { test } from "node:test";
import { Prisma } from "@bloqer/database";
import { contractLineValues, emptyContractTotals } from "../certification/contract-sheet-calc";
import { ServiceError } from "../types";
import { assertBillableCertificationAmount } from "./certification-money";

test("contract measurements that round to zero cannot start an invoice but one cent can", () => {
  const item = {
    code: "1",
    unit: "u",
    amount: new Prisma.Decimal(100),
    quantity: new Prisma.Decimal(100),
  };
  const amount = (pct: string) =>
    contractLineValues(item, emptyContractTotals(), new Prisma.Decimal(pct), new Prisma.Decimal(1))
      .periodAmount;
  const zero = amount("0.0010");
  const cent = amount("0.0050");
  assert.equal(zero.toFixed(2), "0.00");
  assert.equal(cent.toFixed(2), "0.01");
  assert.throws(
    () => assertBillableCertificationAmount(zero),
    (error: unknown) => error instanceof ServiceError && error.code === "CONFLICT",
  );
  assert.doesNotThrow(() => assertBillableCertificationAmount(cent));
  assert.doesNotThrow(() => assertBillableCertificationAmount(cent.plus(zero)));
});
