import assert from "node:assert/strict";
import { test } from "node:test";
import { verifySupplierFinanceDeploymentSchema } from "./supplier-finance-schema-verification.mjs";

const advances = "20261203140000_supplier_advances";
const replacement = "20261203150000_supplier_invoice_replacement";
const finished = name => ({ migration_name: name, finished_at: new Date(), rolled_back_at: null });

test("both migrations must be finished and have no unresolved attempt", async () => {
  for (const history of [
    [finished(advances)],
    [finished(replacement), { ...finished(advances), rolled_back_at: new Date() }],
    [finished(advances), finished(replacement), { ...finished(replacement), finished_at: null }],
  ]) {
    const db = { $transaction: work => work({
      $executeRawUnsafe: async () => {},
      $queryRawUnsafe: async () => history,
    }) };
    await assert.rejects(verifySupplierFinanceDeploymentSchema(db), /supplier migration incomplete/);
  }
});

test("supplier finance schema matches the release on isolated PostgreSQL", {
  skip: process.env.BLOQER_DEPLOYMENT_SCHEMA_TEST !== "1",
}, async () => {
  const url = new URL(process.env.DIRECT_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
  assert.equal(url.pathname, "/bloqer_ci_pilot");
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasourceUrl: url.href, log: [] });
  try {
    assert.deepEqual(await verifySupplierFinanceDeploymentSchema(db), [advances, replacement]);
  } finally {
    await db.$disconnect();
  }
});
