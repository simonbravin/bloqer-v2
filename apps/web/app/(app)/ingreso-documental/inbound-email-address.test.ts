import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboundEmailEnv } from "@bloqer/config";
import type { ServiceContext } from "@bloqer/services";
import { inboundEmailAddressForInbox } from "./inbound-email-address";

const config: InboundEmailEnv = {
  signingSecret: "synthetic", apiKey: "synthetic",
  routes: [{ tenantId: "demo", companyId: "empresa", actorUserId: "receptor", address: "compras@example.test" }],
};
const operator = { roles: ["FINANCE"] as ServiceContext["roles"], tenantId: "demo", companyId: "empresa" };

test("shows only the mailbox that a corporate intake operator can process", () => {
  assert.equal(inboundEmailAddressForInbox(operator, null, () => config), "compras@example.test");
  assert.equal(inboundEmailAddressForInbox(operator, null, () => null), null);
  assert.equal(inboundEmailAddressForInbox({ ...operator, tenantId: "otro" }, null, () => config), null);
  assert.equal(inboundEmailAddressForInbox({ ...operator, companyId: "otra" }, null, () => config), null);
  for (const scope of [
    { actor: { ...operator, roles: ["VIEWER"] as ServiceContext["roles"] }, project: null },
    { actor: { ...operator, roles: ["PROJECT_MANAGER"] as ServiceContext["roles"] }, project: null },
    { actor: { ...operator, companyId: null }, project: null }, { actor: operator, project: "obra" },
  ]) {
    assert.equal(inboundEmailAddressForInbox(scope.actor, scope.project, () => { throw new Error("Unexpected config read"); }), null);
  }
});
