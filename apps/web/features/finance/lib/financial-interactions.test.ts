import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as utils from "@bloqer/utils";
import * as domain from "@bloqer/domain";
import { registerApExpenseSchema } from "@bloqer/validators";
import * as money from "../../../lib/format-money";
import * as options from "../../../lib/searchable-options";
import * as accountLinks from "../../ap/lib/supplier-account-links";
import * as projectOrderInvoice from "../../ap/lib/project-order-invoice";
import * as invoiceCreation from "../../ap/lib/supplier-invoice-draft-creation";
import { toDateInput } from "../../../lib/date-input";
import { fiscalDocumentListEmptyCopy } from "./fiscal-document-list-empty";

type Element = { type: unknown; props: Record<string, unknown> };
const jsx = (type: unknown, props: Record<string, unknown>): Element => ({ type, props });
function nodes(tree: unknown): Element[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [node, ...Object.values(node.props).flatMap(nodes)];
}
const elements = (tree: unknown, type: string) => nodes(tree).filter((node) => node.type === type);
const components = new Proxy({}, { get: (_, name) => String(name) });
function load<T>(path: string, dependencies: Record<string, unknown>): T {
  const compiled = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  class Fields {
    constructor(private form: { fields: Record<string, unknown> }) {}
    get(name: string) { return this.form.fields[name] ?? null; }
  }
  runInNewContext(compiled, { exports, FormData: Fields, URLSearchParams, setTimeout, clearTimeout, require(name: string) {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
    if (name === "@/features/ap/lib/invoice-example-available") return { invoiceExampleAvailable: () => false };
    if (name === "@/features/ap/lib/supplier-account-links") return accountLinks;
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    if (name === "@/features/ap/lib/supplier-invoice-draft-creation") return invoiceCreation;
    if (name.startsWith("@/components/") || name.startsWith("@/features/")) return components;
    assert.fail(`Unexpected dependency ${name}`);
  } });
  return exports as T;
}
function deferred<T>() {
  let resolve!: (result: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function environment() {
  const slots: unknown[] = [], jobs: Promise<unknown>[] = [], navigation: string[] = [];
  let index = 0;
  const react = {
    useState(initial: unknown) {
      const i = index++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [slots[i], (value: unknown) => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }];
    },
    useRef(initial: unknown) {
      const i = index++;
      if (!(i in slots)) slots[i] = { current: initial };
      return slots[i];
    },
    useMemo: (callback: () => unknown) => callback(),
    useCallback: (callback: unknown) => callback,
    useEffect() {},
    useTransition() {
      const [pending, setPending] = react.useState(false);
      return [pending, (callback: () => Promise<unknown>) => {
        (setPending as (value: boolean) => void)(true);
        jobs.push(Promise.resolve(callback()).finally(() => (setPending as (value: boolean) => void)(false)));
      }];
    },
  };
  const dependencies: Record<string, unknown> = {
    react,
    "@bloqer/utils": utils,
    "@bloqer/domain": domain,
    "@/lib/format-money": money,
    "@/lib/format": { formatDate: (value: unknown) => String(value) },
    "@/lib/searchable-options": options,
    "@/lib/utils": { cn: (...values: unknown[]) => values.filter(Boolean).join(" ") },
    "@/lib/use-idempotency-key": { useIdempotencyKey: () => ({ idempotencyKey: "stable-key", rotateIdempotencyKey() {} }) },
    "next/navigation": { useRouter: () => ({ push: (href: string) => navigation.push(href), refresh: () => navigation.push("refresh"), back: () => navigation.push("back") }) },
    sonner: { toast: { error() {}, warning() {}, success() {} } },
  };
  dependencies["@/hooks/use-operational-action"] = load("../../../hooks/use-operational-action.ts", dependencies);
  return { dependencies, navigation, render<T>(callback: () => T) { index = 0; return callback(); }, async settle() { await Promise.all(jobs.splice(0)); } };
}
function set(tree: unknown, component: string, value: string, occurrence = 0) {
  const node = elements(tree, component)[occurrence]!;
  assert.ok(node, `${component} must exist`);
  (node.props.onValueChange as (value: string) => void)(value);
}
function submit(tree: unknown, fields: Record<string, unknown> = {}) {
  (elements(tree, "form")[0]!.props.onSubmit as (event: unknown) => void)({ preventDefault() {}, currentTarget: { fields } });
}

test("supplier statement preserves the selected party, currency and company while filtering worksites or dates", async () => {
  const { dependencies } = environment();
  const account = { supplierContactId: "supplier", companyId: "A", company: "Demo", currency: "ARS", name: "Proveedor",
    original: "100.00", paid: "30.00", credited: "0.00", applied: "0.00", balance: "70.00", overdue: "0.00",
    available: "10.00", openCount: 1, advanceCount: 1 };
  const data = { accounts: [account, { ...account, company: "Otra", companyId: "B" }],
    sites: [{ id: "obra", name: "Obra" }, { id: "empresa", name: "Sin obra" }], page: 1, pageSize: 20,
    total: 2, canSeeContact: false, canSeeCash: true };
  Object.assign(dependencies, {
    "@bloqer/services": {
      getSupplierAccount: async (_ctx: unknown, filters: { companyId?: string }) => ({
        ...data, selected: filters.companyId ? account : null,
      }),
    },
    "@/lib/tenant-service-context": { buildTenantServiceContext: async () => ({}) },
    "@/lib/parse-page": { parsePage: () => 1 },
    "../lib/supplier-account-links": accountLinks,
    "./supplier-account-rows": components,
    "next/link": { default: "Link" }, "next/form": { default: "Form" }, "lucide-react": components,
  });
  const page = load<{ SupplierAccountPage(p: unknown): Promise<Element> }>("../../ap/components/supplier-account-page.tsx", dependencies);
  const scope = { proveedor: "supplier", moneda: "ARS" };
  const chooser = await page.SupplierAccountPage({ query: scope });
  const hidden = (tree: Element) => Object.fromEntries(elements(tree, "input")
    .filter(node => node.props.type === "hidden").map(node => [String(node.props.name), node.props.value]));
  assert.deepEqual(hidden(chooser), scope);
  const query = { ...scope, empresa: "A", vista: "movimientos", obra: "obra", desde: "2026-12-01", hasta: "2026-12-16" };
  const statement = await page.SupplierAccountPage({ query });
  const forms = elements(statement, "Form");
  assert.equal(forms.length, 2);
  assert.deepEqual(hidden(forms[1]!), { ...scope, empresa: "A", vista: "movimientos", obra: "obra" });
  assert.deepEqual(hidden(forms[0]!), { ...scope, empresa: "A", vista: "movimientos", desde: query.desde, hasta: query.hasta });
  const links = elements(statement, "Link").map(node => String(node.props.href));
  assert.ok(links.includes("/finanzas/cuentas-por-pagar/proveedores?proveedor=supplier&empresa=A&moneda=ARS&obra=obra&vista=anticipos"));
  assert.ok(!links.some(link => link.startsWith("/directorio/")));
});

test("supplier account actions follow verified source IDs and payment permission in corporate and project views", () => {
  const { dependencies } = environment();
  const { SupplierAccountRows } = load<{ SupplierAccountRows(props: unknown): Element }>(
    "../../ap/components/supplier-account-rows.tsx", {
      ...dependencies, "../lib/supplier-account-links": accountLinks,
      "next/link": { default: "Link" }, "lucide-react": components,
    });
  const hrefs = (options: Record<string, unknown>) => elements(SupplierAccountRows({
    data: { selected: { currency: "ARS" }, total: 1, ...options },
  }), "Link").map(node => node.props.href);
  const invoice = { id: "debt", invoiceId: "invoice", code: "FP-00001", issue: "2026-12-10", due: "2026-12-20",
    original: "100.00", balance: "80.00", paid: "20.00", applied: "0.00", credited: "0.00" };
  for (const projectId of [null, "obra"]) {
    const base = projectId ? "/proyectos/obra" : "/finanzas";
    const payable = base + "/cuentas-por-pagar/debt";
    const links = [base + "/facturas-proveedor/invoice", payable];
    const debt = { ...invoice, projectId, orders: [{ code: "OC-001", id: null }] };
    assert.deepEqual(hrefs({ view: "open", open: [{ ...debt, canPay: false }] }), links);
    assert.deepEqual(hrefs({ view: "open", open: [{ ...debt, canPay: true }] }), [...links, payable + "/pagar"]);
    const payment = { paymentId: "payment", projectId, invoiceId: "invoice", kind: "PAYMENT", date: invoice.issue, amount: "20.00" };
    assert.deepEqual(hrefs({ view: "movements", history: [payment] }), [
      base + (projectId ? "/pagos/" : "/pagos-proveedor/") + "payment", links[0],
    ]);
  }
  const advance = { id: "advance", projectId: "obra", orderId: "order", date: invoice.issue, amount: "10.00",
    applied: "0.00", refunded: "0.00", available: "10.00" };
  assert.deepEqual(hrefs({ view: "advances", advances: [advance] }), [
    "/proyectos/obra/ordenes-compra/order", "/proyectos/obra/anticipos-proveedor?anticipo=advance#advance",
  ]);
});

test("the supplier report keeps Directory and AP links independent and carries the report currency", () => {
  const { dependencies } = environment();
  const { ProjectSupplierTable } = load<{ ProjectSupplierTable(props: unknown): Element }>(
    "../../reports/project-supplier-table.tsx", {
      ...dependencies, "next/link": { default: "Link" },
      "@/hooks/use-client-table-sort": { useClientTableSort: (sorted: unknown) => ({ sorted }) },
    });
  const rows = [{ supplierContactId: "supplier", supplierName: "Proveedor", committedCost: "15.00",
    accruedCost: "10.00", paidCost: "4.00", openCommitted: "5.00", expectedExposure: "15.00",
    payableBalance: "6.00", overduePayable: "0.00" }];
  for (const apAvailable of [false, true]) {
    for (const canViewContact of [false, true]) {
      const table = ProjectSupplierTable({ rows, currency: "USD", projectId: "obra", apAvailable, canViewContact });
      const links = elements(table, "Link").map(node => node.props.href);
      assert.equal(links.includes("/directorio/supplier"), canViewContact);
      assert.equal(links.includes("/proyectos/obra/cuentas-por-pagar/proveedores?proveedor=supplier&moneda=USD"), apAvailable);
    }
  }
});

test("going straight to payment keeps the supplier and only active accounts in the debt's company and currency", async () => {
  const { dependencies } = environment();
  const basic = { id: "a", companyId: "A", status: "ACTIVE", currency: "ARS", name: "Caja" };
  const payable = { ...basic, id: "debt", supplierName: "Proveedor", companyName: "Empresa A",
    supplierInvoiceCode: "FP-00042", balanceDue: "55.00", status: "OPEN" };
  Object.assign(dependencies, {
    "next/link": { default: "Link" }, "next/headers": { cookies: async () => ({ get: () => undefined }) },
    "@/lib/viewport-hint-cookie": { parseViewportHint: () => null, isPayablesFieldViewport: () => true },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } },
      tenantCtx: { tenantId: "tenant", companyId: null, roles: ["OWNER"] } }) },
    "@bloqer/services": {
      getTenantModuleGate: async () => ({ isEnabled: () => true }),
      getProjectShellInfo: async () => ({ status: "ACTIVE" }), canRegisterApPayment: () => true,
      getPayableById: async () => payable, getCompanyPayableById: async () => payable,
      listPaymentsByPayable: async () => [],
      listSelectableTreasuryAccounts: async () => [
        basic, { ...basic, companyId: "B", id: "b" }, { ...basic, id: "shared", companyId: null },
        { ...basic, id: "usd", currency: "USD" }, { ...basic, id: "closed", status: "CLOSED" },
      ],
    },
  });
  for (const root of ["proyectos/[id]", "finanzas"]) {
    const page = load<{ default(p: unknown): Promise<Element> }>(
      `../../../app/(app)/${root}/cuentas-por-pagar/[payableId]/pagar/page.tsx`, dependencies,
    );
    const tree = await page.default({ params: Promise.resolve({ id: "obra", payableId: "debt" }) });
    const form = elements(tree, "PaymentForm")[0]!.props;
    assert.equal(form.supplierName, payable.supplierName);
    assert.deepEqual((form.accounts as { id: string }[]).map(a => a.id), ["a", "shared"]);
    assert.deepEqual(JSON.parse(JSON.stringify(form.paymentContext)), { tenantId: "tenant", actorUserId: "actor", activeCompanyId: null, companyId: "A" });
    assert.equal(form.payableBalance, "55.00");
    const paragraphs = JSON.stringify(elements(tree, "p"));
    assert.match(paragraphs, /Empresa A/);
    assert.match(paragraphs, /FP-00042/);
  }
  const page = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/finanzas/cuentas-por-pagar/[payableId]/page.tsx", {
      ...dependencies, react: { Suspense: "Suspense" },
      "@/lib/viewport-hint-cookie": { parseViewportHint: () => null, isPayablesFieldViewport: () => false },
    });
  const detail = await page.default({ params: { payableId: "debt" }, searchParams: { pagar: "1" } });
  const { RegisterCompanyPaymentDialog } = load<{ RegisterCompanyPaymentDialog(p: unknown): Element }>(
    "../../ap/components/register-company-payment-dialog.tsx", {
      ...dependencies, "./payment-form": components,
      "next/navigation": { useRouter: () => ({}), usePathname: () => "/finanzas", useSearchParams: () => new URLSearchParams() },
    });
  const dialog = RegisterCompanyPaymentDialog(elements(detail, "RegisterCompanyPaymentDialog")[0]!.props);
  const form = elements(dialog, "PaymentForm")[0]!.props;
  assert.equal(form.supplierName, payable.supplierName);
  assert.deepEqual((form.accounts as { id: string }[]).map(a => a.id), ["a", "shared"]);
});

test("supplier invoice pickers stay within the project company and skip all creation sources if ambiguous", async () => {
  const env = environment();
  let projectCompany: string | null = null;
  let status = "ACTIVE";
  let treasury = true;
  let disabled = "";
  const sources: string[] = [];
  const order = { code: "OC-001", firstConcept: "Cal", totalAmount: "20.45", supplierContactId: "supplier", currency: "ARS" };
  const account = { name: "Caja", status: "ACTIVE", currency: "ARS" };
  const services = {
    ServiceError: class extends Error {},
    getProjectShellInfo: async () => ({ name: "Obra", companyId: projectCompany, status }),
    getTenantModuleGate: async () => ({ isEnabled: (key: string) => key !== disabled && (key !== "TREASURY" || treasury) }),
    listSupplierInvoicesByProject: async () => {
      const data = (projectCompany ? [projectCompany] : ["A", "B"]).map(company => ({
        id: "invoice-" + company, code: "FP-00001", companyName: "Empresa " + company, supplierName: "Corralón",
        status: "DRAFT", documentKind: "INVOICE", currency: "ARS", totalAmount: "100.00",
      }));
      return { data, total: data.length };
    },
    canViewProcurementProjectArea: () => true,
    canRegisterApPayment: () => true,
    getCompanyFiscalContext: async () => ({ country: "AR", companyName: "Empresa A" }),
    listAllContacts: async () => { sources.push("contacts"); return []; },
    listLinkablePurchaseOrders: async (_id: string, ctx: { companyId: string }, opts: { invoicePicker: boolean }) => {
      assert.equal(opts.invoicePicker, true);
      sources.push("orders");
      assert.equal(ctx.companyId, "A");
      return [{ ...order, companyId: "A", id: "own" }, { ...order, companyId: "B", id: "other" },
        { ...order, companyId: "A", id: "dollar", currency: "USD" }];
    },
    listProcurementWbsOptions: async (_id: string, ctx: { companyId: string }) => {
      sources.push("wbs");
      assert.equal(ctx.companyId, "A");
      return [];
    },
    listSelectableTreasuryAccounts: async () => {
      sources.push("accounts");
      return [{ ...account, id: "a", companyId: "A" }, { ...account, id: "b", companyId: "B" },
        { ...account, id: "shared", companyId: null }, { ...account, id: "usd", companyId: "A", currency: "USD" }];
    },
  };
  Object.assign(env.dependencies, {
    "@bloqer/services": services,
    "@/features/ap": { NewProjectSupplierInvoiceDialog: "NewProjectSupplierInvoiceDialog", SupplierInvoiceListSection: "SupplierInvoiceListSection",
      toApPayeeOption: (value: unknown) => value },
    "@bloqer/config": { isStorageConfigured: () => true },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } },
      tenantCtx: { tenantId: "tenant", companyId: null, roles: ["OWNER"] } }) },
    "@/lib/parse-page": { parsePage: () => 1 },
    "@/features/finance/lib/fiscal-document-list-empty": { fiscalDocumentListEmptyCopy },
    "next/link": { default: "Link" },
  });
  env.dependencies["@/features/ap/lib/project-invoice-sources"] = load("../../ap/lib/project-invoice-sources.ts", env.dependencies);
  const page = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/facturas-proveedor/page.tsx", env.dependencies,
  );
  const params = { params: Promise.resolve({ id: "project" }), searchParams: Promise.resolve({ create: "1" }) };
  const shared = await page.default(params);
  assert.equal(elements(shared, "NewProjectSupplierInvoiceDialog").length, 0);
  assert.match(String(elements(shared, "ProjectPageHeader")[0]!.props.subtitle), /Consolidado de empresas/);
  const list = elements(shared, "SupplierInvoiceListSection")[0]!.props;
  assert.deepEqual(Array.from(list.invoices as { companyName: string }[], row => row.companyName), ["Empresa A", "Empresa B"]);
  Object.assign(env.dependencies, { "./supplier-invoice-status-badge": components, "./payable-status-badge": components });
  const { SupplierInvoiceTable } = load<{ SupplierInvoiceTable(props: unknown): Element }>("../../ap/components/supplier-invoice-table.tsx", env.dependencies);
  const { SupplierInvoiceCards } = load<{ SupplierInvoiceCards(props: unknown): Element }>("../../ap/components/supplier-invoice-cards.tsx", env.dependencies);
  for (const view of [SupplierInvoiceTable, SupplierInvoiceCards]) {
    const rendered = view(list);
    assert.deepEqual(elements(rendered, "span").map(node => node.props.children).filter(value => typeof value === "string" && value.startsWith("Empresa ")), ["Empresa A", "Empresa B"]);
    assert.deepEqual(elements(rendered, "Link").map(node => node.props.href), [
      "/proyectos/project/facturas-proveedor/invoice-A", "/proyectos/project/facturas-proveedor/invoice-B",
    ]);
  }
  assert.deepEqual(sources, []);
  projectCompany = "A";
  const scoped = await page.default(params);
  assert.doesNotMatch(String(elements(scoped, "ProjectPageHeader")[0]!.props.subtitle), /Consolidado/);
  const dialog = elements(scoped, "NewProjectSupplierInvoiceDialog")[0]!.props;
  assert.equal(dialog.companyName, "Empresa A");
  assert.deepEqual(Array.from(dialog.poOptions as { id: string; firstConcept: string; totalAmount: string }[],
    row => [row.id, row.firstConcept, row.totalAmount]), [["own", "Cal", "20.45"]]);
  assert.deepEqual(Array.from(dialog.treasuryAccounts as { id: string }[], row => row.id), ["a", "shared"]);
  assert.equal(elements(scoped, "SupplierInvoiceListSection")[0]!.props.canRegisterPayment, true);

  treasury = false;
  const noCash = await page.default(params);
  assert.equal(elements(noCash, "NewProjectSupplierInvoiceDialog")[0]!.props.canPayNow, false);
  assert.equal(elements(noCash, "SupplierInvoiceListSection")[0]!.props.canRegisterPayment, false);

  treasury = true;
  for (disabled of ["BUDGETS", "PROJECTS", "PROCUREMENT", "DIRECTORY"]) {
    sources.length = 0;
    const listOnly = await page.default(params);
    assert.equal(elements(listOnly, "NewProjectSupplierInvoiceDialog").length, 0);
    assert.equal(elements(listOnly, "NewFiscalNoteDialog").length, 2);
    assert.equal(elements(listOnly, "SupplierInvoiceListSection")[0]!.props.canRegisterPayment, true);
    assert.deepEqual(sources, []);
  }
  disabled = "";
  status = "ON_HOLD";
  sources.length = 0;
  const onHold = await page.default(params);
  assert.equal(elements(onHold, "NewProjectSupplierInvoiceDialog").length, 0);
  assert.equal(elements(onHold, "NewFiscalNoteDialog").length, 0);
  assert.equal(elements(onHold, "SupplierInvoiceListSection")[0]!.props.canRegisterPayment, false);
  assert.deepEqual(sources, []);
});

test("intake asks for two orders in the invoice currency, including non-ARS reviews", () => {
  const env = environment();
  const { ReceivedOrderOptions } = load<{ ReceivedOrderOptions(props: unknown): Element }>(
    "../../ap/components/received-order-line-picker.tsx", {
      ...env.dependencies, "../lib/project-order-invoice": projectOrderInvoice,
      "@/app/(app)/proyectos/[id]/facturas-proveedor/actions": {},
    });
  for (const currency of ["ARS", "USD"]) {
    const orders = ["1", "2"].map(id => ({ id, code: "OC-" + id, currency }));
    const render = (count: number) => env.render(() => ReceivedOrderOptions({
      projectId: "obra", supplierId: "supplier", currency, orders: orders.slice(0, count),
    }));
    for (const count of [0, 1]) {
      assert.equal(elements(render(count), "p")[0]?.props.children,
        `Este proveedor necesita al menos dos OC de la obra en ${currency} para consolidar.`);
    }
    assert.equal(elements(render(2), "SearchableCombobox").length, 1);
  }
});

test("the order picker warns before importing unlinked quantities and Enter only searches", () => {
  const env = environment();
  Object.assign(env.dependencies, {
    "../lib/project-order-invoice": projectOrderInvoice,
    "@/app/(app)/proyectos/[id]/facturas-proveedor/actions": {},
  });
  const { InvoiceOrderPicker } = load<{ InvoiceOrderPicker(props: unknown): Element }>(
    "../../ap/components/received-order-line-picker.tsx", env.dependencies);
  const orders = Array.from({ length: 6 }, (_, n) => ({ id: String(n), code: "OC-00" + n, currency: "ARS" }));
  const summary = { currency: "ARS", unlinkedInvoiceCount: 1, receivedAmount: "1000.00", invoicedAmount: "400.00",
    pendingToInvoice: "600.00", paidAmount: "0.00" };
  const preview = { summary, currency: "ARS", lines: [{ quantity: "10", unitPrice: "100" }] };
  let imports = 0;
  const render = () => env.render(() => InvoiceOrderPicker({
    projectId: "project", orders, selected: [{ ...orders[0], preview }], onImport: () => imports++,
    onToggle: () => assert.fail("search must not toggle an order"),
  }));
  const tree = render();
  const alert = elements(tree, "p").find(node => node.props.role === "alert");
  assert.match(String(alert?.props.children), /sin vínculo por renglón.*cantidades sugeridas/);
  assert.equal(elements(tree, "OrderPaymentSummary")[0]!.props.projectId, "project");
  const search = elements(tree, "Input")[0]!.props;
  (search.onChange as (e: unknown) => void)({ target: { value: "OC-005" } });
  const filtered = render();
  assert.equal(elements(filtered, "label").length, 1);
  assert.equal(elements(filtered, "input").some(input => input.props.checked), false);
  assert.ok(elements(filtered, "Button").some(node => JSON.stringify(node.props.children).includes("OC-000")));
  const prevented: string[] = [];
  for (const key of ["Enter", "Tab", "ArrowDown"]) {
    (search.onKeyDown as (e: unknown) => void)({ key, preventDefault: () => prevented.push(key) });
  }
  assert.deepEqual(prevented, ["Enter"]);
  assert.equal(imports, 0);
  (elements(filtered, "Button").find(node => node.props.children === "Traer líneas pendientes")!.props.onClick as () => void)();
  assert.equal(imports, 1);
  summary.unlinkedInvoiceCount = 0;
  assert.equal(elements(render(), "p").some(node => node.props.role === "alert"), false);
});

test("intake review keeps saved data accessible without reading restricted pickers", async () => {
  const env = environment();
  const ctx = { roles: ["TREASURER"] as domain.UserRole[], companyId: "company" };
  const item = { projectId: "project" as string | null, canEdit: true, reviewVersion: 4 };
  const reads: string[] = [];
  let disabledModule = "";
  Object.assign(env.dependencies, {
    "@/lib/tenant-service-context": { buildTenantServiceContext: async () => ctx },
    "next/link": { default: "Link" },
    "@/features/ap/lib/ap-payee-options": { toApPayeeOption: (value: unknown) => value },
    "@bloqer/services": {
      documentIntakeSession: async () => ({ ctx, destination: null }),
      getDocumentIntake: async () => item,
      getTenantModuleGate: async () => ({ isEnabled: (name: string) => name !== disabledModule }),
      canViewProcurementProjectArea: (roles: domain.UserRole[]) => domain.can(roles, "VIEW", "PROCUREMENT"),
      supplierInvoiceDocumentPreviewAvailable: () => true,
      listAllContacts: async () => { reads.push("contacts"); return []; },
      listLinkablePurchaseOrders: async () => { reads.push("orders"); return []; },
      listProcurementWbsOptions: async () => { reads.push("wbs"); return []; },
    },
  });
  env.dependencies["@/features/ap/lib/project-invoice-sources"] = load("../../ap/lib/project-invoice-sources.ts", env.dependencies);
  const page = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/ingreso-documental/[intakeId]/page.tsx", env.dependencies,
  );
  async function verify(expected: string[]) {
    reads.length = 0;
    const detail = await page.default({ params: Promise.resolve({ intakeId: "item" }) });
    const review = elements(detail, "DocumentIntakeReviewForm")[0]!.props;
    assert.equal(review.initial, item);
    assert.equal(review.sourcesAvailable, expected.length > 0);
    assert.deepEqual(reads, expected);
  }
  await verify([]);
  ctx.roles = ["OWNER"];
  await verify(["contacts", "orders", "wbs"]);
  for (disabledModule of ["BUDGETS", "PROJECTS", "PROCUREMENT"]) await verify([]);
  item.projectId = null;
  await verify(["contacts"]);
  disabledModule = "DIRECTORY";
  await verify([]);
  disabledModule = "";
  item.canEdit = false;
  await verify([]);
});

test("the project invoice lists retain their own read and note actions with restricted creation sources", async () => {
  const env = environment();
  let roles: domain.UserRole[] = ["PROJECT_FINANCE"];
  const services = {
    getProjectShellInfo: async () => ({ companyId: "company", status: "ACTIVE" }),
    getTenantModuleGate: async () => ({ isEnabled: () => true }),
    listInvoicesByProject: async () => ({ data: [], total: 0 }),
    listSupplierInvoicesByProject: async () => ({ data: [], total: 0 }),
    canEditArArea: (userRoles: domain.UserRole[]) => domain.can(userRoles, "EDIT", "AR"),
    canViewProcurementProjectArea: (userRoles: domain.UserRole[]) => domain.can(userRoles, "VIEW", "PROCUREMENT"),
    canRegisterApPayment: () => true,
    getCompanyFiscalContext: async () => null,
    getProjectClientContactId: async () => "own-project-client",
    assertContactRoleInTenant: async () => {},
    listAllContacts: () => assert.fail("project-only or unrelated directory contacts must not be read"),
    listLinkablePurchaseOrders: () => assert.fail("inaccessible orders must not be read"),
    listProcurementWbsOptions: () => assert.fail("inaccessible procurement options must not be read"),
    listSelectableTreasuryAccounts: () => assert.fail("no treasury picker is needed"),
  };
  Object.assign(env.dependencies, {
    "@bloqer/services": services,
    "@bloqer/config": { isStorageConfigured: () => false },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId: "company", roles } }) },
    "@/lib/parse-page": { parsePage: () => 1 },
    "@/features/finance/lib/fiscal-document-list-empty": { fiscalDocumentListEmptyCopy },
    "next/link": { default: "Link" },
  });
  env.dependencies["@/features/sales-invoices/project-invoice-client"] = load(
    "../../sales-invoices/project-invoice-client.ts", env.dependencies,
  );
  env.dependencies["@/features/ap/lib/project-invoice-sources"] = load(
    "../../ap/lib/project-invoice-sources.ts", env.dependencies,
  );
  const params = { params: Promise.resolve({ id: "project" }), searchParams: Promise.resolve({}) };
  const sales = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/facturas/page.tsx", env.dependencies,
  );
  const salesList = await sales.default(params);
  assert.equal(elements(salesList, "SalesInvoiceListSection").length, 1);
  assert.equal(elements(salesList, "NewFiscalNoteDialog").length, 2);
  const clients = elements(salesList, "NewProjectSalesInvoiceDialog")[0]!.props.clients as { id: string }[];
  assert.equal(clients.length, 1);
  assert.equal(clients[0]!.id, "own-project-client");
  roles = ["TREASURER"];
  const suppliers = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/facturas-proveedor/page.tsx", env.dependencies,
  );
  const supplierList = await suppliers.default(params);
  assert.equal(elements(supplierList, "ProjectPageHeader").length, 1);
  assert.equal(elements(supplierList, "NewFiscalNoteDialog").length, 2);
  assert.equal(elements(supplierList, "NewProjectSupplierInvoiceDialog").length, 0);
});

test("Treasury can open supplier advances without listing Procurement orders, even in read-only mode", async () => {
  const env = environment();
  let status = "ACTIVE";
  let pickerReads = 0;
  Object.assign(env.dependencies, {
    "@/lib/tenant-service-context": { buildTenantServiceContext: async () => ({ roles: ["TREASURER"] }) },
    "@/lib/parse-page": { parsePage: () => 1 },
    "next/link": { default: "Link" },
    "@bloqer/services": {
      getProjectShellInfo: async () => ({ status }),
      getSupplierAdvanceStatement: async () => ({ rows: [] }),
      getTenantModuleGate: async () => ({ isEnabled: () => true }),
      canRegisterApPayment: () => true, canViewCompanyAp: () => true,
      listLinkablePurchaseOrders: () => assert.fail("Procurement is not available"),
      listSupplierAdvanceOrders: async (id: string) => {
        assert.equal(id, "project");
        pickerReads++;
        return [{ id: "oc", companyId: "company" }];
      },
      listSelectableTreasuryAccounts: async () => [{ companyId: "company" }, { companyId: "other" }],
    },
  });
  const page = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/anticipos-proveedor/page.tsx", env.dependencies,
  );
  const props = { params: Promise.resolve({ id: "project" }), searchParams: Promise.resolve({ oc: "oc" }) };
  const active = await page.default(props);
  const options = elements(active, "SupplierAdvanceForm")[0]!.props.options as { accounts: unknown[]; initialOrderId: string };
  assert.equal(options.initialOrderId, "oc");
  assert.deepEqual(options.accounts, [{ companyId: "company" }]);
  const focused = await page.default({ ...props, searchParams: Promise.resolve({ anticipo: "advance" }) });
  assert.equal(elements(focused, "SupplierAdvanceForm").length, 0);
  assert.equal(elements(focused, "SupplierAdvanceStatement")[0]!.props.focused, true);
  assert.equal(pickerReads, 1);
  status = "COMPLETED";
  const completed = await page.default(props);
  assert.equal(elements(completed, "SupplierAdvanceStatement")[0]!.props.canOperate, false);
  assert.equal(elements(completed, "SupplierAdvanceForm").length, 0);
  assert.equal(pickerReads, 1);
});

test("a restricted AP editor opens a linked draft and saves its header without replacing its order or budget lines", async () => {
  const env = environment();
  const changes: unknown[][] = [];
  const original = {
    id: "invoice", code: "FP-1", documentKind: "INVOICE", status: "DRAFT",
    issueDate: "2026-12-01", dueDate: "2026-12-20", notes: null, allocatedPurchaseOrderIds: [],
    supplierContactId: "saved-supplier", purchaseOrderId: "saved-order",
    lines: [{ id: "saved-line", purchaseOrderLineId: "order-line", wbsNodeId: "saved-wbs" }],
  };
  Object.assign(env.dependencies, {
    "@bloqer/services": {
      getSupplierInvoiceById: async () => original,
      getProjectShellInfo: async () => ({ status: "ACTIVE" }),
      getTenantModuleGate: async () => ({ isEnabled: () => true }),
      canViewProcurementProjectArea: (role: domain.UserRole[]) => domain.can(role, "VIEW", "PROCUREMENT"),
      listAllContacts: () => assert.fail("header editing must not list suppliers"),
      listLinkablePurchaseOrders: () => assert.fail("orders are restricted"),
      listProcurementWbsOptions: () => assert.fail("procurement items are restricted"),
    },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["TREASURER"] } }) },
    "@/lib/date-input": { toDateInput },
    "@/app/(app)/ayuda/demo-factura-dos-ordenes/demo-environment": {},
    "@/app/(app)/finanzas/facturas-proveedor/actions": {},
    "@/app/(app)/proyectos/[id]/facturas-proveedor/actions": {
      updateSupplierInvoiceAction: async (...args: unknown[]) => { changes.push(args); return { id: original.id }; },
    },
  });
  env.dependencies["@/features/ap/lib/project-invoice-sources"] = load(
    "../../ap/lib/project-invoice-sources.ts", env.dependencies,
  );
  const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/facturas-proveedor/[supplierInvoiceId]/editar/page.tsx", env.dependencies,
  );
  const page = await Page({ params: Promise.resolve({ id: "project", supplierInvoiceId: original.id }) });
  const header = elements(page, "EditSupplierInvoiceHeader")[0]!;
  assert.ok(header);
  assert.equal(elements(page, "SupplierInvoiceEditForm").length, 0);
  const { EditSupplierInvoiceHeader } = load<{ EditSupplierInvoiceHeader(p: Record<string, unknown>): Element }>(
    "../../ap/components/edit-supplier-invoice-header.tsx", env.dependencies,
  );
  const edit = env.render(() => EditSupplierInvoiceHeader(header.props));
  submit(edit, { issueDate: original.issueDate, dueDate: "2026-12-21", notes: "Updated",
    purchaseOrderId: "", supplierContactId: "", lines: [], wbsNodeId: "" });
  await env.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(changes)), [["invoice", "project", { dueDate: "2026-12-21", notes: "Updated" }]]);
  assert.deepEqual(env.navigation, ["/proyectos/project/facturas-proveedor/invoice"]);
});

test("a global AP editor can only link orders and budgets of the draft's worksite, company and currency", async () => {
  const env = environment();
  const invoice = { id: "invoice", code: "FP-1", companyId: "B", status: "DRAFT", documentKind: "INVOICE",
    supplierContactId: "supplier", currency: "USD", purchaseOrderId: "saved", allocatedPurchaseOrderIds: [] };
  const scopes: string[] = [];
  let status = "ACTIVE";
  Object.assign(env.dependencies, {
    "@bloqer/services": {
      ServiceError: class extends Error {},
      getProjectShellInfo: async () => ({ status, companyId: null }),
      getSupplierInvoiceById: async (_id: string, ctx: { companyId: string | null }, project: string) => {
        assert.equal(ctx.companyId, null);
        assert.equal(project, "project");
        return invoice;
      },
      getTenantModuleGate: async () => ({ isEnabled: () => true }),
      canViewProcurementProjectArea: () => true,
      getCompanyById: async () => ({ country: "AR" }),
      listAllContacts: async () => [],
      listLinkablePurchaseOrders: async (site: string, ctx: { companyId: string }, opts: { includeIds: string[] }) => {
        scopes.push(`orders:${site}:${ctx.companyId}`);
        assert.deepEqual(Array.from(opts.includeIds), ["saved"]);
        const order = { code: "OC-001", companyId: "B", supplierContactId: "supplier", currency: "USD" };
        return [{ ...order, id: "saved" }, { ...order, id: "other", companyId: "A" }, { ...order, id: "ars", currency: "ARS" }];
      },
      listProcurementWbsOptions: async (site: string, ctx: { companyId: string }) => {
        scopes.push(`wbs:${site}:${ctx.companyId}`);
        return [{ id: "wbs" }];
      },
    },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } },
      tenantCtx: { tenantId: "tenant", companyId: null, roles: ["OWNER"] } }) },
    "@/lib/date-input": { toDateInput },
    "@/features/ap": { SupplierInvoiceEditForm: "SupplierInvoiceEditForm", withCurrentApPayee: (rows: unknown) => rows,
      toApPayeeOption: (row: unknown) => row },
    "@/app/(app)/ayuda/demo-factura-dos-ordenes/demo-environment": {},
    "next/navigation": { redirect: (href: string) => { throw new Error(href); } },
  });
  env.dependencies["@/features/ap/lib/project-invoice-sources"] = load("../../ap/lib/project-invoice-sources.ts", env.dependencies);
  const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/facturas-proveedor/[supplierInvoiceId]/editar/page.tsx", env.dependencies,
  );
  const params = { params: Promise.resolve({ id: "project", supplierInvoiceId: invoice.id }) };
  const form = elements(await Page(params), "SupplierInvoiceEditForm")[0]!.props;
  assert.deepEqual(Array.from(form.poOptions as { id: string }[], row => row.id), ["saved"]);
  assert.deepEqual(Array.from(form.wbsOptions as { id: string }[], row => row.id), ["wbs"]);
  status = "ON_HOLD";
  await assert.rejects(() => Page(params), /proyectos\/project\/facturas-proveedor\/invoice/);
  assert.deepEqual(scopes, ["orders:project:B", "wbs:project:B"]);
});

test("invoice details keep reads on inactive sites and apply the planning and financial restrictions separately", async () => {
  const env = environment();
  let status = "ACTIVE";
  const invoice = { id: "invoice", code: "FP-1", projectId: "project", companyId: "company", documentKind: "INVOICE",
    supplierContactId: "supplier", currency: "ARS", status: "ISSUED", allocatedPurchaseOrderIds: [], orderShares: [], lines: [],
    subtotal: "100.00", taxAmount: "0.00", iibbPerceptionRate: "0", iibbPerceptionAmount: "0.00", totalAmount: "100.00",
    updatedAt: new Date("2026-12-01T00:00:00.000Z") };
  const payable = { id: "debt", status: "OPEN", balanceDue: "100.00", currency: "ARS", advanceAppliedAmount: "0", creditedAmount: "0" };
  Object.assign(env.dependencies, {
    "@bloqer/services": {
      getProjectShellInfo: async () => ({ status }),
      getProjectOperationalMutationBlockReason: (state: string) => state === "ACTIVE" ? null : "Obra no activa",
      getSupplierInvoiceById: async () => invoice,
      getPayableBySupplierInvoiceId: async () => invoice.status === "ISSUED" ? payable : null,
      listCreditDebitNotesForSupplierInvoice: async () => [],
      listEntityDocuments: async () => [{ id: "evidence" }],
      getTenantModuleGate: async () => ({ isEnabled: () => true }),
      canViewProcurementProjectArea: () => true, canRegisterApPayment: () => true, canRegularizeSupplierInvoice: () => true,
    },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } },
      tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["OWNER"] } }) },
    "@/lib/cost-category-colors": {},
    "@/features/ap": { supplierInvoiceProcessSteps: () => [] },
    "@/app/(app)/ayuda/demo-factura-dos-ordenes/demo-environment": { multiOrderPilotHref: () => null },
    "@/app/(app)/proyectos/[id]/facturas-proveedor/actions": { cancelSupplierInvoiceAction() {}, issueSupplierInvoiceAction() {} },
    "@bloqer/config": { isStorageConfigured: () => true },
    "next/link": { default: "Link" },
  });
  const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/facturas-proveedor/[supplierInvoiceId]/page.tsx", env.dependencies,
  );
  const params = { params: Promise.resolve({ id: "project", supplierInvoiceId: invoice.id }), searchParams: Promise.resolve({}) };
  const hasLink = (page: Element, tail: string) => elements(page, "Link").some(node => String(node.props.href).endsWith(tail));
  const active = await Page(params);
  assert.equal(hasLink(active, "/debt/pagar"), true);
  assert.equal(elements(active, "SupplierInvoiceReplacementForm").length, 1);
  assert.equal(elements(active, "CreateFiscalNoteDialog").length, 2);
  for (status of ["DRAFT", "ON_HOLD", "CANCELLED", "COMPLETED"]) {
    invoice.status = "ISSUED";
    const issued = await Page(params);
    assert.equal(hasLink(issued, "/debt"), true);
    assert.equal(hasLink(issued, "/debt/pagar"), false);
    assert.equal(elements(issued, "SupplierInvoiceReplacementForm").length, 0);
    assert.equal(elements(issued, "CreateFiscalNoteDialog").length, 0);
    assert.equal(elements(issued, "EntityDocumentsPanel")[0]!.props.canEdit, status === "DRAFT");
    invoice.status = "DRAFT";
    const draft = await Page(params);
    assert.equal(hasLink(draft, "/invoice/editar"), false);
    assert.equal(elements(draft, "ConfirmActionButton").length, 0);
    assert.equal(elements(draft, "ReasonActionButton").length, 0);
  }
});

test("corporate drafts keep header editing when Directory is disabled, without querying or changing the supplier", async () => {
  const env = environment();
  const changes: unknown[][] = [];
  let directory = false;
  let reads = 0;
  const invoice = { id: "invoice", code: "FP-1", projectId: null, companyId: "B", documentKind: "INVOICE",
    status: "DRAFT", issueDate: "2026-12-01", dueDate: "2026-12-20", notes: null, supplierContactId: "supplier" };
  Object.assign(env.dependencies, {
    "@bloqer/services": {
      getCompanySupplierInvoiceById: async () => invoice,
      canEditCompanyAp: (roles: string[]) => roles.includes("OWNER"),
      getTenantModuleGate: async () => ({ isEnabled: (key: string) => key !== "DIRECTORY" || directory }),
      listAllContacts: async () => { reads++; return []; },
      getCompanyById: async () => ({ country: "AR" }),
    },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } },
      tenantCtx: { tenantId: "tenant", companyId: "B", roles: ["OWNER"] } }) },
    "@/lib/date-input": { toDateInput },
    "@/features/ap": { SupplierInvoiceEditForm: "SupplierInvoiceEditForm", withCurrentApPayee: (rows: unknown) => rows,
      toApPayeeOption: (row: unknown) => row },
    "@/app/(app)/proyectos/[id]/facturas-proveedor/actions": {},
    "@/app/(app)/finanzas/facturas-proveedor/actions": {
      updateCompanySupplierInvoiceAction: async (...args: unknown[]) => { changes.push(args); return { id: invoice.id }; },
    },
  });
  const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/finanzas/facturas-proveedor/[invoiceId]/editar/page.tsx", env.dependencies,
  );
  const params = { params: Promise.resolve({ invoiceId: invoice.id }) };
  const page = await Page(params);
  const header = elements(page, "EditSupplierInvoiceHeader")[0]!;
  assert.equal(header.props.projectId, null);
  assert.equal(elements(page, "SupplierInvoiceEditForm").length, 0);
  assert.equal(reads, 0);
  const { EditSupplierInvoiceHeader } = load<{ EditSupplierInvoiceHeader(p: Record<string, unknown>): Element }>(
    "../../ap/components/edit-supplier-invoice-header.tsx", env.dependencies,
  );
  submit(env.render(() => EditSupplierInvoiceHeader(header.props)),
    { issueDate: invoice.issueDate, dueDate: "2026-12-22", notes: "", supplierContactId: "other" });
  await env.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(changes)), [["invoice", { dueDate: "2026-12-22" }]]);
  assert.deepEqual(env.navigation, ["/finanzas/facturas-proveedor/invoice"]);
  directory = true;
  assert.equal(elements(await Page(params), "SupplierInvoiceEditForm")[0]!.props.companyFinanzas, true);
  assert.equal(reads, 1);
});

test("global order split edits get the company from the authorized project invoice and never override a scoped session", async () => {
  const env = environment();
  class ServiceError extends Error {}
  let activeCompany: string | null = null;
  const reads: string[] = [], writes: string[] = [];
  Object.assign(env.dependencies, {
    "@bloqer/services": {
      ServiceError,
      getSupplierInvoiceById: async (id: string, ctx: { companyId: string | null }, project: string) => {
        reads.push(`${project}:${id}:${ctx.companyId}`);
        if (project !== "project") throw new ServiceError("Otra obra");
        return { id, companyId: "B" };
      },
      updateProjectInvoiceOrderShares: async (project: string, id: string, _data: unknown, ctx: { companyId: string }) => {
        if (ctx.companyId !== "B") throw new ServiceError("Otra empresa");
        writes.push(`${project}:${id}:${ctx.companyId}`);
        return { id };
      },
    },
    "@bloqer/validators": {},
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } },
      tenantCtx: { tenantId: "tenant", companyId: activeCompany, roles: ["OWNER"] } }) },
    "@/lib/revalidate-project-paths": {
      revalidateOperationalFinancePaths() {}, revalidateProjectCostAndFinancePaths() {}, revalidateTreasuryPaths() {},
    },
    "next/cache": { revalidatePath() {} },
  });
  const { updateProjectInvoiceOrderSharesAction: save } = load<{
    updateProjectInvoiceOrderSharesAction: (...args: unknown[]) => Promise<{ id?: string; error?: string }>;
  }>("../../../app/(app)/proyectos/[id]/facturas-proveedor/actions.ts", env.dependencies);
  const data = { companyId: "A", allocations: [{ purchaseOrderId: "one" }, { purchaseOrderId: "two" }] };
  assert.equal((await save("project", "invoice", data)).id, "invoice");
  assert.equal((await save("other", "invoice", data)).error, "Otra obra");
  activeCompany = "A";
  assert.equal((await save("project", "invoice", data)).error, "Otra empresa");
  assert.deepEqual(reads, ["project:invoice:null", "other:invoice:null"]);
  assert.deepEqual(writes, ["project:invoice:B"]);
});

test("paid AP creation preserves committed IDs through cache failures and distinguishes unknown results from rejections", async () => {
  const env = environment();
  class ServiceError extends Error {}
  let outcome = "confirmed";
  let refreshes = 0;
  function save() {
    if (outcome === "rejected") throw new ServiceError("Cuenta inválida");
    if (outcome === "unknown") throw new Error("Connection lost");
  }
  Object.assign(env.dependencies, {
    "@bloqer/services": {
      ServiceError, supplierInvoiceCaptureContext: async (ctx: unknown) => ctx,
      registerApExpense: async () => {
        save();
        return { primaryEntityType: "Payment", primaryEntityId: "payment",
          traceChain: outcome === "missing" ? [] : [{ entityType: "SupplierInvoice", entityId: "invoice" }] };
      },
      createProjectOrderInvoice: async () => { save(); return { id: "invoice" }; },
    },
    "@bloqer/validators": { registerApExpenseSchema },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } },
      tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["OWNER"] } }) },
    "@/features/ap/lib/supplier-invoice-draft-creation": invoiceCreation,
    "@/lib/revalidate-project-paths": { revalidateOperationalFinancePaths() { refreshes++; throw new Error("Cache unavailable"); } },
    "next/cache": {},
  });
  type PaidAction = (...args: unknown[]) => Promise<{ id?: string; paymentId?: string; error?: string; uncertain?: true }>;
  const { registerProjectApExpenseAction: direct, createProjectOrderInvoiceAction: orders } = load<{
    registerProjectApExpenseAction: PaidAction; createProjectOrderInvoiceAction: PaidAction;
  }>("../../../app/(app)/proyectos/[id]/facturas-proveedor/actions.ts", env.dependencies);
  const project = "11111111-1111-4111-8111-111111111111";
  const payload = { supplierContactId: "22222222-2222-4222-8222-222222222222", issueDate: "2026-12-01", dueDate: "2026-12-02",
    lines: [{ description: "Cal", quantity: "1", unitPrice: "10" }], idempotencyKey: "33333333-3333-4333-8333-333333333333",
    payNow: { accountId: "44444444-4444-4444-8444-444444444444", paymentDate: "2026-12-01", payFullBalance: true,
      idempotencyKey: "55555555-5555-4555-8555-555555555555" }, allocations: [{ purchaseOrderId: "A" }, { purchaseOrderId: "B" }] };
  for (const action of [direct, orders]) {
    outcome = "confirmed";
    const saved = await action(project, payload, {});
    assert.equal(saved.id, "invoice");
    if (action === direct) assert.equal(saved.paymentId, "payment");
    outcome = "unknown";
    assert.equal((await action(project, payload, {})).uncertain, true);
    outcome = "rejected";
    const rejected = await action(project, payload, {});
    assert.equal(rejected.error, "Cuenta inválida");
    assert.equal(rejected.uncertain, undefined);
  }
  outcome = "missing";
  assert.equal((await direct(project, payload, {})).uncertain, true);
  assert.equal(refreshes, 2);
});

test("advance collection requires edit access to treasury and keeps archived or unrelated customers out of the form", async () => {
  const env = environment();
  let role: domain.UserRole = "PROJECT_FINANCE";
  let activeCustomer = true;
  let treasuryEnabled = true;
  let accountReads = 0;
  class ServiceError extends Error { constructor(public code: string) { super(code); } }
  Object.assign(env.dependencies, {
    "@bloqer/services": {
      ServiceError, getProjectShellInfo: async () => ({ id: "project" }),
      canEditArArea: (roles: domain.UserRole[]) => domain.can(roles, "EDIT", "AR"),
      getTenantModuleGate: async () => ({ isEnabled: (module: string) => module === "TREASURY" ? treasuryEnabled : module !== "DIRECTORY" }),
      getProjectClientContactId: async () => "assigned-client",
      listSelectableTreasuryAccounts: async () => { accountReads++; return []; },
      getContactById: () => assert.fail("directory data is restricted"),
      assertContactRoleInTenant: async (id: string, contactRole: string, tenant: string) => {
        assert.deepEqual([id, contactRole, tenant], ["assigned-client", "CLIENT", "tenant"]);
        if (!activeCustomer) throw new ServiceError("CONFLICT");
      },
    },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId: "company", roles: [role] } }) },
    "next/navigation": { redirect: (href: string) => { throw new Error(href); }, notFound: () => { throw new Error("NOT_FOUND"); } },
  });
  env.dependencies["@/features/sales-invoices/project-invoice-client"] = load(
    "../../sales-invoices/project-invoice-client.ts", env.dependencies,
  );
  const { default: Page } = load<{ default(p: unknown): Promise<Element> }>(
    "../../../app/(app)/proyectos/[id]/facturas/anticipo/nueva/page.tsx", env.dependencies,
  );
  const params = { params: Promise.resolve({ id: "project" }) };
  await assert.rejects(() => Page(params), /proyectos\/project\/facturas/);
  role = "TREASURER";
  treasuryEnabled = false;
  await assert.rejects(() => Page(params), /proyectos\/project\/facturas/);
  assert.equal(accountReads, 0);
  treasuryEnabled = true;
  const form = elements(await Page(params), "AdvanceInvoiceForm")[0]!;
  assert.equal(form.props.defaultClientId, "assigned-client");
  assert.equal((form.props.clients as unknown[]).length, 1);
  activeCustomer = false;
  const archived = elements(await Page(params), "AdvanceInvoiceForm")[0]!;
  assert.equal(archived.props.defaultClientId, undefined);
  assert.equal((archived.props.clients as unknown[]).length, 0);
});

for (const kind of ["payment", "collection"] as const) {
  test(`${kind}: a foreign-currency application keeps explicit FX and blocks a duplicate before rerender`, async () => {
    const env = environment(), request = deferred<{ id: string }>(), calls: unknown[][] = [], pending: boolean[] = [];
    const action = (...args: unknown[]) => { calls.push(args); return request.promise; };
    env.dependencies["next/link"] = { default: "Link" };
    env.dependencies["@/lib/use-manual-draft-attempt"] = { useManualDraftAttempt: () => ({
      claim: async () => "stable-key", pendingId: null, complete() {}, reset() {},
    }) };
    env.dependencies[kind === "payment" ? "@/app/(app)/proyectos/[id]/cuentas-por-pagar/actions" : "@/app/(app)/proyectos/[id]/cobranzas/actions"] = kind === "payment" ? { createPaymentAction: action } : { createCollectionAction: action };
    env.dependencies[kind === "payment" ? "@/app/(app)/finanzas/cuentas-por-pagar/actions" : "@/app/(app)/finanzas/cuentas-por-cobrar/actions"] = {};
    const loaded = load<Record<string, (props: Record<string, unknown>) => Element>>(kind === "payment" ? "../../ap/components/payment-form.tsx" : "../../collections/components/collection-form.tsx", env.dependencies);
    const Form = loaded[kind === "payment" ? "PaymentForm" : "CollectionForm"]!;
    const props = { projectId: "project", paymentContext: { actorUserId: "actor", tenantId: "tenant", companyId: "company", activeCompanyId: "company" },
      [`${kind === "payment" ? "payable" : "receivable"}Id`]: "obligation", [`${kind === "payment" ? "payable" : "receivable"}Balance`]: "100.00", [`${kind === "payment" ? "payable" : "receivable"}Currency`]: "USD", accounts: [{ id: "account", name: "USD", currency: "USD" }], onPendingChange: (value: boolean) => pending.push(value) };
    let tree = env.render(() => Form(props));
    set(tree, "Select", "account"); set(tree, "ManualFxField", "1200.123456");
    tree = env.render(() => Form(props));
    submit(tree, { amount: "25", paymentDate: "2026-11-05", collectionDate: "2026-11-05", reference: "REF" });
    submit(tree, { amount: "25" });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 1);
    assert.equal((calls[0]![1] as { fxRate: string }).fxRate, "1200.123456");
    assert.equal((calls[0]![1] as { amount: string }).amount, "25.00");
    assert.equal(elements(env.render(() => Form(props)), "fieldset")[0]!.props.disabled, true);
    request.reject(new Error("Connection lost")); await env.settle();
    tree = env.render(() => Form(props));
    assert.equal(elements(tree, "fieldset")[0]!.props.disabled, false);
    assert.equal(elements(tree, "DecimalInput")[0]!.props.value, "100.00");
    assert.ok(elements(tree, "p").some((node) => node.props.role === "alert"));
    assert.deepEqual(pending, [true, false]); assert.deepEqual(env.navigation, []);
    if (kind === "payment") {
      assert.ok(elements(tree, "Button").some(node => node.props.children === "Verificar pago"));
      submit(tree, { amount: "25", paymentDate: "2026-11-05", reference: "REF" });
      await env.settle();
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[0], calls[1]);
    }
  });
}

for (const fieldMode of [false, true]) {
  test(`T27 a changed balance requires review and an explicit confirmation, retaining the original amount (field=${fieldMode})`, async () => {
    const env = environment();
    const requests: Array<Record<string, unknown>> = [];
    let resets = 0;
    const send = async (data: Record<string, unknown>) => {
      requests.push(data);
      if (requests.length === 1) return { error: "Saldo modificado", currentBalance: "100.00" };
      if (requests.length === 2) return { error: "Otro cambio", currentBalance: "40.00" };
      return { id: "accepted" };
    };
    env.dependencies["next/link"] = { default: "Link" };
    env.dependencies["@/lib/use-manual-draft-attempt"] = { useManualDraftAttempt: () => ({
      pendingId: null, claim: async () => "key-" + resets, complete() {}, reset() { resets++; },
    }) };
    env.dependencies["@/app/(app)/proyectos/[id]/cuentas-por-pagar/actions"] = {
      createPaymentAction: (_site: string, data: Record<string, unknown>) => send(data),
    };
    env.dependencies["@/app/(app)/finanzas/cuentas-por-pagar/actions"] = { createCompanyPaymentAction: send };
    const { PaymentForm } = load<{ PaymentForm: (p: unknown) => Element }>("../../ap/components/payment-form.tsx", env.dependencies);
    let balance = "60.00";
    const render = () => env.render(() => PaymentForm({
      paymentContext: { actorUserId: "actor", tenantId: "tenant", companyId: "company", activeCompanyId: "company" },
      companyFinanzas: !fieldMode, projectId: fieldMode ? "project" : undefined, payableId: "debt", fieldMode,
      payableBalance: balance, payableCurrency: "ARS", supplierName: "Proveedor de prueba",
      accounts: [{ id: "account", name: "Cash", currency: "ARS" }],
    }));
    const clickSubmit = async (amount: string) => {
      submit(render(), { amount, paymentDate: "2026-11-05", notes: "Test", reference: "Ref" });
      await env.settle();
    };
    const button = (label: string) => elements(render(), "Button").some(el => el.props.children === label);
    set(render(), "Select", "account");
    if (fieldMode) await clickSubmit("60");
    // Simulate an in-place data refresh while confirmation is still open.
    balance = "100.00";
    await clickSubmit("60");
    assert.equal(requests[0]?.reviewedBalance, "60.00");
    assert.equal(requests[0]?.payFullBalance, true);
    assert.equal(resets, 1);
    assert.equal(elements(render(), "DecimalInput")[0]!.props.value, "60.00");
    assert.ok(button("Revisar pago"));
    assert.ok(JSON.stringify(render()).includes("Cambió el saldo pendiente"));
    await clickSubmit("60");
    assert.equal(requests.length, 1);
    assert.ok(button("Confirmar pago"));
    assert.ok(elements(render(), "dd").some(node => node.props.children === "Proveedor de prueba"));
    await clickSubmit("60");
    assert.equal(requests[1]?.reviewedBalance, "100.00");
    assert.equal(requests[1]?.amount, "60.00");
    assert.equal(requests[1]?.payFullBalance, undefined);
    assert.ok(button("Revisar pago"));
    await clickSubmit("60");
    assert.equal(requests.length, 2);
    assert.ok(!button("Confirmar pago"));
    const suggestion = elements(render(), "FillableAmount")[0]!.props;
    assert.equal((suggestion.suggestions as { amount: string }[])[0]?.amount, "40.00");
    (suggestion.onPick as (amount: string) => void)("40.00");
    await clickSubmit("40.00");
    assert.equal(requests.length, 2);
    await clickSubmit("40.00");
    assert.equal(requests[2]?.reviewedBalance, "40.00");
    assert.equal(requests[2]?.payFullBalance, true);
    assert.equal(requests[2]?.accountId, "account");
    assert.equal(requests[2]?.reference, "Ref");
    assert.equal(requests[2]?.paymentDate, "2026-11-05");
    assert.equal(requests.length, 3);
    assert.ok(env.navigation[0]?.endsWith("/accepted"));
  });
}

test("T27 another operator settling the debt removes the payment controls", async () => {
  const env = environment();
  env.dependencies["next/link"] = { default: "Link" };
  env.dependencies["@/lib/use-manual-draft-attempt"] = { useManualDraftAttempt: () => ({
    pendingId: null, claim: async () => "key", complete() {}, reset() {},
  }) };
  env.dependencies["@/app/(app)/proyectos/[id]/cuentas-por-pagar/actions"] = {};
  env.dependencies["@/app/(app)/finanzas/cuentas-por-pagar/actions"] = {
    createCompanyPaymentAction: async () => ({ error: "Saldada", currentBalance: "0.00" }),
  };
  const { PaymentForm } = load<{ PaymentForm: (p: unknown) => Element }>("../../ap/components/payment-form.tsx", env.dependencies);
  const render = () => env.render(() => PaymentForm({
    paymentContext: { actorUserId: "actor", tenantId: "tenant", companyId: "company", activeCompanyId: "company" },
    companyFinanzas: true, payableId: "debt", payableBalance: "100.00", payableCurrency: "ARS",
    accounts: [{ id: "account", name: "Cash", currency: "ARS" }],
  }));
  set(render(), "Select", "account");
  submit(render(), { amount: "100", paymentDate: "2026-11-05" });
  await env.settle();
  assert.equal(elements(render(), "form").length, 0);
  assert.ok(JSON.stringify(render()).includes("La deuda ya está saldada"));
  assert.deepEqual(env.navigation, []);
});

test("T06 a confirmed partial payment cannot be submitted again if the browser stays on the form", async () => {
  const env = environment();
  let calls = 0;
  env.dependencies["next/link"] = { default: "Link" };
  env.dependencies["@/lib/use-manual-draft-attempt"] = { useManualDraftAttempt: () => ({
    pendingId: null, claim: async () => "key-" + calls, complete() {}, reset() {},
  }) };
  env.dependencies["@/app/(app)/proyectos/[id]/cuentas-por-pagar/actions"] = {};
  env.dependencies["@/app/(app)/finanzas/cuentas-por-pagar/actions"] = {
    createCompanyPaymentAction: async () => { calls++; return { id: "paid-once" }; },
  };
  const { PaymentForm } = load<{ PaymentForm: (p: unknown) => Element }>("../../ap/components/payment-form.tsx", env.dependencies);
  const render = () => env.render(() => PaymentForm({
    paymentContext: { actorUserId: "actor", tenantId: "tenant", companyId: "company", activeCompanyId: "company" },
    companyFinanzas: true, payableId: "debt", payableBalance: "100.00", payableCurrency: "ARS",
    accounts: [{ id: "account", name: "Cash", currency: "ARS" }],
  }));
  set(render(), "Select", "account");
  const tree = render();
  for (let n = 0; n < 2; n++) {
    submit(tree, { amount: "40", paymentDate: "2026-11-05" });
    await env.settle();
  }
  assert.equal(calls, 1);
  const done = render();
  assert.equal(elements(done, "form").length, 0);
  assert.equal(elements(done, "Link")[0]!.props.href, "/finanzas/pagos-proveedor/paid-once");
});

test("T06 a reopened payment can be verified without re-submitting cash or trusting the local key as a payment ID", async () => {
  const env = environment();
  let found: string | null = null, completed = 0;
  const identity = { tenantId: "tenant", actorUserId: "actor", activeCompanyId: null, companyId: "company" };
  const props = { paymentContext: identity, companyFinanzas: true, payableId: "debt",
    payableBalance: "60.00", payableCurrency: "ARS", accounts: [{ id: "account", name: "Cash", currency: "ARS" }] };
  env.dependencies["next/link"] = { default: "Link" };
  env.dependencies["@/lib/use-manual-draft-attempt"] = { useManualDraftAttempt(kind: string, ids: unknown[]) {
    assert.equal(kind, "payment");
    assert.deepEqual([...ids], ["tenant", "actor", "company", null, "debt"]);
    return { pendingId: "stored-key", complete: () => { completed++; } };
  } };
  env.dependencies["@/app/(app)/proyectos/[id]/cuentas-por-pagar/actions"] = {};
  env.dependencies["@/app/(app)/finanzas/cuentas-por-pagar/actions"] = { verifyPaymentAttemptAction: async (key: string, expected: unknown) => {
    assert.equal(key, "stored-key");
    assert.deepEqual(JSON.parse(JSON.stringify(expected)), { ...identity, projectId: null, payableId: "debt" });
    return found;
  } };
  const { PaymentForm } = load<{ PaymentForm: (p: unknown) => Element }>("../../ap/components/payment-form.tsx", env.dependencies);
  const verify = async () => {
    const tree = env.render(() => PaymentForm(props));
    assert.equal(elements(tree, "Link")[0]!.props.href, "/finanzas/cuentas-por-pagar/debt");
    const buttons = elements(tree, "Button");
    assert.ok(!buttons.some(node => node.props.children === "Empezar otro pago"));
    (buttons.find(node => node.props.children === "Verificar pago")!.props.onClick as () => void)();
    await env.settle();
  };
  await verify();
  assert.equal(completed, 0);
  assert.deepEqual(env.navigation, []);
  found = "payment-id";
  await verify();
  assert.equal(completed, 1);
  assert.deepEqual(env.navigation, ["/finanzas/pagos-proveedor/payment-id"]);
});

test("reconciliation cannot create a movement with the previous rate after an invalid FX edit", async () => {
  const env = environment();
  const payloads: unknown[] = [];
  let validDecimal = true;
  env.dependencies["@/components/ui/decimal-input"] = {
    DecimalInput: "DecimalInput",
    reportInvalidDecimalInputs: () => validDecimal,
  };
  env.dependencies["@/app/(app)/tesoreria/conciliacion/actions"] = {
    createMovementFromStatementLineAction: async (payload: unknown) => {
      payloads.push(payload);
      return { ok: true };
    },
  };
  const { BankReconciliationWorkspace } = load<{ BankReconciliationWorkspace: (props: unknown) => Element }>(
    "../../treasury/components/bank-reconciliation-workspace.tsx",
    env.dependencies,
  );
  const render = () => env.render(() => BankReconciliationWorkspace({
    canEdit: true,
    candidates: [],
    session: {
      id: "reconciliation",
      status: "IN_PROGRESS",
      currency: "USD",
      accountName: "Cuenta USD",
      openingBalance: "0",
      closingBalance: "100",
      impliedClosingBalance: "100",
      systemClosingBalance: "0",
      bankClosingDifference: "100",
      statementBalances: true,
      unmatchedLines: 1,
      lines: [{ id: "line", amount: "100", lineDate: "2026-11-05", direction: "CREDIT", description: "Ingreso" }],
    },
  }));
  const open = elements(render(), "Button").find((node) => String(node.props.children).trim() === "Crear movimiento")!;
  (open.props.onClick as () => void)();
  set(render(), "ManualFxField", "1234.567890");
  const confirm = () => {
    const dialog = elements(render(), "ConfirmAlertDialog").find((node) => node.props.confirmLabel === "Crear y emparejar")!;
    (dialog.props.onConfirm as () => void)();
  };
  validDecimal = false;
  confirm();
  await env.settle();
  assert.equal(payloads.length, 0);
  validDecimal = true;
  confirm();
  await env.settle();
  assert.equal(payloads.length, 1);
  assert.equal((payloads[0] as { fxRate: string }).fxRate, "1234.567890");
});

test("manual sale keeps qty/unit-price/discount capture at four decimals and survives transport failure", async () => {
  const env = environment(), request = deferred<{ id: string }>(), calls: unknown[][] = [];
  env.dependencies["@/app/(app)/proyectos/[id]/facturas/actions"] = { createSalesInvoiceAction: (...args: unknown[]) => { calls.push(args); return request.promise; } };
  const { ManualInvoiceForm } = load<{ ManualInvoiceForm: (props: Record<string, unknown>) => Element }>("../../sales-invoices/components/manual-invoice-form.tsx", env.dependencies);
  const props = { projectId: "project", clients: [{ id: "client", label: "Cliente" }] };
  let tree = env.render(() => ManualInvoiceForm(props));
  assert.ok(elements(tree, "DecimalInput").every((node) => node.props.precision === 4));
  set(tree, "SearchableCombobox", "client");
  tree = env.render(() => ManualInvoiceForm(props));
  const fields = { quantity: "0.1234", unitPrice: "3.3333", discountPct: "0.4567", description: "Venta", issueDate: "2026-11-05", dueDate: "2026-11-05" };
  submit(tree, fields); submit(tree, fields);
  assert.equal(calls.length, 1);
  const line = (calls[0]![1] as { lines: Record<string, string>[] }).lines[0]!;
  assert.equal(line.quantity, fields.quantity); assert.equal(line.unitPrice, fields.unitPrice); assert.equal(line.discountPct, fields.discountPct);
  request.reject(new Error("Offline")); await env.settle();
  assert.deepEqual(env.navigation, []);
  assert.equal(elements(env.render(() => ManualInvoiceForm(props)), "fieldset")[0]!.props.disabled, false);
});

test("Field obligation history distinguishes cancelled movements and noncash credits", () => {
  const env = environment();
  const { ReceivableFieldDetailView } = load<{ ReceivableFieldDetailView: (props: Record<string, unknown>) => Element }>("../../sales-invoices/components/receivable-field-detail-view.tsx", { ...env.dependencies, "next/link": { default: "Link" }, "./receivable-status-badge": { ReceivableStatusBadge: "ReceivableStatusBadge" } });
  const tree = ReceivableFieldDetailView({ clientName: "Cliente", invoiceCode: "FAC", issueDate: "2026-11-05", dueDate: "2026-11-05", currency: "USD", originalAmount: "100", paidAmount: "0", creditedAmount: "100", balanceDue: "0", status: "PAID", collections: [{ id: "old", status: "CANCELLED", collectionDate: "2026-11-05", amount: "100", currency: "USD", accountName: "USD" }] });
  const serialized = JSON.stringify(tree);
  assert.match(serialized, /Créditos NC \(sin caja\)/); assert.match(serialized, /Cancelada · sin efecto/);
});

test("T37 mobile cards distinguish cash, supplier credits and advances when explaining a settled balance", async () => {
  const { dependencies } = environment();
  Object.assign(dependencies, {
    "./payable-status-badge": components, "next/link": { default: "Link" },
    "@bloqer/services/payables-field": await import("@bloqer/services/payables-field"),
  });
  const { PayableFieldCard } = load<{ PayableFieldCard(props: unknown): Element }>("../../ap/components/payable-field-card.tsx", dependencies);
  const card = (paidAmount: string, creditedAmount: string, advanceAppliedAmount: string) => PayableFieldCard({
    hrefPrefix: "/cxp", row: { id: "debt", supplierName: "Hierros", status: "PAID", currency: "ARS",
      dueDateIso: "2026-11-05", originalAmount: "100.00", balanceDue: "0.00", paidAmount, creditedAmount, advanceAppliedAmount },
  });
  const settled = card("20.00", "70.00", "10.00");
  const labels = elements(settled, "dt").map(node => node.props.children);
  const amounts = elements(settled, "dd").map(node => node.props.children);
  for (const [label, value] of [["Pagado", "20.00"], ["Créditos NC (sin caja)", "70.00"], ["Anticipo aplicado", "10.00"]] as const) {
    assert.equal(amounts[labels.indexOf(label)], money.formatMoneyAmount(value, "ARS"));
  }
  assert.equal(elements(card("100.00", "0.00", "0.00"), "dt").some(node => node.props.children === "Créditos NC (sin caja)"), false);
});

test("T34 consolidated payables retain both companies and their own links for matching numbers and suppliers", () => {
  const { dependencies } = environment();
  Object.assign(dependencies, { "./payable-status-badge": components, "next/link": { default: "Link" } });
  const { PayableTable } = load<{ PayableTable(props: unknown): Element }>("../../ap/components/payable-table.tsx", dependencies);
  const { PayableCards } = load<{ PayableCards(props: unknown): Element }>("../../ap/components/payable-cards.tsx", dependencies);
  const payables = ["A", "B"].map(id => ({ id, supplierName: "Hierros", companyName: "Empresa " + id, currency: "ARS",
    supplierInvoiceCode: "FP-00001", supplierInvoiceId: "invoice-" + id, status: "OPEN", balanceDue: "100.00" }));
  for (const view of [PayableTable, PayableCards]) {
    const rendered = view({ payables, hrefPrefix: "/cxp", supplierInvoiceHrefPrefix: "/facturas" });
    assert.deepEqual(nodes(rendered).map(n => n.props.children).filter(c => typeof c === "string" && c.startsWith("Empresa ")),
      ["Empresa A", "Empresa B"]);
    assert.deepEqual(elements(rendered, "Link").map(n => n.props.href).filter(h => String(h).startsWith("/cxp/")), ["/cxp/A", "/cxp/B"]);
  }
});

test("aging summary renders separate currency groups instead of a mixed grand total", () => {
  const env = environment();
  const { AgingSummaryCards } = load<{ AgingSummaryCards: (props: Record<string, unknown>) => Element }>("../../aging/components/aging-summary-cards.tsx", env.dependencies);
  const totals = { current: "100", bucket1_30: "0", bucket31_60: "0", bucket61_90: "0", bucket90Plus: "0", totalOverdue: "0", totalBalance: "100" };
  const tree = AgingSummaryCards({ report: { totals: null, byCurrency: { ARS: totals, USD: { ...totals, totalBalance: "5" } } } });
  const groups = nodes(tree).filter((node) => typeof node.type === "function");
  assert.deepEqual(groups.map((node) => node.props.currency), ["ARS", "USD"]);
  assert.deepEqual(groups.map((node) => (node.props.totals as { totalBalance: string }).totalBalance), ["100", "5"]);
});

test("overhead summary disables close for an incomplete base and keeps the frozen-period action", () => {
  const env = environment();
  env.dependencies["@/app/(app)/finanzas/gastos-generales/actions"] = {};
  const { OverheadPeriodSummaryPanel } = load<{ OverheadPeriodSummaryPanel: (props: Record<string, unknown>) => Element }>(
    "../components/overhead-period-summary-panel.tsx", env.dependencies,
  );
  const base = { poolArs: "100", invoiceCount: 1, excludedNonArsCount: 0, projectRowCount: 2, frozenAt: null };
  const tree = env.render(() => OverheadPeriodSummaryPanel({ companyId: "company", canEdit: true, periods: [
    { ...base, period: "2026-11", status: "OPEN", totalCdArs: null, calculationBlocked: true, warnings: ["Obra 1 sin cotización"] },
    { ...base, period: "2026-10", status: "OPEN", totalCdArs: "500", calculationBlocked: false, warnings: [] },
    { ...base, period: "2026-09", status: "FROZEN", totalCdArs: "800", calculationBlocked: false, warnings: [] },
  ] }));
  assert.deepEqual(elements(tree, "Button").map(({ props }) => [props.children, props.disabled]), [
    ["Cerrar período", true], ["Cerrar período", false], ["Reabrir", false],
  ]);
  assert.ok(elements(tree, "TableCell").some(({ props }) => props.children === "—"));
  assert.ok(elements(tree, "li").some(({ props }) => props.children === "Obra 1 sin cotización"));
});

test("corporate receivable remains readable with Treasury disabled and does not load treasury accounts", async () => {
  const env = environment();
  const obligation = { id: "receivable", projectId: null, companyId: "company", salesInvoiceId: "invoice", salesInvoiceCode: "FAC", clientName: "Cliente", status: "OPEN", currency: "ARS", originalAmount: "100", paidAmount: "0", creditedAmount: "0", balanceDue: "100", issueDate: new Date("2026-11-05"), dueDate: new Date("2026-11-05") };
  const { default: Page } = load<{ default: (props: unknown) => Promise<Element> }>("../../../app/(app)/finanzas/cuentas-por-cobrar/[receivableId]/page.tsx", {
    ...env.dependencies,
    react: { Suspense: "Suspense" },
    "next/link": { default: "Link" },
    "next/headers": { cookies: async () => ({ get: () => undefined }) },
    "next/navigation": { redirect: () => assert.fail("Unexpected redirect"), notFound: () => assert.fail("Unexpected 404") },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["OWNER"] } }) },
    "@/lib/viewport-hint-cookie": { parseViewportHint: () => null, isReceivablesFieldViewport: () => false },
    "@bloqer/config": { isStorageConfigured: () => false },
    "@bloqer/services": {
      getCompanyReceivableById: async () => obligation,
      canEditCompanyAr: (roles: string[]) => roles.includes("OWNER"),
      listCollectionsByReceivable: async () => [],
      listEntityDocuments: async () => [],
      getTenantModuleGate: async () => ({ isEnabled: () => false }),
      listSelectableTreasuryAccounts: () => assert.fail("Treasury must not be queried"),
    },
    "../actions": { cancelCompanyReceivableAction: () => assert.fail("Reading cannot mutate"), cancelCompanyCollectionAction: () => assert.fail("Reading cannot mutate") },
  });
  const tree = await Page({ params: Promise.resolve({ receivableId: "receivable" }), searchParams: Promise.resolve({ cobrar: "1" }) });
  assert.match(JSON.stringify(tree), /Tesorería no está disponible/);
  assert.equal(elements(tree, "RegisterCompanyCollectionDialog").length, 0);
});
