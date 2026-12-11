import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as utils from "@bloqer/utils";
import * as domain from "@bloqer/domain";
import * as money from "../../../lib/format-money";
import * as options from "../../../lib/searchable-options";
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
  runInNewContext(compiled, { exports, FormData: Fields, URLSearchParams, require(name: string) {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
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

test("the project invoice lists retain their own read and note actions with restricted creation sources", async () => {
  const env = environment();
  let roles: domain.UserRole[] = ["PROJECT_FINANCE"];
  const services = {
    getProjectShellInfo: async () => ({ companyId: "company" }),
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
      getTenantModuleGate: async () => ({ isEnabled: () => true }),
      canViewProcurementProjectArea: (role: domain.UserRole[]) => domain.can(role, "VIEW", "PROCUREMENT"),
      listAllContacts: () => assert.fail("header editing must not list suppliers"),
      listLinkablePurchaseOrders: () => assert.fail("orders are restricted"),
      listProcurementWbsOptions: () => assert.fail("procurement items are restricted"),
    },
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: { tenantId: "tenant", companyId: "company", roles: ["TREASURER"] } }) },
    "@/lib/date-input": { toDateInput },
    "@/app/(app)/ayuda/demo-factura-dos-ordenes/demo-environment": {},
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
    env.dependencies[kind === "payment" ? "@/app/(app)/proyectos/[id]/cuentas-por-pagar/actions" : "@/app/(app)/proyectos/[id]/cobranzas/actions"] = kind === "payment" ? { createPaymentAction: action } : { createCollectionAction: action };
    env.dependencies[kind === "payment" ? "@/app/(app)/finanzas/cuentas-por-pagar/actions" : "@/app/(app)/finanzas/cuentas-por-cobrar/actions"] = {};
    const loaded = load<Record<string, (props: Record<string, unknown>) => Element>>(kind === "payment" ? "../../ap/components/payment-form.tsx" : "../../collections/components/collection-form.tsx", env.dependencies);
    const Form = loaded[kind === "payment" ? "PaymentForm" : "CollectionForm"]!;
    const props = { projectId: "project", [`${kind === "payment" ? "payable" : "receivable"}Id`]: "obligation", [`${kind === "payment" ? "payable" : "receivable"}Balance`]: "100.00", [`${kind === "payment" ? "payable" : "receivable"}Currency`]: "USD", accounts: [{ id: "account", name: "USD", currency: "USD" }], onPendingChange: (value: boolean) => pending.push(value) };
    let tree = env.render(() => Form(props));
    set(tree, "Select", "account"); set(tree, "ManualFxField", "1200.123456");
    tree = env.render(() => Form(props));
    submit(tree, { amount: "25", paymentDate: "2026-11-05", collectionDate: "2026-11-05", reference: "REF" });
    submit(tree, { amount: "25" });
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
  });
}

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
