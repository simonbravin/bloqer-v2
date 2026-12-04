import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { USER_ROLE_LABEL_ES, type PermissionModule, type UserRole } from "@bloqer/domain";
import {
  buildProjectWorkspaceNavigation,
  findProjectNavigationSelection,
  getProjectLocalNavRows,
} from "@bloqer/services/project-workspace-nav";
import { buildConfiguracionSubnavLinks, isPersonalSettingsPath, PERSONAL_SETTINGS_LINKS } from "./configuracion-subnav";
import { CONTABILIDAD_SUBNAV_LINKS } from "./contabilidad-subnav";
import { buildCompanySidebarSections, buildGlobalNavSections } from "./global-workspace-nav";
import { buildTreasurySubnavLinks } from "./tesoreria-subnav";

const reference = readFileSync(new URL(
  "../../../docs/bloqer2.0/08-architecture/NAVEGACION_MULTIOBRA_MATRIZ_ACCESOS.md", import.meta.url,
), "utf8").replace(/\r\n/g, "\n");
const projectId = "00000000-0000-4000-8000-000000000001";
const project = `/proyectos/${projectId}`;

function table(heading: string) {
  const section = reference.split(/(?=^#{2,3} )/m).find((part) => part.startsWith(heading + "\n"));
  assert.ok(section, `Missing reference section ${heading}`);
  const [header, , ...rows] = section.split("\n").filter((line) => line.startsWith("|"))
    .map((line) => line.slice(1, -1).split("|").map((cell) => cell.trim()));
  assert.ok(header && rows.length, `Missing reference table in ${heading}`);
  return { header, rows };
}

function literal(value: string): string {
  assert.match(value, /^`[^`]+`$/);
  return value.slice(1, -1);
}

const legend = table("## Lectura y totales por rol").rows.map(([column, , identifier]) => {
  const role = literal(identifier!);
  assert.ok(Object.hasOwn(USER_ROLE_LABEL_ES, role), role);
  return { column: column!, role: role as UserRole };
});
assert.equal(new Set(legend.map(({ role }) => role)).size, 12);

type ReferenceRow = { section: string; label: string; href: string; roles: UserRole[] };

function matrix(heading: string): ReferenceRow[] {
  const { header, rows } = table(heading);
  assert.deepEqual(header.slice(2), legend.map(({ column }) => column));
  const result = rows.map(([entry, route, ...cells]) => {
    const [section, label] = entry!.split(" · ");
    assert.ok(section && label, entry);
    assert.equal(cells.length, legend.length);
    assert.ok(cells.every((value) => value === "Sí" || value === "—"));
    return {
      section, label, href: literal(route!).replace("[id]", projectId),
      roles: legend.filter((_, index) => cells[index] === "Sí").map(({ role }) => role),
    };
  });
  assert.equal(result.length, 30);
  assert.equal(new Set(result.map(({ href }) => href)).size, 30);
  return result;
}

const company = matrix("## Empresa");
const jobsite = matrix("## Proyecto");
type Gate = (module: PermissionModule) => boolean;
const allEnabled: Gate = () => true;

function companyDestinations(roles: UserRole[], enabled: Gate) {
  const authorized = buildGlobalNavSections(roles, enabled);
  const groups = buildCompanySidebarSections(authorized);
  const reachable = new Set<string>(PERSONAL_SETTINGS_LINKS.map(({ href }) => href));
  for (const item of groups.flatMap(({ items }) => items)) {
    reachable.add(item.href);
    const area = item.href.split("/")[1];
    let children: { href: string }[] = [];
    if (area === "finanzas") {
      // FinanceSubnav reads this same authorized section.
      children = authorized.find(({ id }) => id === "finance")!.items;
    } else if (area === "tesoreria") {
      children = buildTreasurySubnavLinks(roles, enabled);
    } else if (area === "contabilidad") {
      const allowed = authorized.find(({ id }) => id === "accounting")!.items;
      children = CONTABILIDAD_SUBNAV_LINKS.filter(({ href }) => href !== "/contabilidad/cierres"
        || allowed.some((leaf) => leaf.href === href));
    } else if (area === "configuracion") {
      const personal = isPersonalSettingsPath(item.href);
      children = buildConfiguracionSubnavLinks(roles, enabled).filter(({ href }) => isPersonalSettingsPath(href) === personal);
    }
    for (const { href } of children) reachable.add(href);
  }
  return reachable;
}

function projectDestinations(roles: UserRole[], enabled: Gate) {
  const groups = buildProjectWorkspaceNavigation(projectId, { isEnabled: enabled }, roles);
  const reachable = new Set(groups.flatMap(({ areas }) => areas.map(({ href }) => href)));
  // Follow local links from the actual sidebar landings, including the three finance families.
  for (const href of reachable) {
    const selected = findProjectNavigationSelection(groups, href);
    assert.equal(selected?.link.href, href, href);
    for (const row of getProjectLocalNavRows(selected)) {
      for (const link of row.links) reachable.add(link.href);
    }
  }
  return reachable;
}

function expectedFor(matrixRows: ReferenceRow[], roles: UserRole[]): Set<string> {
  return new Set(matrixRows.filter((row) => roles.some((role) => row.roles.includes(role))).map((row) => row.href));
}

function verifyCompany(roles: UserRole[], enabled: Gate, expected: Set<string>, context: string) {
  const withExistingLocalTabs = new Set(expected);
  if (expected.has("/contabilidad")) {
    for (const page of ["libro-diario", "sumas-y-saldos", "situacion-patrimonial", "estado-resultados"]) {
      withExistingLocalTabs.add("/contabilidad/" + page);
    }
  }
  if (expected.has("/configuracion/reportes")) withExistingLocalTabs.add("/configuracion/whatsapp");
  assert.deepEqual(companyDestinations(roles, enabled), withExistingLocalTabs, "Empresa · " + context);
}

function verifyProject(roles: UserRole[], enabled: Gate, expected: Set<string>, context: string) {
  const reachable = projectDestinations(roles, enabled);
  const authorized = new Set(expected);
  // The frozen menu advertised Cronograma and Tablero de compras without their required PROJECTS module.
  // Their independently permitted sibling destinations remain in the historical set.
  if (!enabled("PROJECTS")) {
    authorized.delete(project + "/cronograma");
    authorized.delete(project + "/compras");
  }
  // The old menu required cost control for Reportes, even for an enabled CxC/CxP report.
  if (expected.has(project + "/cuentas-por-pagar") || expected.has(project + "/cuentas-por-cobrar")) {
    authorized.add(project + "/reportes");
  }
  // Pagos and Cobranzas predate the redesign as contextual routes, outside the 30 reference rows.
  for (const [history, invoice] of [["pagos", "facturas-proveedor"], ["cobranzas", "facturas"]]) {
    const historyHref = project + "/" + history;
    assert.equal(reachable.has(historyHref), expected.has(project + "/" + invoice), context + " · " + history);
    reachable.delete(historyHref);
  }
  assert.deepEqual(reachable, authorized, "Obra · " + context);
}

test("all 60 documented destinations remain reachable for the 12 roles and their 66 pairs", () => {
  const singles = legend.map(({ role }) => [role]);
  const pairs = legend.flatMap(({ role }, i) => legend.slice(i + 1).map((other) => [role, other.role]));
  assert.equal(pairs.length, 66);
  for (const roles of [...singles, ...pairs]) {
    const context = roles.join(" + ");
    verifyCompany(roles, allEnabled, expectedFor(company, roles), context);
    verifyProject(roles, allEnabled, expectedFor(jobsite, roles), context);
  }
});

const sectionsForDuplicateLabels: Partial<Record<PermissionModule, string>> = {
  TREASURY: "Tesorería", ACCOUNTING: "Contabilidad",
};

function verifyModuleScenarios(
  heading: string,
  rows: ReferenceRow[],
  verify: typeof verifyCompany,
  scenarioCount: number,
) {
  const scenarios = table(heading).rows;
  assert.equal(scenarios.length, scenarioCount);
  for (const [disabled, remaining, hidden] of scenarios) {
    const modules = [...disabled!.matchAll(/`([A-Z_]+)`/g)].map((match) => match[1]! as PermissionModule);
    assert.ok(modules.length);
    const expected = expectedFor(rows, ["OWNER"]);
    for (const label of hidden === "—" ? [] : hidden!.split(", ")) {
      const matches = rows.filter((row) => row.label === label);
      const row = matches.length === 1 ? matches[0]
        : matches.find((candidate) => candidate.section === sectionsForDuplicateLabels[modules[0]!]);
      assert.ok(row, heading + " · " + disabled + " · " + label);
      assert.ok(expected.delete(row.href), row.href);
    }
    assert.equal(expected.size, Number(remaining), heading + " · " + disabled);
    verify(["OWNER"], (module) => !modules.includes(module), expected, disabled!);
  }
}

test("the 25 historical module configurations preserve their routes with documented guard corrections", () => {
  verifyModuleScenarios("### Empresa", company, verifyCompany, 11);
  verifyModuleScenarios("### Proyecto", jobsite, verifyProject, 14);
});
