import type { Prisma } from "@prisma/client";

type Bucket = { count: number; resetAt: Date };

/** All callers lock tenant first, then user. No provider work inside this transaction. */
export async function lockAiQuotaBuckets(tx: Prisma.TransactionClient, tenantId: string, userId: string) {
  const actors = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT m.id FROM user_memberships m
    JOIN users u ON u.id = m."userId" JOIN tenants t ON t.id = m."tenantId"
    WHERE m."tenantId" = ${tenantId} AND m."userId" = ${userId}
      AND m.status = 'ACTIVE' AND u.status = 'ACTIVE' AND t.status = 'ACTIVE'`;
  if (!actors.length) return null;
  await tx.$executeRaw`INSERT INTO ai_tenant_quota_buckets ("tenantId", count, "resetAt")
    VALUES (${tenantId}, 0, to_timestamp(0)) ON CONFLICT ("tenantId") DO NOTHING`;
  const [tenant] = await tx.$queryRaw<Bucket[]>`SELECT count, "resetAt" FROM ai_tenant_quota_buckets
    WHERE "tenantId" = ${tenantId} FOR UPDATE`;
  await tx.$executeRaw`INSERT INTO ai_user_quota_buckets ("tenantId", "userId", count, "resetAt")
    VALUES (${tenantId}, ${userId}, 0, to_timestamp(0)) ON CONFLICT ("tenantId", "userId") DO NOTHING`;
  const [user] = await tx.$queryRaw<Bucket[]>`SELECT count, "resetAt" FROM ai_user_quota_buckets
    WHERE "tenantId" = ${tenantId} AND "userId" = ${userId} FOR UPDATE`;
  const [clock] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp()::timestamptz(3) AS now`;
  if (!tenant || !user || !clock) throw new Error("AI quota rows unavailable");
  return { tenant, user, now: clock.now };
}

export async function writeAiQuotaBuckets(tx: Prisma.TransactionClient, tenantId: string, userId: string, next: { tenant: Bucket; user: Bucket }) {
  await tx.$executeRaw`UPDATE ai_tenant_quota_buckets SET count = ${next.tenant.count}, "resetAt" = ${next.tenant.resetAt}
    WHERE "tenantId" = ${tenantId}`;
  await tx.$executeRaw`UPDATE ai_user_quota_buckets SET count = ${next.user.count}, "resetAt" = ${next.user.resetAt}
    WHERE "tenantId" = ${tenantId} AND "userId" = ${userId}`;
}
