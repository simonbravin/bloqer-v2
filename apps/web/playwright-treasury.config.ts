import { defineConfig } from "@playwright/test";
import isolated from "./playwright-authenticated.config";

// The same two specs also run against staging via playwright.config.ts.
// Never let staging credentials or a different destination into this run.
if (
  process.env.E2E_BASE_URL !== isolated.use?.baseURL ||
  process.env.E2E_USER_EMAIL !== "pilot-ci@example.invalid" ||
  !process.env.E2E_USER_PASSWORD?.trim() ||
  process.env.BLOQER_RUN_LIVE_JOBSITE_PILOT === "1"
) {
  throw new Error("Treasury CI requires the local pilot server and its synthetic user.");
}

export default defineConfig({
  ...isolated,
  testDir: "./e2e",
  testMatch: "treasury-smoke.spec.ts",
  outputDir: "test-results/authenticated-smoke/treasury",
  projects: [{ name: "desktop", use: { viewport: { width: 1280, height: 900 } } }],
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report-authenticated/treasury" }]],
  use: { ...isolated.use, trace: "off" },
});
