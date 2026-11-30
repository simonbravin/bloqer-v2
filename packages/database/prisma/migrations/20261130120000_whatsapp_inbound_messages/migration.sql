-- D-152 / ADR-023. Additive reception; no operational purchase rows are changed.
CREATE TYPE "WhatsAppInboundReviewStatus" AS ENUM ('PENDING_REVIEW', 'REVIEWED', 'DISMISSED');

CREATE TABLE "whatsapp_inbound_messages" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "providerMessageId" VARCHAR(512) NOT NULL,
  "payloadHash" VARCHAR(64) NOT NULL,
  "senderPhoneNumber" VARCHAR(15),
  "senderBusinessScopedUserId" VARCHAR(256),
  "inReplyToMessageId" VARCHAR(512),
  "messageType" VARCHAR(32) NOT NULL,
  "textBody" VARCHAR(4096),
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deliveryId" TEXT,
  "reviewStatus" "WhatsAppInboundReviewStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "reviewedAt" TIMESTAMP(3),
  "reviewedBy" TEXT,
  "optOutAppliedAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "updatedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "whatsapp_inbound_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "whatsapp_inbound_sender" CHECK (
    ("senderPhoneNumber" IS NOT NULL OR "senderBusinessScopedUserId" IS NOT NULL)
    AND ("senderPhoneNumber" IS NULL OR "senderPhoneNumber" ~ '^[1-9][0-9]{6,14}$')
    AND ("senderBusinessScopedUserId" IS NULL OR length("senderBusinessScopedUserId") > 0)
  ),
  CONSTRAINT "whatsapp_inbound_review" CHECK (
    ("reviewStatus" = 'PENDING_REVIEW' AND "reviewedAt" IS NULL AND "reviewedBy" IS NULL)
    OR ("reviewStatus" <> 'PENDING_REVIEW' AND "reviewedAt" IS NOT NULL AND "reviewedBy" IS NOT NULL)
  ),
  CONSTRAINT "whatsapp_inbound_payload" CHECK (
    "providerMessageId" LIKE 'wamid.%' AND "payloadHash" ~ '^[a-f0-9]{64}$'
    AND "messageType" ~ '^[a-z][a-z0-9_]{0,31}$'
    AND ("textBody" IS NULL OR length("textBody") > 0)
  )
);

CREATE UNIQUE INDEX "whatsapp_deliveries_scope_connection_id_key" ON "whatsapp_deliveries" ("tenantId", "companyId", "connectionId", "id");
CREATE UNIQUE INDEX "whatsapp_inbound_connection_message_key" ON "whatsapp_inbound_messages" ("connectionId", "providerMessageId");
CREATE INDEX "whatsapp_inbound_review_idx" ON "whatsapp_inbound_messages" ("tenantId", "companyId", "reviewStatus", "receivedAt", "id");
CREATE INDEX "whatsapp_inbound_delivery_idx" ON "whatsapp_inbound_messages" ("tenantId", "companyId", "deliveryId", "id");

ALTER TABLE "whatsapp_inbound_messages" ADD CONSTRAINT "whatsapp_inbound_company_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "whatsapp_inbound_messages" ADD CONSTRAINT "whatsapp_inbound_connection_fkey" FOREIGN KEY ("tenantId", "companyId", "connectionId") REFERENCES "whatsapp_connections" ("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "whatsapp_inbound_messages" ADD CONSTRAINT "whatsapp_inbound_delivery_fkey" FOREIGN KEY ("tenantId", "companyId", "connectionId", "deliveryId") REFERENCES "whatsapp_deliveries" ("tenantId", "companyId", "connectionId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
