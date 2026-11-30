-- CreateTable
CREATE TABLE "purchase_order_closures" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "requestKey" UUID NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "reviewFingerprint" VARCHAR(64) NOT NULL,
    "reason" VARCHAR(2000) NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedByUserId" TEXT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "fxRate" DECIMAL(18,6) NOT NULL,
    "amountsSnapshot" JSONB NOT NULL,
    "reopenedAt" TIMESTAMP(3),
    "reopenedByUserId" TEXT,
    "reopenReason" VARCHAR(2000),
    "reopenRequestKey" UUID,
    "reopenRequestHash" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "purchase_order_closures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_closure_lines" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "closureId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "purchaseOrderLineId" TEXT NOT NULL,
    "originalQuantity" DECIMAL(18,4) NOT NULL,
    "receivedQuantity" DECIMAL(18,4) NOT NULL,
    "closedQuantity" DECIMAL(18,4) NOT NULL,
    "retainedQuantity" DECIMAL(18,4) NOT NULL,
    "amountsSnapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "purchase_order_closure_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_order_closures_tenantId_companyId_projectId_idx" ON "purchase_order_closures"("tenantId", "companyId", "projectId");

-- CreateIndex
CREATE INDEX "purchase_order_closures_tenantId_purchaseOrderId_closedAt_idx" ON "purchase_order_closures"("tenantId", "purchaseOrderId", "closedAt");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_closures_tenantId_requestKey_key" ON "purchase_order_closures"("tenantId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_closures_tenantId_reopenRequestKey_key" ON "purchase_order_closures"("tenantId", "reopenRequestKey");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_closures_tenantId_purchaseOrderId_id_key" ON "purchase_order_closures"("tenantId", "purchaseOrderId", "id");

-- CreateIndex
CREATE INDEX "purchase_order_closure_lines_tenantId_purchaseOrderId_idx" ON "purchase_order_closure_lines"("tenantId", "purchaseOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_closure_lines_closureId_purchaseOrderLineId_key" ON "purchase_order_closure_lines"("closureId", "purchaseOrderLineId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_tenantId_companyId_projectId_id_key" ON "purchase_orders"("tenantId", "companyId", "projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_lines_purchaseOrderId_id_key" ON "purchase_order_lines"("purchaseOrderId", "id");

-- AddForeignKey
ALTER TABLE "purchase_order_closures" ADD CONSTRAINT "purchase_order_closures_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_closures" ADD CONSTRAINT "purchase_order_closures_tenantId_companyId_projectId_purch_fkey" FOREIGN KEY ("tenantId", "companyId", "projectId", "purchaseOrderId") REFERENCES "purchase_orders"("tenantId", "companyId", "projectId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_closures" ADD CONSTRAINT "purchase_order_closures_closedByUserId_fkey" FOREIGN KEY ("closedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_closures" ADD CONSTRAINT "purchase_order_closures_reopenedByUserId_fkey" FOREIGN KEY ("reopenedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_closure_lines" ADD CONSTRAINT "purchase_order_closure_lines_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_closure_lines" ADD CONSTRAINT "purchase_order_closure_lines_tenantId_purchaseOrderId_clos_fkey" FOREIGN KEY ("tenantId", "purchaseOrderId", "closureId") REFERENCES "purchase_order_closures"("tenantId", "purchaseOrderId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_closure_lines" ADD CONSTRAINT "purchase_order_closure_lines_purchaseOrderId_purchaseOrder_fkey" FOREIGN KEY ("purchaseOrderId", "purchaseOrderLineId") REFERENCES "purchase_order_lines"("purchaseOrderId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- D-155: independent condition, single active closure, conserved quantities and atomic reopening.
CREATE UNIQUE INDEX "purchase_order_closures_active_uidx" ON "purchase_order_closures" ("tenantId", "purchaseOrderId") WHERE "reopenedAt" IS NULL;
ALTER TABLE "purchase_order_closures" ADD CONSTRAINT "purchase_order_closure_reopen_group_check" CHECK (
 ("reopenedAt" IS NULL AND "reopenedByUserId" IS NULL AND "reopenReason" IS NULL AND "reopenRequestKey" IS NULL AND "reopenRequestHash" IS NULL)
 OR ("reopenedAt" IS NOT NULL AND "reopenedByUserId" IS NOT NULL AND "reopenReason" IS NOT NULL AND "reopenRequestHash" IS NOT NULL AND char_length(trim("reopenReason")) BETWEEN 3 AND 2000 AND "reopenRequestKey" IS NOT NULL AND "reopenRequestHash" ~ '^[a-f0-9]{64}$'));
ALTER TABLE "purchase_order_closures" ADD CONSTRAINT "purchase_order_closure_input_check" CHECK (char_length(trim(reason)) BETWEEN 3 AND 2000 AND "requestHash" ~ '^[a-f0-9]{64}$' AND "reviewFingerprint" ~ '^[a-f0-9]{64}$' AND "fxRate" > 0 AND ("reopenedAt" IS NULL OR "reopenedAt" >= "closedAt"));
ALTER TABLE "purchase_order_closure_lines" ADD CONSTRAINT "purchase_order_closure_quantities_check" CHECK ("originalQuantity" > 0 AND "receivedQuantity" >= 0 AND "closedQuantity" >= 0 AND "retainedQuantity" >= 0 AND "retainedQuantity" <= "originalQuantity" AND "originalQuantity" = "retainedQuantity" + "closedQuantity");
