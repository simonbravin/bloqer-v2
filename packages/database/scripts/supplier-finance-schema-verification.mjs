const migrations = [
  "20261203140000_supplier_advances",
  "20261203150000_supplier_invoice_replacement",
];

/** Verify the two supplier finance migrations using only deployment metadata. */
export async function verifySupplierFinanceDeploymentSchema(db) {
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
    const history = await tx.$queryRawUnsafe(
      "SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations WHERE migration_name IN ($1, $2)",
      ...migrations,
    );
    for (const name of migrations) {
      const active = history.filter(row => row.migration_name === name && !row.rolled_back_at);
      if (active.length !== 1 || !active[0].finished_at) {
        throw new Error(`Deployment schema: supplier migration incomplete: ${name}`);
      }
    }

    const missingColumns = await tx.$queryRawUnsafe(`
      SELECT expected.table_name, expected.column_name FROM (VALUES
        ('payables', 'advanceAppliedAmount', 'numeric(18,4)', true),
        ('supplier_advances', 'tenantId', 'text', true),
        ('supplier_advances', 'purchaseOrderId', 'text', true),
        ('supplier_advances', 'amount', 'numeric(18,4)', true),
        ('supplier_advances', 'appliedAmount', 'numeric(18,4)', true),
        ('supplier_advances', 'refundedAmount', 'numeric(18,4)', true),
        ('supplier_advance_applications', 'tenantId', 'text', true),
        ('supplier_advance_applications', 'supplierAdvanceId', 'text', true),
        ('supplier_advance_applications', 'payableId', 'text', true),
        ('supplier_advance_applications', 'amount', 'numeric(18,4)', true),
        ('supplier_invoices', 'replacesSupplierInvoiceId', 'text', false),
        ('supplier_invoices', 'replacementReason', 'character varying(1000)', false),
        ('supplier_invoices', 'replacementEvidence', 'character varying(500)', false)
      ) AS expected(table_name, column_name, data_type, required)
      WHERE NOT EXISTS (
        SELECT FROM pg_attribute a WHERE a.attrelid = to_regclass('public.' || expected.table_name)
        AND a.attname = expected.column_name AND NOT a.attisdropped AND a.attnotnull = expected.required
        AND format_type(a.atttypid, a.atttypmod) = expected.data_type
      )
    `);
    if (missingColumns.length) {
      throw new Error(`Deployment schema: invalid supplier column ${missingColumns[0].table_name}.${missingColumns[0].column_name}`);
    }
    const missingConstraints = await tx.$queryRawUnsafe(`
      SELECT expected.name FROM (VALUES
        ('supplier_advances', 'supplier_advances_amounts_check'),
        ('supplier_advances', 'supplier_advances_tenantId_purchaseOrderId_fkey'),
        ('supplier_advance_applications', 'supplier_advance_application_amount_check'),
        ('supplier_advance_applications', 'supplier_advance_applications_tenantId_supplierAdvanceId_fkey'),
        ('supplier_advance_applications', 'supplier_advance_applications_tenantId_payableId_fkey'),
        ('supplier_invoices', 'supplier_invoices_tenantId_replacesSupplierInvoiceId_fkey'),
        ('supplier_invoices', 'supplier_invoice_replacement_evidence')
      ) AS expected(table_name, name)
      WHERE NOT EXISTS (
        SELECT FROM pg_constraint c WHERE c.conrelid = to_regclass('public.' || expected.table_name)
        AND c.conname = expected.name AND c.convalidated
      )
    `);
    if (missingConstraints.length) {
      throw new Error(`Deployment schema: missing or unvalidated supplier constraint ${missingConstraints[0].name}`);
    }
    const missingIndexes = await tx.$queryRawUnsafe(`
      SELECT expected.name FROM (VALUES
        ('supplier_advances', 'supplier_advances_tenantId_idempotencyKey_key'),
        ('supplier_advance_applications', 'supplier_advance_applications_supplierAdvanceId_payableId_key'),
        ('supplier_invoices', 'supplier_invoices_one_historical_replacement')
      ) AS expected(table_name, name)
      WHERE NOT EXISTS (
        SELECT FROM pg_index i WHERE i.indrelid = to_regclass('public.' || expected.table_name)
        AND i.indexrelid = to_regclass(format('public.%I', expected.name))
        AND i.indisunique AND i.indisvalid AND i.indisready
      )
    `);
    if (missingIndexes.length) {
      throw new Error(`Deployment schema: missing or invalid unique supplier index ${missingIndexes[0].name}`);
    }
    return migrations;
  }, { timeout: 30_000 });
}
