import assert from "node:assert/strict";
import { test } from "node:test";
import { buildProjectWorkspaceNavSections } from "./project-workspace-nav";
import type { TenantModuleGate } from "../tenant-modules/tenant-module-gate";

const allOnGate: TenantModuleGate = {
  isEnabled: () => true,
};

test("project nav labels cost control as EDT y costos under Planificación", () => {
  const sections = buildProjectWorkspaceNavSections("proj-1", allOnGate, ["PROJECT_MANAGER"]);
  const planificacion = sections.find((s) => s.title === "Planificación");
  assert.ok(planificacion);
  const edt = planificacion!.items.find((i) => i.label === "EDT y costos");
  assert.ok(edt);
  assert.equal(edt!.href, "/proyectos/proj-1/control-costos");
});

test("project nav Compras holds the full caminito: hub, SC, OC, Recepciones, Subcontratos", () => {
  const sections = buildProjectWorkspaceNavSections("proj-1", allOnGate, ["PROJECT_MANAGER"]);
  const compras = sections.find((s) => s.title === "Compras");
  assert.ok(compras);
  assert.deepEqual(
    compras!.items.map((i) => i.label),
    [
      "Tablero de compras",
      "Solicitudes de compra",
      "Órdenes de compra",
      "Recepciones",
      "Subcontratos",
    ],
  );
  assert.equal(compras!.items.find((i) => i.label === "Órdenes de compra")!.href, "/proyectos/proj-1/ordenes-compra");
  assert.equal(compras!.items.find((i) => i.label === "Subcontratos")!.href, "/proyectos/proj-1/subcontratos");
  assert.equal(sections.some((s) => s.title === "Compromisos"), false);
});

test("project nav does not place Recepciones, SC, OC or Subcontratos under Finanzas", () => {
  const sections = buildProjectWorkspaceNavSections("proj-1", allOnGate, ["PROJECT_MANAGER"]);
  const finanzas = sections.find((s) => s.title === "Finanzas del proyecto");
  assert.ok(finanzas);
  assert.equal(finanzas!.items.some((i) => i.label === "Recepciones"), false);
  assert.equal(finanzas!.items.some((i) => i.label === "Solicitudes de compra"), false);
  assert.equal(finanzas!.items.some((i) => i.label === "Órdenes de compra"), false);
  assert.equal(finanzas!.items.some((i) => i.label === "Subcontratos"), false);
});

test("project nav hides Compras when PROCUREMENT module is off (Subcontratos may remain alone)", () => {
  const gate: TenantModuleGate = {
    isEnabled: (m) => m !== "PROCUREMENT",
  };
  const sections = buildProjectWorkspaceNavSections("proj-1", gate, ["PROJECT_MANAGER"]);
  const compras = sections.find((s) => s.title === "Compras");
  assert.ok(compras);
  assert.equal(compras!.items.some((i) => i.label === "Órdenes de compra"), false);
  assert.ok(compras!.items.some((i) => i.label === "Subcontratos"));
  assert.equal(sections.some((s) => s.title === "Compromisos"), false);
});

test("project nav includes Materiales, Mano de obra, Equipos and Consumos under Operación", () => {
  const sections = buildProjectWorkspaceNavSections("proj-1", allOnGate, ["PROJECT_MANAGER"]);
  const operacion = sections.find((s) => s.title === "Operación");
  assert.ok(operacion);
  assert.equal(operacion!.items.find((i) => i.label === "Materiales")!.href, "/proyectos/proj-1/materiales");
  assert.equal(operacion!.items.find((i) => i.label === "Mano de obra")!.href, "/proyectos/proj-1/mano-obra");
  assert.equal(operacion!.items.find((i) => i.label === "Equipos")!.href, "/proyectos/proj-1/equipos");
  assert.equal(operacion!.items.find((i) => i.label === "Consumos")!.href, "/proyectos/proj-1/consumos");
  const labels = operacion!.items.map((i) => i.label);
  const matIdx = labels.indexOf("Materiales");
  const labIdx = labels.indexOf("Mano de obra");
  const eqIdx = labels.indexOf("Equipos");
  assert.ok(matIdx >= 0 && labIdx === matIdx + 1 && eqIdx === labIdx + 1);
});

test("project nav hides Consumos when INVENTORY module is off", () => {
  const gate: TenantModuleGate = {
    isEnabled: (m) => m !== "INVENTORY",
  };
  const sections = buildProjectWorkspaceNavSections("proj-1", gate, ["PROJECT_MANAGER"]);
  const operacion = sections.find((s) => s.title === "Operación");
  assert.equal(operacion?.items.some((i) => i.label === "Consumos") ?? false, false);
});

test("project nav places Pendientes next to Resumen", () => {
  const sections = buildProjectWorkspaceNavSections("proj-1", allOnGate, ["PROJECT_MANAGER"]);
  const resumen = sections.find((s) => s.title === "Resumen");
  assert.ok(resumen);
  assert.deepEqual(
    resumen!.items.map((i) => i.label),
    ["Resumen", "Pendientes"],
  );
  assert.equal(resumen!.items[1]!.href, "/proyectos/proj-1/pendientes");
});

test("only active RFIS with read permission exposes the project inquiry inbox", () => {
  const href = "/proyectos/proj-1/consultas-tecnicas";
  const enabled: TenantModuleGate = { isEnabled: (module) => module === "RFIS" };
  const shown = buildProjectWorkspaceNavSections("proj-1", enabled, ["SITE_FOREMAN"]);
  assert.ok(shown.find(s => s.title === "Operación")?.items.some(i => i.href === href));
  assert.equal(buildProjectWorkspaceNavSections("proj-1", { isEnabled: () => false }, ["OWNER"])
    .some(s => s.items.some(i => i.href === href)), false);
  assert.equal(buildProjectWorkspaceNavSections("proj-1", enabled, ["TREASURER"])
    .some(s => s.items.some(i => i.href === href)), false);
});

test("project contract navigation requires the enabled contract module and current read permission", () => {
  const href = "/proyectos/proj-1/contratos";
  const gate: TenantModuleGate = { isEnabled: (module) => module === "CONTRACTS" };
  const area = buildProjectWorkspaceNavSections("proj-1", gate, ["PROJECT_MANAGER"]).find(s => s.title === "Operación");
  assert.ok(area?.items.some(item => item.href === href));
  assert.equal(buildProjectWorkspaceNavSections("proj-1", gate, ["SITE_FOREMAN"]).flatMap(s => s.items).some(i => i.href === href), false);
  assert.equal(buildProjectWorkspaceNavSections("proj-1", { isEnabled: () => false }, ["ADMIN"]).flatMap(s => s.items).some(i => i.href === href), false);
});

test("disabled PROJECTS removes overview and documents without hiding enabled operational modules", () => {
  const gate: TenantModuleGate = { isEnabled: (module) => module !== "PROJECTS" };
  const sections = buildProjectWorkspaceNavSections("proj-1", gate, ["OWNER"]);
  const items = sections.flatMap((section) => section.items);
  assert.equal(items.some((item) => item.label === "Resumen"), false);
  assert.equal(items.some((item) => item.label === "Documentos"), false);
  assert.ok(items.some((item) => item.href === "/proyectos/proj-1/pendientes"));
  assert.ok(items.some((item) => item.href === "/proyectos/proj-1/cuentas-por-pagar"));
  assert.ok(items.some((item) => item.href === "/proyectos/proj-1/libro-obra"));
});

test("change orders are reachable under Operación only with the module and read permission", () => {
  const gate: TenantModuleGate = { isEnabled: key => key === "CHANGE_ORDERS" };
  const href = "/proyectos/proj-1/ordenes-cambio";
  const items = buildProjectWorkspaceNavSections("proj-1", gate, ["PROJECT_MANAGER"]).find(s => s.title === "Operación")?.items;
  assert.ok(items?.some(item => item.href === href && item.label === "Órdenes de cambio"));
  assert.ok(!buildProjectWorkspaceNavSections("proj-1", gate, ["SITE_FOREMAN"]).some(s => s.items.some(i => i.href === href)));
  assert.ok(!buildProjectWorkspaceNavSections("proj-1", { isEnabled: () => false }, ["OWNER"]).some(s => s.items.some(i => i.href === href)));
});
