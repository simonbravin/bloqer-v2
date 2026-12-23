import { isPilotDatabase } from "@bloqer/database/multi-order-pilot-fixture";

/** Only the disposable local UI pilot can offer a synthetic, read-only example. */
export function invoiceExampleAvailable(env: NodeJS.ProcessEnv = process.env) {
  return env.NODE_ENV === "development" && env.APP_ENV === "test" && !env.VERCEL && !env.VERCEL_ENV &&
    env.BLOQER_AUDIT_TEST_DATABASE === "bloqer_ci_pilot" && isPilotDatabase(env);
}
