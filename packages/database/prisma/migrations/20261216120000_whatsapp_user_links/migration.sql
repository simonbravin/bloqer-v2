-- D-165. Additive only. No enrollment from pre-existing recipients.
BEGIN;
CREATE TYPE "WhatsAppLinkStatus" AS ENUM ('VERIFYING', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'LOCKED', 'FAILED');

-- CreateTable
CREATE TABLE "whatsapp_link_requests" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "replacesLinkId" TEXT,
    "status" "WhatsAppLinkStatus" NOT NULL DEFAULT 'VERIFYING',
    "phoneDigest" VARCHAR(64) NOT NULL,
    "phoneSuffix" VARCHAR(4) NOT NULL,
    "senderDigest" VARCHAR(64),
    "originDigest" VARCHAR(64) NOT NULL,
    "sessionDigest" VARCHAR(64),
    "codeDigest" VARCHAR(64),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "callbackToken" TEXT NOT NULL,
    "providerMessageId" VARCHAR(512),
    "acceptedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "codeVerifiedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "whatsapp_link_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_user_links" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "phoneDigest" VARCHAR(64) NOT NULL,
    "phoneSuffix" VARCHAR(4) NOT NULL,
    "senderDigest" VARCHAR(64) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedBy" TEXT,
    "revocationReason" VARCHAR(40),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "whatsapp_user_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_link_requests_callbackToken_key" ON "whatsapp_link_requests"("callbackToken");

-- CreateIndex
CREATE INDEX "wa_request_inbox_idx" ON "whatsapp_link_requests"("tenantId", "companyId", "status", "expiresAt");

-- CreateIndex
CREATE INDEX "whatsapp_link_requests_connectionId_phoneDigest_createdAt_idx" ON "whatsapp_link_requests"("connectionId", "phoneDigest", "createdAt");

-- CreateIndex
CREATE INDEX "whatsapp_link_requests_tenantId_originDigest_createdAt_idx" ON "whatsapp_link_requests"("tenantId", "originDigest", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "wa_request_identity_key" ON "whatsapp_link_requests"("tenantId", "companyId", "connectionId", "userId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "wa_request_retry_key" ON "whatsapp_link_requests"("tenantId", "companyId", "userId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "wa_request_message_key" ON "whatsapp_link_requests"("connectionId", "providerMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "wa_link_identity_key" ON "whatsapp_user_links"("tenantId", "companyId", "connectionId", "userId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "wa_link_request_key" ON "whatsapp_user_links"("tenantId", "companyId", "connectionId", "userId", "requestId");

-- AddForeignKey
ALTER TABLE "whatsapp_link_requests" ADD CONSTRAINT "wa_request_connection_fk" FOREIGN KEY ("tenantId", "companyId", "connectionId") REFERENCES "whatsapp_connections"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_link_requests" ADD CONSTRAINT "wa_request_holder_fk" FOREIGN KEY ("userId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_link_requests" ADD CONSTRAINT "wa_request_reviewer_fk" FOREIGN KEY ("decidedBy", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_link_requests" ADD CONSTRAINT "wa_request_previous_fk" FOREIGN KEY ("tenantId", "companyId", "connectionId", "userId", "replacesLinkId") REFERENCES "whatsapp_user_links"("tenantId", "companyId", "connectionId", "userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_user_links" ADD CONSTRAINT "wa_link_connection_fk" FOREIGN KEY ("tenantId", "companyId", "connectionId") REFERENCES "whatsapp_connections"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_user_links" ADD CONSTRAINT "wa_link_holder_fk" FOREIGN KEY ("userId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_user_links" ADD CONSTRAINT "wa_link_request_fk" FOREIGN KEY ("tenantId", "companyId", "connectionId", "userId", "requestId") REFERENCES "whatsapp_link_requests"("tenantId", "companyId", "connectionId", "userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE UNIQUE INDEX "wa_one_open_request" ON "whatsapp_link_requests" ("tenantId", "companyId", "userId")
  WHERE "status" IN ('VERIFYING', 'PENDING_APPROVAL');
CREATE UNIQUE INDEX "wa_one_active_holder" ON "whatsapp_user_links" ("tenantId", "companyId", "userId") WHERE "revokedAt" IS NULL;
CREATE UNIQUE INDEX "wa_one_active_phone" ON "whatsapp_user_links" ("tenantId", "companyId", "connectionId", "phoneDigest") WHERE "revokedAt" IS NULL;
CREATE UNIQUE INDEX "wa_one_active_sender" ON "whatsapp_user_links" ("tenantId", "companyId", "connectionId", "senderDigest") WHERE "revokedAt" IS NULL;

ALTER TABLE "whatsapp_link_requests"
  ADD CONSTRAINT "wa_request_decision" CHECK (
    "createdBy" = "userId" AND
    (("status" IN ('APPROVED','REJECTED') AND "decidedBy" IS NOT NULL AND "decidedBy" <> "userId" AND "decidedAt" IS NOT NULL)
     OR ("status" NOT IN ('APPROVED','REJECTED') AND "decidedBy" IS NULL AND "decidedAt" IS NULL))),
  ADD CONSTRAINT "wa_request_proof" CHECK (
    "status" NOT IN ('PENDING_APPROVAL','APPROVED','REJECTED') OR
    ("verifiedAt" IS NOT NULL AND "codeVerifiedAt" IS NOT NULL AND "senderDigest" IS NOT NULL
      AND "providerMessageId" IS NOT NULL AND "acceptedAt" IS NOT NULL AND "deliveredAt" IS NOT NULL)),
  ADD CONSTRAINT "wa_request_challenge" CHECK (
    "phoneSuffix" ~ '^[0-9]{4}$' AND "phoneDigest" ~ '^[0-9a-f]{64}$' AND "attempts" BETWEEN 0 AND 5
    AND ("senderDigest" IS NULL OR "senderDigest" ~ '^[0-9a-f]{64}$')
    AND (("status" = 'VERIFYING' AND "sessionDigest" IS NOT NULL AND (("codeVerifiedAt" IS NOT NULL) = ("codeDigest" IS NULL)))
         OR ("status" <> 'VERIFYING' AND "codeDigest" IS NULL AND "sessionDigest" IS NULL)));

ALTER TABLE "whatsapp_user_links"
  ADD CONSTRAINT "wa_link_proof" CHECK ("userId" <> "createdBy" AND "phoneSuffix" ~ '^[0-9]{4}$'
    AND "phoneDigest" ~ '^[0-9a-f]{64}$' AND "senderDigest" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "wa_link_revocation" CHECK (("revokedAt" IS NOT NULL AND "revocationReason" IS NOT NULL)
    OR ("revokedAt" IS NULL AND "revocationReason" IS NULL AND "revokedBy" IS NULL));
COMMIT;
