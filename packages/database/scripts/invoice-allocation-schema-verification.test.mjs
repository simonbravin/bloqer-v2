import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyInvoiceAllocationDeploymentSchema } from "./invoice-allocation-schema-verification.mjs";

test("requires a completed invoice allocation migration", async () => {
  const db = { $transaction: work => work({
    $executeRawUnsafe: async () => {},
    $queryRawUnsafe: async () => [],
  }) };
  await assert.rejects(verifyInvoiceAllocationDeploymentSchema(db), /migration incomplete/);
});

test("verifies the allocation schema on isolated PostgreSQL", {
  skip: process.env.BLOQER_DEPLOYMENT_SCHEMA_TEST !== "1",
}, async () => {
  const url = new URL(process.env.DIRECT_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
  assert.equal(url.pathname, "/bloqer_ci_pilot");
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasourceUrl: url.href });
  try {
    assert.deepEqual(await verifyInvoiceAllocationDeploymentSchema(db), {
      migration: "20261202150000_supplier_invoice_order_allocations", requiredColumns: 4, requiredKeys: 4,
    });
  } finally {
    await db.$disconnect();
  }
});
