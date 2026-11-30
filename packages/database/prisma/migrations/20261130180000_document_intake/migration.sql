-- AlterEnum
ALTER TYPE "LinkedEntityType" ADD VALUE 'DOCUMENT_INTAKE_ITEM';

-- AlterTable
ALTER TABLE "supplier_invoices" ADD COLUMN     "fiscalIssuerCuit" VARCHAR(11),
ADD COLUMN     "fiscalPointOfSale" VARCHAR(16),
ADD COLUMN     "fiscalReferenceReviewedAt" TIMESTAMP(3),
ADD COLUMN     "fiscalReferenceReviewedBy" TEXT,
ADD COLUMN     "fiscalReferenceText" VARCHAR(160),
ADD COLUMN     "fiscalVoucherNumber" VARCHAR(32);

-- CreateTable
CREATE TABLE "document_intake_items" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT,
    "idempotencyKey" VARCHAR(36) NOT NULL,
    "batchKey" VARCHAR(36),
    "sourceDocumentId" TEXT,
    "declaredSourceSha256" VARCHAR(64),
    "reviewPayload" JSONB,
    "reviewVersion" INTEGER NOT NULL DEFAULT 0,
    "submittedPayloadHash" VARCHAR(64),
    "resultInvoiceId" TEXT,
    "finalizedAt" TIMESTAMP(3),
    "discardedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "document_intake_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "document_intake_items_sourceDocumentId_key" ON "document_intake_items"("sourceDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "document_intake_items_resultInvoiceId_key" ON "document_intake_items"("resultInvoiceId");

-- CreateIndex
CREATE INDEX "document_intake_items_tenantId_companyId_createdAt_id_idx" ON "document_intake_items"("tenantId", "companyId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "document_intake_items_tenantId_companyId_batchKey_idx" ON "document_intake_items"("tenantId", "companyId", "batchKey");

-- CreateIndex
CREATE UNIQUE INDEX "document_intake_items_tenantId_id_key" ON "document_intake_items"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_intake_items_tenantId_idempotencyKey_key" ON "document_intake_items"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "document_intake_items_tenantId_sourceDocumentId_key" ON "document_intake_items"("tenantId", "sourceDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "document_intake_items_tenantId_resultInvoiceId_key" ON "document_intake_items"("tenantId", "resultInvoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "projects_tenantId_id_key" ON "projects"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_invoices_tenantId_id_key" ON "supplier_invoices"("tenantId", "id");

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_fiscalReferenceReviewedBy_fkey" FOREIGN KEY ("fiscalReferenceReviewedBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_intake_items" ADD CONSTRAINT "document_intake_items_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_intake_items" ADD CONSTRAINT "document_intake_items_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_intake_items" ADD CONSTRAINT "document_intake_items_tenantId_projectId_fkey" FOREIGN KEY ("tenantId", "projectId") REFERENCES "projects"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_intake_items" ADD CONSTRAINT "document_intake_items_tenantId_sourceDocumentId_fkey" FOREIGN KEY ("tenantId", "sourceDocumentId") REFERENCES "document_attachments"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_intake_items" ADD CONSTRAINT "document_intake_items_tenantId_resultInvoiceId_fkey" FOREIGN KEY ("tenantId", "resultInvoiceId") REFERENCES "supplier_invoices"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- D-154: optional reference; a non-unique index never rejects a second invoice.
CREATE INDEX "supplier_invoices_reviewed_fiscal_reference_idx" ON "supplier_invoices"
("tenantId", "companyId", "fiscalIssuerCuit", "documentKind", "invoiceLetter",
 (coalesce(nullif(ltrim("fiscalPointOfSale", '0'), ''), '0')),
 (coalesce(nullif(ltrim("fiscalVoucherNumber", '0'), ''), '0')))
WHERE "fiscalReferenceReviewedAt" IS NOT NULL;
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoice_fiscal_review_complete" CHECK (
 ("fiscalReferenceReviewedAt" IS NULL AND "fiscalReferenceReviewedBy" IS NULL) OR
 ("fiscalReferenceReviewedAt" IS NOT NULL AND "fiscalReferenceReviewedBy" IS NOT NULL AND
 "fiscalIssuerCuit" IS NOT NULL AND "fiscalIssuerCuit" ~ '^[0-9]{11}$' AND
 "fiscalPointOfSale" IS NOT NULL AND "fiscalPointOfSale" ~ '^[0-9]{1,16}$' AND
 "fiscalVoucherNumber" IS NOT NULL AND "fiscalVoucherNumber" ~ '^[0-9]{1,32}$' AND "invoiceLetter" IS NOT NULL));
ALTER TABLE "document_intake_items" ADD CONSTRAINT "document_intake_finalization_complete" CHECK (
 ("finalizedAt" IS NULL AND "resultInvoiceId" IS NULL AND "submittedPayloadHash" IS NULL) OR
 ("finalizedAt" IS NOT NULL AND "resultInvoiceId" IS NOT NULL AND "submittedPayloadHash" IS NOT NULL
 AND "submittedPayloadHash" ~ '^[a-f0-9]{64}$' AND "reviewPayload" IS NULL AND "discardedAt" IS NULL));
ALTER TABLE "document_intake_items" ADD CONSTRAINT "document_intake_review_version_nonnegative" CHECK ("reviewVersion" >= 0);
ALTER TABLE "document_intake_items" ADD CONSTRAINT "document_intake_source_hash_format" CHECK
 ("declaredSourceSha256" IS NULL OR "declaredSourceSha256" ~ '^[a-f0-9]{64}$');
