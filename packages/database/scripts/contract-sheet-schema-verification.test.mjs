import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyContractSheetDeploymentSchema } from "./contract-sheet-schema-verification.mjs";

test("deployment fails closed on each missing contract sheet guarantee", async () => {
  const complete = { migration: true, mode: true, sources: true, tenants: true, constraints: true, uniqueness: true };
  for (const key of Object.keys(complete)) {
    const db = { $queryRaw: async () => [{ ...complete, [key]: false }] };
    await assert.rejects(verifyContractSheetDeploymentSchema(db), new RegExp("contract sheet " + key));
  }
  await assert.rejects(verifyContractSheetDeploymentSchema({ $queryRaw: async () => [] }), /migration/);
});

test("checks contract sheet deployment on isolated PostgreSQL", {
  skip: process.env.BLOQER_DEPLOYMENT_SCHEMA_TEST !== "1",
}, async () => {
  const url = new URL(process.env.DIRECT_URL);
  assert.equal(url.protocol, "postgresql:");
  assert.equal(url.username, "bloqer_ci");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.search, "");
  assert.ok(
    (url.port === "5432" && url.pathname === "/bloqer_ci_pilot") ||
    (url.port === "55432" && url.pathname === "/bloqer_audit_contracts_local"),
  );
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasourceUrl: url.href });
  try {
    assert.equal(await verifyContractSheetDeploymentSchema(db), "20261228120000_contract_certification_sheets");
  } finally {
    await db.$disconnect();
  }
});
