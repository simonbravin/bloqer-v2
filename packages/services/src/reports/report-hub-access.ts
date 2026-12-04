import { can, type UserRole } from "@bloqer/domain";
import { canViewApProjectArea, canViewCompanyAp } from "../ap/ap-access";
import { canViewArProjectArea, canViewCompanyAr } from "../ar/ar-access";
import { canViewProcurementProjectArea } from "../procurement/procurement-access";
import { canViewProjectCashFlowReport, canViewProjectCostControlReport } from "../project/project-nav-guards";
import { canViewSubcontractsArea } from "../subcontracts/subcontract-access";
import type { TenantModuleGate } from "../tenant-modules/tenant-module-gate";

/** Gross margin (R-003) has a separate ceiling from operational cost control. */
export function canViewProjectProfitabilityReport(roles: UserRole[]): boolean {
  return roles.some((role) => role === "OWNER" || role === "ADMIN" || role === "FINANCE" || role === "PROJECT_MANAGER");
}

export function canViewProjectPortfolioReport(roles: UserRole[], gate: TenantModuleGate): boolean {
  return gate.isEnabled("PROJECTS") && gate.isEnabled("BUDGETS") && can(roles, "VIEW", "PROJECTS");
}

export function getCompanyReportAccess(roles: UserRole[], gate: TenantModuleGate) {
  const projects = gate.isEnabled("PROJECTS");
  const canAp = gate.isEnabled("AP") && canViewCompanyAp(roles);
  return {
    canPortfolio: canViewProjectPortfolioReport(roles, gate),
    canAr: gate.isEnabled("AR") && canViewCompanyAr(roles),
    canAp,
    canTreasury: gate.isEnabled("TREASURY") && can(roles, "VIEW", "TREASURY"),
    canInventory: gate.isEnabled("INVENTORY") && can(roles, "VIEW", "INVENTORY"),
    canProcurement: gate.isEnabled("PROCUREMENT") && canViewProcurementProjectArea(roles),
    canOverhead: projects && canAp,
    canProfitability: projects && gate.isEnabled("BUDGETS") && canViewProjectProfitabilityReport(roles),
  };
}

export function getProjectReportAccess(roles: UserRole[], gate: TenantModuleGate) {
  const projects = gate.isEnabled("PROJECTS");
  const costReader = canViewProjectCostControlReport(roles);
  const cashReader = canViewProjectCashFlowReport(roles);
  const canCostReports = projects && gate.isEnabled("BUDGETS") && costReader;
  return {
    canAr: gate.isEnabled("AR") && canViewArProjectArea(roles),
    canAp: gate.isEnabled("AP") && canViewApProjectArea(roles),
    canCostReports,
    canCashFlow: projects && cashReader,
    canIncomeExpense: projects && (costReader || cashReader),
    canCertReports: canCostReports && gate.isEnabled("CERTIFICATIONS") && can(roles, "VIEW", "CERTIFICATIONS"),
    canProcurementReports: gate.isEnabled("PROCUREMENT") && canViewProcurementProjectArea(roles),
    canSubcontractReports: canCostReports && gate.isEnabled("SUBCONTRACTS") && canViewSubcontractsArea(roles),
    canProfitability: canCostReports && canViewProjectProfitabilityReport(roles),
  };
}

export function hasAvailableReports(
  access: ReturnType<typeof getCompanyReportAccess> | ReturnType<typeof getProjectReportAccess>,
): boolean {
  return Object.values(access).some(Boolean);
}
