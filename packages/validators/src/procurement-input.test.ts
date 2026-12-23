import assert from "node:assert/strict";
import { test } from "node:test";

import { createPurchaseOrderSchema, updatePurchaseOrderSchema, createPurchaseReceiptSchema, returnPurchaseOrderSchema, procurementDocumentReview, procurementDocumentReviewSchema, purchaseOrderApprovalReviewSchema } from "./procurement";
import { createPurchaseRequestSchema } from "./purchase-request";

const id = "deeb2ea2-a3d3-4a18-b066-7940f6e8996a";
const order = { projectId: id, supplierContactId: id, issueDate: "2026-11-04", lines: [{ wbsNodeId: id, description: "Material", quantity: "1", unitPrice: "10" }] };

test("T02/T04 preserve the exact manual attempt UUID and reject malformed keys", () => {
  const request = { projectId: id, neededByDate: "2026-11-04", lines: order.lines };
  for (const [schema, payload] of [[createPurchaseRequestSchema, request], [createPurchaseOrderSchema, order]] as const) {
    assert.equal(schema.parse({ ...payload, idempotencyKey: id }).idempotencyKey, id);
    for (const idempotencyKey of ["", null, 12, "not-a-key"]) {
      assert.equal(schema.safeParse({ ...payload, idempotencyKey }).success, false);
    }
  }
});

test("T19 requires the displayed document, company, project and precise revision, plus explicit approval intent", () => {
  const review = procurementDocumentReview({ id, projectId: id, companyId: id, updatedAt: new Date("2026-12-15T10:00:00.123Z") });
  assert.deepEqual(procurementDocumentReviewSchema.parse(review), review);
  for (const key of Object.keys(review)) {
    for (const bad of [undefined, "", "invalid", null]) {
      assert.equal(procurementDocumentReviewSchema.safeParse({ ...review, [key]: bad }).success, false);
    }
  }
  assert.equal(procurementDocumentReviewSchema.safeParse({ ...review, expectedUpdatedAt: "2026-12-15T10:00:00Z" }).success, false);
  assert.equal(purchaseOrderApprovalReviewSchema.safeParse(review).success, false);
  assert.equal(purchaseOrderApprovalReviewSchema.safeParse({ ...review, willAutoConfirm: "true" }).success, false);
  for (const willAutoConfirm of [false, true]) {
    assert.ok(purchaseOrderApprovalReviewSchema.safeParse({ ...review, willAutoConfirm }).success);
  }
});

test("procurement rejects impossible calendar dates and accepts a real leap day", () => {
  for (const issueDate of ["2026-02-30", "2026-02-29", "2026-13-01"]) assert.equal(createPurchaseOrderSchema.safeParse({ ...order, issueDate }).success, false);
  assert.equal(createPurchaseOrderSchema.safeParse({ ...order, issueDate: "2028-02-29" }).success, true);
  assert.equal(createPurchaseReceiptSchema.safeParse({ purchaseOrderId: id, receiptDate: "2026-02-30", idempotencyKey: id, lines: [{ purchaseOrderLineId: id, quantityReceived: "1" }] }).success, false);
});

test("procurement preserves positive manual FX at six decimals and rejects rates rounded to zero", () => {
  const parsed = createPurchaseOrderSchema.parse({ ...order, currency: "USD", fxRate: "1234.5678904" });
  assert.equal(parsed.fxRate, "1234.567890");
  for (const fxRate of ["0", "-1", "0.00000001"]) assert.equal(createPurchaseOrderSchema.safeParse({ ...order, currency: "USD", fxRate }).success, false);
});

test("procurement rejects blank operational text after whitespace normalization", () => {
  assert.equal(createPurchaseOrderSchema.safeParse({ ...order, lines: [{ ...order.lines[0], description: "   " }] }).success, false);
  assert.equal(returnPurchaseOrderSchema.safeParse({ reason: "   " }).success, false);
});

test("order creation and edits accept the same nonnegative IIBB rates as supplier invoices", () => {
  for (const iibbPerceptionRate of ["0", "0.0001", "3.1250", "102"]) {
    assert.ok(createPurchaseOrderSchema.safeParse({ ...order, iibbPerceptionRate }).success);
    assert.ok(updatePurchaseOrderSchema.safeParse({ iibbPerceptionRate }).success);
  }
  for (const iibbPerceptionRate of ["-3", "-0.0001"]) {
    assert.equal(createPurchaseOrderSchema.safeParse({ ...order, iibbPerceptionRate }).success, false);
    assert.equal(updatePurchaseOrderSchema.safeParse({ iibbPerceptionRate }).success, false);
  }
});
