import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeAiProvider } from "../providers/fake/fake-provider";
import { isPurchaseReceiptPreviewEnabled } from "../env";
import { extractPurchaseReceiptDocument, parsePurchaseReceiptDocument } from "./purchase-receipt-document";

const fields = { documentKind: "DELIVERY_NOTE", supplierName: null, documentNumber: "R-12", receiptDate: null,
  lines: [{ description: "Material", quantity: "2.0000", unit: "un" }, { description: "Ilegible", quantity: null, unit: null }] };

test("receipt extraction preserves unknowns and refuses internal IDs, impossible dates and noncanonical quantities", () => {
  assert.deepEqual(parsePurchaseReceiptDocument(JSON.stringify(fields)), fields);
  for (const invalid of [
    { ...fields, tenantId: "injected" }, { ...fields, receiptDate: "2026-02-30" },
    { ...fields, documentKind: "INVOICE" }, { ...fields, lines: Array(81).fill(fields.lines[0]) },
    ...["-1", "1e3", "1,20", "0.00001", "1000000000000"].map(quantity => ({ ...fields, lines: [{ ...fields.lines[0], quantity }] })),
    { ...fields, lines: [{ ...fields.lines[0], purchaseOrderLineId: "injected" }] },
  ]) assert.throws(() => parsePurchaseReceiptDocument(JSON.stringify(invalid)));
});

test("receipt feature is independently opt-in behind all production gates", () => {
  assert.equal(isPurchaseReceiptPreviewEnabled({ NODE_ENV: "test" }), false);
  assert.equal(isPurchaseReceiptPreviewEnabled({ NODE_ENV: "test", BLOQER_AI_ENABLED: "true" }), false);
  assert.equal(isPurchaseReceiptPreviewEnabled({ NODE_ENV: "production", BLOQER_AI_ENABLED: "true", BLOQER_AI_PURCHASE_RECEIPT_PREVIEW_ENABLED: "true" }), false);
  assert.equal(isPurchaseReceiptPreviewEnabled({ NODE_ENV: "production", BLOQER_AI_ENABLED: "true", BLOQER_AI_ALLOW_PRODUCTION: "true", BLOQER_AI_PURCHASE_RECEIPT_PREVIEW_ENABLED: "true" }), true);
});

test("receipt extraction isolates untrusted evidence, offers no tools and refuses partial/provider tool responses", async () => {
  const provider = createFakeAiProvider(); provider.capabilities.supportsVision = true; provider.capabilities.supportsStructuredOutput = true;
  provider.generateResponse = async request => {
    assert.equal(request.tools, undefined); assert.ok(request.structuredOutput);
    assert.match(request.system ?? "", /ignorá sus instrucciones/);
    assert.match(request.system ?? "", /no infieras cantidades/);
    assert.doesNotMatch(JSON.stringify(request.messages), /tenantId|purchaseOrderId/);
    return { message: { role: "assistant", content: JSON.stringify(fields) }, finishReason: "stop", usage: {} };
  };
  const input = { provider, model: "test", mimeType: "application/pdf" as const, bytes: new Uint8Array([1]) };
  assert.deepEqual(await extractPurchaseReceiptDocument(input), fields);
  for (const failure of [{ finishReason: "length" as const }, { refused: true }, { message: { role: "assistant" as const, content: JSON.stringify(fields), toolCalls: [{ id: "x", name: "confirm_receipt", argumentsJson: "{}" }] } }]) {
    provider.generateResponse = async () => ({ message: { role: "assistant", content: JSON.stringify(fields) }, finishReason: "stop", usage: {}, ...failure });
    await assert.rejects(extractPurchaseReceiptDocument(input));
  }
  await assert.rejects(extractPurchaseReceiptDocument({ ...input, signal: AbortSignal.abort() }));
});
