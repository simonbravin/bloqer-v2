import assert from "node:assert/strict";
import { test } from "node:test";
import type { PermissionModule, UserRole } from "@bloqer/domain";
import { PERSONAL_SETTINGS_LINKS, buildConfiguracionSubnavLinks } from "./configuracion-subnav";
import {
  buildCompanySidebarSections,
  buildGlobalNavSections,
  isCompanySidebarItemActive,
  type GlobalNavSection,
} from "./global-workspace-nav";
import { buildTreasurySubnavLinks } from "./tesoreria-subnav";

const enabled = () => true;

function sidebar(roles: UserRole[], gate: (module: PermissionModule) => boolean = enabled) {
  return buildCompanySidebarSections(buildGlobalNavSections(roles, gate));
}

test("the company sidebar exposes the planned entry count for each single role", () => {
  const totals: Record<UserRole, number> = {
    OWNER: 10, ADMIN: 10, FINANCE: 9, TREASURER: 8, PROJECT_FINANCE: 4, PROCUREMENT: 6,
    WAREHOUSE: 5, SALES: 5, VIEWER: 8, PROJECT_MANAGER: 5, SITE_FOREMAN: 5, PROJECT_VIEWER: 4,
  };
  for (const [role, expected] of Object.entries(totals)) {
    const items = sidebar([role as UserRole]).flatMap((section) => section.items);
    assert.equal(items.length, expected, role);
    assert.equal(new Set(items.map((item) => item.areaHref)).size, expected, role);
  }
  assert.deepEqual(sidebar(["OWNER"]).map(({ id, title, items }) => [
    id, title, items.map((item) => item.label),
  ]), [
    ["primary", undefined, ["Inicio", "Pendientes"]],
    ["company", "Empresa", ["Proyectos", "Directorio", "Inventario", "Reportes"]],
    ["economy", "Gestión económica", ["Finanzas", "Tesorería", "Contabilidad"]],
    ["settings", undefined, ["Configuración"]],
  ]);
});

test("personal preferences stay reachable without granting an administration or treasury entry", () => {
  const roles: UserRole[] = ["VIEWER", "PROJECT_MANAGER"];
  const entries = sidebar(roles).flatMap(({ items }) => items);
  assert.ok(!entries.some(({ areaHref }) => areaHref === "/tesoreria" || areaHref === "/configuracion"));
  const preferences = buildConfiguracionSubnavLinks(roles).map(({ href }) => href);
  assert.deepEqual(preferences, PERSONAL_SETTINGS_LINKS.map(({ href }) => href));
  assert.ok(entries.some(({ href }) => href === "/contabilidad"));
  const global = buildGlobalNavSections(roles, enabled).flatMap(({ items }) => items);
  assert.ok(global.some(({ href }) => href === "/finanzas/cuentas-por-cobrar"));
  assert.ok(global.some(({ href }) => href === "/finanzas/cuentas-por-pagar"));
});

test("configuration opens the first permitted administrative page and distinguishes personal paths", () => {
  const withoutGeneral = (module: PermissionModule) => module !== "TENANT_SETTINGS" && module !== "USERS_PERMISSIONS";
  const settings = sidebar(["ADMIN"], withoutGeneral).find(({ id }) => id === "settings")?.items[0];
  assert.ok(settings);
  assert.equal(settings.href, "/configuracion/reportes");
  assert.equal(isCompanySidebarItemActive("/configuracion/whatsapp/respuestas", settings), true);
  assert.equal(isCompanySidebarItemActive("/configuracion/perfil", settings), false);
  assert.equal(isCompanySidebarItemActive("/configuracion/notificaciones", settings), false);

  const auditOnly: GlobalNavSection[] = [{
    id: "settings",
    title: "Configuración",
    items: [...PERSONAL_SETTINGS_LINKS, { href: "/configuracion/registro", label: "Registro" }],
  }];
  assert.deepEqual(buildCompanySidebarSections(auditOnly)[0]?.items, [
    { href: "/configuracion/registro", label: "Configuración", areaHref: "/configuracion" },
  ]);
});

test("company destinations keep one active area for list, detail and transfers", () => {
  const entries = sidebar(["OWNER"]).flatMap(({ items }) => items);
  for (const [path, expected] of [
    ["/proyectos", "/proyectos"], ["/proyectos/nuevo", "/proyectos"],
    ["/tesoreria/transferencias/nueva", "/tesoreria"], ["/contabilidad/cierres", "/contabilidad"],
    ["/finanzas/pagos-proveedor/pago", "/finanzas"], ["/reportes/portafolio", "/reportes"],
  ]) {
    assert.deepEqual(entries.filter((entry) => isCompanySidebarItemActive(path, entry)).map(({ href }) => href), [expected], path);
  }
  assert.ok(!entries.some((entry) => isCompanySidebarItemActive("/notificaciones", entry)));
});

test("treasury tabs require each bank module and the corporate parent", () => {
  const urls = (roles: UserRole[], disabled: PermissionModule[]) =>
    buildTreasurySubnavLinks(roles, (module) => !disabled.includes(module)).map(({ href }) => href);
  assert.deepEqual(urls(["VIEWER"], []), []);
  assert.deepEqual(urls(["OWNER"], ["TREASURY"]), []);
  assert.deepEqual(urls(["TREASURER"], ["BANK_ACCOUNTS", "BANK_RECONCILIATION"]), [
    "/tesoreria", "/tesoreria/flujo-caja",
  ]);
  assert.ok(urls(["TREASURER"], ["BANK_ACCOUNTS"]).includes("/tesoreria/conciliacion"));
  assert.ok(urls(["TREASURER"], ["BANK_RECONCILIATION"]).includes("/tesoreria/cuentas"));
});

test("the company reports entry follows the scope of the available reports", () => {
  function hasReports(role: UserRole, ...modules: PermissionModule[]) {
    return sidebar([role], (module) => modules.includes(module)).flatMap(({ items }) => items)
      .some(({ href }) => href === "/reportes");
  }
  assert.equal(hasReports("PROCUREMENT", "PROCUREMENT"), true);
  assert.equal(hasReports("SITE_FOREMAN", "PROCUREMENT"), false);
  assert.equal(hasReports("PROJECT_FINANCE", "AR", "AP"), false);
  assert.equal(hasReports("FINANCE", "AR"), true);
  assert.equal(hasReports("PROJECT_VIEWER", "PROJECTS"), false);
  assert.equal(hasReports("PROJECT_VIEWER", "PROJECTS", "BUDGETS"), true);
  assert.ok(sidebar(["PROJECT_VIEWER"], (module) => module === "PROJECTS")
    .flatMap(({ items }) => items).some(({ href }) => href === "/proyectos"));
});
