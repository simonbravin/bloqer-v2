import { defineConfig, devices } from "@playwright/test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { assertAuditFixtureDatabase } from "../../packages/services/src/testing/audit-fixture";
import publicSmoke from "./playwright-smoke.config";

/**
 * Minimal Phase 5 E2E. Skips locally/CI unless E2E_BASE_URL + credentials are set.
 * See apps/web/e2e/README.md
 */
const baseURL = process.env.E2E_BASE_URL?.trim() || "http://127.0.0.1:3000";
const navigation = process.env.BLOQER_NAV_E2E === "1";
// Reuse the two browser-only photo checks with the disposable D-111 session.
// No uploads or model requests. The spec intercepts the preview endpoint.
const localCapture = navigation && process.env.BLOQER_INVOICE_CHAT_E2E === "1";

function navigationServer() {
  assert.ok(process.env.BLOQER_AI_E2E_PASSWORD?.trim(), "Set BLOQER_AI_E2E_PASSWORD to the password used when seeding the disposable fixture");
  assert.ok(process.env.E2E_BASE_URL?.trim(), "Set the disposable navigation server URL explicitly");
  const url = new URL(baseURL);
  assert.ok(url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port && url.href === url.origin + "/",
    "The navigation suite needs a dedicated HTTP port on 127.0.0.1");
  const expected = assertAuditFixtureDatabase();
  assert.equal(expected, "bloqer_audit_documents_ci");
  assert.equal(new URL(process.env.DATABASE_URL!).hostname, "127.0.0.1");
  assert.equal(new URL(process.env.DIRECT_URL!).hostname, "127.0.0.1");
  const server = publicSmoke.webServer;
  assert.ok(server && !Array.isArray(server));
  return {
    ...server,
    command: `node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port ${url.port}`,
    url: url.origin + "/login",
    reuseExistingServer: false,
    env: {
      ...server.env,
      ...(localCapture ? {
        R2_ACCOUNT_ID: "fixture-only", R2_ACCESS_KEY_ID: "fixture-only",
        R2_SECRET_ACCESS_KEY: "fixture-only", R2_BUCKET_NAME: "fixture-only",
      } : {}),
      APP_URL: url.origin, NEXT_PUBLIC_APP_URL: url.origin, AUTH_URL: url.origin,
      AUTH_SECRET: randomBytes(32).toString("hex"),
      DATABASE_URL: process.env.DATABASE_URL!, DIRECT_URL: process.env.DIRECT_URL!,
    },
  };
}

export default defineConfig({
  testDir: "./e2e",
  testIgnore: ["**/public-smoke/**", "**/authenticated-smoke/**"],
  ...(navigation ? {
    ...(localCapture ? {
      testMatch: ["**/procurement-mobile.spec.ts"],
      grep: /a phone reopens the encrypted photo|if local persistence fails/,
    } : {
      testMatch: ["**/workspace-navigation.spec.ts", "**/workspace-role-tasks.spec.ts"],
    }),
    webServer: navigationServer(),
    globalSetup: "./e2e/fixtures/workspace-navigation-setup.ts",
  } : {}),
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    trace: "on-first-retry",
  },
});
