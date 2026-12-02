export function isMultiOrderInvoiceDemoEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return !env.VERCEL && !env.VERCEL_ENV && (env.APP_ENV === "test" || env.APP_ENV === "development");
}
