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

 test("review limit counts UTF-8 bytes rather than UTF-16 characters", () => {
  const review = {
    version: 1,
    invoice: { issueDate: "", dueDate: "", invoiceLetter: null, pricesIncludeTax: false,
      iibbPerceptionRate: "", notes: "", lines: [] as { description: string; quantity: string; unitPrice: string; taxRate: string; discountPct: string }[] },
    fiscalReference: { text: "", issuerCuit: "", pointOfSale: "", voucherNumber: "", confirmed: false },
  };
  for (const character of ["a", "\u00e1", "\u754c", "\ud83d\ude00"]) {
    let accepted = 0;
    while (Buffer.byteLength(JSON.stringify(review), "utf8") <= 256 * 1024) {
      assert.equal(documentIntakeReviewSchema.safeParse(review).success, true);
      accepted++;
      review.invoice.lines.push({ description: character.repeat(1800), quantity: "1", unitPrice: "1", taxRate: "0", discountPct: "0" });
    }
    assert.ok(accepted > 0);
    assert.equal(documentIntakeReviewSchema.safeParse(review).success, false);
    review.invoice.lines = [];
  }
});
