import assert from "node:assert/strict";
import { test } from "node:test";
import { can } from "@bloqer/domain";
import * as money from "../../../lib/format-money";
import { parsePage } from "../../../lib/parse-page";
import { loadPageModule, nodes } from "../../../lib/testing/page-module";

/** Render the page's JSX while replacing Next's request context and child components. */
function load(path: string, extra: Record<string, unknown> = {}) {
  return loadPageModule(new URL(path, import.meta.url), {
    "react": { useMemo: (f: () => unknown) => f(), Suspense: "suspense" },
    "next/navigation": { useRouter: () => ({}), useSearchParams: () => new URLSearchParams() },
    "@bloqer/domain": { can },
    "@/lib/parse-page": { parsePage },
    "@/lib/format-money": money,
    "@/features/finance/components/monthly-trend-range-toggle": { readTrendMonthsParam: () => 6 },
    ...extra,
  });
}

test("the project keeps its client name when the directory destination is unavailable", () => {
  const { ProjectOverviewView } = load("../overview/project-overview-view.tsx");
  for (const canViewDirectory of [true, false]) {
    const tree = nodes(ProjectOverviewView!({
      projectId: "a", fullProject: { type: "PRIVATE", client: { id: "c", legalName: "Cliente" } },
      dashboard: { project: { canViewDirectory }, activity: {}, kpis: {}, compactKpis: [], budgetInsightKpis: [] },
    }));
    assert.equal(tree.some(({ props }) => props.children === "Cliente"), true);
    assert.equal(tree.some(({ props }) => props.href === "/directorio/c"), canViewDirectory);
  }
});

test("project details link to the effective certification mode only when visible", () => {
  const { ProjectOverviewView } = load("../overview/project-overview-view.tsx");
  for (const [certificationMode, label] of [
    [undefined, undefined],
    [null, "Pendiente de definición"],
    ["OFFICIAL", "Presupuesto oficial"],
    ["BLOQER", "Cotización de Bloqer"],
    ["MIXED", "Revisar antecedentes"],
  ]) {
    const tree = nodes(ProjectOverviewView!({
      projectId: "a", fullProject: { type: "PRIVATE", client: { id: "c", legalName: "Cliente" } },
      dashboard: { project: {}, activity: { certificationMode }, kpis: {}, compactKpis: [], budgetInsightKpis: [] },
    }));
    const link = tree.find(({ props }) => props.href === "/proyectos/a/certificaciones");
    assert.equal(link?.props.children, label);
  }
});

test("an empty cash chart only links to the destination provided by the overview", () => {
  const { ProjectOverviewCharts } = load("../overview/project-overview-charts.tsx");
  for (const cashFlowHref of [undefined, "/proyectos/b/flujo-caja"]) {
    const tree = nodes(ProjectOverviewCharts!({ cashFlowHref, billingVsCollections: null, cashFlowMini: null }));
    const links = tree.filter((node) => node.type === "link").map((node) => node.props.href);
    assert.deepEqual(links, cashFlowHref ? [cashFlowHref] : []);
  }
});

test("the finance dashboard respects the cost destination and distinguishes partial monthly cash", () => {
  const { ProjectFinanceDashboardView } = load("../project-finance-dashboard-view.tsx");
  for (const enabled of [true, false]) {
    const costControlLink = "/proyectos/a/control-costos";
    const budget = enabled ? { canViewCostControl: true, costControlLink } : undefined;
    const dashboard = {
      overview: { project: { id: "a" }, sections: { budget }, warnings: [] }, kpis: [], topSuppliers: [],
      cashFlow: { currencies: [{ currency: "ARS", periods: [{}] }], warnings: { sectionsExcluded: [{ module: "AR" }] } },
      cashProjection: {
        currencies: [{ currency: "ARS", totalExpectedInflows: "0", totalExpectedOutflows: "200", netExpected: "-200" }],
        sectionsExcluded: [{ module: "AR" }],
      },
      monthCashFlow: { currency: "ARS", periodLabel: "Junio", netCashFlow: "-200", outflows: "200", inflows: "0" },
    };
    const tree = nodes(ProjectFinanceDashboardView!({ dashboard }));
    assert.equal(tree.some(({ props }) => props.href === costControlLink), enabled);
    assert.equal(tree.find(({ type }) => type === "KpiStatCard")?.props.helper, "Solo incluye pagos confirmados.");
    assert.equal(tree.find(({ type }) => type === "ProjectCashFlowChart")?.props.inflowsAvailable, false);
    assert.ok(tree.some(({ type, props }) => type === "TableHead" && props.children === "Saldo visible"));
    assert.ok(tree.some(({ type, props }) => type === "TableCell" && props.children === "—"));
  }
});

test("collection history remains available while new collections require an active project, AR edit and Treasury", async () => {
  for (const [role, status, treasury, allowed] of [
    ["PROJECT_MANAGER", "ACTIVE", true, true],
    ["PROJECT_MANAGER", "ACTIVE", false, false],
    ["VIEWER", "ACTIVE", true, false],
    ["OWNER", "ON_HOLD", true, false],
    ["OWNER", "COMPLETED", true, false],
  ] as const) {
    const page = load("../../../app/(app)/proyectos/[id]/cobranzas/page.tsx", {
      "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { roles: [role] } }) },
      "@bloqer/services": {
        getProjectShellInfo: async () => ({ status }),
        getTenantModuleGate: async () => ({ isEnabled: (module: string) => module !== "TREASURY" || treasury }),
        listCollectionsByProject: async () => ({ data: [], total: 0 }),
      },
    });
    const tree = nodes(await page.default!({ params: { id: "a" }, searchParams: {} }));
    const actions = tree.find(({ type }) => type === "ProjectFinanceListHeaderActions")!.props;
    assert.equal((actions.primary as { href: string } | undefined)?.href, allowed ? "/proyectos/a/cobranzas/nueva" : undefined);
    assert.equal(actions.listViewStorageKey, "cobranzas-a");
    assert.ok(tree.some(({ type }) => type === "CollectionListSection"));
  }
});

test("a stale or ambiguous collection link never silently selects a different debt", async () => {
  let active = true;
  let treasury = true;
  const debts = ["a", "b"].map(id => ({
    id, companyId: id, clientName: "Cliente", balanceDue: "40.00", currency: "ARS", salesInvoiceCode: "FAC-" + id,
  }));
  const page = load("../../../app/(app)/proyectos/[id]/cobranzas/nueva/page.tsx", {
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { roles: ["OWNER"] } }) },
    "next/navigation": { redirect: (href: string) => { throw new Error(href); } },
    "@bloqer/services": {
      ServiceError: class extends Error {},
      getProjectShellInfo: async () => ({ status: active ? "ACTIVE" : "ON_HOLD" }),
      getTenantModuleGate: async () => ({ isEnabled: (module: string) => module !== "TREASURY" || treasury }),
      listCollectibleReceivablesByProject: async () => debts,
      listSelectableTreasuryAccounts: async () => ["a", "b", null].map(companyId => ({
        id: companyId ?? "shared", companyId, status: "ACTIVE", currency: "ARS",
      })),
    },
  });
  const render = async (receivableId?: string | string[]) =>
    nodes(await page.default!({ params: { id: "work" }, searchParams: { receivableId } }));
  for (const id of ["settled", "", ["a", "b"]]) {
    const result = await render(id);
    assert.equal(result.some(node => node.type === "CollectionForm"), false);
    assert.ok(result.some(node => node.props.role === "alert"));
  }
  for (const id of ["a", "b"]) {
    const form = (await render(id)).find(node => node.type === "CollectionForm")!;
    assert.equal(form.key, id);
    assert.equal(form.props.receivableId, id);
    assert.deepEqual((form.props.accounts as { id: string }[]).map(account => account.id), [id, "shared"]);
  }
  debts.pop();
  assert.ok((await render("b")).some(node => node.props.href === "/proyectos/work/cobranzas/nueva?receivableId=a"));
  assert.ok((await render()).some(node => node.type === "CollectionForm"));
  active = false;
  await assert.rejects(render("a"), /\/proyectos\/work\/cobranzas/);
  active = true;
  treasury = false;
  await assert.rejects(render("a"), /\/proyectos\/work\/cobranzas/);
});

test("an inactive work keeps receivable history in Field and blocks the direct collection form", async () => {
  let status = "ON_HOLD";
  const dependencies = {
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { roles: ["OWNER"] } }) },
    "next/navigation": { redirect: (href: string) => { throw new Error(href); } },
    "next/headers": { cookies: async () => ({ get: () => undefined }) },
    "@/lib/viewport-hint-cookie": { parseViewportHint: () => "sm", isReceivablesFieldViewport: () => true },
    "@bloqer/services": {
      ServiceError: class extends Error {},
      getProjectShellInfo: async () => ({ status, name: "Obra" }),
      getTenantModuleGate: async () => ({ isEnabled: () => true }),
      getReceivableById: async () => ({ projectId: "work", status: "OPEN", clientName: "Cliente" }),
      listCollectionsByReceivable: async () => [],
      getSalesInvoiceById: async () => ({ code: "FAC-00001" }),
      canMutateArForScope: () => true,
      listSelectableTreasuryAccounts: () => assert.fail("an inactive work cannot start a collection"),
    },
  };
  const base = "../../../app/(app)/proyectos/[id]/cuentas-por-cobrar/[receivableId]";
  const detail = load(base + "/page.tsx", dependencies);
  const collect = load(base + "/cobrar/page.tsx", dependencies);
  const props = { params: { id: "work", receivableId: "a" }, searchParams: {} };
  const field = async () => nodes(await detail.default!(props)).find(node => node.type === "ReceivableFieldDetailView")!.props;
  assert.equal((await field()).collectHref, null);
  await assert.rejects(async () => collect.default!(props), /\/proyectos\/work\/cuentas-por-cobrar\/a/);
  status = "ACTIVE";
  assert.equal((await field()).collectHref, "/proyectos/work/cuentas-por-cobrar/a/cobrar");
});
