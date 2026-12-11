import type { ProjectStatus } from "@bloqer/database";
import { can, type UserRole } from "@bloqer/domain";
import { canViewJobsiteLogArea } from "../jobsite-log/jobsite-log-access";
import { canViewProcurementProjectArea, canViewPurchaseRequests } from "../procurement/procurement-access";
import { getProjectReportAccess, hasAvailableReports } from "../reports/report-hub-access";
import { canViewSubcontractsArea } from "../subcontracts/subcontract-access";
import type { TenantModuleGate } from "../tenant-modules/tenant-module-gate";
import {
  canShowProjectFinanzasNavLink,
  canViewBudgetsArea,
  canViewProjectScheduleArea,
} from "./project-nav-guards";

const FINANCE_FAMILIES = {
  overview: "Panorama",
  clients: "Clientes",
  suppliers: "Proveedores",
} as const;

type FinanceFamily = keyof typeof FINANCE_FAMILIES;

export type ProjectWorkspaceNavLink = {
  label: string;
  href: string;
  matchExact?: boolean;
  activeWhenPathPrefix?: string;
  family?: FinanceFamily;
};

export type ProjectWorkspaceNavSection = { title: string; items: ProjectWorkspaceNavLink[] };
export type ProjectNavigationAreaId =
  | "overview" | "pending" | "budget-costs" | "schedule" | "jobsite-log" | "technical" | "resources"
  | "purchasing" | "subcontracts" | "inventory" | "contracts" | "finance" | "documents" | "reports" | "settings";

export type ProjectNavigationArea = {
  id: ProjectNavigationAreaId;
  label: string;
  href: string;
  links: ProjectWorkspaceNavLink[];
};

export type ProjectNavigationGroup = {
  id: "top" | "planning" | "execution" | "supply" | "contracts-finance" | "documentation" | "footer";
  title?: string;
  areas: ProjectNavigationArea[];
};

export function buildProjectWorkspaceNavigation(
  projectId: string,
  gate: TenantModuleGate,
  roles: UserRole[],
  status?: ProjectStatus,
): ProjectNavigationGroup[] {
  const base = `/proyectos/${projectId}`;
  const projectsEnabled = gate.isEnabled("PROJECTS");
  const canViewProjects = can(roles, "VIEW", "PROJECTS");
  const reports = getProjectReportAccess(roles, gate);
  const budgets = gate.isEnabled("BUDGETS") && canViewBudgetsArea(roles);
  const costs = reports.canCostReports;
  const jobsite = gate.isEnabled("JOBSITE_LOG") && canViewJobsiteLogArea(roles);
  const inventory = gate.isEnabled("INVENTORY") && can(roles, "VIEW", "INVENTORY");
  const orders = gate.isEnabled("PROCUREMENT") && canViewProcurementProjectArea(roles);
  const requests = gate.isEnabled("PROCUREMENT") && canViewPurchaseRequests(roles);
  const receivables = reports.canAr;
  const payables = reports.canAp;

  function link(
    path: string, label: string, visible: boolean, family?: FinanceFamily,
  ): ProjectWorkspaceNavLink | null {
    if (!visible) return null;
    return {
      href: path ? `${base}/${path}` : base,
      label,
      family,
      matchExact: path === "" || path === "compras",
      // The invoice list also opens this secondary AP screen.
      activeWhenPathPrefix: path === "facturas-proveedor" ? `${base}/anticipos-proveedor` : undefined,
    };
  }

  function area(id: ProjectNavigationAreaId, label: string, ...destinations: (ProjectWorkspaceNavLink | null)[]) {
    const links = destinations.filter((item): item is ProjectWorkspaceNavLink => item !== null);
    const first = links[0];
    return first ? { id, label, href: first.href, links } : null;
  }

  function direct(id: ProjectNavigationAreaId, path: string, label: string, visible: boolean) {
    return area(id, label, link(path, label, visible));
  }

  const groups: ProjectNavigationGroup[] = [];
  function group(id: ProjectNavigationGroup["id"], title: string | undefined, ...items: (ProjectNavigationArea | null)[]) {
    const areas = items.filter((item): item is ProjectNavigationArea => item !== null);
    if (areas.length) groups.push({ id, title, areas });
  }

  group("top", undefined,
    direct("overview", "", "Resumen", projectsEnabled && canViewProjects),
    direct("pending", "pendientes", "Pendientes", canViewProjects),
  );
  group("planning", "Planificación",
    area("budget-costs", "Presupuesto y costos",
      link("presupuestos", "Presupuesto", budgets),
      link("control-costos", "EDT y costos", costs),
    ),
    direct("schedule", "cronograma", "Cronograma", projectsEnabled && gate.isEnabled("SCHEDULE") && canViewProjectScheduleArea(roles)),
  );
  group("execution", "Ejecución de obra",
    direct("jobsite-log", "libro-obra", "Libro de obra", jobsite),
    area("technical", "Seguimiento técnico",
      link("observaciones", "Observaciones", jobsite),
      link("consultas-tecnicas", "Consultas técnicas", gate.isEnabled("RFIS") && can(roles, "VIEW", "RFIS")),
      link("ordenes-cambio", "Órdenes de cambio", gate.isEnabled("CHANGE_ORDERS") && can(roles, "VIEW", "CHANGE_ORDERS")),
    ),
    area("resources", "Recursos de obra",
      link("materiales", "Materiales", costs),
      link("mano-obra", "Mano de obra", costs),
      link("equipos", "Equipos", costs),
    ),
  );
  group("supply", "Abastecimiento",
    area("purchasing", "Compras",
      link("compras", "Tablero de compras", projectsEnabled && requests),
      link("solicitudes-compra", "Solicitudes de compra", requests),
      link("ordenes-compra", "Órdenes de compra", orders),
      link("recepciones", "Recepciones", orders),
    ),
    direct("subcontracts", "subcontratos", "Subcontratos",
      gate.isEnabled("SUBCONTRACTS") && canViewSubcontractsArea(roles)),
    area("inventory", "Inventario y consumos",
      link("inventario", "Inventario", inventory),
      link("consumos", "Consumos", inventory),
    ),
  );
  group("contracts-finance", "Contratos y finanzas",
    area("contracts", "Contratos y certificaciones",
      link("contratos", "Contratos", gate.isEnabled("CONTRACTS") && can(roles, "VIEW", "CONTRACTS")),
      link("certificaciones", "Certificaciones de cliente", gate.isEnabled("CERTIFICATIONS") && can(roles, "VIEW", "CERTIFICATIONS")),
    ),
    area("finance", "Finanzas de obra",
      link("finanzas", "Tablero de finanzas", canShowProjectFinanzasNavLink(gate, roles), "overview"),
      link("flujo-caja", "Flujo de caja", reports.canCashFlow, "overview"),
      link("facturas", "Facturas emitidas", receivables, "clients"),
      link("cuentas-por-cobrar", "Cuentas por cobrar", receivables, "clients"),
      link("cobranzas", "Cobranzas", receivables, "clients"),
      link("facturas-proveedor", "Facturas de proveedor", payables, "suppliers"),
      link("cuentas-por-pagar", "Cuentas por pagar", payables, "suppliers"),
      link("pagos", "Pagos", payables, "suppliers"),
    ),
  );
  group("documentation", "Documentación y reportes",
    direct("documents", "documentos", "Documentos", projectsEnabled && canViewProjects),
    direct("reports", "reportes", "Reportes", hasAvailableReports(reports)),
  );
  group("footer", undefined,
    direct("settings", "editar", "Configuración de obra",
      projectsEnabled && can(roles, "EDIT", "PROJECTS") && status !== "COMPLETED" && status !== "CANCELLED"),
  );
  return groups;
}

/** Flat projection used by the Field menu to look up permitted destinations by URL. */
export function buildProjectWorkspaceNavSections(
  projectId: string,
  gate: TenantModuleGate,
  roles: UserRole[],
): ProjectWorkspaceNavSection[] {
  return buildProjectWorkspaceNavigation(projectId, gate, roles).map((group) => ({
    title: group.title ?? "",
    items: group.areas.flatMap((area) => area.links),
  }));
}

export type ProjectNavigationSelection = { area: ProjectNavigationArea; link: ProjectWorkspaceNavLink };

export function findProjectNavigationSelection(
  groups: ProjectNavigationGroup[],
  pathname: string,
): ProjectNavigationSelection | undefined {
  const path = pathname.split(/[?#]/, 1)[0]!.replace(/\/+$/, "");
  let selected: ProjectNavigationSelection | undefined;
  let longestMatch = -1;
  for (const group of groups) {
    for (const area of group.areas) {
      for (const link of area.links) {
        const alias = link.activeWhenPathPrefix;
        const matchesAlias = alias && (path === alias || path.startsWith(alias + "/"));
        const matchesRoute = path === link.href || (!link.matchExact && path.startsWith(link.href + "/"));
        const length = matchesAlias ? alias.length : matchesRoute ? link.href.length : -1;
        if (length > longestMatch) {
          longestMatch = length;
          selected = { area, link };
        }
      }
    }
  }
  return selected;
}

export type ProjectLocalNavRow = {
  label: string;
  links: { href: string; label: string; active: boolean }[];
};

export function getProjectLocalNavRows(selection: ProjectNavigationSelection | undefined): ProjectLocalNavRow[] {
  if (!selection) return [];
  const { area, link } = selection;
  const rows: ProjectLocalNavRow[] = [];
  let siblings = area.links;
  let label = area.label;
  if (link.family) {
    const families = new Map<FinanceFamily, string>();
    for (const destination of siblings) {
      if (destination.family && !families.has(destination.family)) {
        families.set(destination.family, destination.href);
      }
    }
    if (families.size > 1) {
      rows.push({
        label: "Secciones de Finanzas de obra",
        links: Array.from(families, ([id, href]) => ({ href, label: FINANCE_FAMILIES[id], active: link.family === id })),
      });
    }
    siblings = siblings.filter((sibling) => sibling.family === link.family);
    label = FINANCE_FAMILIES[link.family];
  }
  if (siblings.length > 1) {
    rows.push({
      label: `Vistas de ${label}`,
      links: siblings.map((sibling) => ({ href: sibling.href, label: sibling.label, active: sibling.href === link.href })),
    });
  }
  return rows;
}
