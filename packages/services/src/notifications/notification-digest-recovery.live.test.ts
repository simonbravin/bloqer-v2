import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { prisma } from "@bloqer/database";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { claimDigestLogOrSkip } from "./notification-digest.service";
import { findBlockingDigestLog, reconcileAcceptedDigests } from "./notification-digest-recovery";

describe("digest recovery on disposable SQL", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  let verified = false;
  before(async () => {
    await assertAuditDatabaseIdentity(prisma);
    verified = true;
    for (const id of [tenantId, otherTenantId]) await prisma.tenant.create({ data: { id, name: "Synthetic digest audit", slug: `audit-digest-${id}` } });
  });
  after(async () => {
    try {
      if (!verified) return;
      await prisma.emailDeliveryLog.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
      await prisma.tenant.deleteMany({ where: { id: { in: [tenantId, otherTenantId] } } });
    } finally { await prisma.$disconnect(); }
  });
  const data = (key: string) => ({ tenantId, recipientEmail: "digest@example.invalid", subject: "Synthetic digest", provider: "RESEND" as const, emailType: "NOTIFICATION_DIGEST" as const, idempotencyKey: key });

  it("concurrent workers reserve once and the claim never expires", async () => {
    const key = `notification-digest:${tenantId}:synthetic:2026-11-30`;
    let reservations = 0;
    const claim = () => claimDigestLogOrSkip(tenantId, key, true, async (db) => {
      reservations++;
      return db.emailDeliveryLog.create({ data: { ...data(key), status: "PENDING", createdAt: new Date("2026-11-01") }, select: { id: true } });
    });
    const results = await Promise.all([claim(), claim()]);
    assert.equal(results.filter((r) => r === "duplicate").length, 1);
    assert.equal(reservations, 1);
    assert.equal(await claim(), "duplicate");
    assert.equal(reservations, 1);
  });
  it("old uncertain failure outside latest ten blocks without rewriting history", async () => {
    const key = `notification-digest:${tenantId}:history`;
    const unknown = await prisma.emailDeliveryLog.create({ data: { ...data(key), status: "FAILED", errorMessage: "stale_pending_timeout", createdAt: new Date("2026-01-01") } });
    await prisma.emailDeliveryLog.createMany({ data: Array.from({ length: 12 }, () => ({ ...data(key), status: "FAILED" as const, errorMessage: "provider_rejected: invalid" })) });
    assert.equal((await findBlockingDigestLog(prisma, tenantId, key, true))?.id, unknown.id);
    assert.equal(await claimDigestLogOrSkip(tenantId, key, true, async () => assert.fail("must remain blocked")), "duplicate");
    assert.equal((await prisma.emailDeliveryLog.findUniqueOrThrow({ where: { id: unknown.id } })).status, "FAILED");
    assert.equal(await findBlockingDigestLog(prisma, otherTenantId, key, true), null);
    assert.equal(await findBlockingDigestLog(prisma, tenantId, `${key}:next-date`, true), null);
  });
  it("confirmed rejection allows a new reservation", async () => {
    const key = `notification-digest:${tenantId}:rejected`;
    await prisma.emailDeliveryLog.create({ data: { ...data(key), status: "FAILED", errorMessage: "provider_rejected: validation_error" } });
    assert.notEqual(await claimDigestLogOrSkip(tenantId, key, true, (db) => db.emailDeliveryLog.create({ data: { ...data(key), status: "PENDING" }, select: { id: true } })), "duplicate");
  });
  it("historical reconciliation is idempotent and never crosses tenant", async () => {
    const own = await prisma.emailDeliveryLog.create({ data: { ...data(`notification-digest:${tenantId}:accepted`), status: "PENDING", providerMessageId: "synthetic-ack", createdAt: new Date("2026-01-01") } });
    const foreign = await prisma.emailDeliveryLog.create({ data: { ...data(`notification-digest:${otherTenantId}:accepted`), tenantId: otherTenantId, status: "PENDING", providerMessageId: "foreign-ack" } });
    await Promise.all([reconcileAcceptedDigests(prisma, tenantId), reconcileAcceptedDigests(prisma, tenantId)]);
    assert.equal((await prisma.emailDeliveryLog.findUniqueOrThrow({ where: { id: own.id } })).status, "SENT");
    assert.equal((await prisma.emailDeliveryLog.findUniqueOrThrow({ where: { id: foreign.id } })).status, "PENDING");
  });
});
