import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Prisma } from "@bloqer/database";
import { ServiceError, type ServiceContext } from "../types";
import { registerSupplierAdvance, verifySupplierAdvanceAttempt } from "./register-supplier-advance.service";
import { advanceAmounts } from "./supplier-advance-read";

test("a cancelled advance retains its original amount but has no available balance", () => {
  const amounts = { amount: new Prisma.Decimal("180.15"), appliedAmount: new Prisma.Decimal(0), refundedAmount: new Prisma.Decimal(0) };
  assert.deepEqual(advanceAmounts({ ...amounts, cancelledAt: new Date() }), {
    amount: "180.15", applied: "0.00", refunded: "0.00", available: "0.00",
  });
  assert.equal(advanceAmounts({ ...amounts, cancelledAt: null }).available, "180.15");
  assert.equal(advanceAmounts({ ...amounts, appliedAmount: new Prisma.Decimal("20.05") }).available, "160.10");
});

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

test("T39 verification needs a payment operator and an explicit company before accessing a project", async () => {
  const ctx: ServiceContext = { actorUserId: randomUUID(), tenantId: randomUUID(), companyId: randomUUID(), roles: ["PROCUREMENT"] };
  const destination = { kind: "register" as const, purchaseOrderId: randomUUID() };
  await assert.rejects(verifySupplierAdvanceAttempt(randomUUID(), destination, randomUUID(), ctx), { code: "FORBIDDEN" });
  await assert.rejects(verifySupplierAdvanceAttempt(randomUUID(), destination, randomUUID(), {
    ...ctx, companyId: null, roles: ["OWNER"],
  }), { code: "FORBIDDEN" });
});

test("T39 verification validates the operation and key before database access", async () => {
  const ctx: ServiceContext = { actorUserId: randomUUID(), tenantId: randomUUID(), companyId: randomUUID(), roles: ["FINANCE"] };
  const verify = (advanceId: string, key: string) => verifySupplierAdvanceAttempt(randomUUID(), { kind: "refund", advanceId }, key, ctx);
  await assert.rejects(verify("invalid", randomUUID()), { code: "VALIDATION" });
  await assert.rejects(verify(randomUUID(), "%"), { code: "VALIDATION" });
});
