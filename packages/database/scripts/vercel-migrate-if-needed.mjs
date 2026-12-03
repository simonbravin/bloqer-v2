import { verifyInvoiceAllocationDeploymentSchema } from "./invoice-allocation-schema-verification.mjs";
import { verifySupplierFinanceDeploymentSchema } from "./supplier-finance-schema-verification.mjs";
import { verifyAiQuotaDeploymentSchema } from "./ai-quota-schema-verification.mjs";
import { verifyPurchaseOrderClosureDeploymentSchema } from "./purchase-order-closure-schema-verification.mjs";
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
  const quota = await verifyAiQuotaDeploymentSchema(db);
  const allocations = await verifyInvoiceAllocationDeploymentSchema(db);
  const supplierMigrations = await verifySupplierFinanceDeploymentSchema(db);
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
