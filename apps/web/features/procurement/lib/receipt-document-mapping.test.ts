import assert from "node:assert/strict";
import { test } from "node:test";
import type { PurchaseReceiptDocumentPreview } from "@bloqer/ai";
import { mapReceiptDocumentLines } from "./receipt-document-mapping";

const lines = [{ id: "one", description: "Material A", unit: "un", remainingQuantity: "20" }, { id: "two", description: "Material B", unit: "kg", remainingQuantity: "5" }];
const preview: PurchaseReceiptDocumentPreview = { documentKind: "DELIVERY_NOTE", supplierName: null, documentNumber: null, receiptDate: null,
  lines: [{ description: "A", quantity: "2.1250", unit: " UN " }, { description: "Dudoso", quantity: null, unit: null }], warnings: [], blockingReasons: [] };

test("receipt mapping is explicit, keeps unknown dates and never fills unselected items with their remaining balance", () => {
  assert.ok(mapReceiptDocumentLines(preview, lines, ["one", ""]).error);
  assert.deepEqual(mapReceiptDocumentLines(preview, lines, ["one", "exclude"]).value, { receiptDate: null, quantities: { one: "2.1250", two: "0" } });
  assert.ok(mapReceiptDocumentLines(preview, lines, ["exclude", "exclude"]).error);
  assert.ok(mapReceiptDocumentLines(preview, lines, ["foreign", "exclude"]).error);
  assert.ok(mapReceiptDocumentLines({ ...preview, documentKind: "OTHER" }, lines, ["one", "exclude"]).error);
  assert.ok(mapReceiptDocumentLines({ ...preview, blockingReasons: ["Bloqueado"] }, lines, ["one", "exclude"]).error);
});

test("receipt mapping rejects unknown, converted, duplicated and nonpositive item quantities without rounding", () => {
  for (const quantity of [null, "0", "-1", "NaN", "1e3", "0.00001"]) assert.ok(mapReceiptDocumentLines({ ...preview, lines: [{ ...preview.lines[0]!, quantity }] }, lines, ["one"]).error);
  for (const unit of [null, "caja", "unidad", ""]) assert.ok(mapReceiptDocumentLines({ ...preview, lines: [{ ...preview.lines[0]!, unit }] }, lines, ["one"]).error);
  assert.ok(mapReceiptDocumentLines({ ...preview, lines: [preview.lines[0]!, preview.lines[0]!] }, lines, ["one", "one"]).error);
  // Overage remains visible. The authoritative create service checks live reservations and tolerance.
  assert.equal(mapReceiptDocumentLines({ ...preview, lines: [{ ...preview.lines[0]!, quantity: "21" }] }, lines, ["one"]).value?.quantities.one, "21");
});
