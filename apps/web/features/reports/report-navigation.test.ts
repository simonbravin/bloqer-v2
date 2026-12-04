import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { can, type UserRole } from "@bloqer/domain";
import { getProjectReportAccess } from "@bloqer/services/report-hub-access";

type Element = { type: string; props: Record<string, unknown> };
const jsx = (type: string, props: Record<string, unknown>): Element => ({ type, props });
const components = new Proxy({}, { get: (_, name) => String(name) });
const props = { params: Promise.resolve({ id: "obra" }), searchParams: Promise.resolve({}) };

function elements(tree: unknown, type: string): Element[] {
  if (Array.isArray(tree)) return tree.flatMap((child) => elements(child, type));
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [...(node.type === type ? [node] : []), ...Object.values(node.props).flatMap((child) => elements(child, type))];
}

function load<T>(file: string, roles: UserRole[], services: Record<string, unknown>): T {
  const exports = {};
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
  runInNewContext(outputText, { exports, require(name: string) {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
    if (name === "next/link") return { default: "Link" };
    if (name === "next/navigation") return {};
    if (name === "@bloqer/domain") return { can };
    if (name === "@bloqer/services") return services;
    if (name === "@bloqer/services/report-hub-access") return { getProjectReportAccess };
    if (name === "@/lib/auth") return { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { roles } }) };
    if (name === "@/lib/format") return { formatDateRange: () => "" };
    if (name === "@/lib/format-money") return { formatMoneyAmount: () => "", isPositiveMoneyAmount: () => false, isZeroMoneyAmount: () => true };
    if (name.startsWith("@/components/") || name === "@/features/reports") return components;
    throw new Error(`Unknown report dependency: ${name}`);
  } });
  return exports as T;
}

type Page = { default: (input: typeof props) => Promise<Element> };

test("both subcontract creation links require an active work and edit rights", async () => {
  const row = { wbsNodeId: "partida", status: "PENDING_CONTRACT" };
  const report = { type: "REPORT", currency: "ARS", warnings: [], byWbs: [row], pendingContractCount: 1 };
  const { SubcontractWbsVarianceTable } = load<{
    SubcontractWbsVarianceTable: (value: Record<string, unknown>) => Element;
  }>("./subcontract-wbs-variance-table.tsx", [], {});
  for (const [roles, status, expected] of [
    [["VIEWER"], "ACTIVE", false], [["VIEWER", "PROJECT_MANAGER"], "ACTIVE", true], [["PROJECT_MANAGER"], "ON_HOLD", false],
  ] as [UserRole[], string, boolean][]) {
    const page = load<Page>("../../app/(app)/proyectos/[id]/reportes/subcontratos/page.tsx", roles, {
      getProjectShellInfo: async () => ({ status }), listApprovedBudgetsForProject: async () => [],
      getSubcontractVarianceReport: async () => report,
    });
    const tree = await page.default(props);
    const table = elements(tree, "SubcontractWbsVarianceTable")[0];
    assert.ok(table);
    assert.deepEqual(table.props.rows, [row]);
    const hrefs = [tree, SubcontractWbsVarianceTable(table.props)].flatMap((element) =>
      elements(element, "Link").map(({ props: link }) => String(link.href)));
    assert.equal(hrefs.includes("/proyectos/obra/subcontratos/nuevo?filter=pending"), expected);
    assert.equal(hrefs.includes("/proyectos/obra/subcontratos/nuevo?wbsNodeId=partida&from=report-sub"), expected);
    assert.ok(hrefs.includes("/proyectos/obra/subcontratos"));
  }
});

test("income and expense shows profitability only when the destination is available", async () => {
  for (const budgetsEnabled of [false, true]) {
    const page = load<Page>("../../app/(app)/proyectos/[id]/reportes/ingresos-gastos/page.tsx", ["FINANCE"], {
      getProjectShellInfo: async () => ({}),
      parseIncomeExpenseFilters: () => ({}),
      getTenantModuleGate: async () => ({ isEnabled: (module: string) => module !== "BUDGETS" || budgetsEnabled }),
      getProjectIncomeExpenseReport: async () => ({ sourcesAvailable: { certifications: false }, warnings: [], byCurrency: [] }),
    });
    const hrefs = elements(await page.default(props), "Link").map(({ props: link }) => link.href);
    assert.ok(hrefs.includes("/proyectos/obra/reportes"));
    assert.equal(hrefs.includes("/proyectos/obra/reportes/rentabilidad"), budgetsEnabled);
  }
});
