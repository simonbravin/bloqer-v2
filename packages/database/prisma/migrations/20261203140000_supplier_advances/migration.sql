-- AlterEnum
ALTER TYPE "JournalEntrySourceType" ADD VALUE 'SUPPLIER_ADVANCE_APPLICATION';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AccountingMappingEventType" ADD VALUE 'SUPPLIER_ADVANCE_DISBURSED';
ALTER TYPE "AccountingMappingEventType" ADD VALUE 'SUPPLIER_ADVANCE_REFUNDED';
ALTER TYPE "AccountingMappingEventType" ADD VALUE 'SUPPLIER_ADVANCE_APPLIED';

-- AlterEnum
ALTER TYPE "AccountMovementSourceType" ADD VALUE 'SUPPLIER_ADVANCE';

-- AlterTable
ALTER TABLE "payables" ADD COLUMN     "advanceAppliedAmount" DECIMAL(18,4) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "supplier_advances" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "supplierContactId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "paymentDate" DATE NOT NULL,
    "currency" TEXT NOT NULL,
    "fxRate" DECIMAL(18,6) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "amountArs" DECIMAL(18,4) NOT NULL,
    "appliedAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "refundedAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "idempotencyKey" VARCHAR(36) NOT NULL,
    "notes" TEXT,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" TEXT,
    "cancellationReason" TEXT,

    CONSTRAINT "supplier_advances_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "supplier_advances_amounts_check" CHECK (
      "amount" > 0 AND "fxRate" > 0 AND "amountArs" >= 0 AND
      "appliedAmount" >= 0 AND "refundedAmount" >= 0 AND "appliedAmount" + "refundedAmount" <= "amount"
    )
);

-- CreateTable
CREATE TABLE "supplier_advance_applications" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "supplierAdvanceId" TEXT NOT NULL,
    "payableId" TEXT NOT NULL,
    "applicationDate" DATE NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "reversedAt" TIMESTAMP(3),
    "reversedBy" TEXT,
    "reversalReason" TEXT,

    CONSTRAINT "supplier_advance_applications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "supplier_advance_application_amount_check" CHECK ("amount" > 0)
);

-- CreateIndex
CREATE INDEX "supplier_advances_tenantId_purchaseOrderId_paymentDate_idx" ON "supplier_advances"("tenantId", "purchaseOrderId", "paymentDate");

-- CreateIndex
CREATE INDEX "supplier_advances_tenantId_companyId_supplierContactId_curr_idx" ON "supplier_advances"("tenantId", "companyId", "supplierContactId", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_advances_tenantId_id_key" ON "supplier_advances"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_advances_tenantId_idempotencyKey_key" ON "supplier_advances"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "supplier_advance_applications_tenantId_payableId_idx" ON "supplier_advance_applications"("tenantId", "payableId");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_advance_applications_supplierAdvanceId_payableId_key" ON "supplier_advance_applications"("supplierAdvanceId", "payableId");

-- CreateIndex
CREATE UNIQUE INDEX "payables_tenantId_id_key" ON "payables"("tenantId", "id");

-- AddForeignKey
ALTER TABLE "supplier_advances" ADD CONSTRAINT "supplier_advances_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_advances" ADD CONSTRAINT "supplier_advances_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_advances" ADD CONSTRAINT "supplier_advances_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_advances" ADD CONSTRAINT "supplier_advances_tenantId_purchaseOrderId_fkey" FOREIGN KEY ("tenantId", "purchaseOrderId") REFERENCES "purchase_orders"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_advances" ADD CONSTRAINT "supplier_advances_supplierContactId_fkey" FOREIGN KEY ("supplierContactId") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_advances" ADD CONSTRAINT "supplier_advances_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "treasury_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_advance_applications" ADD CONSTRAINT "supplier_advance_applications_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_advance_applications" ADD CONSTRAINT "supplier_advance_applications_tenantId_supplierAdvanceId_fkey" FOREIGN KEY ("tenantId", "supplierAdvanceId") REFERENCES "supplier_advances"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_advance_applications" ADD CONSTRAINT "supplier_advance_applications_tenantId_payableId_fkey" FOREIGN KEY ("tenantId", "payableId") REFERENCES "payables"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
