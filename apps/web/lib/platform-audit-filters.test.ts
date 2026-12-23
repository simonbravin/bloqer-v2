import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePlatformAuditSearchParams } from "./platform-audit-filters";
import { PLATFORM_AUDIT_ACTION_LABEL_ES, platformAccountAuditDetail, platformAuditActionLabel } from "../features/platform/platform-audit-labels";

test("the activity filter exposes all three account actions in Spanish", () => {
  for (const key of ["email_change_requested", "email_changed", "password_reset_requested"]) {
    const action = "platform.user." + key;
    assert.ok(Object.hasOwn(PLATFORM_AUDIT_ACTION_LABEL_ES, action));
    assert.notEqual(platformAuditActionLabel(action), action);
    assert.equal(parsePlatformAuditSearchParams({ action }).data?.action, action);
  }
});

test("platform audit URL filters preserve a valid tenant/action and default empty values", () => {
  const targetTenantId = "11111111-1111-4111-8111-111111111111";
  const parsed = parsePlatformAuditSearchParams({ tenantId: ` ${targetTenantId} `, action: " platform.tenant.created ", limit: "200" });
  assert.ok(parsed.success);
  assert.deepEqual(parsed.data, { targetTenantId, action: "platform.tenant.created", limit: 200 });
  assert.deepEqual(parsePlatformAuditSearchParams({ tenantId: "", action: " ", limit: "" }), parsePlatformAuditSearchParams({}));
});

test("malformed URL filters produce validation feedback instead of throwing or widening the query", () => {
  for (const input of [
    { tenantId: "invalid" }, { limit: "1.5" }, { limit: "201" }, { limit: "0" },
    { limit: "NaN" }, { limit: "Infinity" }, { tenantId: ["one", "two"] },
    { action: "a".repeat(129) }, { action: ["one", "two"] },
  ]) {
    assert.equal(parsePlatformAuditSearchParams(input).success, false);
  }
});
test("account details show the complete change even when the metadata exceeds 120 characters", () => {
  const metadata = {
    userId: "a".repeat(36), confirmedBy: "a".repeat(36),
    previousEmail: "previous@example.org", newEmail: "current@example.org",
  };
  assert.equal(platformAccountAuditDetail("platform.user.email_changed", metadata), "previous@example.org → current@example.org");
  assert.equal(platformAccountAuditDetail("platform.tenant.provisioned", metadata), null);
});
