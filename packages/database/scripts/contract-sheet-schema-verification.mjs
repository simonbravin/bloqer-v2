/** Read only the migration ledger and PostgreSQL catalogs, never business rows. */
export async function verifyContractSheetDeploymentSchema(db) {
  const migration = "20261228120000_contract_certification_sheets";
  const [checks] = await db.$queryRaw`
    SELECT
      (SELECT count(*) FILTER (WHERE finished_at IS NOT NULL) = 1
          AND count(*) FILTER (WHERE finished_at IS NULL) = 0
        FROM public._prisma_migrations
        WHERE migration_name = ${migration} AND rolled_back_at IS NULL) AS migration,
      (EXISTS (SELECT 1 FROM public._prisma_migrations
          WHERE migration_name = '20261228180000_project_certification_mode'
            AND rolled_back_at IS NULL AND finished_at IS NOT NULL)
        AND EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'certificationMode'
            AND is_nullable = 'YES' AND column_default IS NULL AND udt_name = 'CertificationMode')
        AND (SELECT array_agg(enumlabel::text ORDER BY enumsortorder) = ARRAY['BLOQER','OFFICIAL']
          FROM pg_enum WHERE enumtypid = to_regtype('public."CertificationMode"'))) AS mode,
      (SELECT count(*) = 4 FROM information_schema.columns
        WHERE table_schema = 'public' AND is_nullable = 'YES' AND (
          (table_name = 'certifications' AND column_name = 'contractSheetId') OR
          (table_name = 'certification_lines' AND column_name IN ('contractItemId','wbsNodeId')) OR
          (table_name = 'certification_lines' AND column_name = 'contractPeriodPct'
            AND numeric_precision = 8 AND numeric_scale = 4))) AS sources,
      (SELECT count(*) = 3 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name IN ('contract_sheets','contract_sheet_items','contract_sheet_links')
          AND column_name = 'tenantId' AND is_nullable = 'NO') AS tenants,
      (SELECT count(*) = 14 FROM pg_constraint WHERE convalidated AND (
        (conrelid = to_regclass('public.certifications') AND conname IN
          ('certifications_contract_sheet_scope_fkey','certifications_contract_company_check')) OR
        (conrelid = to_regclass('public.certification_lines') AND conname IN
          ('certification_lines_contractItemId_fkey','certification_lines_source_check',
           'certification_lines_contract_percentage_check')) OR
        (conrelid = to_regclass('public.contract_sheets') AND conname IN
          ('contract_sheets_contract_scope_fkey','contract_sheets_budget_scope_fkey',
           'contract_sheets_addendum_scope_fkey','contract_sheets_amount_check','contract_sheets_createdBy_tenantId_fkey')) OR
        (conrelid = to_regclass('public.contract_sheet_items') AND conname IN
          ('contract_sheet_items_tenantId_sheetId_fkey','contract_sheet_items_values_check')) OR
        (conrelid = to_regclass('public.contract_sheet_links') AND conname IN
          ('contract_sheet_links_tenantId_itemId_fkey','contract_sheet_links_wbsNodeId_fkey'))
      )) AS constraints,
      (SELECT count(*) = 5 FROM pg_index i JOIN pg_class idx ON idx.oid = i.indexrelid
        WHERE i.indisunique AND i.indisvalid AND i.indisready AND (
          (i.indrelid = to_regclass('public.contract_sheets')
            AND idx.relname IN ('contract_sheets_original_contract_key','contract_sheets_original_budget_key')
            AND pg_get_expr(i.indpred, i.indrelid) = '("addendumId" IS NULL)') OR
          (i.indrelid = to_regclass('public.contract_sheets') AND idx.relname = 'contract_sheets_addendumId_key') OR
          (i.indrelid = to_regclass('public.contract_sheet_items') AND idx.relname = 'contract_sheet_items_sheetId_code_key') OR
          (i.indrelid = to_regclass('public.certification_lines')
            AND idx.relname = 'certification_lines_certificationId_contractItemId_key')
        )) AS uniqueness
  `;
  for (const check of ["migration", "mode", "sources", "tenants", "constraints", "uniqueness"]) {
    if (checks?.[check] !== true) throw new Error(`Deployment schema: contract sheet ${check} incomplete`);
  }
  return migration;
}
