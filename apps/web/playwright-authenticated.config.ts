import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
import publicSmoke from "./playwright-smoke.config";

// Only the disposable CI database is accepted; no external base URL or DB override.
if (process.env.CI !== "true") throw new Error("Authenticated fixture smoke runs only in isolated CI.");
if (!process.env.E2E_USER_EMAIL || !process.env.E2E_USER_PASSWORD || !process.env.CI_PILOT_POSTGRES_PASSWORD) {
  throw new Error("The CI fixture credentials must be supplied explicitly.");
}
const server = publicSmoke.webServer;
if (!server || Array.isArray(server)) throw new Error("Expected the isolated public smoke server.");
const baseURL = "http://127.0.0.1:3101";
// NODE_OPTIONS parses backslashes as escapes inside a quoted path on Windows.
const fixtureTransport = resolve(__dirname, "e2e/fixtures/intake-storage-transport.cjs").replaceAll("\\", "/");
const databaseURL = new URL("postgresql://bloqer_ci@127.0.0.1:5432/bloqer_ci_pilot");
databaseURL.password = process.env.CI_PILOT_POSTGRES_PASSWORD;
const voicePilot = process.env.BLOQER_RUN_LIVE_JOBSITE_PILOT === "1";
const voicePilotSpec = "**/jobsite-log-voice-pilot.spec.ts";
const serverEnv = { ...server.env };
if (voicePilot) {
  if (!process.env.OPENAI_API_KEY?.trim()) throw new Error("The live voice pilot needs the configured transcription provider.");
  // Inherit the key from the pilot process without embedding it in the Playwright configuration.
  delete serverEnv.OPENAI_API_KEY;
}

export default defineConfig({
  ...publicSmoke,
  testDir: "./e2e/authenticated-smoke",
  ...(voicePilot ? { testMatch: voicePilotSpec } : { testIgnore: voicePilotSpec }),
  outputDir: "test-results/authenticated-smoke",
  timeout: 60_000,
  // All three viewports share one worker. Allow time for the last flows on a slower CI runner.
  // Individual tests and the enclosing CI job keep their own timeouts.
  globalTimeout: 15 * 60_000,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report-authenticated" }]],
  use: { ...publicSmoke.use, baseURL },
  webServer: {
    ...server,
    command: "node --import ./e2e/fixtures/intake-email-setup.mjs node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3101",
    url: `${baseURL}/login`,
    env: {
      ...serverEnv,
      ...(voicePilot && { BLOQER_AI_JOBSITE_LOG_PREVIEW_ENABLED: "true" }),
      BLOQER_AI_ENABLED: "true",
      BLOQER_AI_ALLOW_PRODUCTION: "true",
      BLOQER_AI_PURCHASE_REQUEST_AUDIO_ENABLED: "false",
      BLOQER_PROCUREMENT_SUPPLIER_LINKS_ENABLED: "true",
      AUTH_URL: baseURL,
      NEXT_PUBLIC_APP_URL: baseURL,
      APP_URL: baseURL,
      DATABASE_URL: databaseURL.toString(),
      DIRECT_URL: databaseURL.toString(),
      // The multi-OC intake test stores and verifies its synthetic original on loopback.
      NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require="${fixtureTransport}"`].filter(Boolean).join(" "),
      R2_ACCOUNT_ID: "00000000000000000000000000000000",
      R2_ACCESS_KEY_ID: "isolated-browser-fixture",
      R2_SECRET_ACCESS_KEY: "isolated-browser-fixture-not-a-real-secret",
      R2_BUCKET_NAME: "isolated-browser-fixture",
    },
  },
});
