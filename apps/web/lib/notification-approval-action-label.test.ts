import assert from "node:assert/strict";
import { test } from "node:test";
import { notificationApprovalActionLabel } from "./notification-approval-action-label";

test("an approval notice invites review only with current service eligibility", () => {
  assert.equal(notificationApprovalActionLabel({ canApprove: true }), "Revisar aprobación");
  assert.equal(notificationApprovalActionLabel({ canApprove: false }), "Ver orden de compra");
  assert.equal(notificationApprovalActionLabel(), "Ver orden de compra");
});
