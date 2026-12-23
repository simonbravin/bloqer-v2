import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { can } from "@bloqer/domain";
import * as reportHubAccess from "@bloqer/services/report-hub-access";
import { compareDecimal } from "@bloqer/utils";
import { createSupplierInvoiceFromPurchaseOrderSchema, procurementDocumentReview } from "@bloqer/validators";
import * as receiptQuantities from "./receipt-quantities";
import * as dashboard from "./procurement-dashboard";
import * as orderProcess from "./purchase-order-process-steps";
import { purchaseRequestWbsLabel } from "./purchase-request-wbs-label";
import * as purchaseEntryAccess from "./purchase-entry-access";

type Element = { type: string; props: Record<string, unknown>; key?: string };
const jsx = (type: string, props: Record<string, unknown>, key?: string): Element => ({ type, props, ...(key === undefined ? {} : { key }) });
// Render nested synchronous dashboard views, keeping the page's async reads as boundaries.
const viewJsx = (type: string | ((props: unknown) => Element), props: Record<string, unknown>, key?: string) =>
  typeof type === "function" ? type(props) : jsx(type, props, key);
function elements(tree: unknown, type: string): Element[] {
  if (Array.isArray(tree)) return tree.flatMap((entry) => elements(entry, type));
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [...(node.type === type ? [node] : []), ...Object.values(node.props).flatMap((entry) => elements(entry, type))];
}
function text(tree: unknown): string {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (Array.isArray(tree)) return tree.map(text).join("");
  return tree && typeof tree === "object" && "props" in tree ? text((tree as Element).props.children) : "";
}
const components = new Proxy({}, { get: (_, key) => String(key) });
class ServiceError extends Error { constructor(public code: string, message: string) { super(message); } }
function load<T>(file: string, services: Record<string, unknown>, dependencies: Record<string, unknown> = {}): T {
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  runInNewContext(code, { exports, URLSearchParams, require(name: string) {
    if (name === "react/jsx-runtime") {
      const create = file.startsWith("../components/procurement-") || file === "../components/po-billing-next-step-panel.tsx" ? viewJsx : jsx;
      return { jsx: create, jsxs: create, Fragment: "fragment" };
    }
    if (name === "lucide-react") return components;
    if (name === "@/lib/utils") return { cn: (...args: unknown[]) => args.filter(Boolean).join(" ") };
    if (name.endsWith("/lib/receipt-quantities")) return receiptQuantities;
    if (name.endsWith("/components/receipt-read-failure")) return load("../components/receipt-read-failure.tsx", services, dependencies);
    if (name.endsWith("/lib/procurement-dashboard")) return dashboard;
    if (name.endsWith("/lib/purchase-entry-access")) return purchaseEntryAccess;
    if (name === "@/features/ap/lib/project-invoice-sources") return load("../../ap/lib/project-invoice-sources.ts", services, dependencies);
    if (name === "./procurement-dashboard-panel") return load("../components/procurement-dashboard-panel.tsx", services, dependencies);
    if (name === "./order-payment-summary") return load("../components/order-payment-summary.tsx", services, dependencies);
    if (name === "react") return dependencies[name] ?? { Suspense: "Suspense" };
    if (name === "next/link") return { default: "Link" };
    if (name === "next/navigation") return { notFound() { throw new Error("NOT_FOUND"); }, redirect() { throw new Error("REDIRECT"); } };
    if (name === "@bloqer/services") return services;
    if (name === "@bloqer/validators") return dependencies[name] ?? { procurementDocumentReview };
    if (name === "@bloqer/config") return { isStorageConfigured: () => false, supplierQuoteLinksEnabled: () => false };
    if (name === "@bloqer/domain") return dependencies[name] ?? { can: (roles: string[], _action: string, module: string) => module === "PROJECTS" || (module === "INVENTORY" && roles.includes("OWNER")), IIBB_PERCEPTION_LABEL_ES: "IIBB" };
    if (name === "@bloqer/utils") return { compareDecimal, productCalendarDateUtc: () => new Date("2026-12-15") };
    if (name === "@/lib/auth") return dependencies[name] ?? { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["FOREMAN"] } }) };
    if (name === "@/lib/format-money") return { formatMoneyAmount: (value: string, currency: string) => `${currency} ${value}`, formatQtyFromString: (value: string) => value, formatQtyWithUnit: (value: string, unit: string) => `${value} ${unit}`, formatUnitPriceFromString: (value: string) => value, formatRatePctFromString: (value: string) => value, isPositiveMoneyAmount: (value: string) => typeof value === "string" && compareDecimal(value, "0") > 0, isZeroRatePct: () => true };
    if (name === "@/lib/format") return { formatDbDate: () => "date", formatDate: () => "date" };
    if (name === "@/lib/date-input") return { toDateInput: () => "date" };
    if (name === "@/lib/searchable-options") return { toContactPickerOption: (value: unknown) => value };
    if (name.endsWith("/purchase-request-wbs-label")) return { purchaseRequestWbsLabel };
    if (name === "@/features/procurement/lib/purchase-order-process-steps") return dependencies[name] ?? { purchaseOrderProcessSteps: () => ["draft", "approve", "confirm", "receive", "invoice", "pay"].map((id) => ({ id })) };
    if (name === "@/features/procurement/lib/procurement-ui") return { procurementActionBtnClass: "action", procurementAmberBannerClass: "warning" };
    if (name === "@bloqer/services/purchase-variance-pure") return { varianceJustificationReasonEs: () => "reason" };
    if (name === "@/features/procurement") return new Proxy({}, { get: (_, key) => key === "canRegisterApInvoice" ? () => false : String(key) });
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    if (name.startsWith("@/components/") || name.startsWith("@/features/") || name.startsWith("@/lib/") || name.includes("/actions")) return components;
    assert.fail(`Unexpected dependency: ${name}`);
  } });
  return exports as T;
}

function dashboardPanel(props: unknown) {
  const { ProcurementDashboard } = load<{ ProcurementDashboard: (props: unknown) => Element }>("../components/procurement-dashboard.tsx", {}, {
    "../lib/procurement-ui": { procurementActionBtnClass: "action" },
  });
  return ProcurementDashboard(props);
}

test("SC-only hub hides order/receipt counts and inaccessible financial shortcuts", async () => {
  const hub = { canViewOrders: false, purchaseRequests: { openDraft: 1, submitted: 1, awaitingQuotes: 1, quoteSelected: 0 }, purchaseOrders: { draft: 0, submitted: 0, approved: 0, confirmedOpen: 0, partiallyReceived: 0 }, receipts: { recentConfirmed: 0 }, links: { solicitudes: "/requests", ordenes: "/orders", recepciones: "/receipts", reporteProveedores: "/suppliers-report", reporteCompras: "/analysis" } };
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/compras/page.tsx", {
    ServiceError, getProjectShellInfo: async () => ({ status: "ACTIVE" }), getProjectProcurementHub: async () => hub, getTenantModuleGate: async () => ({ isEnabled: (module: string) => module !== "SUBCONTRACTS" }), canEditPurchaseRequests: () => true, canEditPurchaseOrders: () => false, canViewProjectCostControlReport: () => false, canViewSubcontractsArea: () => false,
  });
  const page = await Page({ params: Promise.resolve({ id: "project" }) });
  assert.equal(page.props.children, false);
  const tree = dashboardPanel(page.props);
  assert.ok(!text(tree).includes("Órdenes de compra"));
  const hrefs = elements(tree, "Link").map((node) => node.props.href);
  for (const restricted of ["/orders", "/receipts", "/suppliers-report", "/analysis"]) assert.ok(!hrefs.includes(restricted));
  assert.ok(!hrefs.some((href) => String(href).includes("subcontratos")));
  assert.ok(text(tree).includes("Sin cotización"));
  assert.ok(text(tree).includes("Adjudicadas"));
  assert.equal(hrefs.filter((href) => String(href).includes("?vista=")).length, 4);
});

test("procurement analysis shortcut respects the budget module required by its destination", async () => {
  const hub = { canViewOrders: true, purchaseRequests: { openDraft: 0, submitted: 0, awaitingQuotes: 0, quoteSelected: 0 }, purchaseOrders: { draft: 0, submitted: 0, approved: 0, confirmedOpen: 0, partiallyReceived: 0 }, receipts: { recentConfirmed: 0 }, links: { solicitudes: "/requests", ordenes: "/orders", recepciones: "/receipts", reporteProveedores: "/suppliers-report", reporteCompras: "/analysis" } };
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/compras/page.tsx", {
    ServiceError, getProjectShellInfo: async () => ({ status: "ACTIVE" }), getProjectProcurementHub: async () => hub, getTenantModuleGate: async () => ({ isEnabled: (module: string) => module !== "BUDGETS" }), canEditPurchaseRequests: () => true, canEditPurchaseOrders: () => true, canEditPurchaseReceipts: () => true, canViewProjectCostControlReport: () => true, canViewSubcontractsArea: () => false,
  });
  const tree = dashboardPanel((await Page({ params: Promise.resolve({ id: "project" }) })).props);
  const hrefs = elements(tree, "Link").map((node) => node.props.href);
  assert.ok(!hrefs.includes("/analysis")); assert.ok(hrefs.includes("/suppliers-report")); assert.ok(hrefs.includes("/orders"));
});

test("project status gates both dashboard shortcuts without hiding purchasing history", async () => {
  for (const status of ["ACTIVE", "ON_HOLD"]) {
    const hub = { canViewOrders: true };
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/compras/page.tsx", {
      ServiceError, getProjectShellInfo: async () => ({ status }), getProjectProcurementHub: async () => hub,
      getTenantModuleGate: async () => ({ isEnabled: (m: string) => ["PROCUREMENT", "PROJECTS", "BUDGETS"].includes(m) }),
      canEditPurchaseRequests: () => true, canEditPurchaseOrders: () => true, canEditPurchaseReceipts: () => true, canViewProjectCostControlReport: () => false,
    });
    const page = await Page({ params: Promise.resolve({ id: "project" }) });
    assert.equal(page.props.canCreateSc, status === "ACTIVE");
    assert.equal(page.props.canCreateOc, status === "ACTIVE");
    assert.equal(page.props.hub, hub);
    assert.ok(page.props.children);
  }
});

test("dashboard offers actions from the project only when their data sources are available", async () => {
  const hub = { projectId: "p", canViewOrders: true, links: { solicitudes: "/requests", ordenes: "/orders", recepciones: "/receipts" },
    purchaseRequests: {}, purchaseOrders: { confirmedOpen: 1, partiallyReceived: 0 }, receipts: { recentConfirmed: 0 } };
  const screen = async (off?: string) => {
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/compras/page.tsx", {
      ServiceError, getProjectShellInfo: async () => ({ status: "ACTIVE" }), getProjectProcurementHub: async () => hub,
      getTenantModuleGate: async () => ({ isEnabled: (m: string) => m !== off }),
      canEditPurchaseRequests: () => true, canEditPurchaseOrders: () => true, canEditPurchaseReceipts: () => true, canViewProcurementProjectArea: () => true,
      canViewProjectCostControlReport: () => true, canViewSubcontractsArea: () => false,
    }, { "@bloqer/domain": { can: () => true } });
    const tree = dashboardPanel((await Page({ params: Promise.resolve({ id: "p" }) })).props);
    const hrefs = elements(tree, "Link").map(link => link.props.href);
    return { tree, hrefs };
  };
  const active = await screen();
  assert.deepEqual(active.hrefs.filter(href => String(href).endsWith("?create=1")),
    ["/requests?create=1", "/orders?create=1", "/receipts?create=1", "/proyectos/p/facturas-proveedor?create=1"]);
  const limited = await screen("BUDGETS");
  assert.deepEqual(limited.hrefs.filter(href => String(href).endsWith("?create=1")), ["/receipts?create=1"]);
  assert.ok(limited.hrefs.includes("/proyectos/p/facturas-proveedor"));
  assert.match(text(limited.tree), /habiliten Presupuestos/);
  assert.ok(!(await screen("AP")).hrefs.some(href => String(href).includes("facturas-proveedor")));
});

test("consolidated dashboard identifies companies on matching SC and OC numbers and offers no ambiguous creation", () => {
  for (const view of ["enviadas", "por-aprobar"]) {
    const sc = view === "enviadas";
    const rows = ["A", "B"].map((letter) => ({
      id: letter, code: sc ? "SC-001" : "OC-001", companyName: `Empresa ${letter}`, description: "Arena", lineCount: 1,
    }));
    const hub = {
      projectId: "project", consolidated: true, canViewOrders: true,
      purchaseRequests: { openDraft: 0, submitted: 2, awaitingQuotes: 2, quoteSelected: 0 },
      purchaseOrders: { draft: 0, submitted: 2, approved: 0, confirmedOpen: 0, partiallyReceived: 0 },
      receipts: { recentConfirmed: 0 }, links: { hub: "/hub", solicitudes: "/requests", ordenes: "/orders" },
      documents: { page: 1, pageSize: 10, total: 2, rows },
    };
    const tree = dashboardPanel({ hub, view, canCreateSc: true, canCreateOc: true });
    const links = elements(tree, "Link");
    assert.match(text(tree), /Consolidado de empresas/);
    assert.ok(!links.some(link => String(link.props.href).includes("create=1")));
    for (const row of rows) {
      const link = links.find(item => item.props.href === `/${sc ? "requests" : "orders"}/${row.id}`);
      assert.ok(text(link).includes(row.companyName));
      assert.ok(text(link).includes(row.code));
    }
  }
});

test("an OC with several historical drafts resumes the oldest by creation date regardless of the delivery date", async () => {
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx", orderServices({
      canEditPurchaseReceipts: () => true,
      listReceiptsByPurchaseOrder: async () => ["2026-12-15", "2026-12-01"].map((created, index) => ({
        ...receiptRows[index], id: "draft-" + index, createdAt: new Date(created), status: "DRAFT",
      })),
    }));
  const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
  const link = elements(tree, "Link").find(node => text(node) === "Continuar recepción");
  assert.equal(link?.props.href, "/proyectos/project/recepciones/draft-1");
});

test("each dashboard indicator has a distinct URL and requests retain their filter during pagination", () => {
  const hub = {
    projectId: "project", canViewOrders: true,
    purchaseRequests: { openDraft: 1, submitted: 31, awaitingQuotes: 13, quoteSelected: 0 },
    purchaseOrders: { draft: 2, submitted: 1, approved: 1, confirmedOpen: 5, partiallyReceived: 2 },
    receipts: { recentConfirmed: 0 },
    links: { hub: "/hub", solicitudes: "/requests", ordenes: "/orders", recepciones: "/receipts" },
    documents: { page: 1, pageSize: 10, total: 13, rows: [{ id: "sc", code: "SC-032", description: "Cal", lineCount: 1, date: null }] },
  };
  const tree = dashboardPanel({ hub, view: "sin-cotizaciones", canCreateOc: true, canCreateSc: true });
  const links = elements(tree, "Link");
  const tiles = links.filter((link) => !!link.props.title);
  assert.equal(new Set(tiles.map((link) => link.props.href)).size, 8);
  assert.equal(tiles.find((link) => text(link).includes("Enviadas"))?.props.href, "/hub?vista=enviadas");
  assert.equal(tiles.find((link) => text(link).includes("Por recibir"))?.props.href, "/hub?vista=por-recibir");
  assert.equal(text(tiles.find((link) => link.props["aria-current"])), "13Sin cotización");
  assert.ok(links.some((link) => link.props.href === "/requests/sc"));
  assert.ok(links.some((link) => link.props.href === "/hub?vista=sin-cotizaciones&ocPage=2#seguimiento-oc"));
  assert.ok(links.some((link) => link.props.href === "/hub" && text(link).includes("Quitar filtro")));
  for (const href of ["/orders?create=1", "/requests?create=1"]) assert.ok(links.some((link) => link.props.href === href));
  const query = dashboard.dashboardQuery({ vista: "sin-cotizaciones", ocPage: "2" });
  assert.equal(query.selection?.kind, "requests");
  assert.equal(query.selection?.metric, "awaitingQuotes");
  assert.equal(query.selection?.page, 2);
  assert.equal(dashboard.dashboardQuery({ vista: "constructor", ocPage: "0" }).view, undefined);
  assert.equal(dashboard.dashboardQuery({ vista: "por-recibir", ocPage: "1.5" }).page, 1);
});

test("the purchasing report can show order history when budgets and cost links are unavailable", async () => {
  let historyReads = 0;
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/reportes/compras-proveedores/page.tsx",
    {
      ServiceError,
      getProjectShellInfo: async () => ({ id: "project" }),
      getTenantModuleGate: async () => ({ isEnabled: (module: string) => module === "PROCUREMENT" }),
      listApprovedBudgetsForProject: () => assert.fail("unexpected budget lookup"),
      getProcurementDeviationReport: () => assert.fail("unexpected cost lookup"),
      getPurchaseOrderVarianceReport: async () => { historyReads++; return { rows: [] }; },
    },
    {
      "@bloqer/services/report-hub-access": reportHubAccess,
      "@/lib/auth": { getCurrentUser: async () => ({
        session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["PROCUREMENT"] },
      }) },
    },
  );
  const tree = await Page({ params: Promise.resolve({ id: "project" }), searchParams: Promise.resolve({}) });
  assert.equal(historyReads, 1);
  assert.equal(elements(tree, "PurchaseOrderVarianceTable").length, 1);
  assert.ok(!elements(tree, "p").some(({ props }) => props.role === "alert"));
  assert.deepEqual(elements(tree, "Link").map(({ props }) => props.href), [
    "/proyectos/project/reportes", "/proyectos/project/reportes/proveedores", "/proyectos/project/ordenes-compra",
  ]);
});

function followUpPanel(rows: unknown[], page = 1, total = rows.length, awaitingReceipt = false) {
  const { ProcurementFollowUpPanel } = load<{ ProcurementFollowUpPanel: (props: unknown) => Element }>("../components/procurement-follow-up.tsx", {}, {
    "../lib/procurement-ui": { procurementActionBtnClass: "action" },
    "./procurement-amber-callout": { ProcurementAmberCallout: "ProcurementAmberCallout" },
    "./purchase-order-status-badge": { PurchaseOrderStatusBadge: "PurchaseOrderStatusBadge" },
  });
  return ProcurementFollowUpPanel({ projectId: "project", awaitingReceipt, data: { rows, page, pageSize: 10, total } });
}

test("follow-up distinguishes reserved drafts, issued coverage, quantity warnings and unlinked history", () => {
  const tree = followUpPanel([{
    id: "order", code: "OC-001", supplierName: "Supplier", status: "PARTIALLY_RECEIVED", lineUnits: { line: "kg" }, canViewInvoice: true,
    billing: { currency: "USD", hasReceivedQuantity: true, receivedAmount: "10.00", invoicedAmount: "0.00", draftReservedAmount: "10.00", pendingToInvoice: "0.00",
      draftInvoiceCount: 1, openDraftInvoiceId: "draft", allReceivedAmountIssued: false, allReceivedInvoiceLinesIssued: false,
      matchWarningCount: 1, unlinkedInvoiceCount: 1, lineMatches: [{ poLineId: "line", description: "Material", orderQty: "2", receivedQty: "1", invoicedQty: "2", message: "Cantidad superior a la recibida" }],
    },
  }]);
  const content = text(tree);
  assert.ok(content.includes("Queda entrega pendiente"));
  assert.ok(content.includes("aún no tiene cobertura completa"));
  assert.ok(content.includes("1 borrador por completar"));
  assert.ok(content.includes("Importes en USD"));
  assert.ok(content.includes("no bloquean emitir"));
  assert.ok(content.includes("ítems sin vínculo"));
  assert.ok(content.includes("Cantidad superior a la recibida"));
  assert.ok(content.includes("Unidad: kg"));
  assert.ok(content.includes("USD 10.00"));
  assert.equal(elements(tree, "form").length, 0);
  assert.ok(elements(tree, "Link").some((node) => node.props.href === "/proyectos/project/facturas-proveedor/draft"));
});

test("follow-up disambiguates the same order number and supplier across companies", () => {
  const rows = ["Sur SA", "Norte SA"].map((companyName, index) => ({
    id: `order-${index}`, code: "OC-001", supplierName: "Proveedor común", status: "CONFIRMED", companyName,
    billing: null, billingNotice: "Facturación no disponible",
  }));
  const articles = elements(followUpPanel(rows), "article");
  assert.equal(articles.length, rows.length);
  rows.forEach(({ id, companyName }, index) => {
    const article = articles[index]!;
    assert.equal(article.props["aria-label"], `Seguimiento OC-001 · ${companyName}`);
    const order = elements(article, "Link").find(node => node.props.href === `/proyectos/project/ordenes-compra/${id}`);
    assert.ok(order);
    assert.ok(text(order).includes(companyName));
    assert.equal(order.props["aria-label"], `Abrir OC-001 · ${companyName} · Proveedor común`);
  });
});

test("follow-up keeps draft counts and order review without exposing invoice links to a warehouse user", () => {
  for (const draftInvoiceCount of [1, 2]) {
    const row = {
      id: "order", code: "OC-001", supplierName: "Supplier", status: "RECEIVED", lineUnits: {},
      billing: {
        currency: "ARS", draftInvoiceCount, openDraftInvoiceId: "draft", hasReceivedQuantity: true, lineMatches: [],
        draftInvoices: [{ id: "draft", code: "FP-00001", consolidated: true }, { id: "later", code: "FP-00002", consolidated: false }].slice(0, draftInvoiceCount),
        receivedAmount: "10.00", invoicedAmount: "0.00", draftReservedAmount: "10.00", pendingToInvoice: "0.00",
      },
    };
    for (const canViewInvoice of [false, undefined, true]) {
      const tree = followUpPanel([{ ...row, canViewInvoice }]);
      const links = elements(tree, "Link").map(node => node.props.href);
      assert.ok(links.includes("/proyectos/project/ordenes-compra/order"));
      assert.ok(links.includes("/proyectos/project/ordenes-compra/order?siguiente=facturar#facturar"));
      assert.equal(links.some(href => String(href).includes("/facturas-proveedor/")), canViewInvoice === true);
      assert.equal(text(tree).includes("Abrir borrador"), canViewInvoice === true && draftInvoiceCount === 1);
      assert.equal(links.filter(href => String(href).includes("/facturas-proveedor/")).length, canViewInvoice === true ? draftInvoiceCount : 0);
      if (draftInvoiceCount === 2 && canViewInvoice) {
        assert.match(text(tree), /Abrir FP-00001 · Varias órdenes/);
        assert.match(text(tree), /Abrir FP-00002/);
      }
      assert.ok(text(tree).includes(`${draftInvoiceCount} borrador`));
    }
  }
});

test("follow-up distinguishes issued monetary coverage with unlinked items from verified quantities", () => {
  const row = { id: "order", code: "OC-001", supplierName: "Supplier", companyName: "Sur SA", status: "RECEIVED", lineUnits: {}, billing: {
    currency: "ARS", hasReceivedQuantity: true, allReceivedAmountIssued: true, allReceivedInvoiceLinesIssued: true,
    hasUnlinkedIssuedInvoice: true, unlinkedInvoiceCount: 1, draftInvoiceCount: 0,
    receivedAmount: "10.00", invoicedAmount: "10.00", draftReservedAmount: "0.00", pendingToInvoice: "0.00", lineMatches: [],
  } };
  const tree = followUpPanel([row]);
  const label = "Importe cubierto · Revisar cantidades";
  const review = elements(tree, "Link").find(node => text(node).includes(label));
  assert.ok(review);
  assert.ok(String(review.props.className).includes("text-amber"));
  assert.ok(!text(tree).includes("Cubierta"));
  assert.ok(text(tree).includes("ítems sin vínculo"));
  assert.ok(text(tree).includes("No equivale a pago"));
  assert.ok(text(tree).includes("ARS 10.00"));
  assert.equal(elements(tree, "summary")[0]?.props["aria-label"], "Detalle de OC-001 · Sur SA · Ver cantidades e importes");
  row.billing.draftInvoiceCount = 1;
  assert.ok(text(followUpPanel([row])).includes(label));
  row.billing.hasUnlinkedIssuedInvoice = false;
  assert.ok(!text(followUpPanel([row])).includes(label));
});

test("follow-up does not infer payment or quantity coverage from received state and monetary coverage alone", () => {
  const row = { id: "order", code: "OC-001", supplierName: "Supplier", status: "RECEIVED", lineUnits: {}, billing: {
    currency: "ARS", hasReceivedQuantity: true, allReceivedAmountIssued: true, allReceivedInvoiceLinesIssued: false,
    receivedAmount: "10.00", invoicedAmount: "10.00", draftReservedAmount: "0.00", pendingToInvoice: "0.00", lineMatches: [],
  } };
  assert.ok(text(followUpPanel([row])).includes("aún no tiene cobertura completa"));
  row.billing.allReceivedInvoiceLinesIssued = true;
  assert.ok(text(followUpPanel([row])).includes("No equivale a pago"));
});

test("a price difference with all units billed is shown for review without prompting another invoice", () => {
  const billing = { currency: "ARS", hasReceivedQuantity: true, allReceivedAmountIssued: false, allReceivedInvoiceLinesIssued: true,
    draftInvoiceCount: 0, pendingInvoiceLineIds: [], unlinkedInvoiceCount: 0, hasUnlinkedIssuedInvoice: false,
    receivedAmount: "10.00", invoicedAmount: "9.00", draftReservedAmount: "0.00", pendingToInvoice: "1.00", lineMatches: [] };
  const row = { id: "order", code: "OC-001", supplierName: "Supplier", status: "RECEIVED", lineUnits: {}, billing };
  const tree = followUpPanel([row]);
  assert.match(text(tree), /Cantidades cubiertas · Revisar importe/);
  assert.match(text(tree), /Diferencia de importe/);
  assert.doesNotMatch(text(tree), /Por completar|Pendiente sin reservar/);
  const panel = billingPanel(billing, true, undefined, true, false);
  assert.match(text(panel), /Diferencia de importe.*ARS 1\.00/);
  assert.doesNotMatch(text(panel), /Pendiente de facturar|Registrar factura/);
  assert.equal(elements(panel, "form").length, 0);
  const reserved = { ...billing, allReceivedInvoiceLinesIssued: false, draftInvoiceCount: 1,
    invoicedAmount: "0.00", draftReservedAmount: "9.00", openDraftInvoiceId: "existing" };
  assert.match(text(followUpPanel([{ ...row, billing: reserved }])), /Diferencia de importe/);
  assert.match(text(billingPanel(reserved, true, undefined, true, false)), /Completar factura/);
});

test("follow-up preserves unavailable billing and pagination rather than claiming an empty balance", () => {
  const tree = followUpPanel([{ id: "order", code: "OC-001", supplierName: "Supplier", status: "RECEIVED", billing: null, billingNotice: "Facturación no disponible" }], 2, 25);
  assert.ok(text(tree).includes("Facturación no disponible"));
  assert.equal(elements(tree, "Table").length, 0);
  const hrefs = elements(tree, "Link").map((node) => node.props.href);
  assert.ok(!hrefs.some((href) => String(href).includes("facturas-proveedor") || String(href).includes("siguiente=facturar")));
  assert.ok(hrefs.includes("/proyectos/project/compras?ocPage=3#seguimiento-oc"));
  assert.ok(hrefs.includes("/proyectos/project/compras?ocPage=1#seguimiento-oc"));
  assert.ok(text(followUpPanel([], 4, 25)).includes("Volvé a la primera página"));
  assert.ok(text(followUpPanel([])).includes("Todavía no hay órdenes confirmadas"));
  assert.ok(text(followUpPanel([], 1, 0, true)).includes("No hay órdenes por recibir"));
  const filtered = followUpPanel([], 1, 21, true);
  assert.ok(elements(filtered, "Link").some((node) => node.props.href === "/proyectos/project/compras?vista=por-recibir&ocPage=2#seguimiento-oc"));
});

function orderServices(overrides: Record<string, unknown> = {}) {
  return {
    ServiceError,
    canViewApProjectArea: () => true,
    getPurchaseOrderClosureHistory: async () => [],
    getPurchaseOrderById: async () => ({ id: "order", updatedAt: new Date("2026-12-15T12:00:00.123Z"), projectId: "project", companyId: "company", code: "OC-001", currency: "USD", status: "CONFIRMED", lines: [], supplierName: "Supplier", totalAmount: "0", taxAmount: "0", subtotal: "0" }),
    listReceiptsByPurchaseOrder: async () => [], getProjectShellInfo: async () => ({ code: "P", name: "Project", status: "ACTIVE" }), getTenantModuleGate: async () => ({ isEnabled: () => true }), getCompanyProcurementSettingsForProject: async () => ({}),
    getPurchaseOrderBillingSummary: async () => { throw new ServiceError("FORBIDDEN", "AP hidden"); }, listSupplierInvoicesByPurchaseOrder: async () => { throw new ServiceError("FORBIDDEN", "AP hidden"); }, listEntityDocuments: async () => [],
    canEditPurchaseOrders: () => false, canEditPurchaseReceipts: () => false, canApprovePurchaseOrders: () => false, canAuthorizeAndCommitPo: () => false, willApproveAutoConfirmPo: () => false,
    getPurchaseOrderApprovalAvailability: () => ({ canApprove: false, canReturn: false, approvalBlockedReason: null }),
    ...overrides,
  };
}

test("GA-AG-06-073 a draft keeps its current workflow but never sends the user to a blocked order editor", async () => {
  const order = { ...await orderServices().getPurchaseOrderById(), status: "DRAFT" };
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx", orderServices({
      getPurchaseOrderById: async () => order, canEditPurchaseOrders: () => true,
      getTenantModuleGate: async () => ({ isEnabled: (key: string) => key !== "BUDGETS" }),
    }));
  const detail = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
  assert.match(text(detail), /Presupuestos/);
  assert.match(text(detail), /Enviar a aprobación/);
  assert.ok(!elements(detail, "Link").some(link => String(link.props.href).endsWith("/editar")));
});

test("T19 a PM keeps the low-level shortcut when D-107 applies only to other approvers", async () => {
  const order = { ...await orderServices().getPurchaseOrderById(), status: "SUBMITTED" };
  for (const canApprove of [false, true]) {
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>(
      "../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx",
      orderServices({
        getPurchaseOrderById: async () => order,
        canApprovePurchaseOrders: () => canApprove,
        canEditPurchaseOrders: () => true,
        canAuthorizeAndCommitPo: () => true,
        willApproveAutoConfirmPo: () => true,
        getPurchaseOrderApprovalAvailability: () => ({ canApprove, canReturn: canApprove, approvalBlockedReason: null }),
      }), { "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: {
        tenantId: "tenant", companyId: "company", roles: [canApprove ? "OWNER" : "PROJECT_MANAGER"],
      } }) } },
    );
    const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
    const approvals = elements(tree, "PurchaseOrderApprovalActions");
    const shortcuts = elements(tree, "AuthorizeAndCommitPoButton");
    assert.equal(approvals.length, canApprove ? 1 : 0);
    assert.equal(shortcuts.length, canApprove ? 0 : 1);
    const action = [...approvals, ...shortcuts][0]!;
    assert.deepEqual({ ...action.props.review as object }, {
      ...procurementDocumentReview(order), ...(canApprove ? { willAutoConfirm: true } : {}),
    });
    assert.match(String(action.props.orderSummary), /Supplier.*USD/);
  }
});

test("OC closure and reopening require access to AP and the current approval policy while preserving history", async () => {
  for (const balanceClosure of [null, { id: "closure" }]) {
    for (const blocked of ["module", "access", "segregation", null]) {
      const order = { ...await orderServices().getPurchaseOrderById(), balanceClosure };
      const history = [{ id: "previous" }];
      const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>(
        "../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx",
        orderServices({
          getPurchaseOrderById: async () => order, getPurchaseOrderClosureHistory: async () => history,
          getTenantModuleGate: async () => ({ isEnabled: (module: string) => module !== "AP" || blocked !== "module" }),
          canViewApProjectArea: () => blocked !== "access",
          getPurchaseOrderApprovalAvailability: (_: unknown, supplied: { status: string }) => {
            assert.equal(supplied.status, "SUBMITTED");
            return { canApprove: blocked !== "segregation", approvalBlockedReason: "Debe aprobar otra persona" };
          },
        }), { "@/lib/auth": globalUser },
      );
      const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
      const panel = elements(tree, "PurchaseOrderClosurePanel")[0]!;
      assert.equal(panel.props.canManage, blocked === null);
      assert.equal(panel.props.history, history);
      if (blocked) assert.match(text(tree), blocked === "segregation" ? /Debe aprobar otra persona/ : /acceso a Cuentas por pagar/);
    }
  }
});

test("a procurement reader without AP can read invoice references without a link to a forbidden page", async () => {
  for (const canRead of [true, false]) {
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx", orderServices({
      canViewApProjectArea: () => canRead,
      listSupplierInvoicesByPurchaseOrder: async () => [{ id: "invoice", code: "FC-001", supplierName: "Supplier", currency: "USD" }],
    }));
    const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
    assert.equal(elements(tree, "SupplierInvoiceTable")[0]?.props.hrefPrefix, canRead ? "/proyectos/project/facturas-proveedor" : null);
  }
});

test("order detail keeps AP unavailable instead of showing an empty invoice list or a zero billing panel", async () => {
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx", orderServices());
  const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
  assert.equal(elements(tree, "PoBillingNextStepPanel").length, 0);
  assert.equal(elements(tree, "SupplierInvoiceTable").length, 0);
  assert.ok(text(tree).includes("No se puede comprobar el saldo"));
  const steps = elements(tree, "ProcessStepper")[0]!.props.steps as { id: string }[];
  assert.ok(!steps.some((step) => step.id === "invoice" || step.id === "pay"));
  assert.equal(elements(tree, "PurchaseOrderNextStep")[0]!.props.paymentSettled, false);
});

test("a mismatched order route stops before optional billing reads", async () => {
  let reads = 0;
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx", orderServices({ getPurchaseOrderBillingSummary: async () => { reads++; return {}; } }));
  await assert.rejects(() => Page({ params: Promise.resolve({ id: "other-project", poId: "order" }), searchParams: Promise.resolve({}) }), /NOT_FOUND/);
  assert.equal(reads, 0);
});

test("order approval controls use server eligibility and preserve an allowed return", async () => {
  let eligibilityReads = 0;
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx", orderServices({
    getPurchaseOrderById: async () => ({ id: "order", updatedAt: new Date("2026-12-15T12:00:00.123Z"), projectId: "project", code: "OC-001", currency: "USD", status: "SUBMITTED", lines: [], supplierName: "Supplier", totalAmount: "0", taxAmount: "0", subtotal: "0" }),
    canApprovePurchaseOrders: () => true,
    getPurchaseOrderApprovalAvailability: () => { eligibilityReads++; return { canApprove: false, canReturn: true, approvalBlockedReason: "Debe aprobarla otro usuario autorizado" }; },
  }));
  const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
  assert.equal(eligibilityReads, 1);
  const controls = elements(tree, "PurchaseOrderApprovalActions")[0]!;
  assert.equal(controls.props.canApprove, false); assert.equal(controls.props.canReturn, true);
  assert.ok(text(tree).includes("Debe aprobarla otro usuario autorizado"));
});

for (const code of ["VALIDATION", "CONFLICT"]) {
  test(`a ${code} billing summary does not hide accessible original-currency invoices`, async () => {
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx", orderServices({
      getPurchaseOrderBillingSummary: async () => { throw new ServiceError(code, "No se puede calcular el resumen"); },
      listSupplierInvoicesByPurchaseOrder: async () => [{ id: "invoice", code: "FC-001", supplierName: "Supplier", currency: "USD" }],
    }));
    const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
    assert.equal(elements(tree, "PoBillingNextStepPanel").length, 0);
    assert.ok(text(tree).includes("No se puede calcular el resumen"));
    assert.equal((elements(tree, "SupplierInvoiceTable")[0]!.props.invoices as { currency: string }[])[0]!.currency, "USD");
  });
}

test("receipt detail distinguishes unavailable AP and Inventory from absence", async () => {
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/recepciones/[receiptId]/page.tsx", {
    ...orderServices(), getPurchaseReceiptById: async () => ({ id: "receipt", projectId: "project", purchaseOrderId: "order", purchaseOrderCode: "OC-001", status: "CONFIRMED", lines: [] }),
    listStockMovements: async () => { throw new ServiceError("FORBIDDEN", "Inventory hidden"); },
  });
  const tree = await Page({ params: Promise.resolve({ id: "project", receiptId: "receipt" }), searchParams: Promise.resolve({}) });
  assert.equal(elements(tree, "PoBillingNextStepPanel").length, 0);
  assert.ok(text(tree).includes("No se puede comprobar el saldo")); assert.ok(text(tree).includes("no se puede comprobar su ausencia"));
});

test("the order and receipt billing panel uses the real AP edit permission", () => {
  const { canRegisterApInvoice } = load<{ canRegisterApInvoice(roles: string[]): boolean }>("../components/po-billing-next-step-panel.tsx", {}, {
    "@bloqer/domain": { can },
    "./procurement-amber-callout": { ProcurementAmberCallout: "ProcurementAmberCallout" }, "../lib/procurement-ui": { procurementActionBtnClass: "action" },
    "@/app/(app)/proyectos/[id]/facturas-proveedor/actions": {},
  });
  assert.equal(canRegisterApInvoice(["OWNER"]), true);
  assert.equal(canRegisterApInvoice(["SITE_FOREMAN"]), false);
  assert.equal(canRegisterApInvoice(["VIEWER"]), false);
});

function billingPanel(billing: Record<string, unknown>, canEditAp = true, create?: unknown, projectActive = true, hasPendingLines = true) {
  const { PoBillingNextStepPanel } = load<{ PoBillingNextStepPanel: (props: unknown) => Element }>("../components/po-billing-next-step-panel.tsx", {}, {
    "./procurement-amber-callout": { ProcurementAmberCallout: "ProcurementAmberCallout" }, "../lib/procurement-ui": { procurementActionBtnClass: "action" },
    "@/app/(app)/proyectos/[id]/facturas-proveedor/actions": { createSupplierInvoiceFromPurchaseOrderAction: create },
  });
  return PoBillingNextStepPanel({
    projectId: "project", purchaseOrderId: "order", purchaseReceiptId: "receipt", hasPendingLines, canEditAp, projectActive,
    billing: { currency: "ARS", hasReceivedQuantity: true, receivedAmount: "10.00", invoicedAmount: "5.00",
      paidAmount: "0.00", pendingToInvoice: "3.00", draftInvoiceCount: 0, draftReservedAmount: "0.00", lineMatches: [], ...billing },
  });
}

test("the inactive billing panel still reports pending amounts without suggesting a blocked action", () => {
  for (const canEdit of [true, false]) {
    const tree = billingPanel({ draftInvoiceCount: 1, automaticDraft: { id: "draft", hasSavedEdits: true } }, canEdit, undefined, false);
    assert.match(text(tree), /Pendiente de facturar neto \+ IVA: ARS 3\.00/);
    assert.doesNotMatch(text(tree), /Completá|Completar factura|Pedile a Finanzas|Registrá/);
    assert.equal(elements(tree, "form").length, 0);
    assert.equal(elements(tree, "Link").length, 0);
  }
});

test("invoice action for multiple drafts offers each origin instead of silently selecting the oldest", () => {
  const tree = billingPanel({ draftInvoiceCount: 2, openDraftInvoiceId: "shared",
    draftInvoices: [{ id: "shared", code: "FP-00001", consolidated: true }, { id: "local", code: "FP-00002", consolidated: false }],
  }, true, undefined, true, false);
  assert.deepEqual(elements(tree, "Link").map(link => link.props.href),
    ["/proyectos/project/facturas-proveedor/shared", "/proyectos/project/facturas-proveedor/local"]);
  assert.match(text(tree), /Elegí qué borrador/);
  assert.doesNotMatch(text(tree), /Completar factura/);
});

test("billing panel renders all amounts with the original order currency", () => {
  const tree = billingPanel({ currency: "USD", paidAmount: "3.00", draftInvoiceCount: 1, draftReservedAmount: "2.00" }, false);
  const content = text(tree);
  for (const amount of ["10.00", "5.00", "3.00", "2.00"]) assert.ok(content.includes(`USD ${amount}`));
  assert.ok(content.includes("Facturación de la OC · USD"));
  assert.ok(content.includes("Facturado neto + IVA")); assert.ok(content.includes("Pendiente de facturar neto + IVA")); assert.ok(content.includes("Pagado total"));
  assert.ok(content.includes("sin percepciones"));
});

test("a shared payable is linked once per document in a new tab, without showing zero as total paid", () => {
  const shared = { hasConsolidatedInvoice: true, hasIssuedConsolidatedInvoice: true };
  const sharedPayables = [
    { payableId: "shared-a", invoiceCode: "FP-00001" },
    { payableId: "shared-b", invoiceCode: "FP-00002" },
  ];
  const panel = billingPanel({ ...shared, sharedPayables }, false);
  assert.doesNotMatch(text(panel), /Pagado total|ARS 0\.00/);
  assert.match(text(panel), /facturas compartidas/);
  const links = elements(panel, "Link");
  assert.equal(links.length, 2);
  for (const [i, link] of links.entries()) {
    const ref = sharedPayables[i]!;
    assert.equal(link.props.href, `/proyectos/project/cuentas-por-pagar/${ref.payableId}`);
    assert.equal(link.props.target, "_blank");
    assert.match(String(link.props.rel), /noopener/);
    assert.ok(text(link).includes(ref.invoiceCode));
  }
  const mixed = billingPanel({ ...shared, sharedPayables, paidAmount: "2.00" });
  assert.match(text(mixed), /Pagado sólo en esta OC ARS 2\.00/);
  const restricted = billingPanel({ ...shared, sharedPayables: [] }, false);
  assert.match(text(restricted), /facturas compartidas/);
  assert.doesNotMatch(text(restricted), /Pagado total|FP-/);
  assert.equal(elements(restricted, "Link").length, 0);
});

test("the OC and receipt panel submits only the automatic target advertised by its action", async () => {
  const manual = { draftInvoiceCount: 1, openDraftInvoiceId: "manual" };
  const mixed = { ...manual, draftInvoiceCount: 2, automaticDraft: { id: "automatic", hasSavedEdits: false },
    draftInvoices: [{ id: "manual", code: "FP-00001", consolidated: false }, { id: "automatic", code: "FP-00002", consolidated: false }] };
  for (const [billing, label, target] of [
    [{}, "Registrar factura", null],
    [manual, "Registrar saldo pendiente", null],
    [{ ...manual, hasConsolidatedInvoice: true }, "Registrar saldo pendiente", null],
    [mixed, "Actualizar borrador", "automatic"],
  ] as const) {
    let called = false;
    const panel = billingPanel(billing, true, async (project: string, data: Record<string, unknown>) => {
      called = true;
      assert.equal(project, "project");
      assert.equal(data.purchaseOrderId, "order");
      assert.equal(data.purchaseReceiptId, "receipt");
      assert.equal(data.expectedAutoDraftId, target);
      return { id: "invoice" };
    });
    const [form] = elements(panel, "form");
    assert.equal(text(form), label);
    if (target) assert.equal(elements(panel, "Link").find(link => text(link).includes("Automático"))?.props.href, "/proyectos/project/facturas-proveedor/automatic");
    await assert.rejects((form!.props.action as () => Promise<unknown>)(), /REDIRECT/);
    assert.equal(called, true);
  }
  const protectedDraft = billingPanel({ ...mixed, automaticDraft: { id: "automatic", hasSavedEdits: true } });
  assert.match(text(protectedDraft), /cambios guardados/);
  assert.match(text(protectedDraft), /marcado como Automático/);
  assert.doesNotMatch(text(protectedDraft), /Completar factura/);
  const readOnly = billingPanel(mixed, false, undefined, true, false);
  assert.match(text(readOnly), /Pedile a Finanzas que revise los borradores/);
  assert.doesNotMatch(text(readOnly), /Elegí qué borrador|Completá y emití/);
  assert.equal(elements(readOnly, "Link").length, 0);
  assert.equal(elements(protectedDraft, "form").length, 0);
  assert.equal(elements(protectedDraft, "Link").find(link => text(link).includes("Automático"))?.props.href, "/proyectos/project/facturas-proveedor/automatic");
});

test("the billing action validates the expected automatic draft and uses the company from the session", async () => {
  const projectId = randomUUID(), purchaseOrderId = randomUUID(), draftId = randomUUID();
  const targets: Array<string | null> = [];
  const invalidated: string[] = [];
  const { createSupplierInvoiceFromPurchaseOrderAction: submit } = load<{
    createSupplierInvoiceFromPurchaseOrderAction: (id: string, data: Record<string, unknown>) => Promise<{ id?: string; error?: string }>;
  }>("../../../app/(app)/proyectos/[id]/facturas-proveedor/actions.ts", {
    ServiceError,
    createSupplierInvoiceDraftFromPurchaseOrder: async (input: Record<string, unknown>, ctx: { companyId: string },
      options: { expectedAutoDraftId: string | null }) => {
      assert.equal(ctx.companyId, "company");
      assert.equal(input.projectId, projectId);
      assert.equal(input.purchaseOrderId, purchaseOrderId);
      assert.equal(Object.hasOwn(input, "expectedAutoDraftId"), false);
      assert.equal(Object.hasOwn(options, "asSystemFromReceiptPolicy"), false);
      targets.push(options.expectedAutoDraftId);
      return { id: draftId };
    },
  }, {
    "@bloqer/validators": { createSupplierInvoiceFromPurchaseOrderSchema },
    "next/cache": { revalidatePath: (path: string) => invalidated.push(path) },
    "@/lib/revalidate-project-paths": {
      revalidateOperationalFinancePaths() {}, revalidateProjectCostAndFinancePaths() {}, revalidateTreasuryPaths() {},
    },
  });
  assert.ok((await submit(projectId, { purchaseOrderId, expectedAutoDraftId: "invalid" })).error);
  assert.ok((await submit(projectId, { purchaseOrderId })).error);
  assert.equal(targets.length, 0);
  assert.equal(invalidated.length, 0);
  for (const expectedAutoDraftId of [null, draftId]) {
    const result = await submit(projectId, { purchaseOrderId, expectedAutoDraftId, companyId: "other", asSystemFromReceiptPolicy: true });
    assert.equal(result.id, draftId);
  }
  assert.deepEqual(targets, [null, draftId]);
  assert.ok(invalidated.includes(`/proyectos/${projectId}/ordenes-compra/${purchaseOrderId}`));
  assert.ok(invalidated.includes(`/proyectos/${projectId}/facturas-proveedor/${draftId}`));
});

for (const scenario of [
  { name: "unpaid perceptions remain pending after a payment covering net plus VAT", receivedAmount: "121.00", draftReservedAmount: "0.00", draftInvoiceCount: 0, paidAmount: "121.00", settled: false, allReceivedAmountIssued: true, allReceivedInvoiceLinesIssued: true, expectedState: "current", expectedInvoiceState: "done", expectedComplete: false },
  { name: "credit-note settlement completes payment stage without cash", receivedAmount: "121.00", draftReservedAmount: "0.00", draftInvoiceCount: 0, paidAmount: "0.00", settled: true, allReceivedAmountIssued: true, allReceivedInvoiceLinesIssued: true, expectedState: "done", expectedInvoiceState: "done", expectedComplete: true },
  { name: "a paid issued invoice plus a draft reservation still requires invoicing", receivedAmount: "242.00", draftReservedAmount: "121.00", draftInvoiceCount: 1, paidAmount: "124.00", settled: true, allReceivedAmountIssued: false, allReceivedInvoiceLinesIssued: false, expectedState: "upcoming", expectedInvoiceState: "current", expectedComplete: false },
  { name: "a zero monetary gap keeps the next step when a received line is still pending", receivedAmount: "121.00", draftReservedAmount: "0.00", draftInvoiceCount: 0, paidAmount: "121.00", settled: true, allReceivedAmountIssued: true, allReceivedInvoiceLinesIssued: false, pendingInvoiceLineIds: ["pending"], expectedState: "upcoming", expectedInvoiceState: "current", expectedComplete: false },
]) {
  test(`order settlement uses the canonical flag: ${scenario.name}`, async () => {
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx", orderServices({
      getPurchaseOrderById: async () => ({ id: "order", updatedAt: new Date("2026-12-15T12:00:00.123Z"), projectId: "project", companyId: "company", code: "OC-001", currency: "ARS", status: "RECEIVED", lines: [], supplierName: "Supplier", totalAmount: "124.00", taxAmount: "21.00", subtotal: "100.00" }),
      getPurchaseOrderBillingSummary: async () => ({ currency: "ARS", receivedAmount: scenario.receivedAmount, invoicedAmount: "121.00", draftReservedAmount: scenario.draftReservedAmount, paidAmount: scenario.paidAmount, pendingToInvoice: "0.00", hasReceivedQuantity: true, draftInvoiceCount: scenario.draftInvoiceCount, unlinkedInvoiceCount: 0, openDraftInvoiceId: null, lineMatches: [], matchWarningCount: 0, allIssuedInvoicesSettled: scenario.settled, allReceivedAmountIssued: scenario.allReceivedAmountIssued, allReceivedInvoiceLinesIssued: scenario.allReceivedInvoiceLinesIssued, pendingInvoiceLineIds: scenario.pendingInvoiceLineIds ?? [] }),
      listSupplierInvoicesByPurchaseOrder: async () => [],
    }), { "@/features/procurement/lib/purchase-order-process-steps": orderProcess });
    const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
    const steps = elements(tree, "ProcessStepper")[0]!.props.steps as { id: string; state: string }[];
    assert.equal(steps.find((step) => step.id === "pay")?.state, scenario.expectedState);
    assert.equal(steps.find((step) => step.id === "invoice")?.state, scenario.expectedInvoiceState);
    assert.equal(elements(tree, "PoBillingNextStepPanel")[0]!.props.hasPendingLines, Boolean(scenario.pendingInvoiceLineIds?.length));
    const nextProps = elements(tree, "PurchaseOrderNextStep")[0]!.props;
    assert.equal(nextProps.paymentSettled, scenario.expectedComplete);
    const { PurchaseOrderNextStep } = load<{ PurchaseOrderNextStep: (props: unknown) => Element }>("../components/purchase-order-next-step.tsx", {});
    const nextMessage = text(PurchaseOrderNextStep(nextProps));
    assert.equal(nextMessage.includes("Sin saldo pendiente de pago"), scenario.expectedComplete);
    if (scenario.expectedComplete) { assert.ok(nextMessage.includes("notas de crédito")); assert.ok(!nextMessage.includes("Pagada")); }
  });
}

const globalUser = { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId: null, roles: ["OWNER"] } }) };

test("closed balance replaces receiving guidance while keeping the original status and billing panel", async () => {
  for (const balanceClosure of [{ id: "closure" }, null]) {
    const order = { id: "order", updatedAt: new Date("2026-12-15T12:00:00.123Z"), projectId: "project", companyId: "company", code: "OC-001", currency: "ARS", status: "PARTIALLY_RECEIVED", lines: [], supplierName: "Supplier", totalAmount: "1000.00", taxAmount: "0.00", subtotal: "1000.00", balanceClosure };
    const history = [{ id: "closure", reason: "No se espera el remanente" }];
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx", orderServices({
      getPurchaseOrderById: async () => order,
      getPurchaseOrderClosureHistory: async (_id: string, ctx: { companyId: string }) => {
        assert.equal(ctx.companyId, "company");
        return history;
      },
      canEditPurchaseReceipts: () => true,
      getPurchaseOrderBillingSummary: async () => ({ currency: "ARS", receivedAmount: "600.00", invoicedAmount: "800.00", draftReservedAmount: "0.00", paidAmount: "0.00", pendingToInvoice: "0.00", hasReceivedQuantity: true, draftInvoiceCount: 0, unlinkedInvoiceCount: 0, openDraftInvoiceId: null, lineMatches: [], matchWarningCount: 0, allIssuedInvoicesSettled: false, allReceivedAmountIssued: true, allReceivedInvoiceLinesIssued: true, pendingInvoiceLineIds: [] }),
      listSupplierInvoicesByPurchaseOrder: async () => [],
    }), { "@/lib/auth": globalUser });
    const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
    assert.equal(elements(tree, "ProcessStepper").length, balanceClosure ? 0 : 1);
    assert.equal(elements(tree, "PurchaseOrderNextStep").length, balanceClosure ? 0 : 1);
    assert.equal(elements(tree, "Button").some(node => node.props["data-testid"] === "po-register-receipt"), !balanceClosure);
    const panel = elements(tree, "PurchaseOrderClosurePanel")[0]!;
    assert.equal(panel.props.order, order);
    assert.equal(panel.props.history, history);
    assert.equal(order.status, "PARTIALLY_RECEIVED");
    assert.equal(elements(tree, "PoBillingNextStepPanel").length, 1);
  }
});

test("global context resolves policy and linked documents from the readable order company", async () => {
  const reads: [string, unknown][] = [];
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx", orderServices({
    getCompanyProcurementSettingsForProject: async (_project: string, ctx: { companyId: string }) => { reads.push(["settings", ctx.companyId]); return {}; },
    listEntityDocuments: async (_type: string, _id: string, ctx: { companyId: string }) => { reads.push(["documents", ctx.companyId]); return []; },
  }), { "@/lib/auth": globalUser });
  await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
  assert.deepEqual(reads, [["settings", "company"], ["documents", "company"]]);
});

test("an owner viewing inactive orders keeps the PDF, history, progress and only allowed attachments", async () => {
  for (const [status, projectStatus] of [["DRAFT", "ON_HOLD"], ["SUBMITTED", "ON_HOLD"], ["APPROVED", "DRAFT"], ["CONFIRMED", "COMPLETED"]]) {
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx", orderServices({
      getProjectShellInfo: async () => ({ status: projectStatus }),
      getPurchaseOrderById: async () => ({ ...await orderServices().getPurchaseOrderById(), status }),
      getPurchaseOrderBillingSummary: async () => ({ currency: "USD", hasReceivedQuantity: true, invoicedAmount: "0.00", pendingInvoiceLineIds: ["line"] }),
      canEditPurchaseOrders: () => true, canApprovePurchaseOrders: () => true, canEditPurchaseReceipts: () => true,
      canAuthorizeAndCommitPo: () => true, getPurchaseOrderApprovalAvailability: () => ({ canApprove: true, canReturn: true }),
    }), { "@/lib/auth": globalUser });
    const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({ siguiente: "facturar" }) });
    assert.match(text(tree), /La obra no está activa/);
    assert.equal(elements(tree, "PurchaseOrderDocumentActions").length, 1);
    assert.equal(elements(tree, "ProcessStepper").length, 1);
    assert.equal(elements(tree, "PurchaseOrderClosurePanel")[0]!.props.canManage, false);
    assert.equal(elements(tree, "EntityDocumentsPanel")[0]!.props.canEdit, projectStatus === "DRAFT");
    assert.ok(elements(tree, "a").some(({ props }) => props.href === "/proyectos/project/ordenes-compra/order/whatsapp"));
    assert.doesNotMatch(text(tree), /Editar|Avisar aprobación|Registrar recepción/);
    for (const action of ["PurchaseOrderApprovalActions", "AuthorizeAndCommitPoButton", "ConfirmPurchaseOrderButton", "CancelPurchaseOrderButton", "PurchaseOrderNextStep", "ScrollToElement", "form"]) {
      assert.equal(elements(tree, action).length, 0, action);
    }
    if (status === "CONFIRMED") {
      const panel = elements(tree, "PoBillingNextStepPanel")[0]!;
      assert.equal(panel.props.projectActive, false);
      assert.equal(panel.props.hasPendingLines, true);
      assert.equal(panel.props.canEditAp, false);
    }
  }
});

test("a confirmed receipt in a paused project retains its billing summary without offering an upload", async () => {
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/recepciones/[receiptId]/page.tsx", orderServices({
    getProjectShellInfo: async () => ({ status: "ON_HOLD" }),
    getPurchaseReceiptById: async () => ({ ...receiptRows[0], projectId: "project", companyId: "company", lines: [] }),
    getPurchaseOrderBillingSummary: async () => ({ pendingInvoiceLineIds: [] }),
    listStockMovements: async () => [], canEditPurchaseReceipts: () => true,
  }), { "@/lib/auth": globalUser });
  const tree = await Page({ params: Promise.resolve({ id: "project", receiptId: "receipt-a" }), searchParams: Promise.resolve({}) });
  assert.match(text(tree), /La obra no está activa/);
  assert.equal(elements(tree, "PoBillingNextStepPanel")[0]!.props.projectActive, false);
  assert.equal(elements(tree, "EntityDocumentsPanel")[0]!.props.canEdit, false);
});

test("document intake still shows history for inactive projects and keeps company-only uploads independent", async () => {
  for (const status of ["ACTIVE", "ON_HOLD", null]) {
    const ctx = { tenantId: "tenant", companyId: "company", roles: ["OWNER"] };
    const items = [{ id: "item" }];
    const projectId = status ? "project" : undefined;
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/ingreso-documental/page.tsx", {
      ServiceError,
      getProjectShellInfo: async (id: string, scope: unknown) => { assert.equal(id, "project"); assert.equal(scope, ctx); return { status }; },
      listWhatsAppInvoices: async (scope: unknown, filters: { projectId?: string | null; filter?: string }) => {
        assert.equal(scope, ctx); assert.equal(filters.projectId, projectId ?? null); assert.equal(filters.filter, "pending"); return [];
      },
      listDocumentIntakes: async (scope: unknown, filters: { projectId?: string }) => {
        assert.equal(scope, ctx); assert.equal(filters.projectId, projectId); return { data: items };
      },
      canMutateApForScope: () => true,
    }, { "@/lib/tenant-service-context": { buildTenantServiceContext: async () => ctx } });
    const tree = await Page({ searchParams: Promise.resolve({ projectId }) });
    assert.deepEqual(elements(tree, "WhatsAppInvoiceInbox")[0]!.props.groups, []);
    const inbox = elements(tree, "DocumentIntakeInbox")[0]!;
    assert.equal(inbox.props.items, items);
    assert.equal(inbox.props.canCreate, status !== "ON_HOLD");
  }
});

test("global draft editor resolves policy, suppliers, products and budget options from the order company", async () => {
  const reads: [string, unknown][] = [];
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/editar/page.tsx", orderServices({
    getPurchaseOrderById: async () => ({ id: "order", updatedAt: new Date("2026-12-15T12:00:00.123Z"), projectId: "project", companyId: "company", code: "OC-001", status: "DRAFT" }),
    canEditPurchaseOrders: () => true, getTenantModuleGate: async () => ({ isEnabled: () => true }),
    listProcurementSuppliers: async (id: string, ctx: { companyId: string }) => { assert.equal(id, "project"); reads.push(["suppliers", ctx.companyId]); return []; },
    listProcurementWbsOptions: async (_project: string, ctx: { companyId: string }) => { reads.push(["budget", ctx.companyId]); return []; },
    listProducts: async (_filters: unknown, ctx: { companyId: string }) => { reads.push(["products", ctx.companyId]); return { data: [{ id: "own", companyId: "company" }, { id: "shared", companyId: null }, { id: "other", companyId: "another-company" }] }; },
    getCompanyProcurementSettingsForProject: async (_project: string, ctx: { companyId: string }) => { reads.push(["settings", ctx.companyId]); return { allowEmergencyDirectPo: true, varianceSoftAlertPct: "7", varianceExtraApprovalPct: "17" }; },
  }), { "@/lib/auth": globalUser });
  const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }) });
  assert.equal(reads.length, 4); assert.ok(reads.every(([, company]) => company === "company"));
  const form = elements(tree, "PurchaseOrderEditForm")[0]!;
  assert.equal(form.props.allowEmergencyDirectPo, true);
  assert.equal((form.props.varianceSettings as { varianceSoftAlertPct: string }).varianceSoftAlertPct, "7");
  assert.deepEqual(Array.from(form.props.productOptions as { id: string }[], (product) => product.id), ["own", "shared"]);
});

test("draft editor does not silently substitute defaults after a policy failure", async () => {
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/editar/page.tsx", orderServices({
    getPurchaseOrderById: async () => ({ id: "order", updatedAt: new Date("2026-12-15T12:00:00.123Z"), projectId: "project", companyId: "company", code: "OC-001", status: "DRAFT" }),
    canEditPurchaseOrders: () => true, getTenantModuleGate: async () => ({ isEnabled: () => true }),
    listProcurementSuppliers: async () => [], listProcurementWbsOptions: async () => [], listProducts: async () => ({ data: [] }),
    getCompanyProcurementSettingsForProject: async () => { throw new ServiceError("CONFLICT", "Policy unavailable"); },
  }), { "@/lib/auth": globalUser });
  await assert.rejects(() => Page({ params: Promise.resolve({ id: "project", poId: "order" }) }), /Policy unavailable/);
});

const receiptRows = [
  { id: "receipt-a", number: 7, code: "RC-007", purchaseOrderId: "order", purchaseOrderCode: "OC-001", supplierName: "Supplier", receiptDate: new Date("2026-11-04"), status: "CONFIRMED", receivedByName: null, lines: [] },
  { id: "receipt-b", number: 8, code: "RC-008", purchaseOrderId: "order", purchaseOrderCode: "OC-001", supplierName: "Supplier", receiptDate: new Date("2026-11-04"), status: "CANCELLED", receivedByName: null, lines: [] },
  { id: "f9489150-2df3-4c5a-b7d4-3fec4317be76", number: null, code: "Recepción histórica f9489150-2df3-4c5a-b7d4-3fec4317be76", purchaseOrderId: "order", purchaseOrderCode: "OC-001", supplierName: "Supplier", receiptDate: new Date("2026-11-04"), status: "CONFIRMED", receivedByName: null, lines: [] },
];

test("receipt table and cards distinguish same-OC receipts and preserve historical UUID without numbering", () => {
  for (const [file, name] of [["purchase-receipt-table", "PurchaseReceiptTable"], ["purchase-receipt-cards", "PurchaseReceiptCards"]]) {
    const loaded = load<Record<string, (props: unknown) => Element>>(`../components/${file}.tsx`, {}, { "./purchase-receipt-status-badge": components, "@/lib/utils": { cn: (...values: string[]) => values.join(" ") } });
    const tree = loaded[name!]!({ receipts: receiptRows, projectId: "project" });
    const content = text(tree);
    for (const row of receiptRows) assert.ok(content.includes(row.code));
    assert.ok(content.includes("OC de origen")); assert.ok(!content.includes("RC-000"));
    const links = elements(tree, "Link");
    for (const row of receiptRows) assert.ok(links.some((link) => link.props.href === `/proyectos/project/recepciones/${row.id}` && text(link).includes(row.code)));
    assert.ok(links.some((link) => link.props.href === "/proyectos/project/ordenes-compra/order" && text(link) === "OC-001"));
  }
});

test("receipt project and OC lists carry the service identifier separately from their source order", async () => {
  for (const context of ["project", "order"]) {
    const file = context === "project" ? "../../../app/(app)/proyectos/[id]/recepciones/page.tsx" : "../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/page.tsx";
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>(file, orderServices({ listReceiptsByProject: async () => receiptRows, listReceiptsByPurchaseOrder: async () => receiptRows }));
    const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({}) });
    const rows = elements(tree, "PurchaseReceiptListSection")[0]!.props.receipts as typeof receiptRows;
    assert.deepEqual(Array.from(rows, (row) => [row.code, row.number, row.purchaseOrderCode]), receiptRows.map((row) => [row.code, row.number, row.purchaseOrderCode]));
  }
});

for (const row of [receiptRows[0]!, receiptRows[2]!]) {
  test(`receipt detail identifies ${row.number == null ? "historical UUID" : "its own receipt code"} and preserves the source order link`, async () => {
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/recepciones/[receiptId]/page.tsx", {
      ...orderServices(), getPurchaseReceiptById: async () => ({ ...row, projectId: "project" }), listStockMovements: async () => [],
    });
    const tree = await Page({ params: Promise.resolve({ id: "project", receiptId: row.id }), searchParams: Promise.resolve({}) });
    assert.equal(elements(tree, "PageShell")[0]!.props.breadcrumbLabel, row.code);
    assert.equal(text(elements(tree, "h1")[0]), row.code);
    assert.ok(elements(tree, "Link").some((link) => link.props.href === "/proyectos/project/ordenes-compra/order" && text(link) === "OC-001"));
  });
}

test("GA-AG-06-073 SC leaves history and header edits usable when selectors are disabled", async () => {
  const base = "../../../app/(app)/proyectos/[id]/solicitudes-compra";
  type Page = { default: (props: unknown) => Promise<Element> };
  let disabled = "";
  const reads: string[] = [];
  const services = {
    ServiceError, getProjectShellInfo: async () => ({ name: "Obra", companyId: "company", status: "ACTIVE" }),
    getTenantModuleGate: async () => ({ isEnabled: (key: string) => key !== disabled }),
    canEditPurchaseRequests: () => true, canViewProjectCostControlReport: () => true, canViewProcurementProjectArea: () => false,
    listPurchaseRequestsByProject: async () => [{ id: "request" }],
    getPurchaseRequestById: async () => ({ id: "request", companyId: "company", projectId: "project", code: "SC-001",
      status: "DRAFT", updatedAt: new Date(), lines: [{ wbsNodeId: "item", description: "Material", quantity: "2" }] }),
    listPurchaseRequestWbsOptions: async () => { reads.push("edit"); return []; },
  };
  const options = { getNewRequestOptions: async (_id: string, ctx: { companyId: string }) => {
    reads.push(ctx.companyId);
    return { companyName: "Empresa", wbsOptions: [], draftActor: {} };
  } };
  const listing = load<Page>(base + "/page.tsx", services, { "./new-request-options": options });
  const create = load<Page>(base + "/nueva/page.tsx", services, { "../new-request-options": options });
  const edit = load<Page>(base + "/[prId]/editar/page.tsx", services);
  const props = { params: Promise.resolve({ id: "project", prId: "request" }), searchParams: Promise.resolve({ create: "1" }) };
  for (const [key, label] of [["BUDGETS", "Presupuestos"], ["PROJECTS", "Proyectos"]] as const) {
    disabled = key;
    const list = await listing.default(props);
    const filters = elements(list, "PurchaseRequestListFilters")[0]!;
    assert.equal(filters.props.canCreate, false);
    assert.equal((filters.props.requests as unknown[]).length, 1);
    assert.ok(text(list).includes(label));
    const mobile = await create.default(props);
    assert.ok(text(mobile).includes(label));
    assert.doesNotMatch(text(mobile), /Volvé a cargar/);
    assert.equal(elements(mobile, "PurchaseRequestCreateComposer").length, 0);
    assert.equal(elements(mobile, "Link")[0]!.props.href, "/proyectos/project/solicitudes-compra");
    const existing = await edit.default(props);
    assert.equal(elements(existing, "PurchaseRequestForm")[0]!.props.readOnlyLines, true);
    assert.ok(text(existing).includes(label));
    assert.deepEqual(reads, []);
  }
  disabled = "";
  assert.equal(elements(await listing.default(props), "PurchaseRequestListFilters")[0]!.props.canCreate, true);
  assert.equal(elements(await create.default(props), "PurchaseRequestCreateComposer")[0]!.props.companyId, "company");
  assert.equal(elements(await edit.default(props), "PurchaseRequestForm")[0]!.props.readOnlyLines, false);
  assert.deepEqual(reads, ["company", "edit"]);
  options.getNewRequestOptions = async () => { throw new ServiceError("FORBIDDEN", "private debug detail"); };
  const denied = await create.default(props);
  assert.match(text(denied), /permisos/i);
  assert.doesNotMatch(text(denied), /private debug detail|Volvé a cargar/);
});

test("GA-AG-06-073 Materials and Resources keep only available paths on mobile and desktop", async () => {
  let isField = true;
  let roles = ["TREASURER"];
  let currentCompany: string | null = "company";
  let projectCompany: string | null = null;
  let disabled = "";
  let status = "ACTIVE";
  const services = {
    ServiceError, getProjectShellInfo: async () => ({ companyId: projectCompany, status }),
    getTenantModuleGate: async () => ({ isEnabled: (key: string) => key !== disabled }),
    listApprovedBudgetsForProject: async () => [], getProjectResourceBoard: async () => ({ type: "REPORT", rows: [] }),
    getProjectMaterialsBoard: async () => ({ type: "REPORT", rows: [] }),
    canViewPurchaseRequests: () => roles.includes("OWNER") || roles.includes("SITE_FOREMAN"),
    canEditPurchaseRequests: () => roles.includes("OWNER") || roles.includes("SITE_FOREMAN"),
    canViewProcurementProjectArea: () => roles.includes("OWNER"),
  };
  const dependencies = {
    "next/headers": { cookies: async () => ({ get: () => null }) },
    "@bloqer/services/resource-board-pure": { RESOURCE_BOARD_LABELS_ES: { LABOR: "Mano de obra" }, RESOURCE_BOARD_ROUTE_SEGMENT: { LABOR: "mano-obra" } },
    "@bloqer/services/resource-field": { toResourceFieldRow: (row: unknown) => row },
    "@/lib/viewport-hint-cookie": { parseViewportHint: () => null, isMaterialsFieldViewport: () => isField },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId: currentCompany, roles } }) },
    "@bloqer/domain": { can }, "./resource-board-table": components, "./resource-field-experience": components, "./resource-toolbar": components, "./resource-wbs-variance-table": components,
  };
  type Page = (props: unknown) => Promise<Element>;
  const { ResourceBoardPage } = load<{ ResourceBoardPage: Page }>("../../resources/resource-board-page.tsx", services, dependencies);
  const { default: Materials } = load<{ default: Page }>("../../../app/(app)/proyectos/[id]/materiales/page.tsx", services, dependencies);
  async function check(expected: { request: boolean; invoice: boolean; purchases: boolean; invoices: boolean }) {
    const resource = await ResourceBoardPage({ costCategory: "LABOR", projectId: "project", searchParams: {} });
    const material = await Materials({ params: Promise.resolve({ id: "project" }), searchParams: Promise.resolve({}) });
    for (const [board, kind] of [[resource, "Resource"], [material, "Materials"]] as const) {
      const toolbar = elements(board, kind + "Toolbar")[0]!.props;
      const child = isField ? elements(board, kind + "FieldExperience")[0]! :
        (board.props.children as Element[]).find(item => item?.props && "canRequest" in item.props)!;
      assert.equal(toolbar.showCompras, expected.purchases);
      assert.equal(child.props.canRequest, expected.request);
      if (kind === "Resource") {
        assert.equal(toolbar.showInvoices, expected.invoices);
        assert.equal(child.props.canInvoice, expected.invoice);
      }
    }
  }
  for (isField of [true, false]) {
    roles = ["TREASURER"];
    await check({ request: false, invoice: false, purchases: false, invoices: true });
    roles = ["SITE_FOREMAN"];
    await check({ request: true, invoice: false, purchases: true, invoices: false });
    roles = ["OWNER"];
    await check({ request: true, invoice: true, purchases: true, invoices: true });
    disabled = "DIRECTORY";
    await check({ request: true, invoice: false, purchases: true, invoices: true });
    disabled = "PROCUREMENT";
    await check({ request: false, invoice: false, purchases: false, invoices: true });
    disabled = "AP";
    await check({ request: true, invoice: false, purchases: true, invoices: false });
    disabled = "";
    currentCompany = null;
    await check({ request: false, invoice: false, purchases: true, invoices: true });
    projectCompany = "company";
    await check({ request: true, invoice: true, purchases: true, invoices: true });
    status = "ON_HOLD";
    await check({ request: false, invoice: false, purchases: true, invoices: true });
    status = "ACTIVE";
    currentCompany = "company";
    projectCompany = null;
  }
});

test("SC return and draft editing respect deleted quotation history when the visible list is empty", async () => {
  const pr = { id: "request", updatedAt: new Date("2026-12-15T12:00:00.123Z"), projectId: "project", code: "SC-001", status: "SUBMITTED", hasQuoteHistory: false, lines: [], createdAt: new Date() };
  const services = {
    ServiceError, getPurchaseRequestById: async () => pr, getProjectShellInfo: async () => ({ status: "ACTIVE" }), canViewProcurementProjectArea: () => false,
    listProcurementQuotesDetailedForRequest: async () => [], getPurchaseRequestPoLinks: async () => ({ activeOrders: [], hasAny: false, awardedLineCount: 0, totalLineCount: 0 }),
    canEditPurchaseRequests: () => true, canManageProcurementQuotes: () => false, listEntityDocuments: async () => [], listPurchaseRequestWbsOptions: async () => [],
    getTenantModuleGate: async () => ({ isEnabled: () => true }),
  };
  type Page = { default: (props: unknown) => Promise<Element> };
  const base = "../../../app/(app)/proyectos/[id]/solicitudes-compra/[prId]";
  const detail = load<Page>(base + "/page.tsx", services, {
    "@/features/procurement/lib/purchase-request-process-steps": { purchaseRequestProcessSteps: () => [] },
  });
  const edit = load<Page>(base + "/editar/page.tsx", services);
  const props = { params: Promise.resolve({ id: "project", prId: "request" }), searchParams: Promise.resolve({}) };
  for (const historical of [false, true]) {
    pr.hasQuoteHistory = historical;
    pr.status = "SUBMITTED";
    assert.equal(elements(await detail.default(props), "PurchaseRequestReturnActions").length, historical ? 0 : 1);
    pr.status = "DRAFT";
    assert.equal(elements(await edit.default(props), "PurchaseRequestForm")[0]!.props.readOnlyLines, historical);
  }
});

test("SC-only detail keeps items and order progress without reading offers or rendering prices", async () => {
  const pr = {
    id: "req", updatedAt: new Date("2026-12-15T12:00:00.123Z"), projectId: "site", code: "SC-001", status: "QUOTE_SELECTED", hasQuoteHistory: true,
    lines: [{ id: "line", description: "Material", unit: "kg", quantity: "3", awardedPurchaseOrderId: "one" }],
    createdAt: new Date(),
  };
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/solicitudes-compra/[prId]/page.tsx", {
    ServiceError, getPurchaseRequestById: async () => pr, getProjectShellInfo: async () => ({ status: "ACTIVE" }),
    canViewProcurementProjectArea: () => false, canEditPurchaseRequests: () => true, canManageProcurementQuotes: () => false,
    listProcurementQuotesDetailedForRequest: async () => assert.fail("SC-only must not read offers"),
    getPurchaseRequestPoLinks: async () => ({ activeOrders: [{ code: "OC-003", id: "one", status: "DRAFT" }], hasAny: true, awardedLineCount: 1, totalLineCount: 1 }),
    listEntityDocuments: async (type: string) => { assert.equal(type, "PURCHASE_REQUEST"); return []; },
  }, {
    "@/features/procurement/lib/purchase-request-process-steps": { purchaseRequestProcessSteps: () => [] },
  });
  const page = await Page({ params: Promise.resolve({ id: "site", prId: "req" }), searchParams: Promise.resolve({}) });
  assert.ok(text(page).includes("Material"));
  assert.ok(text(page).includes("OC-003"));
  assert.equal(elements(page, "Link").some(link => String(link.props.href).includes("/ordenes-compra/")), false);
  assert.equal(elements(page, "ProcurementQuotesSection").length, 0);
  assert.equal(elements(page, "PoLineBudgetRef").length, 0);
  assert.equal(elements(page, "PurchaseRequestDetailMobileSections")[0]!.props.canViewPrices, false);
});

test("SC detail scopes settings and suppliers to the authorized request, hides active quotes by ID and respects inactive projects", async () => {
  const pr = { id: "req", updatedAt: new Date("2026-12-15T12:00:00.123Z"), projectId: "site", companyId: "company-b", code: "SC-001", status: "SUBMITTED", lines: [], createdAt: new Date() };
  let status = "ACTIVE", reads = 0;
  const quotes = ["RECEIVED", "SELECTED", "REJECTED"].map((status, i) => ({ id: `q${i}`, status, supplierContactId: `s${i}`, lines: [] }));
  const services = {
    ServiceError, getProjectShellInfo: async () => ({ status }), getPurchaseRequestById: async () => pr,
    listProcurementQuotesDetailedForRequest: async () => quotes,
    getPurchaseRequestPoLinks: async () => ({ activeOrders: [{ code: "OC-003", id: "one" }], hasAny: true, awardedLineCount: 0, totalLineCount: 0 }),
    getTenantModuleGate: async () => ({ isEnabled: () => true }),
    canEditPurchaseRequests: () => true, canManageProcurementQuotes: () => true, canViewProcurementProjectArea: () => true,
    listEntityDocuments: async () => [],
    getCompanyProcurementSettings: async (id: string) => { reads++; assert.equal(id, "company-b"); return { minQuotesRequired: 2, maxQuotesAllowed: 2 }; },
    listProcurementSuppliers: async (id: string, ctx: { companyId: string }) => {
      assert.equal(ctx.companyId, "company-b"); assert.equal(id, "site");
      return ["s0", "s1", "s2"].map(id => ({ id, label: "Same name" }));
    },
  };
  const { default: detail } = load<{ default: (input: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/solicitudes-compra/[prId]/page.tsx", services, {
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId: null, roles: ["OWNER"] } }) },
    "@/features/procurement/lib/purchase-request-process-steps": { purchaseRequestProcessSteps: () => [] },
  });
  const render = () => detail({ params: Promise.resolve({ id: "site", prId: "req" }), searchParams: Promise.resolve({}) });
  const active = await render();
  const section = elements(active, "ProcurementQuotesSection")[0]!.props;
  assert.equal(section.minQuotesRequired, 2); assert.equal(section.maxReached, true);
  assert.deepEqual(Array.from(section.suppliers as { id: string }[], s => s.id), ["s2"]);
  assert.ok(!(section.quotes as object[]).some(q => "supplierContactId" in q));
  assert.ok(text(active).includes("OC-003"));
  assert.equal(elements(active, "Link").some(l => String(l.props.href).endsWith("/ordenes-compra/one")), true);
  assert.ok(elements(active, "EntityDocumentsPanel").every(panel => panel.props.canEdit === true));
  status = "ON_HOLD";
  const inactive = await render();
  assert.equal(elements(inactive, "ProcurementQuotesSection")[0]!.props.canQuote, false);
  assert.equal(elements(inactive, "PurchaseOrderNextStep").length, 0);
  assert.ok(elements(inactive, "EntityDocumentsPanel").every(panel => panel.props.canEdit === false));
  assert.equal(reads, 1);
});

test("SC desktop and mobile preserve each line's own WBS and currency across current and historical requests", async () => {
  const lines = ["USD", "ARS", null].map((budgetCurrency, index) => ({
    id: `line-${index}`, description: `Item ${index}`, quantity: "1", unit: "un",
    wbsNodeId: budgetCurrency ? `wbs-${index}` : null, wbsNodeCode: budgetCurrency ? `${index + 1}` : null,
    wbsNodeName: budgetCurrency ? `Partida ${index + 1}` : null,
    budgetUnitCostSnapshot: `${index + 10}`, budgetCurrency, awardedPurchaseOrderId: null,
  }));
  const quotes = [{ id: "quote", supplierName: "Supplier", status: "REJECTED", totalAmount: "30", currency: "ARS", leadTimeDays: null, validUntil: null, iibbPerceptionAmount: "0", lines: lines.map((line) => ({ purchaseRequestLineId: line.id, description: line.description, quantity: "1", unit: "un", offerKind: "QUOTED", unitPrice: "10", discountPct: "0", taxRate: "0", lineTotal: "10", budgetCurrency: line.budgetCurrency })) }];
  const pr = { id: "request", updatedAt: new Date("2026-12-15T12:00:00.123Z"), projectId: "project", code: "SC-001", status: "DRAFT", lines, notes: null, createdAt: new Date("2026-11-04"), submittedAt: null, neededByDate: null };
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/proyectos/[id]/solicitudes-compra/[prId]/page.tsx", {
    ServiceError, getPurchaseRequestById: async () => pr, getProjectShellInfo: async () => ({ status: "ACTIVE" }), canViewProcurementProjectArea: () => true, listProcurementQuotesDetailedForRequest: async () => quotes, getPurchaseRequestPoLinks: async () => ({ activeOrders: [], hasAny: false, awardedLineCount: 0, totalLineCount: 3 }), canEditPurchaseRequests: () => false, canManageProcurementQuotes: () => false, listEntityDocuments: async () => [],
  }, { "@/features/procurement/lib/purchase-request-process-steps": { purchaseRequestProcessSteps: () => [] } });
  const desktop = await Page({ params: Promise.resolve({ id: "project", prId: "request" }), searchParams: Promise.resolve({}) });
  const refs = elements(desktop, "PoLineBudgetRef");
  assert.deepEqual(Array.from(refs, (node) => node.props.currency), ["USD", "ARS", null]);
  const section = elements(desktop, "ProcurementQuotesSection")[0]!;
  assert.deepEqual(Array.from(section.props.prLines as { budgetCurrency: string | null }[], (line) => line.budgetCurrency), ["USD", "ARS", null]);
  const { PurchaseRequestDetailMobileSections } = load<{ PurchaseRequestDetailMobileSections: (props: unknown) => Element }>("../components/purchase-request-detail-mobile-sections.tsx", {}, {
    "../lib/purchase-request-award-selection": { canQuickAwardQuoteLine: () => false, quoteLineOfferLabel: () => "Cotizado" }, "./purchase-request-status-badge": components, "./procurement-quote-status-badge": components, "./procurement-quote-form": components, "./po-line-budget-ref": components,
  });
  const mobile = PurchaseRequestDetailMobileSections(elements(desktop, "PurchaseRequestDetailMobileSections")[0]!.props);
  for (const [index, expected] of ["1 — Partida 1", "2 — Partida 2", "Sin partida registrada"].entries()) {
    const row = elements(desktop, "TableRow").find(node => text(node).includes(`Item ${index}`));
    const card = elements(mobile, "article").find(node => node.props["aria-label"] === `Item ${index}`);
    assert.ok(text(row).includes(expected));
    assert.ok(text(card).includes(expected));
  }
  const { ProcurementQuotesSection } = load<{ ProcurementQuotesSection: (props: unknown) => Element }>("../components/procurement-quotes-section.tsx", {}, {
    "react": { useState: () => [null, () => {}], useRef: () => ({ current: false }) },
    "../lib/purchase-request-award-selection": { requestAwardAvailability: () => ({ blocked: new Map(), missing: new Map(), quickAwards: new Map() }), quoteLineOfferLabel: () => "Cotizado" },
    "./purchase-request-award-matrix": components, "./procurement-quote-status-badge": components, "./procurement-quote-form": components, "./po-line-budget-ref": components, "lucide-react": components,
  });
  const shared = ProcurementQuotesSection(section.props);
  assert.ok(text(shared).includes("Cotizaciones"));
  assert.equal(elements(shared, "ProcurementQuoteForm").length, 0);
  assert.equal(elements(shared, "SelectQuoteButton").length, 0);
  const mobileRefs = elements(mobile, "PoLineBudgetRef").concat(elements(shared, "PoLineBudgetRef"));
  assert.deepEqual(Array.from(mobileRefs, (node) => node.props.currency), ["USD", "ARS", null, "USD", "ARS", null]);
  assert.equal(mobileRefs[3]!.props.purchaseCurrency, "ARS");
  const { PoLineBudgetRef } = load<{ PoLineBudgetRef: (props: unknown) => Element }>("../components/po-line-budget-ref.tsx", {}, { "@/lib/budget-units": { budgetUnitLabel: (unit: string) => unit } });
  const rendered = mobileRefs.map((node) => text(PoLineBudgetRef(node.props)));
  assert.ok(rendered[0]!.includes("10 USD")); assert.ok(rendered[1]!.includes("11 ARS")); assert.ok(rendered[2]!.includes("12 moneda no disponible"));
  assert.ok(rendered[3]!.includes("Referencia en USD y cotización en ARS: desvío no calculable"));
  assert.ok(!rendered[4]!.includes("desvío no calculable"));
  assert.ok(rendered[5]!.includes("Moneda de referencia no disponible; no se puede comparar"));
});

test("T23 receipt routes stop on inconsistent reservations without exposing links, amounts or foreign data", async () => {
  const scenarios = [
    ["ordenes-compra/[poId]", "listReceiptsByPurchaseOrder"],
    ["ordenes-compra/[poId]/recepciones/nueva", "findActiveDraftReceiptId"],
    ["ordenes-compra/[poId]/recepciones/nueva", "getPoLinesForReceiptForm"],
    ["recepciones", "listReceiptOrderOptions"],
    ["recepciones", "listReceiptsByProject"],
    ["recepciones/[receiptId]", "getPurchaseReceiptById"],
    ["recepciones/[receiptId]", "getPoLinesForReceiptForm"],
    ["recepciones/[receiptId]", "countActiveDraftReceiptsForPo"],
  ] as const;
  for (const [route, service] of scenarios) {
    let code = "CONFLICT";
    const services = orderServices({
      canEditPurchaseReceipts: () => true,
      listReceiptsByProject: async () => receiptRows,
      listReceiptOrderOptions: async () => [],
      findActiveDraftReceiptId: async () => "private-draft",
      getPoLinesForReceiptForm: async () => [],
      countActiveDraftReceiptsForPo: async () => 0,
      getPurchaseReceiptById: async () => ({ ...receiptRows[0], projectId: "project", companyId: "company", status: "DRAFT", lines: [] }),
      listStockMovements: async () => [],
      listWarehouses: async () => [],
      [service]: async () => { throw new ServiceError(code, "private-draft · private supplier · 7 unidades"); },
    });
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>(
      `../../../app/(app)/proyectos/[id]/${route}/page.tsx`, services, { "@/lib/auth": globalUser });
    const props = { params: Promise.resolve({ id: "project", poId: "order", receiptId: "private-draft" }), searchParams: Promise.resolve({}) };
    const tree = await Page(props);
    assert.match(text(tree), /No pudimos verificar las cantidades pendientes/);
    assert.doesNotMatch(JSON.stringify(tree), /private|7 unidades|ReceiptCreateComposer|ReceiptForm|ReceiptOrderPicker|ReportExportActions/);
    assert.deepEqual(elements(tree, "Link").map(node => node.props.href), ["/proyectos/project/compras"]);
    code = "FORBIDDEN";
    await assert.rejects(Page(props), service === "listReceiptsByPurchaseOrder" ? /REDIRECT/ : /NOT_FOUND/);
  }
});

test("new and draft receipt warehouse options bind the source company and exclude other projects", async () => {
  for (const mode of ["create", "edit"]) {
    const requests: { filters: { companyId: string }; companyId: string }[] = [];
    const services = {
      ...orderServices(), canEditPurchaseReceipts: () => true, findActiveDraftReceiptId: async () => null,
      getPoLinesForReceiptForm: async () => [], countActiveDraftReceiptsForPo: async () => 0,
      getPurchaseReceiptById: async () => ({ ...receiptRows[0], status: "DRAFT", updatedAt: new Date("2026-12-15"), projectId: "project", companyId: "company", lines: [] }), listStockMovements: async () => [],
      listWarehouses: async (filters: { companyId: string }, ctx: { companyId: string }) => { requests.push({ filters, companyId: ctx.companyId }); return [{ id: "general", name: "General", projectId: null }, { id: "site", name: "Site", projectId: "project" }, { id: "elsewhere", name: "Other site", projectId: "another-project" }]; },
    };
    const file = mode === "create" ? "../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/recepciones/nueva/page.tsx" : "../../../app/(app)/proyectos/[id]/recepciones/[receiptId]/page.tsx";
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>(file, services, { "@/lib/auth": globalUser });
    const tree = await Page({ params: Promise.resolve({ id: "project", poId: "order", receiptId: "receipt-a" }), searchParams: Promise.resolve({}) });
    assert.equal(requests[0]?.filters.companyId, "company"); assert.equal(requests[0]?.companyId, "company");
    const form = elements(tree, mode === "create" ? "ReceiptCreateComposer" : "ReceiptForm")[0]!;
    assert.deepEqual(Array.from(form.props.warehouseOptions as { id: string }[], (warehouse) => warehouse.id), ["general", "site"]);
  }
});

test("receipt create revalidation keeps the same client boundary instead of redirecting away from its files", async () => {
  let draftId: string | null = null;
  const reservations: Array<{ excludeReceiptId?: string } | undefined> = [];
  const services = { ...orderServices(), canEditPurchaseReceipts: () => true,
    findActiveDraftReceiptId: async () => draftId,
    getPoLinesForReceiptForm: async (_id: string, _lines: unknown, ctx: { companyId: string }, options?: { excludeReceiptId?: string }) => {
      assert.equal(ctx.companyId, "company"); reservations.push(options); return [];
    }, listWarehouses: async () => [],
  };
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/ordenes-compra/[poId]/recepciones/nueva/page.tsx", services, { "@/lib/auth": globalUser });
  const props = { params: Promise.resolve({ id: "project", poId: "order" }) };
  const initial = elements(await Page(props), "ReceiptCreateComposer")[0]!;
  draftId = "created-receipt";
  // This is the route render generated by a successful Server Action's path
  // revalidation, which can arrive before its client upload callback completes.
  const refreshed = elements(await Page(props), "ReceiptCreateComposer")[0]!;
  assert.equal(initial.key, "project:order"); assert.equal(refreshed.key, initial.key);
  assert.equal(initial.props.existingDraftReceiptId, null);
  assert.equal(refreshed.props.existingDraftReceiptId, draftId);
  assert.equal(reservations[0], undefined);
  assert.deepEqual({ ...reservations[1] }, { excludeReceiptId: draftId });
});

test("receipt history scopes the picker to editors of active projects and exports its search and status", async () => {
  for (const [active, edit] of [[true, true], [true, false], [false, true]]) {
    let calls = 0;
    const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>(
      "../../../app/(app)/proyectos/[id]/recepciones/page.tsx", orderServices({
        getProjectShellInfo: async () => ({ name: "Obra", status: active ? "ACTIVE" : "ON_HOLD" }),
        canEditPurchaseReceipts: () => edit,
        listReceiptOrderOptions: async (id: string, ctx: { companyId: string }) => {
          calls++;
          assert.equal(id, "project"); assert.equal(ctx.companyId, "company");
          return [];
        },
        listReceiptsByProject: async (_id: string, _ctx: unknown, options: { search: string }) => {
          assert.equal(options.search, "OC-001");
          return receiptRows;
        },
      }));
    const tree = await Page({ params: Promise.resolve({ id: "project" }), searchParams: Promise.resolve({ search: " OC-001 ", status: "CANCELLED" }) });
    assert.equal(calls, active && edit ? 1 : 0);
    assert.equal(elements(tree, "ReceiptOrderPicker").length, calls);
    const rows = elements(tree, "PurchaseReceiptListSection")[0]!.props.receipts as typeof receiptRows;
    assert.deepEqual(Array.from(rows, row => row.id), ["receipt-b"]);
    assert.deepEqual({ ...elements(tree, "ReportExportActions")[0]!.props.params as object }, { search: "OC-001", status: "CANCELLED" });
  }
});
