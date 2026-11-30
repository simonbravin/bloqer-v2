import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prisma } from "@bloqer/database";
import { findBlockingDigestLog, reconcileAcceptedDigests } from "./notification-digest-recovery";

const row = (status: string, errorMessage: string | null = null, providerMessageId: string | null = null) =>
  ({ id: "log", status, errorMessage, providerMessageId, skippedReason: null });

for (const [name, value, blocked] of [
  ["pending without acknowledgement never expires", row("PENDING"), true],
  ["uncertain failure remains blocked", row("FAILED", "stale_pending_timeout"), true],
  ["historical failure without evidence remains blocked", row("FAILED"), true],
  ["explicit rejection can retry", row("FAILED", "provider_rejected: validation_error"), false],
  ["acknowledgement wins over conflicting failure text", row("FAILED", "provider_rejected: error", "provider-id"), true],
  ["accepted email blocks", row("SENT"), true],
  ["empty digest blocks", { ...row("SKIPPED"), skippedReason: "digest_empty" }, true],
] as const) {
  test(name, async () => {
    const db = { emailDeliveryLog: { findMany: async (args: { where: unknown; take?: number }) => {
      assert.deepEqual(args.where, { tenantId: "tenant", emailType: "NOTIFICATION_DIGEST", idempotencyKey: "daily-key" });
      assert.equal(args.take, undefined);
      return [value];
    } } } as unknown as Prisma.TransactionClient;
    assert.equal(Boolean(await findBlockingDigestLog(db, "tenant", "daily-key", true)), blocked);
  });
}

test("a blocker beyond the ten latest failures is preserved", async () => {
  const db = { emailDeliveryLog: { findMany: async () => [
    ...Array.from({ length: 12 }, () => row("FAILED", "provider_rejected: invalid")), row("FAILED"),
  ] } } as unknown as Prisma.TransactionClient;
  assert.ok(await findBlockingDigestLog(db, "tenant", "daily-key", true));
});

test("configuration skip follows existing retry rules", async () => {
  const db = { emailDeliveryLog: { findMany: async () => [{ ...row("SKIPPED"), skippedReason: "email_not_configured" }] } } as unknown as Prisma.TransactionClient;
  assert.ok(await findBlockingDigestLog(db, "tenant", "daily-key", false));
  assert.equal(await findBlockingDigestLog(db, "tenant", "daily-key", true), null);
});

test("historical reconciliation uses a stable cursor and conditional tenant-scoped acknowledgements", async () => {
  let page = 0;
  let updates = 0;
  const db = { emailDeliveryLog: {
    findMany: async (args: { where: Record<string, unknown>; take: number; orderBy: unknown }) => {
      assert.equal(args.take, 100);
      assert.deepEqual(args.orderBy, { id: "asc" });
      assert.deepEqual(args.where, { tenantId: "tenant", emailType: "NOTIFICATION_DIGEST", status: "PENDING",
        providerMessageId: { not: null }, ...(page ? { id: { gt: "099" } } : {}) });
      return page++ === 0 ? Array.from({ length: 100 }, (_, n) => ({ id: String(n).padStart(3, "0"), providerMessageId: `ack-${n}` })) : [];
    },
    updateMany: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      assert.equal(args.where.tenantId, "tenant"); assert.equal(args.where.status, "PENDING");
      assert.equal(args.where.emailType, "NOTIFICATION_DIGEST");
      assert.equal(args.where.providerMessageId, `ack-${updates++}`);
      assert.equal(args.data.status, "SENT");
      return { count: 0 }; // A concurrent reconciler is harmless.
    },
  } } as unknown as Prisma.TransactionClient;
  await reconcileAcceptedDigests(db, "tenant");
  assert.equal(page, 2); assert.equal(updates, 100);
});
