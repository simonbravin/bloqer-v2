import type { ServiceContext } from "@bloqer/services";

/** The reviewed obligation identifies the destination even in a consolidated session. */
export type PaymentAttemptScope = {
  tenantId: string;
  actorUserId: string;
  activeCompanyId: string | null;
  companyId: string;
  projectId: string | null;
  payableId: string;
};

export const paymentScopeChanged = "Cambió la cuenta, la empresa o la obra. Volvé a abrir la cuenta por pagar para revisar el pago.";

export function matchesPaymentScope(
  ctx: ServiceContext, expected: PaymentAttemptScope, payableId: string, projectId: string | null,
) {
  return Boolean(expected && ctx.actorUserId && ctx.tenantId &&
    expected.actorUserId === ctx.actorUserId && expected.tenantId === ctx.tenantId &&
    expected.activeCompanyId === ctx.companyId && typeof expected.companyId === "string" && expected.companyId &&
    (ctx.companyId === null || expected.companyId === ctx.companyId) &&
    typeof payableId === "string" && payableId && expected.payableId === payableId &&
    (projectId === null || (typeof projectId === "string" && projectId)) && expected.projectId === projectId);
}
