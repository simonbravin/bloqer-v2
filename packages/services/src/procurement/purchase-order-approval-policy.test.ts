import assert from "node:assert/strict";
import { test } from "node:test";
import { getPurchaseOrderApprovalAvailability, resolveAuthorizeAndCommitTotalArs } from "./purchase-order-approval-policy";
import { getPurchaseOrderApprovalAvailability as workflowAvailability, canAuthorizeAndCommitPo, willApproveAutoConfirmPo } from "./purchase-order-workflow.service";

test("workflow keeps the same public approval function after the mechanical extraction", () => {
  assert.equal(workflowAvailability, getPurchaseOrderApprovalAvailability);
});

test("shared total resolution preserves live FX precedence, fallback and all three policy callers", () => {
  const settings = { allowSelfApproval: false, poApprovalThresholdArs: "1000", allowAuthorizeAndCommit: true, autoConfirmOnApprove: true };
  const order = { status: "SUBMITTED", totalAmount: "10", currency: "USD", fxRate: "200", totalAmountArs: "0", originRequestedByUserId: "requester" };
  const buyer = { actorUserId: "buyer", roles: ["PROCUREMENT"] as const };
  const ctx = { ...buyer, roles: [...buyer.roles] };
  assert.equal(resolveAuthorizeAndCommitTotalArs(order)?.toString(), "2000");
  assert.equal(resolveAuthorizeAndCommitTotalArs({ totalAmountArs: "12.34" })?.toString(), "12.34");
  assert.equal(resolveAuthorizeAndCommitTotalArs({ ...order, fxRate: null }), null);
  assert.equal(getPurchaseOrderApprovalAvailability(settings, order, ctx).canApprove, false);
  assert.equal(canAuthorizeAndCommitPo(settings, order, ctx), false);
  assert.equal(willApproveAutoConfirmPo(settings, order), false);
  const low = { ...order, totalAmount: "1" };
  assert.equal(getPurchaseOrderApprovalAvailability(settings, low, ctx).canApprove, true);
  assert.equal(canAuthorizeAndCommitPo(settings, low, ctx), true);
  assert.equal(willApproveAutoConfirmPo(settings, low), true);
});
