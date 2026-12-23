import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canEditCompanyAp, canMutateApForScope, canRegisterApPayment, canViewCompanyAp } from "../ap/ap-access";
import { canEditCompanyAr, canMutateArForScope, canViewCompanyAr } from "../ar/ar-access";
import { canViewCompanyFinanceHub, canViewCompanyTreasury } from "../finance/finance-access";

describe("D-056 company finance helpers", () => {
  it("blocks operative combo from company hub/treasury/aging company", () => {
    const roles = ["PROCUREMENT", "WAREHOUSE", "SALES", "PROJECT_MANAGER"] as const;
    assert.equal(canViewCompanyFinanceHub([...roles]), false);
    assert.equal(canViewCompanyTreasury([...roles]), false);
    assert.equal(canViewCompanyAr([...roles]), false);
    assert.equal(canViewCompanyAp([...roles]), false);
  });

  it("allows FINANCE company hub and treasury", () => {
    assert.equal(canViewCompanyFinanceHub(["FINANCE"]), true);
    assert.equal(canViewCompanyTreasury(["FINANCE"]), true);
    assert.equal(canViewCompanyAr(["FINANCE"]), true);
    assert.equal(canViewCompanyAp(["FINANCE"]), true);
  });

  it("allows TREASURER company hub and treasury", () => {
    assert.equal(canViewCompanyFinanceHub(["TREASURER"]), true);
    assert.equal(canViewCompanyTreasury(["TREASURER"]), true);
    assert.equal(canViewCompanyAr(["TREASURER"]), true);
    assert.equal(canViewCompanyAp(["TREASURER"]), true);
  });

  it("blocks PROCUREMENT from company AP edit helper", () => {
    assert.equal(canEditCompanyAp(["PROCUREMENT"]), false);
    assert.equal(canMutateApForScope(["PROCUREMENT"], null), false);
    assert.equal(canMutateApForScope(["PROCUREMENT"], "proj-1"), true);
  });

  it("D-069: only company-finance / treasury may register AP payments", () => {
    assert.equal(canRegisterApPayment(["PROCUREMENT"]), false);
    assert.equal(canRegisterApPayment(["PROJECT_MANAGER"]), false);
    assert.equal(canRegisterApPayment(["PROJECT_FINANCE"]), false);
    assert.equal(canRegisterApPayment(["FINANCE"]), true);
    assert.equal(canRegisterApPayment(["TREASURER"]), true);
    assert.equal(canRegisterApPayment(["OWNER"]), true);
    assert.equal(canRegisterApPayment(["ADMIN"]), true);
    assert.equal(canRegisterApPayment(["VIEWER"]), false);
  });

  it("keeps corporate authorizations whole when roles are combined", () => {
    const roles = ["OWNER", "ADMIN", "TREASURER", "FINANCE", "VIEWER", "PROCUREMENT", "PROJECT_FINANCE",
      "PROJECT_MANAGER", "WAREHOUSE", "SALES", "PROJECT_VIEWER", "SITE_FOREMAN"] as const;
    for (const check of [canRegisterApPayment, canEditCompanyAp, canViewCompanyAp, canEditCompanyAr, canViewCompanyAr]) {
      for (const a of roles) for (const b of roles) {
        assert.equal(check([a, b]), check([a]) || check([b]), check.name + " " + a + "+" + b);
      }
    }
    assert.equal(canMutateApForScope(["VIEWER", "PROCUREMENT"], null), false);
    assert.equal(canMutateApForScope(["VIEWER", "PROCUREMENT"], "project"), true);
    assert.equal(canViewCompanyAp(["PROCUREMENT", "VIEWER"]), true);
    assert.equal(canMutateArForScope(["VIEWER", "PROJECT_MANAGER"], null), false);
    assert.equal(canMutateArForScope(["VIEWER", "PROJECT_MANAGER"], "project"), true);
  });

  it("blocks SALES from company AR mutate on corporate scope", () => {
    assert.equal(canMutateArForScope(["SALES"], null), false);
    assert.equal(canMutateArForScope(["SALES"], "proj-1"), true);
    assert.equal(canMutateArForScope(["TREASURER"], null), true);
  });

  it("VIEWER: company hub/AP/AR yes; treasury no (D-111)", () => {
    assert.equal(canViewCompanyFinanceHub(["VIEWER"]), true);
    assert.equal(canViewCompanyAp(["VIEWER"]), true);
    assert.equal(canViewCompanyAr(["VIEWER"]), true);
    assert.equal(canViewCompanyTreasury(["VIEWER"]), false);
  });

  it("PROJECT_FINANCE cannot open company hub", () => {
    assert.equal(canViewCompanyFinanceHub(["PROJECT_FINANCE"]), false);
    assert.equal(canViewCompanyAr(["PROJECT_FINANCE"]), false);
    assert.equal(canViewCompanyAp(["PROJECT_FINANCE"]), false);
  });
});
