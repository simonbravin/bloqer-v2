import assert from "node:assert/strict";
import { test } from "node:test";
import type { PermissionModule, UserRole } from "@bloqer/domain";
import { HELP_ARTICLES, getHelpArticle } from "./catalog";
import { getHelpNavigation } from "./help-navigation";
import type { HelpHref } from "./types";

const all = HELP_ARTICLES.flatMap(article => article.hrefs);
const path = (link: HelpHref) => link.kind === "project" ? link.suffix : link.path;
const gate = (...disabled: PermissionModule[]) => ({ isEnabled: (module: PermissionModule) => !disabled.includes(module) });
const available = (roles: UserRole[], ...disabled: PermissionModule[]) =>
  new Set(getHelpNavigation(all, roles, gate(...disabled), "ACTIVE").hrefs.map(path));

test("every catalog shortcut resolves with full permissions, preserving filters, anchors and order", () => {
  const { hrefs } = getHelpNavigation(all, ["OWNER"], gate(), "ACTIVE");
  assert.deepEqual(all.filter(link => !hrefs.includes(link)).map(path), []);
  assert.deepEqual(hrefs, all);
});

test("help does not advertise restricted reports to a project viewer, even before choosing a project", () => {
  const article = getHelpArticle("hub-reportes-de-obra")!;
  for (const status of [undefined, "ACTIVE"] as const) {
    const links = getHelpNavigation(article.hrefs, ["PROJECT_VIEWER"], gate(), status);
    assert.deepEqual(links.hrefs.map(path), ["/reportes", "/reportes"]);
    assert.equal(links.canViewProjects, true);
    assert.equal(getHelpNavigation(article.hrefs, ["ADMIN"], gate(), status).hrefs.length, 3);
  }
  assert.equal(article.hrefs.length, 3);
  const viewer = available(["VIEWER"]);
  for (const denied of ["/proyectos/nuevo", "/directorio/nuevo?role=CLIENT", "/libro-obra/nuevo",
    "/facturas/anticipo/nueva", "/facturas-proveedor/nueva", "/configuracion/reportes", "/configuracion/whatsapp",
    "/contabilidad/cierres", "/reportes/rentabilidad", "/tesoreria/transferencias/nueva"]) {
    assert.ok(!viewer.has(denied), denied);
  }
});

test("help distinguishes project controls from company controls and applies module switches", () => {
  const foreman = available(["SITE_FOREMAN"], "PROJECTS");
  assert.ok(foreman.has("/libro-obra/nuevo"));
  assert.ok(!foreman.has("/proyectos"));
  assert.ok(!foreman.has("/compras"));
  assert.ok(foreman.has("/solicitudes-compra"));
  const pm = available(["PROJECT_MANAGER"]);
  assert.ok(pm.has("/proyectos/nuevo"));
  assert.ok(!pm.has("/directorio"));
  assert.ok(pm.has("/facturas"));
  assert.ok(!pm.has("/finanzas/facturas"));
  assert.ok(!pm.has("/facturas/anticipo/nueva"));
  const treasury = available(["TREASURER"]);
  assert.ok(treasury.has("/anticipos-proveedor"));
  assert.ok(!treasury.has("/facturas-proveedor/nueva"));
  assert.ok(treasury.has("/facturas/anticipo/nueva"));
  const restricted = available(["OWNER"], "TREASURY", "PERIOD_CLOSE", "BUDGETS", "PROCUREMENT", "USERS_PERMISSIONS");
  for (const denied of ["/facturas/anticipo/nueva", "/tesoreria/cuentas/nueva", "/contabilidad/cierres",
    "/reportes/portafolio", "/reportes/avances", "/reportes/proveedores", "/configuracion/equipo/invitar"]) {
    assert.ok(!restricted.has(denied), denied);
  }
  assert.ok(restricted.has("/configuracion/politicas#acceso-obras"));
  assert.ok(restricted.has("/contabilidad/libro-diario"));
});

test("a closed project keeps its help reading links without new operations or settings", () => {
  for (const status of ["COMPLETED", "CANCELLED"] as const) {
    const paths = new Set(getHelpNavigation(all, ["OWNER"], gate(), status).hrefs.map(path));
    assert.ok(paths.has("/libro-obra"));
    assert.ok(paths.has("/facturas-proveedor"));
    for (const blocked of ["/editar", "/libro-obra/nuevo", "/facturas/anticipo/nueva", "/facturas-proveedor/nueva"]) {
      assert.ok(!paths.has(blocked), blocked);
    }
  }
});
