CREATE TABLE "ai_tenant_quota_buckets" (
  "tenantId" TEXT NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0,
  "resetAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "ai_tenant_quota_buckets_pkey" PRIMARY KEY ("tenantId"),
  CONSTRAINT "ai_tenant_quota_buckets_count_check" CHECK ("count" >= 0),
  CONSTRAINT "ai_tenant_quota_buckets_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "ai_user_quota_buckets" (
  "tenantId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0,
  "resetAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "ai_user_quota_buckets_pkey" PRIMARY KEY ("tenantId", "userId"),
  CONSTRAINT "ai_user_quota_buckets_count_check" CHECK ("count" >= 0),
  CONSTRAINT "ai_user_quota_buckets_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ai_user_quota_buckets_userId_tenantId_fkey" FOREIGN KEY ("userId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ai_user_quota_buckets_userId_tenantId_key" ON "ai_user_quota_buckets"("userId", "tenantId");
