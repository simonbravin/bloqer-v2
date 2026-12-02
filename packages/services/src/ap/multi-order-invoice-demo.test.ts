import assert from "node:assert/strict";
import { test } from "node:test";

import { addDecimal, serializeMoney } from "@bloqer/utils";

import { previewMultiOrderInvoiceDemo, suggestPerceptionByNet } from "./multi-order-invoice-demo";

const allocations = (a: string, b: string) => [
  { orderId: "oc-demo-a", perception: a },
  { orderId: "oc-demo-b", perception: b },
];

test("the demo bills only the quantities received and records the fiscal totals and partial payment once", () => {
  const result = previewMultiOrderInvoiceDemo();
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.perceptionDifference, "0.00");
  assert.deepEqual(result.invoice, {
    subtotal: "300.34", tax: "42.06", perception: "9.01", total: "351.41", payment: "150.00", balance: "201.41",
  });
  assert.deepEqual(result.orders.map(order => [
    order.orderedQuantity, order.receivedQuantity, order.invoicedQuantity, order.subtotal, order.tax,
    order.goodsTotal, order.suggestedPerception, order.perception, order.allocatedTotal,
  ]), [
    ["5", "3", "3", "100.17", "21.04", "121.21", "3.01", "3.01", "124.22"],
    ["4", "1", "1", "200.17", "21.02", "221.19", "6.00", "6.00", "227.19"],
  ]);
  for (const order of result.orders) {
    assert.ok(!("payment" in order) && !("suggestedPayment" in order) && !("balance" in order) && !("allocatedBalance" in order));
  }
});

test("Finance may accept a different exact split, including a zero share, without changing the invoice", () => {
  const original = previewMultiOrderInvoiceDemo();
  for (const [a, b, firstTotal, secondTotal] of [
    ["4.00", "5.01", "125.21", "226.20"],
    ["0.00", "9.01", "121.21", "230.20"],
  ] as const) {
    const result = previewMultiOrderInvoiceDemo({ allocations: allocations(a, b).reverse() });
    assert.equal(result.valid, true);
    assert.equal(result.perceptionDifference, "0.00");
    assert.deepEqual(result.invoice, original.invoice);
    assert.deepEqual(result.orders.map(order => [order.perception, order.allocatedTotal]), [[a, firstTotal], [b, secondTotal]]);
    assert.equal(serializeMoney(addDecimal(firstTotal, secondTotal)), result.invoice.total);
    assert.deepEqual(result.orders.map(order => order.suggestedPerception), ["3.01", "6.00"]);
  }
});

test("a cent over or under cannot be accepted and has a signed difference from the header", () => {
  for (const [b, difference] of [["5.00", "0.01"], ["5.02", "-0.01"]] as const) {
    const result = previewMultiOrderInvoiceDemo({ allocations: allocations("4.00", b) });
    assert.equal(result.valid, false);
    assert.equal(result.perceptionDifference, difference);
    assert.ok(result.errors.length > 0);
  }
});

test("invalid cent precision and input shapes are rejected before they can produce a matching sum", () => {
  for (const value of ["", " ", "-0.01", "4.001", "4,00", "1e2", "NaN", "Infinity"]) {
    const result = previewMultiOrderInvoiceDemo({ allocations: allocations(value, "9.01") });
    assert.equal(result.valid, false);
    assert.equal(result.perceptionDifference, null);
    assert.equal(result.orders[0]!.allocatedTotal, null);
  }
  const incomplete = [allocations("9.01", "0")[0]!];
  const duplicate = [incomplete[0]!, { ...incomplete[0]!, perception: "0" }];
  const foreign = [incomplete[0]!, { orderId: "outside", perception: "0.00" }];
  for (const manual of [incomplete, duplicate, foreign, []]) {
    const result = previewMultiOrderInvoiceDemo({ allocations: manual });
    assert.equal(result.valid, false);
    assert.equal(result.perceptionDifference, null);
  }
});

test("largest remainders work across N orders; tied cents go to stable order IDs", () => {
  const orders = [
    { orderId: "d", subtotal: "1.00" }, { orderId: "b", subtotal: "1.00" },
    { orderId: "a", subtotal: "1.00" }, { orderId: "c", subtotal: "1.00" },
    { orderId: "zero", subtotal: "0.00" },
  ];
  for (const input of [orders, [...orders].reverse()]) {
    const suggestion = suggestPerceptionByNet("0.02", input);
    assert.deepEqual(Object.fromEntries(suggestion!.map(row => [row.orderId, row.perception])), {
      a: "0.01", b: "0.01", c: "0.00", d: "0.00", zero: "0.00",
    });
  }
  // Unequal weights differing by one cent above Number.MAX_SAFE_INTEGER cents.
  assert.deepEqual(suggestPerceptionByNet("0.01", [
    { orderId: "a", subtotal: "99999999999999.98" }, { orderId: "b", subtotal: "99999999999999.99" },
  ]), [{ orderId: "a", perception: "0.00" }, { orderId: "b", perception: "0.01" }]);
});

test("zero perception needs no weights and a positive perception on zero net has no suggestion", () => {
  const zeroBase = [{ orderId: "order", subtotal: "0" }];
  assert.deepEqual(suggestPerceptionByNet("0", zeroBase), [{ orderId: "order", perception: "0.00" }]);
  assert.deepEqual(suggestPerceptionByNet("0", []), []);
  assert.equal(suggestPerceptionByNet("0.01", zeroBase), null);
  assert.throws(() => suggestPerceptionByNet("-1", zeroBase), RangeError);
  assert.throws(() => suggestPerceptionByNet("0", [{ orderId: "a", subtotal: "1.001" }]), RangeError);
  assert.throws(() => suggestPerceptionByNet("0", [...zeroBase, ...zeroBase]), RangeError);
});
