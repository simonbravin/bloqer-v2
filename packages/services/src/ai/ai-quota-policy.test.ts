import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateAiQuota, getAiQuotaConfig } from "./ai-quota-policy";
const now = new Date("2026-12-01T12:00:00Z");
const bucket = (count: number, offset: number) => ({ count, resetAt: new Date(now.getTime() + offset) });
const config = { userPerMinute: 2, tenantPerHour: 3 };
test("windows expire at the exact boundary and independently", () => {
  const user = bucket(2, 0), tenant = bucket(1, 100_000);
  const result = evaluateAiQuota(user, tenant, now, config);
  assert.ok(result.ok);
  assert.equal(result.user.count, 1); assert.equal(result.user.resetAt.getTime(), now.getTime() + 60_000);
  assert.equal(result.tenant.count, 2); assert.equal(result.tenant.resetAt, tenant.resetAt);
  assert.equal(user.count, 2); assert.equal(tenant.count, 1);
});
test("both exhausted windows use the longer retry without mutating either bucket", () => {
  const user = bucket(2, 59_001), tenant = bucket(3, 100_001);
  assert.deepEqual(evaluateAiQuota(user, tenant, now, config), { ok: false, retryAfterSec: 101 });
  assert.equal(user.count, 2); assert.equal(tenant.count, 3);
  assert.deepEqual(evaluateAiQuota(user, bucket(0, 0), now, config), { ok: false, retryAfterSec: 60 });
  assert.deepEqual(evaluateAiQuota(bucket(0, 0), tenant, now, config), { ok: false, retryAfterSec: 101 });
});
test("configuration accepts only positive SQL integers", () => {
  assert.deepEqual(getAiQuotaConfig({}), { userPerMinute: 20, tenantPerHour: 200 });
  for (const raw of ["", "0", "-1", "1.5", "NaN", "Infinity", "2147483648"]) assert.equal(getAiQuotaConfig({ BLOQER_AI_RATE_LIMIT_USER_PER_MINUTE: raw }).userPerMinute, 20);
  assert.deepEqual(getAiQuotaConfig({ BLOQER_AI_RATE_LIMIT_USER_PER_MINUTE: "4", BLOQER_AI_RATE_LIMIT_TENANT_PER_HOUR: "12" }), { userPerMinute: 4, tenantPerHour: 12 });
});
