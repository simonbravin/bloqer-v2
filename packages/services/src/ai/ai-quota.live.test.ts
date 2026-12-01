import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { prisma } from "@bloqer/database";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { admitAiRequest } from "./ai-quota.service";
import { AiQuotaError } from "./ai-quota-policy";
import type { ServiceContext } from "../types";

describe("D-156 shared AI admissions on disposable SQL", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  const tenantId = randomUUID(), otherTenantId = randomUUID(), userId = randomUUID(), otherUserId = randomUUID();
  const ctx: ServiceContext = { tenantId, actorUserId: userId, companyId: null, roles: ["OWNER"] };
  const second = new (prisma.constructor as new () => typeof prisma)();
  let verified = false;
  before(async () => {
    await assertAuditDatabaseIdentity(prisma); await assertAuditDatabaseIdentity(second); verified = true;
    for (const id of [tenantId, otherTenantId]) await prisma.tenant.create({ data: { id, name: "Synthetic AI quota", slug: `audit-quota-${id}` } });
    for (const id of [userId, otherUserId]) await prisma.user.create({ data: { id, status: "ACTIVE", name: "Synthetic quota actor", email: `${id}@example.invalid` } });
    for (const [tenant, user] of [[tenantId, userId], [tenantId, otherUserId], [otherTenantId, userId]]) {
      await prisma.userMembership.create({ data: { userId: user!, tenantId: tenant!, roles: ["OWNER"], status: "ACTIVE" } });
    }
  });
  beforeEach(async () => {
    await prisma.$executeRaw`DELETE FROM ai_user_quota_buckets WHERE "tenantId" IN (${tenantId}, ${otherTenantId})`;
    await prisma.$executeRaw`DELETE FROM ai_tenant_quota_buckets WHERE "tenantId" IN (${tenantId}, ${otherTenantId})`;
  });
  after(async () => {
    try {
      if (verified) {
        await prisma.userMembership.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
        await prisma.tenant.deleteMany({ where: { id: { in: [tenantId, otherTenantId] } } });
        await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
      }
    } finally { await second.$disconnect(); await prisma.$disconnect(); }
  });
  const config = { userPerMinute: 1, tenantPerHour: 1 };
  async function counts() {
    return prisma.$queryRaw<Array<{ count: number; resetAt: Date }>>`SELECT count, "resetAt" FROM ai_tenant_quota_buckets WHERE "tenantId" = ${tenantId}`;
  }

  it("independent clients compete for one slot and only one commits both counters", async () => {
    const result = await Promise.allSettled([admitAiRequest(ctx, config, prisma), admitAiRequest({ ...ctx, actorUserId: otherUserId }, config, second)]);
    assert.equal(result.filter(r => r.status === "fulfilled").length, 1);
    const rejection = result.find(r => r.status === "rejected") as PromiseRejectedResult;
    assert.equal(rejection.reason.code, "AI_QUOTA_EXCEEDED");
    assert.equal((await counts())[0]!.count, 1);
    const users = await prisma.$queryRaw<Array<{ total: bigint }>>`SELECT sum(count)::bigint AS total FROM ai_user_quota_buckets WHERE "tenantId" = ${tenantId}`;
    assert.equal(Number(users[0]!.total), 1);
  });
  it("tenant denial does not burn the same user's slot after the tenant window expires", async () => {
    await admitAiRequest(ctx, config);
    await assert.rejects(admitAiRequest({ ...ctx, actorUserId: otherUserId }, config), { code: "AI_QUOTA_EXCEEDED" });
    await prisma.$executeRaw`UPDATE ai_tenant_quota_buckets SET "resetAt" = clock_timestamp() - interval '1 second' WHERE "tenantId" = ${tenantId}`;
    await admitAiRequest({ ...ctx, actorUserId: otherUserId }, config);
    assert.equal((await counts())[0]!.count, 1);
  });
  it("user denial does not burn tenant quota and company changes do not bypass it", async () => {
    const limit = { userPerMinute: 1, tenantPerHour: 2 };
    await admitAiRequest(ctx, limit);
    await assert.rejects(admitAiRequest({ ...ctx, companyId: randomUUID() }, limit), { code: "AI_QUOTA_EXCEEDED" });
    assert.equal((await counts())[0]!.count, 1);
    await admitAiRequest({ ...ctx, actorUserId: otherUserId }, limit);
    assert.equal((await counts())[0]!.count, 2);
  });
  it("a new client retains usage while another tenant has independent quota", async () => {
    await admitAiRequest(ctx, config);
    const restarted = new (prisma.constructor as new () => typeof prisma)();
    try { await assert.rejects(admitAiRequest(ctx, config, restarted), { code: "AI_QUOTA_EXCEEDED" }); }
    finally { await restarted.$disconnect(); }
    await admitAiRequest({ ...ctx, tenantId: otherTenantId }, config, second);
  });
  it("expired windows reset independently using the SQL clock", async () => {
    await admitAiRequest(ctx, { userPerMinute: 1, tenantPerHour: 3 });
    const original = (await counts())[0]!;
    await prisma.$executeRaw`UPDATE ai_user_quota_buckets SET "resetAt" = clock_timestamp() - interval '1 second' WHERE "tenantId" = ${tenantId} AND "userId" = ${userId}`;
    await admitAiRequest(ctx, { userPerMinute: 1, tenantPerHour: 3 });
    const current = (await counts())[0]!;
    assert.equal(current.count, 2); assert.equal(current.resetAt.getTime(), original.resetAt.getTime());
  });
  it("inactive membership and foreign membership cannot consume or persist quota", async () => {
    await prisma.userMembership.update({ where: { userId_tenantId: { userId, tenantId } }, data: { status: "INACTIVE" } });
    try { await assert.rejects(admitAiRequest(ctx, config), { code: "FORBIDDEN" }); assert.equal((await counts()).length, 0); }
    finally { await prisma.userMembership.update({ where: { userId_tenantId: { userId, tenantId } }, data: { status: "ACTIVE" } }); }
    await assert.rejects(prisma.$executeRaw`INSERT INTO ai_user_quota_buckets ("tenantId","userId",count,"resetAt") VALUES (${otherTenantId},${otherUserId},0,clock_timestamp())`);
  });
  it("SQL constraints reject negative counters without altering admitted usage", async () => {
    await admitAiRequest(ctx, config);
    await assert.rejects(prisma.$executeRaw`UPDATE ai_tenant_quota_buckets SET count = -1 WHERE "tenantId" = ${tenantId}`);
    assert.equal((await counts())[0]!.count, 1);
  });
  it("a failed transaction rolls both increments back and never retries", async () => {
    let attempts = 0;
    const db = Object.create(prisma) as typeof prisma;
    db.$transaction = (async (work: (tx: import("@bloqer/database").Prisma.TransactionClient) => Promise<void>) => {
      attempts++;
      return prisma.$transaction(async tx => { await work(tx); throw new Error("Synthetic failure before commit"); });
    }) as unknown as typeof prisma.$transaction;
    await assert.rejects(admitAiRequest(ctx, config, db), { code: "AI_QUOTA_UNAVAILABLE" });
    assert.equal(attempts, 1); assert.equal((await counts()).length, 0);
  });
  it("commit uncertainty preserves consumed quota and does not automatically repeat", async () => {
    let attempts = 0;
    const db = Object.create(prisma) as typeof prisma;
    db.$transaction = (async (work: (tx: import("@bloqer/database").Prisma.TransactionClient) => Promise<void>) => {
      attempts++; await prisma.$transaction(work); throw new Error("Synthetic lost commit response");
    }) as unknown as typeof prisma.$transaction;
    await assert.rejects(admitAiRequest(ctx, config, db), (error: unknown) => error instanceof AiQuotaError && error.retryAfterSec === undefined);
    assert.equal(attempts, 1); assert.equal((await counts())[0]!.count, 1);
    await assert.rejects(admitAiRequest(ctx, config), { code: "AI_QUOTA_EXCEEDED" });
  });
});
