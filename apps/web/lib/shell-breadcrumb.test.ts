import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resolveAppShellBreadcrumbs, resolvePlatformShellBreadcrumbs } from "./shell-breadcrumb";

const uuid = "11111111-1111-4111-8111-111111111111";

test("corporate note details link back to the sales document list", () => {
  const crumbs = resolveAppShellBreadcrumbs(`/finanzas/facturas/${uuid}`, {
    tenantName: "Empresa",
    tailLabel: "NC-00001",
  });
  assert.ok(crumbs.some(({ label, href }) => label === "Comprobantes de venta" && href === "/finanzas/facturas"));
  const projectCrumbs = resolveAppShellBreadcrumbs(`/proyectos/${uuid}/facturas`, { tenantName: "Empresa" });
  assert.equal(projectCrumbs.at(-1)?.label, "Facturas emitidas");
});

function routeFromFile(file: string): string {
  return "/" + file.replaceAll("\\", "/").split("/").slice(1, -1).filter((part) => !part.startsWith("(")).join("/");
}

test("specialist and personal screens keep their context without linking to unavailable parents", () => {
  const context = { tenantName: "Empresa", projectName: "Obra B", rootAccess: { projects: false, settings: false } };
  const crumbs = resolveAppShellBreadcrumbs(`/proyectos/${uuid}/facturas-proveedor`, context);
  assert.deepEqual(crumbs.map(({ label }) => label), ["Empresa", "Proyectos", "Obra B", "Facturas de proveedor"]);
  assert.deepEqual(crumbs.filter(({ href }) => href).map(({ href }) => href), ["/dashboard"]);
  const personal = resolveAppShellBreadcrumbs("/configuracion/notificaciones", context);
  assert.equal(personal[1]?.href, undefined);
  assert.equal(personal.at(-1)?.label, "Preferencias de notificaciones");
  const subcontract = resolveAppShellBreadcrumbs(`/proyectos/${uuid}/subcontratos/${uuid}/certificaciones/nueva`, context);
  assert.equal(subcontract.at(-2)?.label, "Certificaciones");
});

test("a PDF page links back to its named revision", () => {
  const detail = `/proyectos/${uuid}/documentos/${uuid}`;
  const items = resolveAppShellBreadcrumbs(`${detail}/paginas/2`, { tenantName: "Empresa", tailLabel: "Pliego.pdf" });
  assert.deepEqual(items.slice(-2), [{ label: "Pliego.pdf", href: detail }, { label: "Página 2" }]);
});

function appPages(directory = "app"): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? appPages(path) : entry.name === "page.tsx" ? [path] : [];
  });
}

test("breadcrumb links for current application pages lead to an implemented page", () => {
  const files = appPages();
  const routes = files.map(routeFromFile);
  const patterns = routes.map((route) => new RegExp("^" + route.split("/").map((part) => part.startsWith("[") ? "[^/]+" : part).join("/") + "/?$"));
  const broken: string[] = [];
  for (const file of files.filter((path) => /\((app|platform)\)/.test(path))) {
    const route = routeFromFile(file);
    const pathname = route.replace(/\[[^\]]+\]/g, uuid);
    const items = pathname.startsWith("/platform")
      ? resolvePlatformShellBreadcrumbs(pathname)
      : resolveAppShellBreadcrumbs(pathname, { tenantName: "Organización" });
    for (const item of items) {
      if (item.href && !patterns.some((pattern) => pattern.test(item.href!))) broken.push(`${route} -> ${item.href}`);
    }
  }
  assert.deepEqual(broken, []);
});
