import assert from "node:assert/strict";
import { test } from "node:test";
import { digestDeliveryPresentation } from "./scheduled-report-labels";

const now = new Date("2026-11-30T12:00:00Z");
test("digest uncertainty stays visible for abandoned and historical records", () => {
  const pending = { status: "PENDING" as const, errorMessage: null, createdAt: new Date("2026-11-29T10:00:00Z") };
  assert.equal(digestDeliveryPresentation(pending, now).label, "Sin confirmar");
  assert.match(digestDeliveryPresentation(pending, now).hint, /Requiere revisión/);
  assert.equal(digestDeliveryPresentation({ ...pending, status: "FAILED" }, now).label, "Sin confirmar");
  assert.equal(digestDeliveryPresentation({ ...pending, status: "FAILED", errorMessage: "provider_rejected: invalid" }, now).label, "Fallido");
});
test("recent pending does not request review yet and acknowledgement is not claimed as receipt", () => {
  const row = { status: "PENDING" as const, errorMessage: null, createdAt: now };
  assert.doesNotMatch(digestDeliveryPresentation(row, now).hint, /Requiere revisión/);
  assert.equal(digestDeliveryPresentation({ ...row, providerMessageId: "ack" }, now).label, "Pendiente de registro");
  assert.match(digestDeliveryPresentation({ ...row, status: "SENT" }, now).hint, /no confirma su entrega/);
});
