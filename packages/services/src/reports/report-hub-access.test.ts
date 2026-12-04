import assert from "node:assert/strict";
import { test } from "node:test";
import type { PermissionModule, UserRole } from "@bloqer/domain";
import { prisma } from "@bloqer/database";
import type { TenantModuleGate } from "../tenant-modules/tenant-module-gate";
import { ServiceError, type ServiceContext } from "../types";
import { getCertificationEvolutionReport } from "./certification-evolution.service";
import { getMultiProjectProcurementReport } from "./procurement-deviation.service";
import { getProjectSupplierReport } from "./project-supplier-report.service";
import { getProjectPortfolioReport } from "./project-portfolio.service";
import { getScheduledReportCatalog } from "../scheduled-reports/scheduled-report.service";
import { getCompanyReportAccess, getProjectReportAccess, hasAvailableReports } from "./report-hub-access";

const allEnabled: TenantModuleGate = { isEnabled: () => true };
const only = (...modules: PermissionModule[]): TenantModuleGate => ({ isEnabled: (module) => modules.includes(module) });
const context = (...roles: UserRole[]): ServiceContext => ({ roles, tenantId: "tenant", companyId: "company", actorUserId: "actor" });
const forbidden = (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN";

test("the procurement and certification cards honor the report services' read permissions", async () => {
  const foreman = context("SITE_FOREMAN");
  assert.equal(getCompanyReportAccess(foreman.roles, allEnabled).canProcurement, false);
  assert.equal(getProjectReportAccess(foreman.roles, allEnabled).canProcurementReports, false);
  await assert.rejects(() => getMultiProjectProcurementReport(foreman), forbidden);
  await assert.rejects(() => getProjectSupplierReport("project", {}, foreman), forbidden);
  const warehouse = context("WAREHOUSE");
  assert.equal(getProjectReportAccess(warehouse.roles, allEnabled).canCertReports, false);
  await assert.rejects(() => getCertificationEvolutionReport("project", {}, warehouse), forbidden);
  assert.equal(getProjectReportAccess(foreman.roles, allEnabled).canCertReports, true);
  assert.equal(getProjectReportAccess(warehouse.roles, only("PROCUREMENT")).canProcurementReports, true);
});

test("access to payment or collection reports is evaluated in the selected scope", () => {
  for (const module of ["AR", "AP"] as const) {
    assert.equal(hasAvailableReports(getCompanyReportAccess(["PROJECT_FINANCE"], only(module))), false);
    assert.equal(hasAvailableReports(getProjectReportAccess(["PROJECT_FINANCE"], only(module))), true);
    assert.equal(hasAvailableReports(getCompanyReportAccess(["FINANCE"], only(module))), true);
  }
  const project = getProjectReportAccess(["WAREHOUSE"], only("PROJECTS"));
  assert.equal(project.canCostReports, false);
  assert.equal(project.canIncomeExpense, true);
  assert.equal(project.canProfitability, false);
  assert.equal(getProjectReportAccess(["TREASURER"], only("PROJECTS")).canCashFlow, true);
});

test("portfolio cards, scheduled exports and the underlying report require budgets as well as projects", async (t) => {
  const roles: UserRole[] = ["PROJECT_VIEWER", "WAREHOUSE"];
  assert.equal(getCompanyReportAccess(roles, only("PROJECTS")).canPortfolio, false);
  assert.equal(hasAvailableReports(getCompanyReportAccess(roles, only("PROJECTS"))), false);
  assert.equal(getCompanyReportAccess(roles, only("PROJECTS", "BUDGETS")).canPortfolio, true);
  assert.equal(getCompanyReportAccess(roles, only("BUDGETS")).canPortfolio, false);
  const originalSettings = prisma.tenantModuleSetting.findMany;
  const originalProjects = prisma.project.findMany;
  t.after(() => {
    prisma.tenantModuleSetting.findMany = originalSettings;
    prisma.project.findMany = originalProjects;
  });
  let disabled: PermissionModule[] = ["BUDGETS"];
  prisma.tenantModuleSetting.findMany = (async () => disabled.map((moduleKey) => ({ moduleKey, isEnabled: false }))) as unknown as typeof originalSettings;
  prisma.project.findMany = (() => assert.fail("portfolio queried works without the cost module")) as typeof originalProjects;
  await assert.rejects(() => getProjectPortfolioReport(context(...roles)), forbidden);
  const project = getProjectReportAccess(["FINANCE", "PROJECT_VIEWER"], only("PROJECTS"));
  assert.equal(project.canIncomeExpense, true);
  assert.equal(project.canProfitability, false);
  const company = context("OWNER");
  for (const modules of [[], ["BUDGETS"], ["PROJECTS"], ["AP"]] as PermissionModule[][]) {
    disabled = modules;
    const available = getCompanyReportAccess(company.roles, { isEnabled: (module) => !modules.includes(module) });
    const keys = new Set((await getScheduledReportCatalog(company, "TENANT")).map(({ reportKey }) => reportKey));
    assert.equal(keys.has("TENANT_PROJECT_PORTFOLIO"), available.canPortfolio);
    assert.equal(keys.has("TENANT_MULTI_PROJECT_RENTABILITY"), available.canProfitability);
    assert.equal(keys.has("TENANT_OVERHEAD_BY_PROJECT"), available.canOverhead);
  }
});
