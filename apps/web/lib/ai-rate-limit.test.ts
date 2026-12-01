import assert from "node:assert/strict";
import { test } from "node:test";
import { aiQuotaErrorResponse } from "./ai-rate-limit";
import { aiQuotaFeedback } from "./ai-quota-feedback";

test("quota HTTP mapping preserves Retry-After and hides storage errors", async () => {
  const limited = aiQuotaErrorResponse({ code: "AI_QUOTA_EXCEEDED", retryAfterSec: 61, message: "PRIVATE" })!;
  assert.equal(limited.status, 429); assert.equal(limited.headers.get("Retry-After"), "61");
  assert.equal(limited.headers.get("Cache-Control"), "no-store");
  const body = await limited.json(); assert.equal(body.retryAfterSec, 61);
  assert.ok(!JSON.stringify(body).includes("PRIVATE"));
  const unavailable = aiQuotaErrorResponse({ code: "AI_QUOTA_UNAVAILABLE", message: "SECRET SQL" })!;
  assert.equal(unavailable.status, 503); assert.equal(unavailable.headers.get("Retry-After"), null);
  assert.match((await unavailable.json()).error, /carga manual/);
  assert.equal(aiQuotaErrorResponse(new Error("PRIVATE")), null);
});
test("cooldown uses server seconds without extending on unrelated errors", () => {
  const response = new Response(null, { status: 429, headers: { "Retry-After": "61" } });
  assert.deepEqual(aiQuotaFeedback(response, "Límite.", 1000), { message: "Límite. Podés volver a intentar en 61 segundos.", retryAt: 62000 });
  for (const raw of ["", "NaN", "-1", "1.5", "999999999"]) assert.equal(aiQuotaFeedback(new Response(null, { status: 429, headers: { "Retry-After": raw } }), "Límite.", 1000).retryAt, 0);
  assert.equal(aiQuotaFeedback(new Response(null, { status: 503, headers: { "Retry-After": "10" } }), "Manual", 1000).retryAt, 0);
});
