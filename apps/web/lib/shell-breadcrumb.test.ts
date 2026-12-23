import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resolveAppShellBreadcrumbs, resolvePlatformShellBreadcrumbs } from "./shell-breadcrumb";

const uuid = "11111111-1111-4111-8111-111111111111";

test("supplier accounts preserve the payables parent in either workspace", () => {
  for (const base of ["/finanzas", `/proyectos/${uuid}`]) {
    const parent = base + "/cuentas-por-pagar";
    const crumbs = resolveAppShellBreadcrumbs(parent + "/proveedores", { tenantName: "Empresa" });
    assert.equal(crumbs.at(-1)?.label, "Cuenta corriente");
    assert.equal(crumbs.at(-2)?.href, parent);
  }
  assert.equal(resolveAppShellBreadcrumbs(`/proyectos/${uuid}/reportes/proveedores`, { tenantName: "Empresa" }).at(-1)?.label, "Proveedores");
});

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

test("project form breadcrumbs use the page's action label and keep the named entity as a link", () => {
  const project = `/proyectos/${uuid}`;
  const entity = "22222222-2222-4222-8222-222222222222";
  const context = { tenantName: "Empresa", projectName: "Obra A" };
  const change = resolveAppShellBreadcrumbs(`${project}/ordenes-cambio/nueva`, {
    ...context, tailLabel: "Nueva orden de cambio",
  });
  assert.deepEqual(change.at(-1), { label: "Nueva orden de cambio", href: undefined });
  const consult = `${project}/consultas-tecnicas/${entity}`;
  const edit = resolveAppShellBreadcrumbs(`${consult}/editar`, {
    ...context, tailLabel: "Editar borrador", segmentLabels: { [entity]: "Revisión de planos" },
  });
  assert.deepEqual(edit.slice(-2), [
    { label: "Revisión de planos", href: consult }, { label: "Editar borrador", href: undefined },
  ]);
  const contract = `${project}/contratos/${entity}`;
  const addendum = resolveAppShellBreadcrumbs(`${contract}/adendas/nueva`, {
    ...context, tailLabel: "Preparar adenda", segmentLabels: { [entity]: "CT-001" },
  });
  assert.deepEqual(addendum.slice(-3).map(({ label }) => label), ["CT-001", "Adendas", "Preparar adenda"]);
  const log = `${project}/libro-obra/${entity}`;
  const namedLog = resolveAppShellBreadcrumbs(`${log}/editar`, { ...context, tailLabel: "Parte del martes" });
  assert.deepEqual(namedLog.slice(-2), [{ label: "Parte del martes", href: log }, { label: "Editar", href: undefined }]);
  const settings = resolveAppShellBreadcrumbs(`${project}/editar`, { ...context, tailLabel: "Obra A" });
  assert.equal(settings.at(-1)?.label, "Configuración de obra");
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
