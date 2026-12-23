import { can, type UserRole } from "@bloqer/domain";
import { canRegisterApPayment, canViewApProjectArea, canViewCompanyAp } from "../ap/ap-access";
import type { TenantModuleGate } from "../tenant-modules/tenant-module-gate";

export const AP_NOTICE_TYPES = ["PAYABLE_READY_TO_PAY", "PAYMENT_CONFIRMED"] as const;
export type ApNoticeType = typeof AP_NOTICE_TYPES[number];

/** D-069 / D-167. A payment request and a commercial receipt have different audiences. */
export function canReceivePaymentNotice(type: ApNoticeType, roles: UserRole[], gate: TenantModuleGate): boolean {
  if (!gate.isEnabled("AP")) return false;
  if (type === "PAYABLE_READY_TO_PAY") return gate.isEnabled("TREASURY") && canRegisterApPayment(roles);
  return roles.includes("OWNER") || roles.includes("ADMIN") ||
    (gate.isEnabled("PROCUREMENT") && can(roles, "EDIT", "PROCUREMENT"));
}

export function canOpenPaymentInvoice(roles: UserRole[], projectId: string | null): boolean {
  return projectId ? canViewApProjectArea(roles) : canViewCompanyAp(roles);
}

/** Strip the treasury account in legacy messages on read and email retry. */
export function paymentNoticeBody(body: string): string {
  if (!body.startsWith("Se confirmó el pago de ")) return body;
  const lead = body.match(/^Se confirmó el pago de \d+(?:\.\d+)? [A-Z]{3} de (?:FP|ND)-\d+/);
  return lead ? `${lead[0]}.` : "Pago confirmado.";
}
