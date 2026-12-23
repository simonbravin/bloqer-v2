import { can, hasCompanyFinanceRole } from "@bloqer/domain";
import type { ServiceContext } from "../types";

/**
 * Project AP reads ([D-111] G4).
 * Requires VIEW AP — VIEW PROJECTS alone is insufficient.
 */
export function canViewApProjectArea(roles: ServiceContext["roles"]): boolean {
  return can(roles, "VIEW", "AP");
}

/**
 * Company-level Finanzas AP routes — D-056: company-finance roles only
 * (not PROCUREMENT/PM alone via VIEW AP).
 */
export function canViewCompanyAp(roles: ServiceContext["roles"]): boolean {
  return hasCompanyFinanceRole(roles) && can(roles, "VIEW", "AP");
}

/** Company-level Finanzas AP mutations (corporate SupplierInvoice / Payable / Payment) — D-056. */
export function canEditCompanyAp(roles: ServiceContext["roles"]): boolean {
  // D-056: the same role must grant both the corporate scope and AP editing.
  return roles.some(role => hasCompanyFinanceRole([role]) && can([role], "EDIT", "AP"));
}

/**
 * Mutación AP según scope: corporativo (`projectId` null) exige company-finance;
 * proyecto exige techo `EDIT AP` (D-056) para factura/CxP (no para debitar caja).
 */
export function canMutateApForScope(
  roles: ServiceContext["roles"],
  projectId: string | null,
): boolean {
  return projectId === null ? canEditCompanyAp(roles) : can(roles, "EDIT", "AP");
}

/**
 * Registrar / cancelar pagos que debitan tesorería ([D-069] / Q-056 opción 2).
 * Company-finance + EDIT AP, o EDIT TREASURY. PROCUREMENT/PM no eligen cuenta bancaria.
 */
export function canRegisterApPayment(roles: ServiceContext["roles"]): boolean {
  return can(roles, "EDIT", "TREASURY") || canEditCompanyAp(roles);
}
