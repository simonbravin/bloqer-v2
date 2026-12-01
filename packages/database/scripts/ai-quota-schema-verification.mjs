/** D-156: migration and SQL integrity are required on the deployment endpoint. */
export async function verifyAiQuotaDeploymentSchema(db) {
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
    const migration = "20261201120000_ai_shared_quota";
    const rows = await tx.$queryRawUnsafe("SELECT finished_at, rolled_back_at FROM public._prisma_migrations WHERE migration_name = $1", migration);
    if (!rows.some(r => r.finished_at && !r.rolled_back_at) || rows.some(r => !r.finished_at && !r.rolled_back_at)) throw new Error("Deployment schema: AI quota migration incomplete");
    const columns = await tx.$queryRawUnsafe("SELECT table_name, column_name, is_nullable, data_type, datetime_precision FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('ai_tenant_quota_buckets', 'ai_user_quota_buckets')");
    for (const table of ["ai_tenant_quota_buckets", "ai_user_quota_buckets"]) {
      for (const [name, type] of [["tenantId", "text"], ["count", "integer"], ["resetAt", "timestamp with time zone"], ...(table === "ai_user_quota_buckets" ? [["userId", "text"]] : [])]) {
        if (!columns.some(c => c.table_name === table && c.column_name === name && c.is_nullable === "NO" && c.data_type === type && (name !== "resetAt" || c.datetime_precision === 3))) throw new Error(`Deployment schema: AI quota column ${table}.${name} invalid`);
      }
    }
    const constraints = await tx.$queryRawUnsafe("SELECT conname, convalidated FROM pg_constraint WHERE conrelid IN (to_regclass('public.ai_tenant_quota_buckets'), to_regclass('public.ai_user_quota_buckets'))");
    for (const table of ["ai_tenant_quota_buckets", "ai_user_quota_buckets"]) for (const suffix of ["pkey", "count_check", "tenantId_fkey", ...(table === "ai_user_quota_buckets" ? ["userId_tenantId_fkey"] : [])]) {
      if (!constraints.some(c => c.conname === `${table}_${suffix}` && c.convalidated)) throw new Error(`Deployment schema: AI quota constraint ${table}_${suffix} missing`);
    }
    const indexes = await tx.$queryRawUnsafe("SELECT c.relname AS name, i.indisvalid, i.indisready FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid IN (to_regclass('public.ai_tenant_quota_buckets'), to_regclass('public.ai_user_quota_buckets'))");
    for (const name of ["ai_tenant_quota_buckets_pkey", "ai_user_quota_buckets_pkey", "ai_user_quota_buckets_userId_tenantId_key"]) if (!indexes.some(i => i.name === name && i.indisvalid && i.indisready)) throw new Error(`Deployment schema: AI quota index ${name} missing`);
    return { migration, columns: columns.length };
  }, { timeout: 30000 });
}
