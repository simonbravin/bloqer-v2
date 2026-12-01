import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyAiQuotaDeploymentSchema } from "./ai-quota-schema-verification.mjs";

test("AI quota verification requires the completed migration before accepting catalogs", async () => {
  let queries = 0;
  const db = { $transaction: async work => work({
    $executeRawUnsafe: async () => {},
    $queryRawUnsafe: async () => { queries++; return []; },
  }) };
  await assert.rejects(verifyAiQuotaDeploymentSchema(db), /AI quota migration incomplete/);
  assert.equal(queries, 1);
});
test("verifies AI quota schema against real isolated CI SQL", { skip: process.env.BLOQER_DEPLOYMENT_SCHEMA_TEST !== "1" }, async () => {
  const url = new URL(process.env.DIRECT_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname)); assert.equal(url.pathname, "/bloqer_ci_pilot");
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasourceUrl: url.href });
  try { assert.deepEqual(await verifyAiQuotaDeploymentSchema(db), { migration: "20261201120000_ai_shared_quota", columns: 7 }); }
  finally { await db.$disconnect(); }
});
