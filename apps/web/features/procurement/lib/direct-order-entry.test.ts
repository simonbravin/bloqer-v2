import assert from "node:assert/strict";
import { test } from "node:test";
import type { PurchaseOrderLine, WbsOption } from "../components/purchase-order-lines-editor";
import { orderEntryPolicy, orderToRequestLines } from "./direct-order-entry";
import { purchaseOrderPreview } from "./purchase-order-preview";

const material: PurchaseOrderLine = {
  wbsNodeId: "one", description: "Cemento", unit: "bolsa", quantity: "10", unitPrice: "100",
  costType: "MATERIAL", costAnalysisLineId: "apu", productId: "sku", taxRate: "21", discountPct: "5",
};
const labor: PurchaseOrderLine = {
  wbsNodeId: "two", description: "Mano de obra", unit: "h", quantity: "1.2345", unitPrice: "25",
  costType: "LABOR", costAnalysisLineId: null, productId: null, taxRate: "10.5", discountPct: "0",
};
const options: WbsOption[] = [
  { id: "one", code: "01", name: "Muros", budgetName: "Base", apuLines: [
    { id: "apu", unitCost: "90", description: "Cemento", unit: "bolsa", quantity: "12", productId: "sku", category: "MATERIAL" },
  ] },
  { id: "two", code: "02", name: "Mano de obra", budgetName: "Base" },
];

const defaults = {
  allowDirectPo: true, allowEmergencyDirectPo: false, currency: "ARS", fxRate: "",
  iibbPerceptionRate: "3", purchaseRequestRequiredAboveArs: "1178.00",
  ...purchaseOrderPreview([material], "3"),
};

test("the order checks the inclusive threshold on discounted net + IVA + IIBB and the exact manual FX", () => {
  assert.equal(defaults.total, "1178.00");
  assert.equal(orderEntryPolicy(defaults).requiresRequest, true);
  assert.equal(orderEntryPolicy({ ...defaults, total: "1177.99" }).requiresRequest, false);
  assert.equal(orderEntryPolicy({ ...defaults, currency: "USD", total: "1", fxRate: "1178.000001" }).requiresRequest, true);
  assert.equal(orderEntryPolicy({ ...defaults, currency: "USD", total: "1", fxRate: "1177.994999" }).requiresRequest, false);
  for (const fxRate of ["", "0", "-1"]) {
    assert.equal(orderEntryPolicy({ ...defaults, currency: "USD", fxRate }).totalArs, null);
  }
  const incomplete = purchaseOrderPreview([material, { ...labor, quantity: "" }], "3");
  assert.equal(orderEntryPolicy({ ...defaults, ...incomplete }).totalArs, null);
  assert.equal(orderEntryPolicy({ ...defaults, iibbPerceptionRate: "-3" }).totalArs, null);
});

test("direct order disabled still permits an authorized emergency only at the configured threshold", () => {
  const forced = { ...defaults, allowDirectPo: false };
  assert.equal(orderEntryPolicy(forced).canStart, false);
  assert.equal(orderEntryPolicy({ ...forced, allowEmergencyDirectPo: true, purchaseRequestRequiredAboveArs: null }).canStart, false);
  const emergency = { ...forced, allowEmergencyDirectPo: true };
  const below = orderEntryPolicy({ ...emergency, total: "1177.99" });
  assert.equal(below.requiresRequest, true);
  assert.equal(below.emergencyAvailable, false);
  assert.equal(below.canStart, true);
  assert.equal(orderEntryPolicy(emergency).emergencyAvailable, true);
  assert.equal(orderEntryPolicy(defaults).emergencyAvailable, false);
});

test("review before a request copies each partida and precise quantity without commercial terms or order metadata", () => {
  const result = orderToRequestLines([{ ...material, varianceJustification: "Sólo para OC" }, labor], options);
  assert.ok(result.ok);
  assert.deepEqual(result.lines, [
    { wbsNodeId: "one", costAnalysisLineId: "apu", productId: "sku", costType: "MATERIAL", description: "Cemento", unit: "bolsa", quantity: "10", lineType: "MATERIAL", sortOrder: 0 },
    { wbsNodeId: "two", costAnalysisLineId: null, productId: null, costType: "LABOR", description: "Mano de obra", unit: "h", quantity: "1.2345", lineType: "SERVICE", sortOrder: 1 },
  ]);
});

test("the handoff never silently drops an incomplete, duplicate or stale item", () => {
  for (const row of [material, { ...labor, quantity: "" }, { ...labor, description: "" },
    { ...labor, wbsNodeId: "other" }, { ...labor, costAnalysisLineId: "wrong" }]) {
    assert.equal(orderToRequestLines([material, row], options).ok, false);
  }
});
