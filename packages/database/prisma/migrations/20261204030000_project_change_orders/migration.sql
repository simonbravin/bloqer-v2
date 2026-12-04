BEGIN;

-- CreateEnum
CREATE TYPE "ChangeOrderStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'APPLIED', 'CANCELLED');

-- AlterTable
ALTER TABLE "addenda" ADD COLUMN     "sourceChangeOrderId" TEXT;

-- CreateTable
CREATE TABLE "change_orders" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "contractId" TEXT,
    "sourceRfiId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "requiresAddendum" BOOLEAN NOT NULL,
    "estimatedCostDelta" DECIMAL(18,4) NOT NULL,
    "status" "ChangeOrderStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "change_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_order_lines" (
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "changeOrderId" TEXT NOT NULL,
    "budgetId" TEXT NOT NULL,
    "costItemId" TEXT NOT NULL,
    "wbsCode" TEXT NOT NULL,
    "wbsName" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "baseQuantity" DECIMAL(18,4) NOT NULL,
    "quantityDelta" DECIMAL(18,4) NOT NULL,
    "estimatedUnitCost" DECIMAL(18,4) NOT NULL,
    "estimatedCostDelta" DECIMAL(18,4) NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "change_order_lines_pkey" PRIMARY KEY ("changeOrderId","costItemId")
);

-- CreateIndex
CREATE INDEX "change_orders_project_list_idx" ON "change_orders"("tenantId", "projectId", "companyId", "createdAt");

-- CreateIndex
CREATE INDEX "change_orders_source_rfi_idx" ON "change_orders"("tenantId", "companyId", "projectId", "sourceRfiId");

-- CreateIndex
CREATE UNIQUE INDEX "change_orders_scope_id_key" ON "change_orders"("tenantId", "companyId", "projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "change_orders_contract_scope_key" ON "change_orders"("tenantId", "companyId", "projectId", "contractId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "change_order_lines_changeOrderId_position_key" ON "change_order_lines"("changeOrderId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "budgets_change_order_scope_key" ON "budgets"("tenantId", "projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "cost_items_budget_id_key" ON "cost_items"("budgetId", "id");

-- CreateIndex
CREATE INDEX "addenda_source_change_order_idx" ON "addenda"("tenantId", "companyId", "projectId", "sourceChangeOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "rfis_change_order_scope_key" ON "rfis"("tenantId", "companyId", "projectId", "id");

-- AddForeignKey
ALTER TABLE "addenda" ADD CONSTRAINT "addenda_change_order_scope_fkey" FOREIGN KEY ("tenantId", "companyId", "projectId", "contractId", "sourceChangeOrderId") REFERENCES "change_orders"("tenantId", "companyId", "projectId", "contractId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_tenantId_projectId_fkey" FOREIGN KEY ("tenantId", "projectId") REFERENCES "projects"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_contract_scope_fkey" FOREIGN KEY ("tenantId", "companyId", "projectId", "contractId") REFERENCES "contracts"("tenantId", "companyId", "projectId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_rfi_scope_fkey" FOREIGN KEY ("tenantId", "companyId", "projectId", "sourceRfiId") REFERENCES "rfis"("tenantId", "companyId", "projectId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_createdByUserId_tenantId_fkey" FOREIGN KEY ("createdByUserId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "change_order_lines" ADD CONSTRAINT "change_order_lines_order_scope_fkey" FOREIGN KEY ("tenantId", "companyId", "projectId", "changeOrderId") REFERENCES "change_orders"("tenantId", "companyId", "projectId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "change_order_lines" ADD CONSTRAINT "change_order_lines_budget_scope_fkey" FOREIGN KEY ("tenantId", "projectId", "budgetId") REFERENCES "budgets"("tenantId", "projectId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "change_order_lines" ADD CONSTRAINT "change_order_lines_item_budget_fkey" FOREIGN KEY ("budgetId", "costItemId") REFERENCES "cost_items"("budgetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_proposal_check" CHECK (
  btrim("description") <> '' AND (NOT "requiresAddendum" OR "contractId" IS NOT NULL)
  AND "estimatedCostDelta" = round("estimatedCostDelta", 2));
ALTER TABLE "change_order_lines" ADD CONSTRAINT "change_order_lines_estimate_check" CHECK (
  "position" >= 0 AND "estimatedUnitCost" >= 0
  AND "estimatedCostDelta" = round("quantityDelta" * "estimatedUnitCost", 2));

COMMIT;

