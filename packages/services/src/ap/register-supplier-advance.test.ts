import assert from "node:assert/strict";
import { test } from "node:test";
import { registerSupplierAdvance } from "./register-supplier-advance.service";
import { ServiceError } from "../types";

test("a user without AP or Treasury payment permissions cannot register an advance", async () => {
  await assert.rejects(
    () =>
      registerSupplierAdvance(
        {
          projectId: "00000000-0000-4000-8000-000000000001",
          purchaseOrderId: "00000000-0000-4000-8000-000000000004",
          idempotencyKey: "00000000-0000-4000-8000-000000000005",
          supplierContactId: "00000000-0000-4000-8000-000000000002",
          paymentDate: "2026-05-29",
          accountId: "00000000-0000-4000-8000-000000000003",
          currency: "ARS",
          amount: "100",
        },
        {
          actorUserId: "u",
          tenantId: "t",
          companyId: null,
          roles: [],
        },
      ),
    (err: unknown) => {
      assert.ok(err instanceof ServiceError);
      assert.equal(err.code, "FORBIDDEN");
      return true;
    },
  );
});
