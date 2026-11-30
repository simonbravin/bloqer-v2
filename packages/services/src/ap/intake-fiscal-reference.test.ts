import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeFiscalDigits, normalizeIntakeCuit, reviewedFiscalReference } from "./intake-fiscal-reference";
import { documentIntakeReviewSchema, documentIntakeSourceSchema } from "@bloqer/validators";

test("fiscal identity preserves precision and only removes spaces and hyphens from CUIT", () => {
  assert.equal(normalizeFiscalDigits("00012345678901234567890123456789"), "12345678901234567890123456789");
  assert.equal(normalizeFiscalDigits("000"), "0");
  assert.equal(normalizeIntakeCuit("30-12345678-9"), "30123456789");
  assert.equal(normalizeIntakeCuit("30.12345678.9"), null);
  assert.equal(normalizeIntakeCuit("3O123456789"), null);
});
test("partial reference can be saved but cannot be marked reviewed", () => {
  const reference = { text: "literal", issuerCuit: "", pointOfSale: "0001", voucherNumber: "1", confirmed: false };
  assert.equal(reviewedFiscalReference(reference, "C").reviewed, false);
  assert.throws(() => reviewedFiscalReference({ ...reference, confirmed: true }, "C"));
});
test("intake accepts only bounded closed document/review payloads", () => {
  assert.equal(documentIntakeSourceSchema.safeParse({ originalFileName: "a.pdf", mimeType: "application/pdf", sizeBytes: 3 * 1024 * 1024 + 1, sha256: "a".repeat(64) }).success, false);
  assert.equal(documentIntakeSourceSchema.safeParse({ originalFileName: "a.pdf", mimeType: "application/pdf", sizeBytes: 1, sha256: "a".repeat(64), remoteUrl: "https://example.invalid" }).success, false);
  assert.equal(documentIntakeReviewSchema.safeParse({ version: 1, rawAiResponse: "unreviewed" }).success, false);
});
