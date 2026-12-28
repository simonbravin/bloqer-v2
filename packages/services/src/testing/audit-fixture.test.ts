import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { assertAuditDatabaseIdentity, assertAuditFixtureDatabase } from "./audit-fixture";
import type { PrismaClient } from "@bloqer/database";

const name = "bloqer_audit_guard_test";
const validUrl = `postgresql://test:synthetic@ep-curly-math-aptjniho.c-7.us-east-1.aws.neon.tech/${name}`;
function withEnv(t: TestContext) {
  const keys = ["DATABASE_URL", "DIRECT_URL", "BLOQER_AUDIT_TEST_DATABASE", "BLOQER_AUDIT_LOCAL_PORT", "CI"] as const;
  const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of keys) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  });
  process.env.DATABASE_URL = validUrl;
  process.env.DIRECT_URL = validUrl;
  process.env.BLOQER_AUDIT_TEST_DATABASE = name;
}

test("audit fixtures require an explicit isolated name and both exact development URLs", (t) => {
  withEnv(t);
  assert.equal(assertAuditFixtureDatabase(), name);
  for (const badUrl of [
    validUrl.replace(name, "neondb"),
    validUrl.replace("ep-curly-math-aptjniho", "ep-cold-mouse-appkpn84"),
    validUrl.replace(".aws.neon.tech", ".aws.neon.tech.attacker.test"),
  ]) {
    process.env.DIRECT_URL = badUrl;
    assert.throws(() => assertAuditFixtureDatabase());
  }
  process.env.DIRECT_URL = validUrl;
  delete process.env.DATABASE_URL;
  assert.throws(() => assertAuditFixtureDatabase());
});

test("fixture guard verifies the effective SQL database before writes", async (t) => {
  withEnv(t);
  const db = { $queryRaw: async () => [{ database: "neondb" }] } as unknown as PrismaClient;
  await assert.rejects(() => assertAuditDatabaseIdentity(db));
});

test("contract fixtures require explicit local isolation and verify the connected server", async (t) => {
  withEnv(t);
  const database = "bloqer_audit_contracts_local";
  const local = "postgresql://bloqer_ci:synthetic@127.0.0.1:55432/" + database;
  process.env.BLOQER_AUDIT_TEST_DATABASE = database;
  process.env.DATABASE_URL = process.env.DIRECT_URL = local;
  delete process.env.BLOQER_AUDIT_LOCAL_PORT;
  assert.throws(() => assertAuditFixtureDatabase());
  process.env.BLOQER_AUDIT_LOCAL_PORT = "55432";
  assert.equal(assertAuditFixtureDatabase(), database);
  await assert.rejects(() => assertAuditDatabaseIdentity({ $queryRaw: async () => [{ ok:false }] } as unknown as PrismaClient));
  for (const bad of [local+"?host=remote", local.replace("55432", "5432"), validUrl.replace(name,database)]) {
    process.env.DIRECT_URL=bad;
    assert.throws(() => assertAuditFixtureDatabase());
  }
});

test("CI fixtures allow only the named disposable loopback database", (t) => {
  withEnv(t);
  process.env.CI = "true";
  process.env.BLOQER_AUDIT_TEST_DATABASE = "bloqer_audit_documents_ci";
  const local = "postgresql://bloqer_ci:synthetic@127.0.0.1:5432/bloqer_audit_documents_ci";
  process.env.DATABASE_URL = process.env.DIRECT_URL = local;
  assert.equal(assertAuditFixtureDatabase(), "bloqer_audit_documents_ci");
  for (const bad of [local.replace("127.0.0.1", "production.example.test"), local.replace("5432", "5433"), local.replace("documents_ci", "other"), `${local}?host=production.example.test`]) {
    process.env.DIRECT_URL = bad;
    assert.throws(() => assertAuditFixtureDatabase());
  }
  process.env.DIRECT_URL = local;
  delete process.env.CI;
  assert.throws(() => assertAuditFixtureDatabase());
});
