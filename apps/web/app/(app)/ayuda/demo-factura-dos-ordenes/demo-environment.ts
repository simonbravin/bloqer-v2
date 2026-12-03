import { isPilotDatabase, multiOrderPilotCases, multiOrderPilotFixture } from "@bloqer/database/multi-order-pilot-fixture";

export function isMultiOrderInvoiceDemoEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return !env.VERCEL && !env.VERCEL_ENV && (env.APP_ENV === "test" || env.APP_ENV === "development");
}

export function multiOrderPilotHref(orderIds: readonly string[], kind: "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE") {
  if (orderIds.length !== 2 || !isMultiOrderInvoiceDemoEnabled() || !isPilotDatabase(process.env)) return null;
  const pilotCase = multiOrderPilotCases.find(key => multiOrderPilotFixture(key).orderIds.every(id => orderIds.includes(id)));
  if (!pilotCase) return null;
  const section = kind === "CREDIT_NOTE" ? "#partial-credit-heading" : kind === "DEBIT_NOTE" ? "#price-debit-heading" : "";
  return `/ayuda/demo-factura-dos-ordenes?caso=${pilotCase}${section}`;
}
