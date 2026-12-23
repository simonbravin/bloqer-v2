import { can, type UserRole } from "@bloqer/domain";
import type { ProjectShellInfo } from "@bloqer/services";
import { buildProjectWorkspaceNavigation } from "@bloqer/services/project-workspace-nav";
import { getCompanyReportAccess, getProjectReportAccess } from "@bloqer/services/report-hub-access";
import type { TenantModuleGate } from "@bloqer/services/tenant-module-gate";
import { canEditBankAccountsUi, canEditInternalTransfersUi } from "../../treasury/lib/treasury-edit-gates";
import { buildConfiguracionSubnavLinks, canAccessScheduledReportsNav } from "../../../lib/configuracion-subnav";
import { CONTABILIDAD_SUBNAV_LINKS } from "../../../lib/contabilidad-subnav";
import { listFieldQuickActions } from "../../../lib/field-quick-actions";
import { buildGlobalNavSections } from "../../../lib/global-workspace-nav";
import type { HelpHref } from "./types";

const generalLinks = new Set(["/ayuda", "/ayuda/preguntale-a-bloqer", "/login", "/recuperar-contrasena", "/notificaciones"]);

/** Filter shortcuts only. Help content stays readable and every destination still authorizes the request. */
export function getHelpNavigation(
  links: HelpHref[], roles: UserRole[], gate: TenantModuleGate, status?: ProjectShellInfo["status"],
) {
  const enabled: TenantModuleGate["isEnabled"] = (module) => gate.isEnabled(module);
  const company = new Set(buildGlobalNavSections(roles, enabled).flatMap(section => section.items.map(item => item.href)));
  for (const { href } of buildConfiguracionSubnavLinks(roles, enabled)) company.add(href);
  const canViewProjects = company.has("/proyectos");

  function companyLink(path: string) {
    if (company.has(path) || generalLinks.has(path)) return true;
    switch (path) {
      case "/proyectos/nuevo": return canViewProjects && can(roles, "EDIT", "PROJECTS");
      case "/directorio/nuevo": return company.has("/directorio") && can(roles, "EDIT", "DIRECTORY");
      case "/configuracion/equipo/invitar": return enabled("USERS_PERMISSIONS") && can(roles, "EDIT", "USERS_PERMISSIONS");
      case "/configuracion/whatsapp/respuestas": return company.has("/configuracion/whatsapp");
      case "/finanzas/cuentas-por-pagar/proveedores": return company.has("/finanzas/cuentas-por-pagar");
      case "/finanzas/anticipos-proveedor": return company.has("/finanzas/facturas-proveedor");
      case "/ingreso-documental": return enabled("AP") && can(roles, "VIEW", "AP");
      case "/reportes/portafolio": return getCompanyReportAccess(roles, gate).canPortfolio;
      case "/tesoreria/cuentas/nueva": return company.has("/tesoreria/cuentas") && canEditBankAccountsUi(roles);
      case "/tesoreria/transferencias/nueva": return company.has("/tesoreria") && canEditInternalTransfersUi(roles);
      case "/contabilidad/cierres": return false; // Has an additional permission beyond ACCOUNTING.
      default:
        return (company.has("/inventario") && path.startsWith("/inventario/")) ||
          (company.has("/contabilidad") && CONTABILIDAD_SUBNAV_LINKS.some(link => link.href === path));
    }
  }

  // Resolve the role before offering a project picker. A placeholder is never sent to the client.
  const base = "/proyectos/[id]";
  const destinations = buildProjectWorkspaceNavigation("[id]", gate, roles, status)
    .flatMap(group => group.areas.flatMap(area => area.links.map(link => link.href.slice(base.length))));
  const project = new Set(destinations);
  const reports = getProjectReportAccess(roles, gate);
  const canOperate = status === undefined || status === "ACTIVE";
  function projectLink(path: string) {
    if (project.has(path)) return true;
    switch (path) {
      case "/documentos/indice-entrega":
      case "/documentos/buscar": return project.has("/documentos");
      case "/cuentas-por-pagar/proveedores": return reports.canAp;
      case "/anticipos-proveedor": return reports.canAp;
      case "/libro-obra/nuevo": return canOperate && listFieldQuickActions(roles, enabled).some(action => action.id === "jobsiteLog");
      case "/facturas/anticipo/nueva":
        return canOperate && reports.canAr && can(roles, "EDIT", "AR") && enabled("TREASURY") && can(roles, "EDIT", "TREASURY");
      case "/facturas-proveedor/nueva":
        return canOperate && reports.canAp && can(roles, "EDIT", "AP") && company.has("/directorio") && reports.canProcurementReports;
      case "/reportes/programados": return project.has("/reportes") && canAccessScheduledReportsNav(roles);
      case "/reportes/avances":
      case "/reportes/gastos-generales": return reports.canCostReports;
      case "/reportes/proveedores":
      case "/reportes/compras-proveedores": return reports.canProcurementReports;
      case "/reportes/ingresos-gastos": return reports.canIncomeExpense;
      case "/reportes/rentabilidad": return reports.canProfitability;
      default: return false;
    }
  }
  const hrefs = links.filter(link => link.kind === "company"
    ? companyLink(link.path.split(/[?#]/, 1)[0]!)
    : projectLink(link.suffix.split(/[?#]/, 1)[0]!));
  return { hrefs, canViewProjects };
}
