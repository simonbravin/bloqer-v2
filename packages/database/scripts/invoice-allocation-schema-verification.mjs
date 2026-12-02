const migration = "20261202150000_supplier_invoice_order_allocations";

export async function verifyInvoiceAllocationDeploymentSchema(db) {
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
    const history = await tx.$queryRawUnsafe(
      "SELECT finished_at, rolled_back_at FROM public._prisma_migrations WHERE migration_name = $1", migration,
    );
    if (!history.some(row => row.finished_at && !row.rolled_back_at) ||
        history.some(row => !row.finished_at && !row.rolled_back_at)) {
      throw new Error("Deployment schema: invoice order allocation migration incomplete");
    }

    const columns = await tx.$queryRawUnsafe(`
      SELECT column_name, data_type, numeric_precision, numeric_scale
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'supplier_invoice_order_allocations' AND is_nullable = 'NO'
    `);
    for (const name of ["tenantId", "invoiceId", "purchaseOrderId"]) {
      if (!columns.some(column => column.column_name === name && column.data_type === "text")) {
        throw new Error(`Deployment schema: missing required allocation column ${name}`);
      }
    }
    if (!columns.some(column => column.column_name === "perceptionAmount" && column.data_type === "numeric" &&
        column.numeric_precision === 18 && column.numeric_scale === 2)) {
      throw new Error("Deployment schema: allocation perception must use numeric(18,2)");
    }

    const constraints = await tx.$queryRawUnsafe(`
      SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE conrelid = to_regclass('public.supplier_invoice_order_allocations') AND convalidated
    `);
    const expected = [
      'PRIMARY KEY ("tenantId", "invoiceId", "purchaseOrderId")',
      'FOREIGN KEY ("tenantId") REFERENCES tenants(id)',
      'FOREIGN KEY ("tenantId", "invoiceId") REFERENCES supplier_invoices("tenantId", id)',
      'FOREIGN KEY ("tenantId", "purchaseOrderId") REFERENCES purchase_orders("tenantId", id)',
    ];
    for (const key of expected) {
      if (!constraints.some(row => row.definition.replaceAll("public.", "").startsWith(key))) {
        throw new Error(`Deployment schema: missing allocation constraint ${key}`);
      }
    }
    return { migration, requiredColumns: 4, requiredKeys: expected.length };
  }, { timeout: 30_000 });
}
