import assert from "node:assert/strict";
import test from "node:test";
import { assertWhatsAppSchema, verifyWhatsAppDeploymentSchema, WHATSAPP_MIGRATION, WHATSAPP_INBOUND_MIGRATION } from "./whatsapp-schema-verification.mjs";

test("missing or incomplete WhatsApp migration cannot be treated as a ready deployment", () => {
  for (const migrations of [[], [{ finished_at: null, rolled_back_at: null }], [{ finished_at: new Date(), rolled_back_at: new Date() }]]) {
    assert.throws(() => assertWhatsAppSchema({ migrations, columns: [], constraints: [], indexes: [] }), /migration incomplete/);
  }
});
test("the old delivery migration alone cannot declare inbound reception ready", () => {
  const complete = { migration_name: WHATSAPP_MIGRATION, finished_at: new Date(), rolled_back_at: null };
  for (const migrations of [[complete], [complete, { migration_name: WHATSAPP_INBOUND_MIGRATION, finished_at: null, rolled_back_at: null }]]) {
    assert.throws(() => assertWhatsAppSchema({ migrations, columns: [], constraints: [], indexes: [] }), /migration incomplete.*whatsapp_inbound_messages/);
  }
});
test("verifies actual WhatsApp SQL schema after additive migration", { skip: process.env.BLOQER_DEPLOYMENT_SCHEMA_TEST !== "1" }, async () => {
  const url = new URL(process.env.DIRECT_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname)); assert.equal(url.pathname, "/bloqer_ci_pilot");
  const { PrismaClient } = await import("@prisma/client"); const db = new PrismaClient({ datasourceUrl: url.href });
  try { assert.equal((await verifyWhatsAppDeploymentSchema(db)).tables, 6); } finally { await db.$disconnect(); }
});
