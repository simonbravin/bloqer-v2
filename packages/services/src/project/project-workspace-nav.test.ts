import assert from "node:assert/strict";
import test from "node:test";
import type { PermissionModule, UserRole } from "@bloqer/domain";
import type { TenantModuleGate } from "../tenant-modules/tenant-module-gate";
import {
  buildProjectWorkspaceNavigation,
  buildProjectWorkspaceNavSections,
  findProjectNavigationSelection,
  getProjectLocalNavRows,
  type ProjectNavigationAreaId,
} from "./project-workspace-nav";

const projectId = "proj-1";
const base = `/proyectos/${projectId}`;
const allOn: TenantModuleGate = { isEnabled: () => true };
const only = (...modules: PermissionModule[]): TenantModuleGate => ({ isEnabled: (module) => modules.includes(module) });
const except = (...modules: PermissionModule[]): TenantModuleGate => ({ isEnabled: (module) => !modules.includes(module) });

function areaFor(id: ProjectNavigationAreaId, gate: TenantModuleGate = allOn, roles: UserRole[] = ["OWNER"]) {
  return buildProjectWorkspaceNavigation(projectId, gate, roles).flatMap(group => group.areas).find(area => area.id === id);
}

function selected(path: string, gate: TenantModuleGate = allOn, roles: UserRole[] = ["OWNER"]) {
  return findProjectNavigationSelection(buildProjectWorkspaceNavigation(projectId, gate, roles), base + path);
}

test("the project sidebar exposes 15 areas, with overview and the project inbox on top and settings in its footer", () => {
  const groups = buildProjectWorkspaceNavigation(projectId, allOn, ["OWNER"]);
  assert.deepEqual(groups.map(({ title, areas }) => [title, areas.map(area => area.label)]), [
    [undefined, ["Resumen", "Pendientes"]],
    ["Planificación", ["Presupuesto y costos", "Cronograma"]],
    ["Ejecución de obra", ["Libro de obra", "Seguimiento técnico", "Recursos de obra"]],
    ["Abastecimiento", ["Compras", "Subcontratos", "Inventario y consumos"]],
    ["Contratos y finanzas", ["Contratos y certificaciones", "Finanzas de obra"]],
    ["Documentación y reportes", ["Documentos", "Reportes"]],
    [undefined, ["Configuración de obra"]],
  ]);
  assert.equal(groups.at(-1)?.id, "footer");
  const links = groups.flatMap(group => group.areas.flatMap(area => area.links));
  assert.equal(links.length, 32);
  assert.equal(new Set(links.map(link => link.href)).size, links.length);
  assert.deepEqual(buildProjectWorkspaceNavSections(projectId, allOn, ["OWNER"]).flatMap(section => section.items), links);
  for (const group of groups) {
    for (const area of group.areas) assert.equal(area.href, area.links[0]?.href);
  }
});

test("technical tracking opens the first permitted inbox and does not render selectors for a single inbox", () => {
  const all = areaFor("technical");
  assert.deepEqual(all?.links.map(link => link.label), ["Observaciones", "Consultas técnicas", "Órdenes de cambio"]);
  const rfis = only("RFIS");
  assert.equal(areaFor("technical", rfis, ["SITE_FOREMAN"])?.href, base + "/consultas-tecnicas");
  assert.deepEqual(getProjectLocalNavRows(selected("/consultas-tecnicas?vista=agenda", rfis, ["SITE_FOREMAN"])), []);
  assert.equal(areaFor("technical", rfis, ["TREASURER"]), undefined);
  assert.equal(areaFor("technical", only("CHANGE_ORDERS"), ["PROJECT_MANAGER"])?.href, base + "/ordenes-cambio");
  assert.equal(areaFor("technical", only("CHANGE_ORDERS"), ["SITE_FOREMAN"]), undefined);
  assert.equal(areaFor("technical", only()), undefined);
});

test("procurement, subcontracts, budgets, scheduling, inventory and contracts keep independent access", () => {
  assert.deepEqual(areaFor("purchasing")?.links.map(link => link.label),
    ["Tablero de compras", "Solicitudes de compra", "Órdenes de compra", "Recepciones"]);
  assert.equal(areaFor("purchasing", except("PROCUREMENT")), undefined);
  assert.deepEqual(areaFor("purchasing", only("PROCUREMENT"), ["SITE_FOREMAN"])?.links.map(link => link.href),
    [base + "/solicitudes-compra"]);
  assert.equal(areaFor("purchasing", only("PROCUREMENT"), ["PROCUREMENT"])?.href, base + "/solicitudes-compra");
  assert.equal(areaFor("subcontracts", except("PROCUREMENT"))?.href, base + "/subcontratos");
  assert.equal(areaFor("budget-costs", except("BUDGETS")), undefined);
  assert.equal(areaFor("schedule", except("BUDGETS"))?.href, base + "/cronograma");
  assert.deepEqual(areaFor("resources")?.links.map(link => link.label), ["Materiales", "Mano de obra", "Equipos"]);
  assert.equal(areaFor("inventory", except("INVENTORY")), undefined);
  assert.equal(areaFor("contracts", only("CONTRACTS"), ["PROJECT_MANAGER"])?.href, base + "/contratos");
  assert.equal(areaFor("contracts", only("CONTRACTS"), ["SITE_FOREMAN"]), undefined);
  assert.equal(areaFor("contracts", only("CERTIFICATIONS"))?.href, base + "/certificaciones");
  assert.equal(areaFor("settings", allOn, ["PROJECT_VIEWER"]), undefined);
});

test("turning off the projects module removes the overview but retains independently authorized work", () => {
  const gate = except("PROJECTS");
  assert.equal(areaFor("overview", gate), undefined);
  assert.equal(areaFor("documents", gate), undefined);
  assert.equal(areaFor("settings", gate), undefined);
  assert.equal(areaFor("pending", gate)?.href, base + "/pendientes");
  assert.equal(areaFor("jobsite-log", gate)?.href, base + "/libro-obra");
  assert.equal(areaFor("finance", gate)?.href, base + "/facturas");
  assert.ok(areaFor("finance", gate)?.links.some(link => link.href === base + "/cuentas-por-pagar"));
});

test("schedule requires its project module and project reports can open independently of budgets", () => {
  assert.equal(areaFor("schedule", only("SCHEDULE", "AP")), undefined);
  assert.ok(areaFor("schedule", only("PROJECTS", "SCHEDULE")));
  assert.ok(areaFor("reports", only("AP"), ["PROJECT_FINANCE"]));
  assert.ok(areaFor("reports", only("AR"), ["SALES"]));
  assert.ok(areaFor("reports", only("PROCUREMENT"), ["PROCUREMENT"]));
  assert.equal(areaFor("reports", only("PROCUREMENT"), ["SITE_FOREMAN"]), undefined);
  assert.equal(areaFor("reports", only("AR"), ["SITE_FOREMAN"]), undefined);
});

test("deep links, direct forms, and agenda/variance parameters select exactly their own project area and leaf", () => {
  const cases = [
    ["", "overview", ""],
    ["/consultas-tecnicas?vista=agenda", "technical", "/consultas-tecnicas"],
    ["/ordenes-cambio/change-id", "technical", "/ordenes-cambio"],
    ["/materiales?tab=varianza", "resources", "/materiales"],
    ["/control-costos?costType=LABOR", "budget-costs", "/control-costos"],
    ["/consumos?create=1", "inventory", "/consumos"],
    ["/ordenes-compra/oc-id/recepciones/nueva", "purchasing", "/ordenes-compra"],
    ["/recepciones/receipt-id", "purchasing", "/recepciones"],
    ["/contratos/contract-id/adendas/new-id", "contracts", "/contratos"],
    ["/subcontratos/sub-id/certificaciones/cert-id", "subcontracts", "/subcontratos"],
    ["/facturas-proveedor/invoice-id/editar", "finance", "/facturas-proveedor"],
    ["/anticipos-proveedor", "finance", "/facturas-proveedor"],
    ["/pagos/payment-id", "finance", "/pagos"],
    ["/cobranzas/collection-id", "finance", "/cobranzas"],
  ] as const;
  for (const [path, area, leaf] of cases) {
    const selection = selected(path);
    assert.equal(selection?.area.id, area, path);
    assert.equal(selection?.link.href, base + leaf, path);
    for (const row of getProjectLocalNavRows(selection)) assert.equal(row.links.filter(link => link.active).length, 1);
  }
  assert.equal(selected("/facturas-parecidas"), undefined);
  assert.equal(findProjectNavigationSelection(buildProjectWorkspaceNavigation("other", allOn, ["OWNER"]), base), undefined);
  assert.deepEqual(getProjectLocalNavRows(selected("/cronograma?field=today&itemId=original")), []);
});

test("finance links to the first authorized screen in each family, including AP/AR histories under their own read guards", () => {
  const rows = getProjectLocalNavRows(selected("/pagos/payment-id"));
  assert.deepEqual(rows[0]?.links, [
    { label: "Panorama", href: base + "/finanzas", active: false },
    { label: "Clientes", href: base + "/facturas", active: false },
    { label: "Proveedores", href: base + "/facturas-proveedor", active: true },
  ]);
  assert.deepEqual(rows[1]?.links.map(link => [link.label, link.active]), [
    ["Facturas de proveedor", false], ["Cuentas por pagar", false], ["Pagos", true],
  ]);
  const justAr = only("AR");
  assert.equal(areaFor("finance", justAr)?.href, base + "/facturas");
  const [clientLinks, ...extra] = getProjectLocalNavRows(selected("/cobranzas/c-1", justAr));
  assert.deepEqual(extra, []);
  assert.deepEqual(clientLinks?.links.map(link => link.label), ["Facturas emitidas", "Cuentas por cobrar", "Cobranzas"]);
  assert.ok(clientLinks?.links.find(link => link.label === "Cobranzas")?.active);
  assert.equal(selected("/pagos", justAr), undefined);
  assert.equal(selected("/cobranzas", only("AP")), undefined);
  assert.equal(selected("/pagos", allOn, ["SITE_FOREMAN"]), undefined);
  assert.equal(selected("/cobranzas", allOn, ["SITE_FOREMAN"]), undefined);
});

test("settings remain available on editable works only, including works on hold", () => {
  for (const status of ["DRAFT", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"] as const) {
    const groups = buildProjectWorkspaceNavigation(projectId, allOn, ["PROJECT_MANAGER"], status);
    assert.equal(Boolean(findProjectNavigationSelection(groups, base + "/editar")),
      status !== "COMPLETED" && status !== "CANCELLED", status);
    assert.ok(findProjectNavigationSelection(groups, base));
  }
});

test("navigating to another leaf starts at its clean authorized URL and leaves filters with the current view", () => {
  const [technical] = getProjectLocalNavRows(selected("/consultas-tecnicas?vista=agenda"));
  assert.deepEqual(technical?.links, [
    { label: "Observaciones", href: base + "/observaciones", active: false },
    { label: "Consultas técnicas", href: base + "/consultas-tecnicas", active: true },
    { label: "Órdenes de cambio", href: base + "/ordenes-cambio", active: false },
  ]);
});
