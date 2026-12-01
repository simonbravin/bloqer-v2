/** D-155: read-only verification on the validated deployment endpoint. */
export async function verifyPurchaseOrderClosureDeploymentSchema(db) {
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
    const migration = "20261130194000_purchase_order_balance_closure";
    const rows = await tx.$queryRawUnsafe("SELECT finished_at, rolled_back_at FROM public._prisma_migrations WHERE migration_name = $1", migration);
    if (!rows.some(r => r.finished_at && !r.rolled_back_at) || rows.some(r => !r.finished_at && !r.rolled_back_at)) throw new Error("Deployment schema: purchase order closure migration incomplete");
    const columns = await tx.$queryRawUnsafe("SELECT table_name, column_name, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('purchase_order_closures', 'purchase_order_closure_lines')");
    for (const table of ["purchase_order_closures", "purchase_order_closure_lines"]) for (const name of ["id", "tenantId", "purchaseOrderId", "amountsSnapshot", "createdBy", "updatedBy"]) {
      if (!columns.some(c => c.table_name === table && c.column_name === name && c.is_nullable === "NO")) throw new Error(`Deployment schema: required closure column ${table}.${name} missing`);
    }
    const constraints = await tx.$queryRawUnsafe("SELECT conname, convalidated FROM pg_constraint WHERE conrelid IN (to_regclass('public.purchase_order_closures'), to_regclass('public.purchase_order_closure_lines'))");
    for (const name of ["purchase_order_closure_reopen_group_check", "purchase_order_closure_input_check", "purchase_order_closure_quantities_check", "purchase_order_closures_tenantId_fkey", "purchase_order_closures_tenantId_companyId_projectId_purch_fkey", "purchase_order_closures_closedByUserId_fkey", "purchase_order_closures_reopenedByUserId_fkey", "purchase_order_closure_lines_tenantId_fkey", "purchase_order_closure_lines_tenantId_purchaseOrderId_clos_fkey", "purchase_order_closure_lines_purchaseOrderId_purchaseOrder_fkey"]) if (!constraints.some(c => c.conname === name && c.convalidated)) throw new Error(`Deployment schema: closure constraint ${name} missing`);
    const indexes = await tx.$queryRawUnsafe("SELECT c.relname AS name, i.indisvalid, i.indisready, pg_get_expr(i.indpred, i.indrelid) AS predicate FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = to_regclass('public.purchase_order_closures')");
    for (const name of ["purchase_order_closures_active_uidx", "purchase_order_closures_tenantId_requestKey_key", "purchase_order_closures_tenantId_reopenRequestKey_key"]) if (!indexes.some(i => i.name === name && i.indisvalid && i.indisready && (name !== "purchase_order_closures_active_uidx" || /reopenedAt.*IS NULL/.test(i.predicate)))) throw new Error(`Deployment schema: closure index ${name} missing`);
    return { migration, columns: columns.length };
  }, { timeout: 30000 });
}
