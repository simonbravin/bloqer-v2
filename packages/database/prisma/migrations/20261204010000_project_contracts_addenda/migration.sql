BEGIN;

-- CreateEnum
CREATE TYPE "ContractType" AS ENUM ('CLIENT', 'SUPPLIER', 'SUBCONTRACTOR');

-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('DRAFT', 'ACTIVE', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AddendumStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'SIGNED', 'CANCELLED');

ALTER TYPE "LinkedEntityType" ADD VALUE 'CONTRACT';
ALTER TYPE "LinkedEntityType" ADD VALUE 'ADDENDUM';

-- CreateTable
CREATE TABLE "contracts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "clientContactId" TEXT NOT NULL,
    "type" "ContractType" NOT NULL DEFAULT 'CLIENT',
    "status" "ContractStatus" NOT NULL DEFAULT 'DRAFT',
    "baseAmount" DECIMAL(18,4) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "originalDocumentId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "activatedByUserId" TEXT,
    "activatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "addenda" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "status" "AddendumStatus" NOT NULL DEFAULT 'DRAFT',
    "reason" TEXT NOT NULL,
    "amountDelta" DECIMAL(18,4) NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "newEndDate" DATE,
    "originalDocumentId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "approvedByUserId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "signedByUserId" TEXT,
    "signedAt" TIMESTAMP(3),
    "signedSequence" INTEGER,
    "beforeAmount" DECIMAL(18,4),
    "afterAmount" DECIMAL(18,4),
    "beforeEndDate" DATE,
    "afterEndDate" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "addenda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "contracts_project_list_idx" ON "contracts"("tenantId", "projectId", "companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "contracts_scope_id_key" ON "contracts"("tenantId", "companyId", "projectId", "id");

-- CreateIndex
CREATE INDEX "addenda_contract_effect_idx" ON "addenda"("tenantId", "companyId", "projectId", "contractId", "status", "effectiveDate");

-- CreateIndex
CREATE UNIQUE INDEX "addenda_signed_sequence_key" ON "addenda"("contractId", "signedSequence");

-- CreateIndex
CREATE UNIQUE INDEX "document_attachments_scope_id_key" ON "document_attachments"("tenantId", "companyId", "projectId", "id");

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenantId_projectId_fkey" FOREIGN KEY ("tenantId", "projectId") REFERENCES "projects"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenantId_clientContactId_fkey" FOREIGN KEY ("tenantId", "clientContactId") REFERENCES "contacts"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_tenantId_companyId_projectId_originalDocumentId_fkey" FOREIGN KEY ("tenantId", "companyId", "projectId", "originalDocumentId") REFERENCES "document_attachments"("tenantId", "companyId", "projectId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_createdByUserId_tenantId_fkey" FOREIGN KEY ("createdByUserId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_activatedByUserId_tenantId_fkey" FOREIGN KEY ("activatedByUserId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "addenda" ADD CONSTRAINT "addenda_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "addenda" ADD CONSTRAINT "addenda_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "addenda" ADD CONSTRAINT "addenda_tenantId_projectId_fkey" FOREIGN KEY ("tenantId", "projectId") REFERENCES "projects"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "addenda" ADD CONSTRAINT "addenda_tenantId_companyId_projectId_contractId_fkey" FOREIGN KEY ("tenantId", "companyId", "projectId", "contractId") REFERENCES "contracts"("tenantId", "companyId", "projectId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "addenda" ADD CONSTRAINT "addenda_tenantId_companyId_projectId_originalDocumentId_fkey" FOREIGN KEY ("tenantId", "companyId", "projectId", "originalDocumentId") REFERENCES "document_attachments"("tenantId", "companyId", "projectId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "addenda" ADD CONSTRAINT "addenda_createdByUserId_tenantId_fkey" FOREIGN KEY ("createdByUserId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "addenda" ADD CONSTRAINT "addenda_approvedByUserId_tenantId_fkey" FOREIGN KEY ("approvedByUserId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "addenda" ADD CONSTRAINT "addenda_signedByUserId_tenantId_fkey" FOREIGN KEY ("signedByUserId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "contracts"
  ADD CONSTRAINT "contracts_amount_dates_check" CHECK (
    "baseAmount" >= 0 AND "baseAmount" = round("baseAmount", 2) AND "endDate" >= "startDate"),
  ADD CONSTRAINT "contracts_activation_check" CHECK (
    num_nonnulls("originalDocumentId", "activatedByUserId", "activatedAt") IN (0, 3)
    AND CASE WHEN status = 'DRAFT' THEN "activatedAt" IS NULL
             WHEN status IN ('ACTIVE', 'EXPIRED') THEN "activatedAt" IS NOT NULL ELSE TRUE END);

ALTER TABLE "addenda"
  ADD CONSTRAINT "addenda_terms_check" CHECK (btrim("reason") <> ''
    AND "amountDelta" = round("amountDelta", 2) AND ("amountDelta" <> 0 OR "newEndDate" IS NOT NULL)
    AND ("newEndDate" IS NULL OR "newEndDate" >= "effectiveDate")),
  ADD CONSTRAINT "addenda_approval_check" CHECK (
    num_nonnulls("approvedByUserId", "approvedAt", "beforeAmount", "afterAmount", "beforeEndDate", "afterEndDate") IN (0, 6)
    AND ("approvedByUserId" IS NULL OR "approvedByUserId" <> "createdByUserId")
    AND CASE WHEN status IN ('DRAFT', 'IN_REVIEW') THEN "approvedAt" IS NULL
             WHEN status IN ('APPROVED','SIGNED') THEN "approvedAt" IS NOT NULL ELSE TRUE END),
  ADD CONSTRAINT "addenda_snapshot_check" CHECK (
    "beforeAmount" >= 0 AND "afterAmount" >= 0 AND "beforeAmount" = round("beforeAmount", 2)
    AND "afterAmount" = "beforeAmount" + "amountDelta" AND "afterEndDate" = coalesce("newEndDate", "beforeEndDate")),
  ADD CONSTRAINT "addenda_signature_check" CHECK (
    CASE WHEN status = 'SIGNED' THEN
      num_nonnulls("originalDocumentId", "signedByUserId", "signedAt", "signedSequence") = 4 AND "signedSequence" > 0
    ELSE num_nonnulls("originalDocumentId", "signedByUserId", "signedAt", "signedSequence") = 0 END);

COMMIT;

