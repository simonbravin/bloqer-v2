/** Read-only D-154 deployment verification, on the same validated endpoint as migrate deploy. */
export async function verifyDocumentIntakeDeploymentSchema(db) {
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
    const migrations = await tx.$queryRawUnsafe("SELECT finished_at, rolled_back_at FROM public._prisma_migrations WHERE migration_name = $1", "20261130180000_document_intake");
    if (!migrations.some(row => row.finished_at && !row.rolled_back_at) || migrations.some(row => !row.finished_at && !row.rolled_back_at)) {
      throw new Error("Deployment schema: document intake migration incomplete");
    }
    const columns = await tx.$queryRawUnsafe("SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'document_intake_items'");
    for (const name of ["id", "tenantId", "companyId", "idempotencyKey", "reviewVersion", "createdBy", "updatedBy"]) {
      if (!columns.some(row => row.column_name === name && row.is_nullable === "NO")) throw new Error(`Deployment schema: required intake column ${name} missing`);
    }
    for (const name of ["projectId", "batchKey", "sourceDocumentId", "declaredSourceSha256", "reviewPayload", "submittedPayloadHash", "resultInvoiceId", "finalizedAt", "discardedAt", "createdAt", "updatedAt"]) {
      if (!columns.some(row => row.column_name === name)) throw new Error(`Deployment schema: intake column ${name} missing`);
    }
    const constraints = await tx.$queryRawUnsafe("SELECT conname, convalidated FROM pg_constraint WHERE conrelid IN (to_regclass('public.document_intake_items'), to_regclass('public.supplier_invoices'))");
    for (const name of ["document_intake_items_tenantId_fkey", "document_intake_items_tenantId_companyId_fkey", "document_intake_items_tenantId_projectId_fkey", "document_intake_items_tenantId_sourceDocumentId_fkey", "document_intake_items_tenantId_resultInvoiceId_fkey", "document_intake_finalization_complete", "document_intake_review_version_nonnegative", "document_intake_source_hash_format", "supplier_invoice_fiscal_review_complete"]) {
      if (!constraints.some(row => row.conname === name && row.convalidated)) throw new Error(`Deployment schema: intake constraint ${name} missing`);
    }
    const indexes = await tx.$queryRawUnsafe("SELECT c.relname AS name, i.indisvalid, i.indisready FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid IN (to_regclass('public.document_intake_items'), to_regclass('public.supplier_invoices'))");
    for (const name of ["document_intake_items_tenantId_idempotencyKey_key", "document_intake_items_sourceDocumentId_key", "document_intake_items_resultInvoiceId_key", "supplier_invoices_reviewed_fiscal_reference_idx"]) {
      if (!indexes.some(row => row.name === name && row.indisvalid && row.indisready)) throw new Error(`Deployment schema: intake index ${name} missing`);
    }
    return { migration: "20261130180000_document_intake", columns: columns.length };
  }, { timeout: 30_000 });
}
