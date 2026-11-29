-- CreateEnum
-- D-151: additive tables only; historical operational rows are unchanged.
CREATE TYPE "WhatsAppConnectionStatus" AS ENUM ('ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "WhatsAppAttemptStatus" AS ENUM ('PREPARED', 'DISPATCHING', 'ACCEPTED', 'REJECTED', 'UNKNOWN');

-- CreateTable
CREATE TABLE "whatsapp_connections" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "wabaId" VARCHAR(40) NOT NULL,
    "phoneNumberId" VARCHAR(40) NOT NULL,
    "displayPhoneNumber" VARCHAR(40) NOT NULL,
    "status" "WhatsAppConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "accessTokenCiphertext" TEXT,
    "credentialKeyVersion" VARCHAR(64),
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    "disabledAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_recipients" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "contactId" TEXT,
    "recipientUserId" TEXT,
    "phoneNumber" VARCHAR(15) NOT NULL,
    "businessScopedUserId" VARCHAR(256),
    "consentGrantedAt" TIMESTAMP(3) NOT NULL,
    "consentEvidence" VARCHAR(1000) NOT NULL,
    "optedOutAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_deliveries" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "projectId" TEXT,
    "purchaseOrderId" TEXT,
    "notificationId" TEXT,
    "requestKey" VARCHAR(36) NOT NULL,
    "payloadHash" VARCHAR(64) NOT NULL,
    "templateName" VARCHAR(512) NOT NULL,
    "templateLanguage" VARCHAR(20) NOT NULL,
    "templateParameters" JSONB NOT NULL,
    "documentId" TEXT,
    "documentSha256" VARCHAR(64),
    "cancelledAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_delivery_attempts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "WhatsAppAttemptStatus" NOT NULL DEFAULT 'PREPARED',
    "callbackToken" VARCHAR(36) NOT NULL,
    "providerMessageId" VARCHAR(512),
    "leaseToken" VARCHAR(36),
    "leaseUntil" TIMESTAMP(3),
    "dispatchStartedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "errorCode" VARCHAR(64),
    "mediaId" VARCHAR(40),
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_delivery_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_delivery_events" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "attemptId" TEXT,
    "providerMessageId" VARCHAR(512) NOT NULL,
    "providerStatus" VARCHAR(16) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recipientPhoneNumber" VARCHAR(40),
    "recipientBusinessScopedUserId" VARCHAR(256),
    "callbackToken" VARCHAR(512),
    "errorCodes" INTEGER[],
    "eventHash" VARCHAR(64) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_delivery_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_connections_phoneNumberId_key" ON "whatsapp_connections"("phoneNumberId");

-- CreateIndex
CREATE INDEX "whatsapp_connections_tenantId_companyId_createdAt_idx" ON "whatsapp_connections"("tenantId", "companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_connections_tenantId_companyId_id_key" ON "whatsapp_connections"("tenantId", "companyId", "id");

-- CreateIndex
CREATE INDEX "whatsapp_recipients_tenantId_companyId_connectionId_idx" ON "whatsapp_recipients"("tenantId", "companyId", "connectionId");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_recipients_tenantId_companyId_connectionId_id_key" ON "whatsapp_recipients"("tenantId", "companyId", "connectionId", "id");

-- CreateIndex
CREATE INDEX "whatsapp_deliveries_tenantId_companyId_createdAt_idx" ON "whatsapp_deliveries"("tenantId", "companyId", "createdAt");

-- CreateIndex
CREATE INDEX "whatsapp_deliveries_tenantId_purchaseOrderId_idx" ON "whatsapp_deliveries"("tenantId", "purchaseOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_deliveries_tenantId_companyId_id_key" ON "whatsapp_deliveries"("tenantId", "companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_deliveries_tenantId_companyId_requestKey_key" ON "whatsapp_deliveries"("tenantId", "companyId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_delivery_attempts_callbackToken_key" ON "whatsapp_delivery_attempts"("callbackToken");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_delivery_attempts_providerMessageId_key" ON "whatsapp_delivery_attempts"("providerMessageId");

-- CreateIndex
CREATE INDEX "whatsapp_delivery_attempts_tenantId_companyId_status_leaseU_idx" ON "whatsapp_delivery_attempts"("tenantId", "companyId", "status", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_delivery_attempts_tenantId_companyId_id_key" ON "whatsapp_delivery_attempts"("tenantId", "companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_delivery_attempts_deliveryId_number_key" ON "whatsapp_delivery_attempts"("deliveryId", "number");

-- CreateIndex
CREATE INDEX "whatsapp_delivery_events_tenantId_companyId_connectionId_pr_idx" ON "whatsapp_delivery_events"("tenantId", "companyId", "connectionId", "providerMessageId");

-- CreateIndex
CREATE INDEX "whatsapp_delivery_events_tenantId_companyId_connectionId_ca_idx" ON "whatsapp_delivery_events"("tenantId", "companyId", "connectionId", "callbackToken");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_delivery_events_connectionId_eventHash_key" ON "whatsapp_delivery_events"("connectionId", "eventHash");

-- CreateIndex
CREATE UNIQUE INDEX "companies_tenantId_id_key" ON "companies"("tenantId", "id");

-- AddForeignKey
ALTER TABLE "whatsapp_connections" ADD CONSTRAINT "whatsapp_connections_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_recipients" ADD CONSTRAINT "whatsapp_recipients_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_recipients" ADD CONSTRAINT "whatsapp_recipients_tenantId_companyId_connectionId_fkey" FOREIGN KEY ("tenantId", "companyId", "connectionId") REFERENCES "whatsapp_connections"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_recipients" ADD CONSTRAINT "whatsapp_recipients_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_recipients" ADD CONSTRAINT "whatsapp_recipients_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT "whatsapp_deliveries_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT "whatsapp_deliveries_tenantId_companyId_connectionId_fkey" FOREIGN KEY ("tenantId", "companyId", "connectionId") REFERENCES "whatsapp_connections"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT "whatsapp_deliveries_tenantId_companyId_connectionId_recipi_fkey" FOREIGN KEY ("tenantId", "companyId", "connectionId", "recipientId") REFERENCES "whatsapp_recipients"("tenantId", "companyId", "connectionId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT "whatsapp_deliveries_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT "whatsapp_deliveries_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT "whatsapp_deliveries_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "notifications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT "whatsapp_deliveries_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "document_attachments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_delivery_attempts" ADD CONSTRAINT "whatsapp_delivery_attempts_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_delivery_attempts" ADD CONSTRAINT "whatsapp_delivery_attempts_tenantId_companyId_deliveryId_fkey" FOREIGN KEY ("tenantId", "companyId", "deliveryId") REFERENCES "whatsapp_deliveries"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_delivery_events" ADD CONSTRAINT "whatsapp_delivery_events_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_delivery_events" ADD CONSTRAINT "whatsapp_delivery_events_tenantId_companyId_connectionId_fkey" FOREIGN KEY ("tenantId", "companyId", "connectionId") REFERENCES "whatsapp_connections"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_delivery_events" ADD CONSTRAINT "whatsapp_delivery_events_tenantId_companyId_attemptId_fkey" FOREIGN KEY ("tenantId", "companyId", "attemptId") REFERENCES "whatsapp_delivery_attempts"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE UNIQUE INDEX "whatsapp_one_active_connection" ON "whatsapp_connections" ("tenantId", "companyId") WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX "whatsapp_one_active_attempt" ON "whatsapp_delivery_attempts" ("deliveryId") WHERE status IN ('PREPARED', 'DISPATCHING');
ALTER TABLE "whatsapp_recipients" ADD CONSTRAINT "whatsapp_recipient_identity_xor" CHECK (("contactId" IS NULL) <> ("recipientUserId" IS NULL));
ALTER TABLE "whatsapp_recipients" ADD CONSTRAINT "whatsapp_recipient_phone" CHECK ("phoneNumber" ~ '^[1-9][0-9]{6,14}$');
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT "whatsapp_delivery_source_xor" CHECK (("purchaseOrderId" IS NULL) <> ("notificationId" IS NULL));
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT "whatsapp_delivery_document_pair" CHECK (("documentId" IS NULL) = ("documentSha256" IS NULL));
ALTER TABLE "whatsapp_delivery_attempts" ADD CONSTRAINT "whatsapp_attempt_positive_number" CHECK (number > 0);
ALTER TABLE "whatsapp_delivery_attempts" ADD CONSTRAINT "whatsapp_attempt_accepted_id" CHECK (status <> 'ACCEPTED' OR "providerMessageId" IS NOT NULL);
ALTER TABLE "whatsapp_connections" ADD CONSTRAINT "whatsapp_connection_credentials" CHECK ((status = 'ACTIVE' AND "accessTokenCiphertext" IS NOT NULL AND "credentialKeyVersion" IS NOT NULL AND "disabledAt" IS NULL) OR (status = 'DISABLED' AND "accessTokenCiphertext" IS NULL AND "credentialKeyVersion" IS NULL AND "disabledAt" IS NOT NULL));
ALTER TABLE "whatsapp_delivery_events" ADD CONSTRAINT "whatsapp_event_status" CHECK ("providerStatus" IN ('sent','delivered','read','failed','played'));
CREATE INDEX "whatsapp_delivery_events_attemptId_providerStatus_occurredAt_idx" ON "whatsapp_delivery_events" ("attemptId", "providerStatus", "occurredAt");
