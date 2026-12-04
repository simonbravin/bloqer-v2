import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Prisma } from "@bloqer/database";
import { calculatePurchaseOrderClosure, closureSnapshotSchema } from "./purchase-order-closure-calc";
import { computeCostExposureByCommitment } from "../cost-control/cost-exposure";
import { buildProjectSupplierReport } from "../reports/project-supplier-report-pure";

const d = (value: string) => new Prisma.Decimal(value);
function order(received = "60") { return { subtotal: "1000", taxAmount: "0", iibbPerceptionAmount: "0", totalAmount: "1000", totalAmountArs: "1000", fxRate: "1", lines: [{ id: "line", quantity: "100", receivedQuantity: received, lineSubtotal: "1000", lineTax: "0", lineTotal: "1000" }] }; }
describe("D-155 whole-balance closure formulas", () => {
  it("partitions centavos and IIBB from stored components with exact half-up division", () => {
    const result = calculatePurchaseOrderClosure({ subtotal: "10", taxAmount: "2.10", iibbPerceptionAmount: "0.30", totalAmount: "12.40", totalAmountArs: "12.40", fxRate: "1", lines: [{ id: "line", quantity: "3", receivedQuantity: "1", lineSubtotal: "10", lineTax: "2.10", lineTotal: "12.10" }] });
    assert.deepEqual(result.amountsSnapshot.retained, { subtotal: "3.33", taxAmount: "0.70", iibbPerceptionAmount: "0.10", totalAmount: "4.13", totalAmountArs: "4.13" });
    assert.equal(result.amountsSnapshot.released.totalAmount, "8.27");
    assert.equal(result.lines[0]!.closedQuantity, "2.0000");
  });
  it("keeps real over-receipts, zero received and free quantities without creating delivery", () => {
    for (const [qty, kept, closed] of [["0", "0.00", "100.0000"], ["60", "600.00", "40.0000"], ["105", "1000.00", "0.0000"]]) {
      const value = calculatePurchaseOrderClosure(order(qty));
      assert.equal(value.amountsSnapshot.retained.subtotal, kept); assert.equal(value.lines[0]!.closedQuantity, closed);
      assert.equal(value.lines[0]!.receivedQuantity, d(qty!).toFixed(4));
    }
    const free = order("30"); free.subtotal = free.totalAmount = free.totalAmountArs = free.lines[0]!.lineSubtotal = free.lines[0]!.lineTotal = "0";
    assert.equal(calculatePurchaseOrderClosure(free).lines[0]!.closedQuantity, "70.0000");
  });
  it("conserves every component including FX and handles half cent without rounded ratios", () => {
    const po = order("0.0001"); po.fxRate = "1000.123456"; po.totalAmountArs = "1000123.46";
    const result = calculatePurchaseOrderClosure(po).amountsSnapshot;
    for (const key of Object.keys(result.original) as Array<keyof typeof result.original>) assert.ok(d(result.original[key]).equals(d(result.retained[key]).add(result.released[key])));
    const tiny = { ...order("1"), subtotal: "0.01", totalAmount: "0.01", totalAmountArs: "0.01", lines: [{ ...order("1").lines[0]!, quantity: "2", lineSubtotal: "0.01", lineTotal: "0.01" }] };
    assert.equal(calculatePurchaseOrderClosure(tiny).amountsSnapshot.retained.subtotal, "0.01");
  });
  it("rejects inconsistent originals and open JSON structures", () => {
    assert.throws(() => calculatePurchaseOrderClosure({ ...order(), totalAmount: "900" }));
    assert.throws(() => calculatePurchaseOrderClosure(order("-1")));
    assert.throws(() => calculatePurchaseOrderClosure({ ...order(), totalAmountArs: "1001" }));
    const value = calculatePurchaseOrderClosure(order()).amountsSnapshot;
    assert.equal(closureSnapshotSchema.safeParse({ ...value, arbitrary: "secret" }).success, false);
  });
  it("preserves debt above retained commitment, credit notes, reopening and independent origins", () => {
    const kept = d(calculatePurchaseOrderClosure(order()).amountsSnapshot.retained.subtotal);
    for (const [accrued, expected] of [["0", "600.00"], ["400", "600.00"], ["800", "800.00"], ["200", "600.00"]]) {
      const result = computeCostExposureByCommitment({ accrued: d(accrued!), commitments: [{ committed: kept, accruedLinked: d(accrued!) }] });
      assert.equal(result.expectedCostExposure.toFixed(2), expected);
    }
    assert.equal(computeCostExposureByCommitment({ accrued: d("800"), commitments: [{ committed: kept, accruedLinked: d("800") }, { committed: d("500"), accruedLinked: d("0") }] }).expectedCostExposure.toFixed(2), "1300.00");
    assert.equal(computeCostExposureByCommitment({ accrued: d("800"), commitments: [{ committed: d("1000"), accruedLinked: d("800") }] }).expectedCostExposure.toFixed(2), "1000.00");
  });
  it("keeps the supplier report PO grain distinct from line-grain floors", () => {
    const date = new Date("2026-11-30");
    const report = buildProjectSupplierReport({ purchaseOrders: [{ id: "po", supplierContactId: "s", supplierName: "S", status: "PARTIALLY_RECEIVED", balanceClosed: true, issueDate: date, lineSubtotal: d("600") }], invoices: [{ id: "i", supplierContactId: "s", supplierName: "S", issueDate: date, netAmount: d("500"), paidAmount: d("0"), netByOrder: new Map([["po", d("500")]]) }], receipts: [], payables: [] });
    assert.equal(report.totals.expectedExposure, "600.00"); assert.equal(report.rows[0]!.openPoCount, 0);
    const byLine = computeCostExposureByCommitment({ accrued: d("500"), commitments: [{ committed: d("300"), accruedLinked: d("500") }, { committed: d("300"), accruedLinked: d("0") }] });
    assert.equal(byLine.expectedCostExposure.toFixed(2), "800.00");
  });
});
