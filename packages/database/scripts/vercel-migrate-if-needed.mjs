import { verifyInvoiceAllocationDeploymentSchema } from "./invoice-allocation-schema-verification.mjs";
import { verifySupplierFinanceDeploymentSchema } from "./supplier-finance-schema-verification.mjs";
import { verifyAiQuotaDeploymentSchema } from "./ai-quota-schema-verification.mjs";
import { verifyPurchaseOrderClosureDeploymentSchema } from "./purchase-order-closure-schema-verification.mjs";
import { verifyContractSheetDeploymentSchema } from "./contract-sheet-schema-verification.mjs";
/**
 * On Vercel builds, apply pending Prisma migrations before generate/next build.
 * Uses the deployment's DATABASE_URL / DIRECT_URL (production or preview Neon branch).
 * Local builds skip this (VERCEL is unset).
 *
 * Portal (portal.bloqer.app) = Neon branch `production` / ep-cold-mouse-appkpn84.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prepareVercelMigrationEnvironment } from "./vercel-migration-target.mjs";
import { verifyDeploymentSchema } from "./deployment-schema-verification.mjs";
import { verifyDocumentIntakeDeploymentSchema } from "./document-intake-schema-verification.mjs";
import { verifyWhatsAppDeploymentSchema } from "./whatsapp-schema-verification.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let migration;
try {
  migration = prepareVercelMigrationEnvironment(process.env);
} catch (error) {
  console.error(`[vercel-migrate] ${error.message}`);
  process.exit(1);
}
if (migration === null) process.exit(0);

console.log(
  `[vercel-migrate] prisma migrate deploy (VERCEL_ENV=${migration.target})`,
);
if (migration.env.DIRECT_URL !== process.env.DIRECT_URL) {
  console.log("[vercel-migrate] Neon migration connect_timeout raised to 15 seconds");
}

const result = spawnSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
  cwd: packageRoot,
  env: migration.env,
  stdio: "inherit",
  shell: true,
});

if (result.error) {
  console.error("[vercel-migrate] failed to spawn prisma:", result.error.message);
  process.exit(1);
}

if (result.status !== 0) process.exit(result.status ?? 1);

// Use the same validated direct endpoint as migrate deploy. No credentials or row data in logs.
const { PrismaClient } = await import("@prisma/client");
const db = new PrismaClient({ datasourceUrl: migration.env.DIRECT_URL, log: [] });
try {
  const verified = await verifyDeploymentSchema(db);
  const whatsapp = await verifyWhatsAppDeploymentSchema(db);
  const intake = await verifyDocumentIntakeDeploymentSchema(db);
  const closure = await verifyPurchaseOrderClosureDeploymentSchema(db);
  const contractSheet = await verifyContractSheetDeploymentSchema(db);
  const quota = await verifyAiQuotaDeploymentSchema(db);
  const allocations = await verifyInvoiceAllocationDeploymentSchema(db);
  const supplierMigrations = await verifySupplierFinanceDeploymentSchema(db);
  const [documentSearch] = await db.$queryRaw`SELECT EXISTS (
    SELECT 1 FROM public._prisma_migrations
    WHERE migration_name = '20261203170000_private_document_search_pages' AND finished_at IS NOT NULL AND rolled_back_at IS NULL
  ) AND EXISTS (
    SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('public.document_search_pages_spanish_gin') AND indisready AND indisvalid
  ) AND EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.document_search_pages')
    AND conname = 'document_search_pages_tenantId_documentId_fkey' AND convalidated
  ) AS ready`;
  if (!documentSearch?.ready) throw new Error("Private document search schema is incomplete");
  const [observations] = await db.$queryRaw`SELECT EXISTS (
    SELECT 1 FROM public._prisma_migrations
    WHERE migration_name = '20261203190000_jobsite_observations' AND finished_at IS NOT NULL AND rolled_back_at IS NULL
  ) AND EXISTS (
    SELECT 1 FROM pg_enum WHERE enumtypid = to_regtype('public."LinkedEntityType"') AND enumlabel = 'JOBSITE_OBSERVATION'
  ) AND EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.jobsite_observations')
    AND conname = 'jobsite_observations_closure_check' AND convalidated
  ) AND (
    SELECT count(*) = 6 FROM pg_constraint WHERE conrelid = to_regclass('public.jobsite_observations')
    AND contype = 'f' AND convalidated
    AND conname IN ('jobsite_observations_tenantId_fkey', 'jobsite_observations_tenantId_companyId_fkey',
      'jobsite_observations_tenantId_projectId_fkey', 'jobsite_observations_assigneeUserId_tenantId_fkey',
      'jobsite_observations_createdByUserId_tenantId_fkey', 'jobsite_observations_closedByUserId_tenantId_fkey')
  ) AS ready`;
  if (!observations?.ready) throw new Error("Jobsite observation schema is incomplete");
  const [rfis] = await db.$queryRaw`SELECT EXISTS (
    SELECT 1 FROM public._prisma_migrations
    WHERE migration_name = '20261203210000_project_rfis' AND finished_at IS NOT NULL AND rolled_back_at IS NULL
  ) AND EXISTS (
    SELECT 1 FROM pg_enum WHERE enumtypid = to_regtype('public."LinkedEntityType"') AND enumlabel = 'RFI'
  ) AND EXISTS (
    SELECT 1 FROM pg_enum WHERE enumtypid = to_regtype('public."NotificationType"') AND enumlabel = 'RFI_OVERDUE'
  ) AND EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.projects') AND convalidated AND conname = 'projects_rfi_response_days_check'
  ) AND EXISTS (
    SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('public.rfis_due_date_idx') AND indisvalid AND indisready
  ) AND (
    SELECT count(*) = 10 FROM pg_constraint WHERE conrelid = to_regclass('public.rfis') AND convalidated
      AND conname IN ('rfis_content_check','rfis_recipient_check','rfis_due_date_check','rfis_resolution_check',
        'rfis_tenantId_fkey','rfis_tenantId_companyId_fkey','rfis_tenantId_projectId_fkey',
        'rfis_raisedByUserId_tenantId_fkey','rfis_raisedToUserId_tenantId_fkey','rfis_tenantId_raisedToContactId_fkey')
  ) AS ready`;
  if (!rfis?.ready) throw new Error("Project RFI schema is incomplete");
  const [contracts] = await db.$queryRaw`SELECT EXISTS (
    SELECT 1 FROM public._prisma_migrations WHERE migration_name = '20261204010000_project_contracts_addenda'
      AND finished_at IS NOT NULL AND rolled_back_at IS NULL
  ) AND (SELECT count(*) = 2 FROM pg_enum WHERE enumtypid = to_regtype('public."LinkedEntityType"')
      AND enumlabel IN ('CONTRACT','ADDENDUM'))
    AND EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('public.addenda_signed_sequence_key') AND indisvalid AND indisready)
    AND (SELECT count(*) = 5 FROM pg_constraint WHERE conrelid = to_regclass('public.contracts') AND convalidated
      AND conname IN ('contracts_amount_dates_check','contracts_activation_check','contracts_tenantId_companyId_fkey',
        'contracts_tenantId_projectId_fkey','contracts_tenantId_companyId_projectId_originalDocumentId_fkey'))
    AND (SELECT count(*) = 6 FROM pg_constraint WHERE conrelid = to_regclass('public.addenda') AND convalidated
      AND conname IN ('addenda_terms_check','addenda_approval_check','addenda_snapshot_check','addenda_signature_check',
        'addenda_tenantId_companyId_projectId_contractId_fkey','addenda_tenantId_companyId_projectId_originalDocumentId_fkey')) AS ready`;
  if (!contracts?.ready) throw new Error("Client contract and addendum schema is incomplete");
  const [changeOrders] = await db.$queryRaw`SELECT EXISTS (
    SELECT 1 FROM public._prisma_migrations WHERE migration_name = '20261204030000_project_change_orders'
      AND finished_at IS NOT NULL AND rolled_back_at IS NULL
  ) AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.addenda') AND convalidated
    AND conname = 'addenda_change_order_scope_fkey')
    AND (SELECT count(*) = 4 FROM pg_constraint WHERE conrelid = to_regclass('public.change_orders') AND convalidated
      AND conname IN ('change_orders_proposal_check','change_orders_rfi_scope_fkey','change_orders_contract_scope_fkey','change_orders_tenantId_projectId_fkey'))
    AND (SELECT count(*) = 4 FROM pg_constraint WHERE conrelid = to_regclass('public.change_order_lines') AND convalidated
      AND conname IN ('change_order_lines_estimate_check','change_order_lines_order_scope_fkey','change_order_lines_budget_scope_fkey','change_order_lines_item_budget_fkey'))
    AS ready`;
  if (!changeOrders?.ready) throw new Error("Change order scope, estimates or legal origin schema is incomplete");
  console.log(`[vercel-migrate] Change order scope, cost estimates and addendum origins verified (${migration.target})`);
  console.log(`[vercel-migrate] Client contract and signed addendum scopes, originals and terms verified (${migration.target})`);
  console.log(`[vercel-migrate] Contract sheet schema verified (${migration.target}): ${contractSheet}`);
  console.log(`[vercel-migrate] RFI response deadlines, scope constraints and notification type verified (${migration.target})`);
  console.log(`[vercel-migrate] Jobsite observations, evidence link and scope constraints verified (${migration.target})`);
  console.log(`[vercel-migrate] Private document search pages and index verified (${migration.target})`);
  console.log(`[vercel-migrate] Supplier finance migrations verified (${migration.target}): ${supplierMigrations.join(", ")}`);
  console.log(`[vercel-migrate] Invoice order allocations verified (${migration.target}): ${JSON.stringify(allocations)}`);
  console.log(`[vercel-migrate] AI quota schema verified (${migration.target}): ${JSON.stringify(quota)}`);
  console.log(`[vercel-migrate] Purchase order closure schema verified (${migration.target}): ${JSON.stringify(closure)}`);
  console.log(`[vercel-migrate] Document intake schema verified (${migration.target}): ${JSON.stringify(intake)}`);
  console.log(`[vercel-migrate] WhatsApp schema verified (${migration.target}): ${JSON.stringify(whatsapp)}`);
  console.log(`[vercel-migrate] SQL schema verified (${migration.target}): ${JSON.stringify(verified)}`);
} catch (error) {
  console.error(error.message?.startsWith("Deployment schema:")
    ? `[vercel-migrate] ${error.message}`
    : "[vercel-migrate] SQL schema verification failed; inspect database access and migration state");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
