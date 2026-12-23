-- D-166. Additive only. Do not rewrite existing intakes or commercial messages.
BEGIN;

CREATE TABLE "whatsapp_invoice_receipts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "providerMessageId" VARCHAR(512) NOT NULL,
    "mediaId" VARCHAR(40) NOT NULL,
    "payloadHash" VARCHAR(64) NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "mimeType" VARCHAR(32) NOT NULL,
    "sizeBytes" INTEGER,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "storedAt" TIMESTAMP(3),
    "discardedAt" TIMESTAMP(3),
    "projectId" TEXT,
    "intakeId" TEXT,
    "finalizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "whatsapp_invoice_receipts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "wa_invoice_owner_idx" ON "whatsapp_invoice_receipts"("tenantId", "companyId", "userId", "storedAt");

CREATE INDEX "wa_invoice_digest_idx" ON "whatsapp_invoice_receipts"("tenantId", "companyId", "projectId", "sha256");

CREATE UNIQUE INDEX "wa_invoice_message_key" ON "whatsapp_invoice_receipts"("connectionId", "providerMessageId");

CREATE UNIQUE INDEX "wa_invoice_intake_key" ON "whatsapp_invoice_receipts"("tenantId", "intakeId");

ALTER TABLE "whatsapp_invoice_receipts" ADD CONSTRAINT "wa_invoice_link_fk" FOREIGN KEY ("tenantId", "companyId", "connectionId", "userId", "linkId") REFERENCES "whatsapp_user_links"("tenantId", "companyId", "connectionId", "userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "whatsapp_invoice_receipts" ADD CONSTRAINT "wa_invoice_intake_fk" FOREIGN KEY ("tenantId", "intakeId") REFERENCES "document_intake_items"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "whatsapp_invoice_receipts" ADD CONSTRAINT "wa_invoice_project_fk" FOREIGN KEY ("tenantId", "projectId") REFERENCES "projects"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "whatsapp_invoice_receipts" ADD CONSTRAINT "wa_invoice_lifecycle" CHECK (
  "sha256" ~ '^[a-f0-9]{64}$' AND "payloadHash" ~ '^[a-f0-9]{64}$'
  AND "mediaId" ~ '^[0-9]{1,40}$'
  AND "mimeType" IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  AND (("storedAt" IS NULL) = ("sizeBytes" IS NULL))
  AND ("sizeBytes" IS NULL OR "sizeBytes" BETWEEN 1 AND 3145728)
  AND ("intakeId" IS NULL OR ("storedAt" IS NOT NULL AND "discardedAt" IS NULL))
  AND ("intakeId" IS NOT NULL OR ("finalizedAt" IS NULL AND "projectId" IS NULL))
);

CREATE UNIQUE INDEX "wa_invoice_final_project" ON "whatsapp_invoice_receipts"
  ("tenantId", "companyId", "projectId", "sha256")
  WHERE "finalizedAt" IS NOT NULL AND "projectId" IS NOT NULL;
CREATE UNIQUE INDEX "wa_invoice_final_company" ON "whatsapp_invoice_receipts"
  ("tenantId", "companyId", "sha256")
  WHERE "finalizedAt" IS NOT NULL AND "projectId" IS NULL;

COMMIT;
