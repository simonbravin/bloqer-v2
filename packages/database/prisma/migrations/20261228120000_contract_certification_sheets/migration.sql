BEGIN;

-- Existing certificates and lines retain their original budget and WBS references.
-- AlterTable
ALTER TABLE "certifications" ADD COLUMN     "contractSheetId" TEXT;

-- AlterTable
ALTER TABLE "certification_lines" ADD COLUMN     "contractItemId" TEXT,
ADD COLUMN     "contractPeriodPct" DECIMAL(8,4),
ALTER COLUMN "wbsNodeId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "contract_sheets" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "budgetId" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "addendumId" TEXT,
    "effectiveDate" DATE NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "sourceName" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_sheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_sheet_items" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sheetId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "groupCode" TEXT,
    "groupName" TEXT,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "incidencePct" DECIMAL(8,4) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "sourceRow" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "contract_sheet_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_sheet_links" (
    "tenantId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "wbsNodeId" TEXT NOT NULL,

    CONSTRAINT "contract_sheet_links_pkey" PRIMARY KEY ("itemId","wbsNodeId")
);

-- CreateIndex
CREATE UNIQUE INDEX "contract_sheets_addendumId_key" ON "contract_sheets"("addendumId");

-- CreateIndex
CREATE INDEX "contract_sheets_budgetId_effectiveDate_idx" ON "contract_sheets"("budgetId", "effectiveDate");

-- CreateIndex
CREATE INDEX "contract_sheets_contractId_effectiveDate_idx" ON "contract_sheets"("contractId", "effectiveDate");

-- CreateIndex
CREATE UNIQUE INDEX "contract_sheets_scope_key" ON "contract_sheets"("tenantId", "companyId", "projectId", "budgetId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "contract_sheets_addendum_scope_key" ON "contract_sheets"("tenantId", "companyId", "projectId", "contractId", "addendumId");

-- CreateIndex
CREATE UNIQUE INDEX "contract_sheets_tenant_id_key" ON "contract_sheets"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "contract_sheet_items_sheetId_code_key" ON "contract_sheet_items"("sheetId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "contract_sheet_items_tenant_id_key" ON "contract_sheet_items"("tenantId", "id");

-- CreateIndex
CREATE INDEX "contract_sheet_links_wbsNodeId_idx" ON "contract_sheet_links"("wbsNodeId");

-- CreateIndex
CREATE INDEX "certifications_contractSheetId_status_idx" ON "certifications"("contractSheetId", "status");

-- CreateIndex
CREATE INDEX "certification_lines_contractItemId_idx" ON "certification_lines"("contractItemId");

-- CreateIndex
CREATE UNIQUE INDEX "certification_lines_certificationId_contractItemId_key" ON "certification_lines"("certificationId", "contractItemId");

-- CreateIndex
CREATE UNIQUE INDEX "addenda_sheet_scope_key" ON "addenda"("tenantId", "companyId", "projectId", "contractId", "id");

-- AddForeignKey
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_contract_sheet_scope_fkey" FOREIGN KEY ("tenantId", "companyId", "projectId", "budgetId", "contractSheetId") REFERENCES "contract_sheets"("tenantId", "companyId", "projectId", "budgetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "certification_lines" ADD CONSTRAINT "certification_lines_contractItemId_fkey" FOREIGN KEY ("contractItemId") REFERENCES "contract_sheet_items"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_sheets" ADD CONSTRAINT "contract_sheets_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_sheets" ADD CONSTRAINT "contract_sheets_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_sheets" ADD CONSTRAINT "contract_sheets_tenantId_projectId_fkey" FOREIGN KEY ("tenantId", "projectId") REFERENCES "projects"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_sheets" ADD CONSTRAINT "contract_sheets_budget_scope_fkey" FOREIGN KEY ("tenantId", "projectId", "budgetId") REFERENCES "budgets"("tenantId", "projectId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_sheets" ADD CONSTRAINT "contract_sheets_contract_scope_fkey" FOREIGN KEY ("tenantId", "companyId", "projectId", "contractId") REFERENCES "contracts"("tenantId", "companyId", "projectId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_sheets" ADD CONSTRAINT "contract_sheets_addendum_scope_fkey" FOREIGN KEY ("tenantId", "companyId", "projectId", "contractId", "addendumId") REFERENCES "addenda"("tenantId", "companyId", "projectId", "contractId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_sheets" ADD CONSTRAINT "contract_sheets_createdBy_tenantId_fkey" FOREIGN KEY ("createdBy", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_sheet_items" ADD CONSTRAINT "contract_sheet_items_tenantId_sheetId_fkey" FOREIGN KEY ("tenantId", "sheetId") REFERENCES "contract_sheets"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_sheet_links" ADD CONSTRAINT "contract_sheet_links_tenantId_itemId_fkey" FOREIGN KEY ("tenantId", "itemId") REFERENCES "contract_sheet_items"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_sheet_links" ADD CONSTRAINT "contract_sheet_links_wbsNodeId_fkey" FOREIGN KEY ("wbsNodeId") REFERENCES "wbs_nodes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A null addendum identifies the original. PostgreSQL unique indexes allow
-- multiple nulls, so the original needs its own uniqueness constraints.
CREATE UNIQUE INDEX "contract_sheets_original_contract_key" ON "contract_sheets" ("contractId")
    WHERE "addendumId" IS NULL;
CREATE UNIQUE INDEX "contract_sheets_original_budget_key" ON "contract_sheets" ("budgetId")
    WHERE "addendumId" IS NULL;

-- Avoid bypassing the composite scope FK through a null company on old projects.
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_contract_company_check"
    CHECK ("contractSheetId" IS NULL OR "companyId" IS NOT NULL);
ALTER TABLE "certification_lines" ADD CONSTRAINT "certification_lines_source_check"
    CHECK (("wbsNodeId" IS NULL) <> ("contractItemId" IS NULL));
ALTER TABLE "certification_lines" ADD CONSTRAINT "certification_lines_contract_percentage_check"
    CHECK (("contractItemId" IS NULL AND "contractPeriodPct" IS NULL) OR
           ("contractItemId" IS NOT NULL AND "contractPeriodPct" IS NOT NULL AND "contractPeriodPct" BETWEEN 0 AND 100));

ALTER TABLE "contract_sheets" ADD CONSTRAINT "contract_sheets_amount_check"
    CHECK ("amount" >= 0 AND "amount" = round("amount", 2) AND "amount" <> 'NaN'::numeric);
ALTER TABLE "contract_sheet_items" ADD CONSTRAINT "contract_sheet_items_values_check" CHECK (
    btrim("code") <> '' AND btrim("name") <> '' AND
    "quantity" > 0 AND "quantity" <> 'NaN'::numeric AND
    "incidencePct" BETWEEN 0 AND 100 AND
    "amount" >= 0 AND "amount" = round("amount", 2) AND "amount" <> 'NaN'::numeric AND
    ("sourceRow" IS NULL OR "sourceRow" > 0)
);

COMMIT;
