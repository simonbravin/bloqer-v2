import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as domain from "@bloqer/domain";
import * as utils from "@bloqer/utils";
import * as validators from "@bloqer/validators";
import * as money from "../../../lib/format-money";
import * as draftCreation from "../../ap/lib/supplier-invoice-draft-creation";

type Element = { type: unknown; props: Record<string, unknown> };
type ActionResult = { ok?: true; id?: string; error?: string; data?: unknown[]; total?: number };
type Action = (...args: unknown[]) => Promise<ActionResult>;
const jsx = (type: unknown, props: Record<string, unknown>): Element => ({ type, props });
const components = new Proxy({}, { get: (_, name) => String(name) });
function elements(tree: unknown, type: string): Element[] {
  if (Array.isArray(tree)) return tree.flatMap((node) => elements(node, type));
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [...(node.type === type ? [node] : []), ...Object.values(node.props).flatMap((value) => elements(value, type))];
}
function load<T>(path: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const compiled = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  runInNewContext(compiled, { exports, ...globals, require(name: string) {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    if (name.startsWith("@/components/")) return components;
    assert.fail(`Unexpected dependency ${name}`);
  } });
  return exports as T;
}
class ServiceError extends Error { constructor(readonly code: string, message: string) { super(message); } }
const actor = { actorUserId: "actor", tenantId: "tenant", activeCompanyId: "company" };
const key = "1122aaaa-0011-4111-8111-aaaaaaaaaaaa";
const creditAttempt = { ...actor, companyId: "company", projectId: null, parentSupplierInvoiceId: "parent",
  kind: "CREDIT_NOTE", idempotencyKey: key };

test("T40 remounts the supplier note picker and amount when session, company, project, parent or kind changes", () => {
  const ctx = { actorUserId: "actor", tenantId: "tenant", companyId: "company" };
  const identity = draftCreation.supplierNoteDialogIdentity;
  const original = identity(ctx, "company", "project", "parent");
  assert.deepEqual(original.actor, actor);
  const first = original.keyFor("CREDIT_NOTE");
  assert.equal(first, identity({ ...ctx }, "company", "project", "parent").keyFor("CREDIT_NOTE"));
  const keys = [
    first,
    original.keyFor("DEBIT_NOTE"),
    identity({ ...ctx, actorUserId: "other" }, "company", "project", "parent").keyFor("CREDIT_NOTE"),
    identity({ ...ctx, tenantId: "other" }, "company", "project", "parent").keyFor("CREDIT_NOTE"),
    identity({ ...ctx, companyId: null }, "company", "project", "parent").keyFor("CREDIT_NOTE"),
    identity({ ...ctx, companyId: null }, "other", "project", "parent").keyFor("CREDIT_NOTE"),
    identity(ctx, "company", null, "parent").keyFor("CREDIT_NOTE"),
    identity(ctx, "company", "other", "parent").keyFor("CREDIT_NOTE"),
    identity(ctx, "company", "project", "other").keyFor("CREDIT_NOTE"),
    identity(ctx, "company", "project", null).keyFor("CREDIT_NOTE"),
    identity(ctx, "company", null, null).keyFor("CREDIT_NOTE"),
  ];
  assert.equal(new Set(keys).size, keys.length);
});

function actionEnvironment(services: Record<string, unknown>) {
  const invalidated: string[] = [];
  const ctx = { actorUserId: "actor", tenantId: "tenant", companyId: "company", roles: ["OWNER"] };
  const dependencies: Record<string, unknown> = {
    "@bloqer/services": { ServiceError, canEditCompanyAp: (roles: string[]) => roles.includes("OWNER"), ...services },
    "@bloqer/domain": domain,
    "@bloqer/validators": validators,
    "@/features/ap/lib/supplier-invoice-draft-creation": draftCreation,
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "actor" } }, tenantCtx: ctx }) },
    "next/navigation": { redirect: () => assert.fail("Unexpected redirect") },
    "next/cache": { revalidatePath: (path: string) => invalidated.push(path) },
  };
  dependencies["@/lib/revalidate-project-paths"] = load("../../../lib/revalidate-project-paths.ts", dependencies);
  return { dependencies, invalidated, ctx };
}

for (const area of ["Sales", "Supplier"] as const) {
  const route = area === "Sales" ? "facturas" : "facturas-proveedor";
  const companyGetter = `getCompany${area}InvoiceById`;
  const referenceField = `referenced${area}InvoiceId`;
  const note = { id: "note", [referenceField]: "parent" };
  const actionsPath = `../../../app/(app)/finanzas/${route}/actions.ts`;

  test(`${area}: parent search uses only issued company invoices and keeps the serialized balance`, async () => {
    const env = actionEnvironment({
      [`listCompany${area}Invoices`]: async (ctx: unknown, filters: Record<string, unknown>) => {
        assert.deepEqual(JSON.parse(JSON.stringify(ctx)), env.ctx);
        assert.equal(filters.documentKind, "INVOICE");
        assert.equal(filters.status, "ISSUED");
        assert.equal(filters.page, 2);
        assert.equal(filters.pageSize, 10);
        assert.equal(filters.search, "FAC-123");
        return { data: [{ id: "parent", code: "FAC-123", clientName: "Cliente", supplierName: "Proveedor", currency: "USD", receivable: { balanceDue: "30.25" }, payable: { balanceDue: "30.25" } }], total: 11 };
      },
    });
    const actions = load<Record<string, Action>>(actionsPath, env.dependencies);
    const result = await actions[`listCompany${area}NoteParentsAction`]!("FAC-123", 2);
    assert.equal(result.total, 11);
    assert.deepEqual(JSON.parse(JSON.stringify(result.data)), [{ id: "parent", code: "FAC-123", contactName: area === "Sales" ? "Cliente" : "Proveedor", currency: "USD", balanceDue: "30.25" }]);
    assert.deepEqual(env.invalidated, []);
  });

  test(`${area}: corporate NC creation forwards the chosen partial amount and refreshes parent and note`, async () => {
    const calls: unknown[][] = [];
    const env = actionEnvironment({
      [companyGetter]: async (id: string) => { assert.equal(id, "parent"); return { id }; },
      [`create${area}CreditNoteFromInvoice`]: async (...args: unknown[]) => { calls.push(args); return note; },
    });
    const actions = load<Record<string, Action>>(actionsPath, env.dependencies);
    const result = await actions[`createCompany${area}CreditNoteFromInvoiceAction`]!("parent",
      { amount: "12.34", ...(area === "Supplier" ? { attempt: creditAttempt } : {}) });
    assert.equal(result.id, "note");
    const input = calls[0]![0] as { lines: { unitPrice: string }[] };
    assert.equal(input.lines[0]!.unitPrice, "12.34");
    if (area === "Supplier") assert.equal((calls[0]![0] as { idempotencyKey: string }).idempotencyKey, key);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0]![1])), env.ctx);
    for (const path of [`/finanzas/${route}/parent`, `/finanzas/${route}/note`, "/finanzas"]) assert.ok(env.invalidated.includes(path), path);
  });

  for (const operation of ["issue", "cancel"] as const) {
    test(`${area}: ${operation} NC enforces corporate scope and refreshes the affected parent balance`, async () => {
      const env = actionEnvironment({
        [companyGetter]: async () => note,
        [`${operation}${area}CreditNote`]: async (_id: string, _ctx: unknown, scope: unknown, reason?: string) => {
          assert.equal(scope, null);
          if (operation === "cancel") assert.equal(reason, "Duplicado");
          return note;
        },
      });
      const actions = load<Record<string, Action>>(actionsPath, env.dependencies);
      const result = await actions[`${operation}Company${area}CreditNoteAction`]!("note", "Duplicado");
      assert.equal(result.ok, true);
      for (const path of [`/finanzas/${route}/parent`, `/finanzas/${route}/note`]) assert.ok(env.invalidated.includes(path), path);
    });
  }

  test(`${area}: a project or foreign-company parent cannot reach corporate note creation`, async () => {
    let writes = 0;
    const env = actionEnvironment({
      [companyGetter]: async () => { throw new ServiceError("FORBIDDEN", "Empresa únicamente"); },
      [`create${area}CreditNoteFromInvoice`]: async () => { writes++; return note; },
    });
    const actions = load<Record<string, Action>>(actionsPath, env.dependencies);
    const result = await actions[`createCompany${area}CreditNoteFromInvoiceAction`]!("project-invoice", { amount: "10.00",
      ...(area === "Supplier" ? { attempt: { ...creditAttempt, parentSupplierInvoiceId: "project-invoice" } } : {}) });
    assert.equal(result.error, "Empresa únicamente");
    assert.equal(writes, 0);
    assert.deepEqual(env.invalidated, []);
  });

  test(`${area}: ND creates a referenced draft and emits it strictly in corporate scope`, async () => {
    const env = actionEnvironment({
      [companyGetter]: async () => note,
      [`create${area}DebitNoteFromInvoice`]: async (input: Record<string, unknown>) => {
        assert.equal(input[`parent${area}InvoiceId`], "parent");
        return note;
      },
      [`issue${area}DebitNote`]: async (id: string, _ctx: unknown, scope: unknown) => {
        assert.equal(id, "note");
        assert.equal(scope, null);
        return note;
      },
    });
    const actions = load<Record<string, Action>>(actionsPath, env.dependencies);
    assert.equal((await actions[`createCompany${area}DebitNoteFromInvoiceAction`]!("parent",
      ...(area === "Supplier" ? [{ ...creditAttempt, kind: "DEBIT_NOTE" }] : []))).id, "note");
    assert.equal((await actions[`issueCompany${area}DebitNoteAction`]!("note")).ok, true);
    assert.ok(env.invalidated.includes(`/finanzas/${route}/parent`));
  });
}

for (const area of ["Sales", "Supplier"] as const) {
  const route = area === "Sales" ? "facturas" : "facturas-proveedor";
  const listService = area === "Sales" ? "listInvoicesByProject" : "listSupplierInvoicesByProject";
  const path = `../../../app/(app)/proyectos/[id]/${route}/actions.ts`;

  test(`${area}: project reference picker queries issued invoices in the selected project with current debt`, async () => {
    const env = actionEnvironment({
      [listService]: async (projectId: string, ctx: unknown, filters: Record<string, unknown>) => {
        assert.equal(projectId, "project");
        assert.deepEqual(JSON.parse(JSON.stringify(ctx)), env.ctx);
        assert.deepEqual(JSON.parse(JSON.stringify(filters)), {
          status: "ISSUED",
          documentKind: "INVOICE",
          ...(area === "Supplier" ? { excludeConsolidated: true } : {}),
          search: "12",
          page: 2,
          pageSize: 10,
        });
        return { data: [{ id: "parent", code: "FAC-12", clientName: "Cliente", supplierName: "Proveedor", currency: "ARS", payable: { balanceDue: "70.00" } }], total: 11 };
      },
      getReceivableBySalesInvoiceId: async (id: string, _ctx: unknown, projectId: string) => {
        assert.equal(id, "parent"); assert.equal(projectId, "project");
        return { balanceDue: "70.00" };
      },
    });
    const actions = load<Record<string, Action>>(path, env.dependencies);
    const result = await actions[`listProject${area}NoteParentsAction`]!("project", " 12 ", 2);
    assert.equal(result.total, 11);
    assert.deepEqual(JSON.parse(JSON.stringify(result.data)), [{ id: "parent", code: "FAC-12", contactName: area === "Sales" ? "Cliente" : "Proveedor", currency: "ARS", balanceDue: "70.00" }]);
    assert.deepEqual(env.invalidated, []);
  });

  test(`${area}: a denied project returns no reference invoices`, async () => {
    const env = actionEnvironment({ [listService]: async () => { throw new ServiceError("FORBIDDEN", "Sin acceso al proyecto"); } });
    const actions = load<Record<string, Action>>(path, env.dependencies);
    const result = await actions[`listProject${area}NoteParentsAction`]!("foreign-project", "");
    assert.equal(result.error, "Sin acceso al proyecto");
    assert.equal(result.data, undefined);
  });
}

for (const operation of ["issueSupplierCreditNote", "issueSupplierDebitNote", "cancelSupplierCreditNote"] as const) {
  test(`${operation}: project note refreshes its parent balance and related notes`, async () => {
    const env = actionEnvironment({ [operation]: async (id: string, _ctx: unknown, projectId: string) => {
      assert.equal(projectId, "project");
      return { id, referencedSupplierInvoiceId: "parent" };
    } });
    const actions = load<Record<string, Action>>("../../../app/(app)/proyectos/[id]/facturas-proveedor/actions.ts", env.dependencies);
    const result = await actions[`${operation}Action`]!("note", "project", "Duplicado");
    assert.equal(result.ok, true);
    for (const id of ["note", "parent"]) assert.ok(env.invalidated.includes(`/proyectos/project/facturas-proveedor/${id}`));
  });
}

function uiEnvironment(stored = new Map<string, string>()) {
  const slots: unknown[] = [], effects: (() => void)[] = [], transitions: Promise<unknown>[] = [];
  const timers = new Map<number, () => void>(), navigation: string[] = [];
  let index = 0, timerId = 0;
  const react = {
    useState(initial: unknown) {
      const i = index++; if (!(i in slots)) slots[i] = initial;
      return [slots[i], (next: unknown) => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }];
    },
    useRef(initial: unknown) { const i = index++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
    useId: () => `test-${index++}`,
    useMemo(factory: () => unknown, deps: unknown[]) {
      const i = index++, old = slots[i] as { deps: unknown[]; result: unknown } | undefined;
      if (old && deps.every((value, position) => Object.is(value, old.deps[position]))) return old.result;
      const result = factory(); slots[i] = { deps, result }; return result;
    },
    useSyncExternalStore(_subscribe: unknown, snapshot: () => unknown) { return snapshot(); },
    useCallback: (callback: unknown) => callback,
    useEffect(callback: () => (() => void) | void, deps: unknown[]) {
      const i = index++, old = slots[i] as { deps: unknown[]; cleanup?: () => void } | undefined;
      if (old && deps.every((value, position) => Object.is(value, old.deps[position]))) return;
      effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: callback() }; });
    },
    useTransition() {
      const [pending, setPending] = react.useState(false);
      return [pending, (callback: () => Promise<unknown>) => {
        (setPending as (next: boolean) => void)(true);
        transitions.push(Promise.resolve(callback()).finally(() => (setPending as (next: boolean) => void)(false)));
      }];
    },
  };
  const dependencies: Record<string, unknown> = {
    react, "@bloqer/domain": domain, "@bloqer/utils": utils, "@/lib/format-money": money,
    "next/navigation": { useRouter: () => ({ push: (href: string) => navigation.push(href) }) },
    sonner: { toast: { error() {} } },
  };
  dependencies["@/hooks/use-operational-action"] = load("../../../hooks/use-operational-action.ts", dependencies);
  const manual = load("../../../lib/manual-draft-attempt.ts", {}, {
    crypto: { randomUUID: () => key },
    window: { localStorage: {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
      removeItem: (k: string) => stored.delete(k),
    } },
  });
  dependencies["@/lib/use-manual-draft-attempt"] = load("../../../lib/use-manual-draft-attempt.ts", {
    react, "./manual-draft-attempt": manual,
  });
  const globals = {
    setTimeout: (callback: () => void) => { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout: (id: number) => timers.delete(id),
  };
  return {
    dependencies, globals, navigation,
    render<T>(component: () => T) { index = 0; const result = component(); for (const effect of effects.splice(0)) effect(); return result; },
    async flush() { for (const [id, callback] of timers) { timers.delete(id); callback(); } await setImmediate(); },
    async settle() { await Promise.all(transitions.splice(0)); },
  };
}

for (const scope of ["company-ar", "company-ap", "project-ar", "project-ap"] as const) {
  const isProject = scope.startsWith("project-");
  test(`${scope}: parent picker searches and selects the invoice before exposing note creation`, async () => {
    const env = uiEnvironment(), calls: unknown[][] = [];
    const list = async (...args: unknown[]) => { calls.push(args); return { data: [{ id: "parent", code: "FAC", contactName: "Contacto", currency: "USD", balanceDue: "30.25" }], total: 11 }; };
    env.dependencies["@/app/(app)/finanzas/facturas/actions"] = { listCompanySalesNoteParentsAction: scope === "company-ar" ? list : () => assert.fail("Wrong company scope") };
    env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] = { listCompanySupplierNoteParentsAction: scope === "company-ap" ? list : () => assert.fail("Wrong company scope") };
    env.dependencies["@/app/(app)/proyectos/[id]/facturas/actions"] = { listProjectSalesNoteParentsAction: scope === "project-ar" ? list : () => assert.fail("Wrong project scope") };
    env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] = { listProjectSupplierNoteParentsAction: scope === "project-ap" ? list : () => assert.fail("Wrong project scope") };
    env.dependencies["./create-fiscal-note-dialog"] = { CreateFiscalNoteDialog: "CreateFiscalNoteDialog" };
    const { NewFiscalNoteDialog } = load<{ NewFiscalNoteDialog: (props: unknown) => Element }>("../components/new-fiscal-note-dialog.tsx", env.dependencies, env.globals);
    const render = () => env.render(() => NewFiscalNoteDialog({ kind: "CREDIT_NOTE", scope, ...(isProject ? { projectId: "project" } : {}) }));
    assert.equal(render().props.parentInvoiceId, "");
    (render().props.onOpenChange as (next: boolean) => void)(true);
    render(); await env.flush();
    const next = elements(render().props.parentSelector, "Button").find((node) => node.props.children === "Siguiente")!;
    (next.props.onClick as () => void)();
    render(); await env.flush();
    (elements(render().props.parentSelector, "Input")[0]!.props.onChange as (event: unknown) => void)({ target: { value: "FAC" } });
    render(); await env.flush();
    assert.deepEqual(calls, isProject ? [["project", "", 1], ["project", "", 2], ["project", "FAC", 1]] : [["", 1], ["", 2], ["FAC", 1]]);
    const candidate = elements(render().props.parentSelector, "Button")[0]!;
    (candidate.props.onClick as () => void)();
    const selected = render();
    assert.deepEqual(JSON.parse(JSON.stringify(selected.props.scope)), isProject ? { type: scope, projectId: "project" } : { type: scope });
    assert.equal(selected.props.parentInvoiceId, "parent");
    assert.equal(selected.props.currency, "USD");
    assert.equal(selected.props.openBalance, "30.25");
    let prevented = false;
    (elements(selected.props.parentSelector, "Input")[0]!.props.onKeyDown as (event: unknown) => void)({ key: "Enter", preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
  });

  test(`${scope}: NC blocks missing parents and excess amounts, then sends a single partial application`, async () => {
    const env = uiEnvironment(), calls: unknown[][] = [];
    let finish!: (result: { id: string }) => void;
    const request = new Promise<{ id: string }>((resolve) => { finish = resolve; });
    const create = (...args: unknown[]) => { calls.push(args); return request; };
    env.dependencies["@/app/(app)/proyectos/[id]/facturas/actions"] = { createSalesCreditNoteFromInvoiceAction: create };
    env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] = { createSupplierCreditNoteFromInvoiceAction: create };
    env.dependencies["@/app/(app)/finanzas/facturas/actions"] = { createCompanySalesCreditNoteFromInvoiceAction: create };
    env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] = { createCompanySupplierCreditNoteFromInvoiceAction: create };
    const { CreateFiscalNoteDialog } = load<{ CreateFiscalNoteDialog: (props: unknown) => Element }>("../components/create-fiscal-note-dialog.tsx", env.dependencies);
    const props = { kind: "CREDIT_NOTE", parentInvoiceId: "", parentCode: "FAC", currency: "ARS", openBalance: "30.25",
      ...(scope.endsWith("-ap") ? { supplierActor: actor, supplierCompanyId: "company" } : {}),
      scope: { type: scope, ...(isProject ? { projectId: "project" } : {}) } };
    const render = () => env.render(() => CreateFiscalNoteDialog(props));
    const submit = () => { (elements(render(), "form")[0]!.props.onSubmit as (event: unknown) => void)({ preventDefault() {} }); };
    (elements(render(), "Dialog")[0]!.props.onOpenChange as (next: boolean) => void)(true);
    submit(); assert.equal(calls.length, 0);
    props.parentInvoiceId = "parent"; render();
    const setAmount = (value: string) => { (elements(render(), "DecimalInput")[0]!.props.onValueChange as (value: string) => void)(value); };
    setAmount("30.26"); submit(); assert.equal(calls.length, 0);
    setAmount("12.34"); submit(); submit();
    await setImmediate();
    assert.equal(calls.length, 1);
    const payload = { amount: "12.34", ...(scope.endsWith("-ap")
      ? { attempt: { ...creditAttempt, projectId: isProject ? "project" : null } } : {}) };
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), isProject ? ["parent", "project", payload] : ["parent", payload]);
    assert.equal(elements(render(), "fieldset")[0]!.props.disabled, true);
    (elements(render(), "Dialog")[0]!.props.onOpenChange as (next: boolean) => void)(false);
    assert.equal(elements(render(), "Dialog")[0]!.props.open, true);
    finish({ id: "note" }); await env.settle();
    assert.deepEqual(env.navigation, [`${isProject ? "/proyectos/project" : "/finanzas"}/${scope.endsWith("-ap") ? "facturas-proveedor" : "facturas"}/note`]);
  });
}

for (const projectId of [null, "project"]) {
  const actionPath = projectId ? "../../../app/(app)/proyectos/[id]/facturas-proveedor/actions.ts"
    : "../../../app/(app)/finanzas/facturas-proveedor/actions.ts";
  const prefix = projectId ? "" : "Company";

  test(`T40 supplier notes bind the current actor, company, parent and project · ${prefix || "Project"}`, async () => {
    const calls: unknown[] = [];
    const attempt = { ...creditAttempt, projectId };
    const saved = { id: key, companyId: "company", projectId, documentKind: "CREDIT_NOTE",
      referencedSupplierInvoiceId: "parent", createdBy: "actor", idempotencyKey: null };
    const env = actionEnvironment({
      [`get${prefix}SupplierInvoiceById`]: async (id: string) => id === key ? saved : { id: "parent" },
      createSupplierCreditNoteFromInvoice: async (input: unknown) => { calls.push(input); return saved; },
    });
    const create = load<Record<string, Action>>(actionPath, env.dependencies)[`create${prefix}SupplierCreditNoteFromInvoiceAction`]!;
    const { verifySupplierNoteAction: verify } = load<{ verifySupplierNoteAction: Action }>(
      "../../../app/(app)/finanzas/facturas-proveedor/actions.ts", env.dependencies);
    const send = (data: unknown) => create("parent", ...(projectId ? [projectId] : []), { amount: "12.34", attempt: data });
    for (const invalid of [undefined, ...["actorUserId", "tenantId", "companyId", "activeCompanyId", "projectId", "kind", "parentSupplierInvoiceId",
      "idempotencyKey"].map(field => ({ ...attempt, [field]: "changed" }))]) {
      assert.ok((await send(invalid)).error);
    }
    assert.equal(calls.length, 0);
    assert.equal((await send(attempt)).id, key);
    assert.equal((await verify({ ...attempt, idempotencyKey: key.toUpperCase() })).id, key);
    assert.ok((await verify({ ...attempt, actorUserId: "other" })).error);
    assert.ok((await verify({ ...attempt, parentSupplierInvoiceId: "other" })).error);
    saved.createdBy = "other";
    assert.ok((await verify(attempt)).error);
    assert.equal(calls.length, 1);
  });

  for (const kind of ["CREDIT_NOTE", "DEBIT_NOTE"]) {
    test(`T40 ${kind} recovers a lost response after reload without submitting again · ${prefix || "Project"}`, async () => {
      const stored = new Map<string, string>();
      const calls: unknown[] = [], checks: unknown[] = [];
      const expected = { ...creditAttempt, kind, projectId };
      const create = async (...args: unknown[]) => {
        calls.push(args.at(-1)); throw new Error("Offline");
      };
      const verify = async (attempt: unknown) => { checks.push(attempt); return { id: key }; };
      const mount = () => {
        const env = uiEnvironment(stored);
        for (const root of ["finanzas", "proyectos/[id]"]) {
          env.dependencies[`@/app/(app)/${root}/facturas/actions`] = {};
          env.dependencies[`@/app/(app)/${root}/facturas-proveedor/actions`] = {
            [`create${prefix}SupplierCreditNoteFromInvoiceAction`]: create,
            [`create${prefix}SupplierDebitNoteFromInvoiceAction`]: create,
            verifySupplierNoteAction: verify,
          };
        }
        const { CreateFiscalNoteDialog } = load<{ CreateFiscalNoteDialog: (props: unknown) => Element }>(
          "../components/create-fiscal-note-dialog.tsx", env.dependencies);
        const props = { kind, supplierActor: actor, supplierCompanyId: "company", parentInvoiceId: "parent", parentCode: "FP-001",
          currency: "ARS", openBalance: "30.25", scope: projectId ? { type: "project-ap", projectId } : { type: "company-ap" } };
        const render = () => env.render(() => CreateFiscalNoteDialog(props));
        (render().props.onOpenChange as (open: boolean) => void)(true);
        const check = () => elements(render(), "Button").find(b => b.props.children === "Verificar nota");
        return { env, props, check, submit: () => (elements(render(), "form")[0]!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} }) };
      };
      const initial = mount();
      initial.submit(); await initial.env.settle();
      assert.ok(initial.check());
      assert.deepEqual([...stored.values()], [key]);
      const retry = mount();
      retry.props.parentInvoiceId = "other";
      assert.equal(retry.check(), undefined);
      retry.props.parentInvoiceId = "parent";
      retry.submit(); await retry.env.settle();
      const payload = kind === "CREDIT_NOTE" ? { amount: "30.25", attempt: expected } : expected;
      assert.deepEqual(JSON.parse(JSON.stringify(calls)), [payload, payload]);
      const restored = mount();
      (restored.check()!.props.onClick as () => void)();
      await restored.env.settle();
      assert.equal(calls.length, 2);
      assert.deepEqual(JSON.parse(JSON.stringify(checks)), [expected]);
      assert.equal(stored.size, 0);
      assert.deepEqual(restored.env.navigation, [`${projectId ? "/proyectos/project" : "/finanzas"}/facturas-proveedor/${key}`]);
    });
  }
}
