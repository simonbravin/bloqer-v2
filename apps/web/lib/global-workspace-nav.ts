import { hasCompanyFinanceRole, type PermissionModule, type UserRole } from "@bloqer/domain";
import { buildConfiguracionSubnavLinks, isPersonalSettingsPath } from "./configuracion-subnav";
import { satisfiesNavRequirement, type NavRequirement } from "./nav-config";
import { isNavLinkActive } from "./nav-link-active";

export type GlobalNavLinkDef = {
  label: string;
  href: string;
  matchExact?: boolean;
  require?: NavRequirement;
};

export type GlobalNavSectionDef = {
  id: "general" | "finance" | "treasury" | "accounting" | "settings";
  title: string;
  items: GlobalNavLinkDef[];
};

export type GlobalNavSection = {
  id: GlobalNavSectionDef["id"];
  title: string;
  items: { label: string; href: string; matchExact?: boolean }[];
};

const FINANCE_AREA: NavRequirement = {
  anyOf: [
    { action: "VIEW", module: "AR" },
    { action: "VIEW", module: "AP" },
    { action: "VIEW", module: "TREASURY" },
    { action: "VIEW", module: "ACCOUNTING" },
  ],
};

const COMPANY_FINANCE_SECTIONS = new Set<GlobalNavSectionDef["id"]>(["finance", "treasury", "accounting"]);

const GLOBAL_NAV_SECTION_DEFS: GlobalNavSectionDef[] = [
  {
    id: "general",
    title: "General",
    items: [
      { label: "Inicio", href: "/dashboard" },
      { label: "Pendientes", href: "/pendientes", matchExact: true },
      { label: "Proyectos", href: "/proyectos", require: { action: "VIEW", module: "PROJECTS" } },
      {
        label: "Reportes",
        href: "/reportes",
        require: {
          anyOf: [
            { action: "VIEW", module: "PROJECTS" },
            { action: "VIEW", module: "AR" },
            { action: "VIEW", module: "AP" },
            { action: "VIEW", module: "TREASURY" },
            { action: "VIEW", module: "INVENTORY" },
          ],
        },
      },
      { label: "Directorio", href: "/directorio", require: { action: "VIEW", module: "DIRECTORY" } },
      { label: "Inventario", href: "/inventario", require: { action: "VIEW", module: "INVENTORY" } },
    ],
  },
  {
    id: "finance",
    title: "Finanzas",
    items: [
      { label: "Resumen", href: "/finanzas", matchExact: true, require: FINANCE_AREA },
      {
        label: "Transacciones",
        href: "/finanzas/transacciones",
        require: {
          anyOf: [
            { action: "VIEW", module: "AP" },
            { action: "VIEW", module: "AR" },
            { action: "VIEW", module: "TREASURY" },
          ],
        },
      },
      {
        label: "Facturas y gastos",
        href: "/finanzas/facturas-proveedor",
        require: { action: "VIEW", module: "AP" },
      },
      { label: "Comprobantes de venta", href: "/finanzas/facturas", require: { action: "VIEW", module: "AR" } },
      { label: "Cuentas por cobrar", href: "/finanzas/cuentas-por-cobrar", require: { action: "VIEW", module: "AR" } },
      { label: "Cuentas por pagar", href: "/finanzas/cuentas-por-pagar", require: { action: "VIEW", module: "AP" } },
      { label: "Imputación de gastos generales", href: "/finanzas/gastos-generales", require: { action: "VIEW", module: "AP" } },
    ],
  },
  {
    id: "treasury",
    title: "Tesorería",
    items: [
      { label: "Resumen", href: "/tesoreria", matchExact: true, require: { action: "VIEW", module: "TREASURY" } },
      { label: "Cuentas", href: "/tesoreria/cuentas", require: { action: "VIEW", module: "BANK_ACCOUNTS" } },
      {
        label: "Flujo de caja",
        href: "/tesoreria/flujo-caja",
        require: { action: "VIEW", module: "TREASURY" },
      },
      {
        label: "Conciliación",
        href: "/tesoreria/conciliacion",
        require: { action: "VIEW", module: "BANK_RECONCILIATION" },
      },
    ],
  },
  {
    id: "accounting",
    title: "Contabilidad",
    items: [
      { label: "Resumen", href: "/contabilidad", matchExact: true, require: { action: "VIEW", module: "ACCOUNTING" } },
      { label: "Plan de cuentas", href: "/contabilidad/cuentas", require: { action: "VIEW", module: "ACCOUNTING" } },
      { label: "Asientos", href: "/contabilidad/asientos", require: { action: "VIEW", module: "ACCOUNTING" } },
      {
        label: "Cierres",
        href: "/contabilidad/cierres",
        require: { action: "VIEW", module: "PERIOD_CLOSE" },
      },
      { label: "Reglas", href: "/contabilidad/reglas", require: { action: "VIEW", module: "ACCOUNTING" } },
    ],
  },
  {
    id: "settings",
    title: "Configuración",
    items: [
      { label: "General", href: "/configuracion", matchExact: true },
      { label: "Mi perfil", href: "/configuracion/perfil" },
      { label: "Notificaciones", href: "/configuracion/notificaciones" },
      { label: "Equipo", href: "/configuracion/equipo" },
      { label: "Permisos", href: "/configuracion/permisos" },
      { label: "Políticas", href: "/configuracion/politicas" },
      { label: "Reportes programados", href: "/configuracion/reportes" },
      { label: "Registro", href: "/configuracion/registro", require: { action: "VIEW", module: "AUDIT" } },
    ],
  },
];

/**
 * Authorized company destinations used by the sidebar, area navigation and Field.
 * Company finance sections require a company-finance role (D-056).
 */
export function buildGlobalNavSections(
  roles: UserRole[],
  isTenantModuleEnabled: (module: PermissionModule) => boolean,
): GlobalNavSection[] {
  const sections: GlobalNavSection[] = [];
  const companyFinance = hasCompanyFinanceRole(roles);
  const settingsLinks = new Set(buildConfiguracionSubnavLinks(roles, isTenantModuleEnabled).map(({ href }) => href));

  for (const def of GLOBAL_NAV_SECTION_DEFS) {
    if (COMPANY_FINANCE_SECTIONS.has(def.id) && !companyFinance) {
      continue;
    }
    // Child modules cannot make a disabled operational parent reachable.
    if (def.id === "treasury" && !isTenantModuleEnabled("TREASURY")) continue;
    if (def.id === "accounting" && !isTenantModuleEnabled("ACCOUNTING")) continue;

    const items: GlobalNavSection["items"] = [];

    for (const item of def.items) {
      if (def.id === "settings" && !settingsLinks.has(item.href)) continue;
      if (item.require && !satisfiesNavRequirement(roles, item.require, isTenantModuleEnabled)) continue;
      items.push({ label: item.label, href: item.href, matchExact: item.matchExact });
    }

    if (items.length > 0) sections.push({ id: def.id, title: def.title, items });
  }

  return sections;
}

export type CompanySidebarItem = { href: string; label: string; areaHref: string };
export type CompanySidebarSection = {
  id: "primary" | "company" | "economy" | "settings";
  title?: string;
  items: CompanySidebarItem[];
};

const COMPANY_AREAS = [
  { id: "finance", href: "/finanzas" },
  { id: "treasury", href: "/tesoreria" },
  { id: "accounting", href: "/contabilidad" },
] as const;

export function buildCompanySidebarSections(authorizedSections: GlobalNavSection[]): CompanySidebarSection[] {
  const byId = new Map(authorizedSections.map((section) => [section.id, section]));
  const general = new Map(byId.get("general")?.items.map((item) => [item.href, item]));
  function generalItems(hrefs: string[]): CompanySidebarItem[] {
    return hrefs.flatMap((href) => {
      const item = general.get(href);
      return item ? [{ href, label: item.label, areaHref: href }] : [];
    });
  }

  const economicItems = COMPANY_AREAS.flatMap(({ id, href: areaHref }) => {
    const area = byId.get(id);
    const first = area?.items[0];
    return area && first ? [{ label: area.title, href: first.href, areaHref }] : [];
  });
  const settings = byId.get("settings")?.items.find(({ href }) => !isPersonalSettingsPath(href));
  const sections: CompanySidebarSection[] = [
    { id: "primary", items: generalItems(["/dashboard", "/pendientes"]) },
    { id: "company", title: "Empresa", items: generalItems(["/proyectos", "/directorio", "/inventario", "/reportes"]) },
    { id: "economy", title: "Gestión económica", items: economicItems },
    { id: "settings", items: settings ? [{ href: settings.href, label: "Configuración", areaHref: "/configuracion" }] : [] },
  ];
  return sections.filter(({ items }) => items.length > 0);
}

export function isCompanySidebarItemActive(pathname: string, item: CompanySidebarItem): boolean {
  if (item.areaHref === "/configuracion" && isPersonalSettingsPath(pathname)) return false;
  return isNavLinkActive(pathname, item.areaHref);
}
