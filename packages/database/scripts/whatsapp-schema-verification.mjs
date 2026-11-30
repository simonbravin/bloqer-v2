/** D-151/D-152: read-only production/CI deployment verification; no operational row data. */
export const WHATSAPP_MIGRATION = "20261129120000_whatsapp_delivery";
export const WHATSAPP_INBOUND_MIGRATION = "20261130120000_whatsapp_inbound_messages";
const MIGRATIONS = [WHATSAPP_MIGRATION, WHATSAPP_INBOUND_MIGRATION];
const TABLES = ["whatsapp_connections", "whatsapp_recipients", "whatsapp_deliveries", "whatsapp_delivery_attempts", "whatsapp_delivery_events", "whatsapp_inbound_messages"];
const CHECKS = ["whatsapp_recipient_identity_xor", "whatsapp_recipient_phone", "whatsapp_delivery_source_xor", "whatsapp_delivery_document_pair", "whatsapp_attempt_positive_number", "whatsapp_attempt_accepted_id", "whatsapp_connection_credentials", "whatsapp_event_status", "whatsapp_inbound_sender", "whatsapp_inbound_review", "whatsapp_inbound_payload"];

export function assertWhatsAppSchema({ migrations, columns, constraints, indexes }) {
  for (const name of MIGRATIONS) {
    const rows = migrations.filter(r => r.migration_name === name);
    if (!rows.some(r => r.finished_at && !r.rolled_back_at) || rows.some(r => !r.finished_at && !r.rolled_back_at)) throw new Error(`Deployment schema: WhatsApp migration incomplete (${name})`);
  }
  for (const table of TABLES) for (const field of ["id", "tenantId", "companyId"]) {
    if (!columns.some(r => r.table_name === table && r.column_name === field && r.is_nullable === "NO")) throw new Error(`Deployment schema: missing WhatsApp scope ${table}.${field}`);
  }
  for (const name of CHECKS) if (!constraints.some(r => r.conname === name && r.convalidated)) throw new Error(`Deployment schema: missing WhatsApp constraint ${name}`);
  for (const name of ["whatsapp_inbound_company_fkey", "whatsapp_inbound_connection_fkey", "whatsapp_inbound_delivery_fkey"]) {
    if (!constraints.some(r => r.conname === name && r.convalidated && r.contype === "f")) throw new Error(`Deployment schema: missing WhatsApp foreign key ${name}`);
  }
  for (const name of ["whatsapp_inbound_connection_message_key", "whatsapp_deliveries_scope_connection_id_key"]) {
    if (!indexes.some(r => r.indexname === name && r.indisvalid && r.indisready && r.indisunique)) throw new Error(`Deployment schema: missing WhatsApp identity index ${name}`);
  }
  for (const name of ["whatsapp_one_active_connection", "whatsapp_one_active_attempt"]) {
    if (!indexes.some(r => r.indexname === name && r.indisvalid && r.indisready && r.indisunique && r.predicate)) throw new Error(`Deployment schema: missing WhatsApp partial index ${name}`);
  }
  return { migration: WHATSAPP_MIGRATION, inboundMigration: WHATSAPP_INBOUND_MIGRATION, tables: TABLES.length };
}

export async function verifyWhatsAppDeploymentSchema(db) {
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
    const migrations = await tx.$queryRawUnsafe("SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations WHERE migration_name = ANY($1::text[])", MIGRATIONS);
    const columns = await tx.$queryRawUnsafe("SELECT table_name, column_name, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY($1::text[])", TABLES);
    const constraints = await tx.$queryRawUnsafe("SELECT conname, convalidated, contype FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = 'public' AND t.relname = ANY($1::text[])", TABLES);
    const indexes = await tx.$queryRawUnsafe("SELECT i.relname AS indexname, x.indisvalid, x.indisready, x.indisunique, pg_get_expr(x.indpred, x.indrelid) AS predicate FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class t ON t.oid = x.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = 'public' AND t.relname = ANY($1::text[])", TABLES);
    return assertWhatsAppSchema({ migrations, columns, constraints, indexes });
  }, { timeout: 30_000 });
}
