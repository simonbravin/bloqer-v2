import assert from "node:assert/strict";
import { test } from "node:test";

import { requestAwardAvailability, buildPurchaseRequestAwardGroups, canAwardQuoteLine, canQuickAwardQuoteLine, quoteLineOfferLabel } from "./purchase-request-award-selection";

const lines = [{ id: "waterproofing" }, { id: "anchor" }];
const quotes = ["supplier-a", "supplier-b"].map((id) => ({
  id,
  awardRevision: id + "-review",
  status: "RECEIVED",
  lines: lines.map((l) => ({ purchaseRequestLineId: l.id, lineTotal: "10.00" })),
}));

test("partial selection sends only the selected whole line", () => {
  assert.deepEqual(
    buildPurchaseRequestAwardGroups(lines, quotes, { waterproofing: "supplier-a" }),
    [{ procurementQuoteId: "supplier-a", awardRevision: "supplier-a-review", purchaseRequestLineIds: ["waterproofing"] }],
  );
});

test("zero historical and unquoted selections are rejected; gifts need explicit selection", () => {
  for (const offerKind of [null, "NOT_QUOTED"] as const) {
    const line = { purchaseRequestLineId: "anchor", offerKind, lineTotal: "0.00" };
    assert.equal(canAwardQuoteLine(line), false);
    assert.throws(() => buildPurchaseRequestAwardGroups(lines,
      [{ ...quotes[0]!, lines: [line] }], { anchor: "supplier-a" }), /selección cambió/);
  }
  const gift = { purchaseRequestLineId: "anchor", offerKind: "BONIFIED" as const, lineTotal: "0.00" };
  assert.equal(canAwardQuoteLine(gift), true);
  assert.equal(canQuickAwardQuoteLine(gift), false);
  assert.deepEqual(buildPurchaseRequestAwardGroups(lines,
    [{ ...quotes[0]!, lines: [gift] }], { anchor: "supplier-a" }),
    [{ procurementQuoteId: "supplier-a", awardRevision: "supplier-a-review", purchaseRequestLineIds: ["anchor"] }]);
  assert.equal(canQuickAwardQuoteLine({ offerKind: null, lineTotal: "0.01" }), true);
  assert.equal(quoteLineOfferLabel({ offerKind: null, lineTotal: "0" }, false), "Sin clasificar (histórico)");
  assert.equal(quoteLineOfferLabel({ offerKind: null, lineTotal: "0" }), "Cero sin clasificar · revisar");
});

test("groups whole lines by supplier without duplicating them", () => {
  assert.deepEqual(
    buildPurchaseRequestAwardGroups(lines, quotes, {
      waterproofing: "supplier-a",
      anchor: "supplier-b",
    }),
    [
      { procurementQuoteId: "supplier-a", awardRevision: "supplier-a-review", purchaseRequestLineIds: ["waterproofing"] },
      { procurementQuoteId: "supplier-b", awardRevision: "supplier-b-review", purchaseRequestLineIds: ["anchor"] },
    ],
  );
  assert.deepEqual(
    buildPurchaseRequestAwardGroups(lines, quotes, {
      waterproofing: "supplier-a",
      anchor: "supplier-a",
    }),
    [{ procurementQuoteId: "supplier-a", awardRevision: "supplier-a-review", purchaseRequestLineIds: ["waterproofing", "anchor"] }],
  );
});

test("leaving one selection pending removes it from the payload", () => {
  assert.deepEqual(
    buildPurchaseRequestAwardGroups(lines, quotes, {
      waterproofing: "",
      anchor: "supplier-b",
    }),
    [{ procurementQuoteId: "supplier-b", awardRevision: "supplier-b-review", purchaseRequestLineIds: ["anchor"] }],
  );
});

test("empty selection cannot invoke a mutation", () => {
  assert.throws(() => buildPurchaseRequestAwardGroups(lines, quotes, {}), /al menos un ítem/);
});

test("a refresh cannot resend an awarded line or an unrelated stale selection", () => {
  assert.deepEqual(
    buildPurchaseRequestAwardGroups(
      [{ id: "waterproofing", awardedPurchaseOrderId: "existing-po" }, lines[1]!],
      quotes,
      { waterproofing: "supplier-a", anchor: "supplier-b", unrelated: "supplier-a" },
    ),
    [{ procurementQuoteId: "supplier-b", awardRevision: "supplier-b-review", purchaseRequestLineIds: ["anchor"] }],
  );
});

test("rejects unavailable quotes and quotes missing a selected line", () => {
  for (const invalidQuotes of [
    [],
    [{ ...quotes[0]!, status: "REJECTED" }],
    [{ ...quotes[0]!, lines: [] }],
  ]) {
    assert.throws(
      () =>
        buildPurchaseRequestAwardGroups(lines, invalidQuotes, {
          waterproofing: "supplier-a",
        }),
      /selección cambió/,
    );
  }
});

test("a selected quote can still cover a free line after another award", () => {
  assert.deepEqual(
    buildPurchaseRequestAwardGroups(lines, [{ ...quotes[0]!, status: "SELECTED" }], {
      anchor: "supplier-a",
    }),
    [{ procurementQuoteId: "supplier-a", awardRevision: "supplier-a-review", purchaseRequestLineIds: ["anchor"] }],
  );
});

test("expiry blocks the winner but a received expired offer still counts toward the per-item minimum", () => {
  const offers = [
    { ...quotes[0]!, validUntil: "2026-12-15" },
    { ...quotes[1]!, status: "SELECTED", validUntil: "2026-12-14" },
  ];
  const checks = requestAwardAvailability(lines, offers, 2, "2026-12-15");
  assert.equal(checks.missing.size, 0);
  assert.equal(checks.blocked.get("supplier-b"), "Oferta vencida");
  assert.deepEqual(checks.quickAwards.get("supplier-a")?.purchaseRequestLineIds, ["waterproofing", "anchor"]);
  assert.equal(checks.quickAwards.has("supplier-b"), false);
  assert.equal(requestAwardAvailability(lines, [{ ...offers[0]!, iibbPerceptionRate: "-0.001" }], 1, "2026-12-15").blocked.get("supplier-a"), "Revisar IIBB");
});

test("partial and free items, historical zeros and covered lines preserve the quick-award contract", () => {
  const offers = [
    { ...quotes[0]!, validUntil: null },
    { ...quotes[1]!, validUntil: null, lines: [
      { purchaseRequestLineId: "waterproofing", offerKind: "BONIFIED" as const, lineTotal: "0" },
      { purchaseRequestLineId: "anchor", offerKind: "NOT_QUOTED" as const, lineTotal: "0" },
    ] },
    { ...quotes[1]!, id: "archived", status: "REJECTED", validUntil: null },
    { ...quotes[1]!, id: "legacy", lines: [{ purchaseRequestLineId: "anchor", lineTotal: "0" }], validUntil: null },
  ];
  const checks = requestAwardAvailability(lines, offers, 2, "2026-12-15");
  assert.deepEqual([...checks.missing], [["anchor", 1]]);
  assert.equal(checks.quickAwards.size, 0);
  const partial = requestAwardAvailability([{ id: "waterproofing" }, { id: "anchor", awardedPurchaseOrderId: "old" }], offers, 2, "2026-12-15");
  assert.equal(partial.missing.size, 0);
  assert.deepEqual([...partial.quickAwards], [["supplier-a", {
    procurementQuoteId: "supplier-a", awardRevision: "supplier-a-review", purchaseRequestLineIds: ["waterproofing"],
  }]]);
});
