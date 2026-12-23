import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { can } from "@bloqer/domain";
import { procurementDocumentReview } from "@bloqer/validators";
import type { WbsOption } from "../components/purchase-order-lines-editor";
import * as purchaseEntryAccess from "./purchase-entry-access";

type Props = Record<string, unknown>;
type Node = { type: string | ((props: Props) => Promise<Node>); props: Props };
const jsx = (type: Node["type"], props: Props): Node => ({ type, props });
const components = new Proxy({}, { get: (_, key) => String(key) });
function find(tree: unknown, name: string): Node | undefined {
  if (Array.isArray(tree)) return tree.map((entry) => find(entry, name)).find(Boolean);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return;
  const node = tree as Node;
  if ((typeof node.type === "string" ? node.type : node.type.name) === name) return node;
  return find(Object.values(node.props), name);
}

function fixture(companyId: string | null, projectCompany: string | null, inventory = true, status = "ACTIVE", orderCompany = projectCompany) {
  const tenantCtx = { tenantId: "tenant", companyId, roles: ["PROJECT_MANAGER"] };
  const reads: unknown[] = [];
  const wbsOptions: WbsOption[] = [];
  class ServiceError extends Error {}
  const services = {
    ServiceError, canEditPurchaseOrders: () => true, canEditPurchaseRequests: () => true,
    getProjectShellInfo: async () => ({ companyId: projectCompany, name: "Edificio Norte", status }),
    getPurchaseOrderById: async () => ({ id: "order", projectId: "project", companyId: orderCompany, status: "DRAFT", updatedAt: new Date() }),
    getCompanyById: async (id: string, ctx: Props) => {
      assert.equal(ctx.companyId, id);
      assert.equal(ctx.tenantId, "tenant");
      reads.push(id);
      return { name: id, legalName: "Empresa " + id };
    },
    listPurchaseOrdersByProject: async () => [{ code: "OC-007" }],
    getTenantModuleGate: async () => ({ isEnabled: (key: string) => key !== "INVENTORY" || inventory }),
    listProcurementSuppliers: async (_: unknown, ctx: Props) => { reads.push(ctx.companyId); return [{ id: "supplier" }]; },
    listProcurementWbsOptions: async (projectId: string, ctx: Props) => {
      assert.equal(projectId, "project");
      assert.equal(ctx.tenantId, "tenant");
      reads.push(ctx.companyId);
      return wbsOptions;
    },
    listProducts: async (_: unknown, ctx: Props) => {
      reads.push(ctx.companyId);
      return { data: [{ id: "own", companyId: "A" }, { id: "shared", companyId: null }, { id: "foreign", companyId: "B" }] };
    },
    getCompanyProcurementSettingsForProject: async (_: unknown, ctx: Props) => { reads.push(ctx.companyId); return {}; },
  };
  function load(file: string) {
    const source = readFileSync(new URL(`../../../app/(app)/proyectos/[id]/ordenes-compra/${file}`, import.meta.url), "utf8");
    const code = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const exports: Record<string, (props: Props) => Promise<Node>> = {};
    runInNewContext(code, { exports, require(name: string) {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "next/navigation") return { redirect(url: string) { throw new Error(url); }, notFound() { throw new Error("404"); } };
      if (name === "@/lib/auth") return { getCurrentUser: async () => ({ tenantCtx, session: { user: { id: "actor" } } }) };
      if (name === "@/lib/searchable-options") return { toContactPickerOption: (value: unknown) => value };
      if (name === "@bloqer/domain") return { can };
      if (name === "@bloqer/validators") return { procurementDocumentReview };
      if (name === "@bloqer/services") return services;
      if (name.endsWith("/new-order-options")) return load("new-order-options.ts");
      if (name.endsWith("/lib/purchase-entry-access")) return purchaseEntryAccess;
      return components;
    } });
    return exports;
  }
  const open = (file: string) => load(file).default!({ params: Promise.resolve({ id: "project", poId: "order" }), searchParams: Promise.resolve({ create: "1" }) });
  return { list: () => open("page.tsx"), create: () => open("nueva/page.tsx"), edit: () => open("[poId]/editar/page.tsx"), reads, services, ServiceError, wbsOptions };
}

test("GA-AG-06-049 creation and editing supply the same direct and material references from the scoped obra", async () => {
  const f = fixture("A", null, true, "ACTIVE", "A");
  f.wbsOptions.push({
    id: "wbs", code: "1", name: "Pisos", budgetName: "Base", budgetCurrency: "ARS",
    budgetUnit: "m2", budgetUnitCost: "37000", directUnitCost: "45000", availableSaldo: "100",
    materialReferences: [{ id: "sand", productId: null, description: "Arena", unit: "m3", unitCost: "15", purchasable: true }],
  });
  const create = find(await f.create(), "PurchaseOrderForm")!;
  const edit = find(await f.edit(), "PurchaseOrderEditForm")!;
  for (const form of [create, edit]) {
    assert.deepEqual(form.props.wbsOptions, f.wbsOptions);
    assert.deepEqual(Array.from(form.props.productOptions as Props[], p => p.id), ["own", "shared"]);
  }
  assert.deepEqual(f.reads, Array(9).fill("A"));
});

test("GA-AG-06-049 the edit page rejects a different project or company before loading any pickers", async () => {
  const otherProject = fixture("A", "A");
  const order = await otherProject.services.getPurchaseOrderById();
  otherProject.services.getPurchaseOrderById = async () => ({ ...order, projectId: "other" });
  for (const f of [otherProject, fixture("A", null, true, "ACTIVE", "B"), fixture(null, "A", true, "ACTIVE", "B")]) {
    await assert.rejects(f.edit(), /404/);
    assert.deepEqual(f.reads, []);
  }
  const shared = fixture(null, null, true, "ACTIVE", "B");
  const edit = find(await shared.edit(), "PurchaseOrderEditForm")!;
  assert.deepEqual(Array.from(edit.props.productOptions as Props[], p => p.id), ["shared", "foreign"]);
  assert.deepEqual(shared.reads, Array(4).fill("B"));
});

test("inactive projects keep order history but reject direct links to create and edit before loading pickers", async () => {
  for (const status of ["DRAFT", "ON_HOLD", "COMPLETED", "CANCELLED"]) {
    const f = fixture("A", "A", true, status);
    const list = await f.list();
    assert.ok(find(list, "PurchaseOrderListFilters"));
    assert.equal(find(list, "NewOrderAction"), undefined);
    assert.match(String(find(list, "p")?.props.children), /La obra no está activa/);
    await assert.rejects(f.create(), /\/proyectos\/project\/ordenes-compra$/);
    await assert.rejects(f.edit(), /\/proyectos\/project\/ordenes-compra\/order$/);
    assert.deepEqual(f.reads, []);
  }
});

test("a shared project without a company keeps the order list and blocks both creation entries", async () => {
  const f = fixture(null, null);
  const list = await f.list();
  assert.ok(find(list, "PurchaseOrderListFilters"));
  assert.equal(find(list, "NewOrderAction"), undefined);
  assert.match(String(find(list, "p")?.props.children), /acceso asociado a una empresa/);
  await assert.rejects(f.create(), /\/proyectos\/project\/ordenes-compra$/);
  assert.deepEqual(f.reads, []);
});

test("GA-AG-06-073 unavailable project or budget picker preserves order history, hides broken links and skips sensitive reads", async () => {
  for (const [missing, label] of [["PROJECTS", "Proyectos"], ["BUDGETS", "Presupuestos"]] as const) {
    const f = fixture("A", null, true, "ACTIVE", "A");
    f.services.getTenantModuleGate = async () => ({ isEnabled: (key: string) => key !== missing });
    const list = await f.list();
    assert.ok(find(list, "PurchaseOrderListFilters"));
    assert.equal(find(list, "NewOrderAction"), undefined);
    assert.equal(JSON.stringify(list).includes("/proyectos/project/compras"), missing !== "PROJECTS");
    assert.match(String(find(list, "p")?.props.children), new RegExp(label));
    const direct = await f.create();
    assert.equal(find(direct, "PurchaseOrderForm"), undefined);
    assert.match(String(find(direct, "p")?.props.children), new RegExp(label));
    await assert.rejects(f.edit(), /\/proyectos\/project\/ordenes-compra\/order$/);
    assert.deepEqual(f.reads, []);
  }
});

test("the manager can open direct orders using the project company and scoped products without Directory", async () => {
  const f = fixture(null, "A");
  const list = await f.list();
  assert.deepEqual(f.reads, []);
  const action = find(list, "NewOrderAction")!;
  assert.equal(typeof action.type, "function");
  if (typeof action.type !== "function") return;
  const dialog = await action.type(action.props);
  assert.equal(dialog.props.defaultOpen, true);
  assert.equal(dialog.props.companyName, "Empresa A");
  assert.equal(dialog.props.projectName, "Edificio Norte");
  const page = await f.create();
  assert.equal(find(page, "ProjectPageHeader")!.props.subtitle, "Empresa A · Edificio Norte");
  const pageForm = find(page, "PurchaseOrderForm")!;
  for (const form of [dialog, pageForm]) {
    assert.equal((form.props.draftActor as Props).actorUserId, "actor");
    assert.equal((form.props.draftActor as Props).tenantId, "tenant");
    assert.equal(form.props.companyId, "A");
    assert.equal(form.props.canCreateRequest, true);
    assert.deepEqual(Array.from(form.props.productOptions as Props[], p => p.id), ["own", "shared"]);
  }
  assert.deepEqual(f.reads, Array(10).fill("A"));
});

test("the shared project uses the selected company without Inventory and a picker error cannot redirect the list", async () => {
  const f = fixture("A", null, false);
  const form = find(await f.create(), "PurchaseOrderForm")!;
  assert.equal((form.props.productOptions as Props[]).length, 0);
  assert.deepEqual(f.reads, ["A", "A", "A", "A"]);
  f.services.listProcurementSuppliers = async () => { throw new f.ServiceError(); };
  const list = await f.list();
  assert.ok(find(list, "PurchaseOrderListFilters"));
  const action = find(list, "NewOrderAction")!;
  if (typeof action.type !== "function") assert.fail("missing creation control");
  assert.equal((await action.type(action.props)).props.role, "status");
  f.services.listProcurementSuppliers = async () => { throw Object.assign(new f.ServiceError("private"), { code: "FORBIDDEN" }); };
  const stale = await f.create();
  assert.match(String(find(stale, "p")?.props.children), /permisos/);
  assert.doesNotMatch(JSON.stringify(stale), /private|Volvé a cargar/);
  assert.equal(find(stale, "PurchaseOrderForm"), undefined);
});

test("a direct order entry must not offer the request path to a user who cannot create requests", async () => {
  const f = fixture("B", null);
  f.services.canEditPurchaseRequests = () => false;
  const form = find(await f.create(), "PurchaseOrderForm")!;
  assert.equal(form.props.companyId, "B");
  assert.equal(form.props.canCreateRequest, false);
});
