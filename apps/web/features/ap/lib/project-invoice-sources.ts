import { can, type UserRole } from "@bloqer/domain";
import { canViewProcurementProjectArea, type TenantModuleGate } from "@bloqer/services";

export function canChooseProjectInvoiceSources(roles: UserRole[], gate: TenantModuleGate): boolean {
  return gate.isEnabled("DIRECTORY") && can(roles, "VIEW", "DIRECTORY")
    && gate.isEnabled("PROCUREMENT") && canViewProcurementProjectArea(roles)
    && gate.isEnabled("PROJECTS") && gate.isEnabled("BUDGETS");
}
