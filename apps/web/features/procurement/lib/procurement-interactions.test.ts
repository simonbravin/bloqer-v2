import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { compareDecimal, toIsoDateInTimeZone } from "@bloqer/utils";
import * as money from "@bloqer/utils";
import * as domain from "@bloqer/domain";
import * as variance from "@bloqer/services/purchase-variance-pure";
import * as materialsField from "@bloqer/services/materials-field";
import * as resourceField from "@bloqer/services/resource-field";
import * as awardSelection from "./purchase-request-award-selection";
import * as receiptQuantities from "./receipt-quantities";
import * as formatMoney from "../../../lib/format-money";
import * as requestDrafts from "./purchase-request-form-lines";
import * as quoteEdit from "./quote-line-edit-values";
import * as listStatus from "./matches-list-status-filter";
import * as quoteDocumentMapping from "./quote-document-mapping";
import * as procurementUi from "./procurement-ui";
import type { PurchaseOrderLine, ProductOption, WbsOption } from "../components/purchase-order-lines-editor";
import * as purchaseOrderPreview from "./purchase-order-preview";
import * as directOrderEntry from "./direct-order-entry";
import * as procurementFormLayout from "./procurement-form-layout";

const draftActor = { tenantId: "tenant", actorUserId: "actor" };
type Element = { type: string; props: Record<string, unknown>; key?: string | number };
const jsx = (type: string | ((props: Record<string, unknown>) => Element), props: Record<string, unknown>, key?: string | number): Element => typeof type === "function" ? type(props) : ({ type, props, key });
function elements(tree: unknown, type: string): Element[] {
  if (Array.isArray(tree)) return tree.flatMap((node) => elements(node, type));
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [...(node.type === type ? [node] : []), ...Object.values(node.props).flatMap((value) => elements(value, type))];
}
function text(tree: unknown): string {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (Array.isArray(tree)) return tree.map(text).join("");
  return tree && typeof tree === "object" && "props" in tree ? text((tree as Element).props.children) : "";
}
function load<T>(file: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  runInNewContext(code, { exports, URLSearchParams, ...globals, require(name: string) {
      if (name === "@/lib/use-ai-quota-cooldown") return { useAiQuotaCooldown: () => ({ blocked: false, isBlocked: () => false, onResponse: (_response: unknown, message: string) => message }) };
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    if (name === "@/lib/use-local-audio-recorder") return load("../../../lib/use-local-audio-recorder.ts", dependencies, globals);
    if (name === "../lib/receipt-quantities") return receiptQuantities;
    if (name === "../lib/procurement-ui") return procurementUi;
    if (name === "../lib/purchase-order-preview") return purchaseOrderPreview;
    if (name === "../lib/direct-order-entry") return directOrderEntry;
    if (name === "./use-procurement-draft") return load("../components/use-procurement-draft.tsx", dependencies, globals);
    if (name === "@/lib/use-manual-draft-attempt") return { useManualDraftAttempt: (kind: string) =>
      ({ claim: async () => kind + "-attempt", complete() {}, reset() {}, pendingId: null }) };
    if (name === "../procurement-draft-actions") return { verifyProcurementDraftAction: () => assert.fail("Unexpected result verification") };
    if (name === "next/link") return { default: "Link" };
    if (name === "@/app/(app)/proyectos/[id]/solicitudes-compra/actions") return { createPurchaseRequestAction: () => assert.fail("Unexpected SC submission") };
    if (name === "../lib/procurement-form-layout" || name === "@/features/procurement/lib/procurement-form-layout") return procurementFormLayout;
    if (name === "./purchase-order-budget-picker" || name === "lucide-react" || name.startsWith("@/components/ui/")) return new Proxy({}, { get: (_, key) => String(key) });
    assert.fail(`Unexpected dependency: ${name}`);
  } });
  return exports as T;
}
function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function environment() {
  const slots: unknown[] = [], transitions: Promise<unknown>[] = [], errors: string[] = [];
  let index = 0;
  const react = {
    useId: () => "test-editor",
    useState(initial: unknown) {
      const position = index++; if (!(position in slots)) slots[position] = typeof initial === "function" ? initial() : initial;
      return [slots[position], (next: unknown) => { slots[position] = typeof next === "function" ? next(slots[position]) : next; }];
    },
    useRef(initial: unknown) { const position = index++; if (!(position in slots)) slots[position] = { current: initial }; return slots[position]; },
    useMemo: (fn: () => unknown) => fn(), useCallback: (fn: unknown) => fn, useEffect() {},
    useTransition() {
      const [pending, setPending] = react.useState(false);
      return [pending, (action: () => Promise<unknown>) => {
        (setPending as (value: boolean) => void)(true);
        transitions.push(Promise.resolve(action()).finally(() => (setPending as (value: boolean) => void)(false)));
      }];
    },
  };
  const dependencies: Record<string, unknown> = {
    react,
    "@/components/ui/decimal-input": { DecimalInput: "DecimalInput", reportInvalidDecimalInputs: () => true },
    sonner: { toast: { error: (message: string) => errors.push(message), success() {}, warning() {} } },
    "next/navigation": { useRouter: () => ({ push() {}, replace() {}, refresh() {} }), usePathname: () => "/requests", useSearchParams: () => new URLSearchParams("create=1") },
    "./quote-document-assistant": { QuoteDocumentAssistant: "QuoteDocumentAssistant" },
  };
  const hook = load<{ useProcurementAction: (onPending?: (pending: boolean) => void) => { pending: boolean; run(action: () => Promise<unknown>): void; isRunning(): boolean } }>("./use-procurement-action.ts", dependencies);
  dependencies["../lib/use-procurement-action"] = hook;
  return { dependencies, hook, errors, render<T>(component: () => T) { index = 0; return component(); }, async settle() { await Promise.all(transitions.splice(0)); await setImmediate(); } };
}

function draftRecovery(kind: "order" | "request", storage: Map<string, string>, companyId = "company", projectId = "project", files = false) {
  const env = environment();
  const store = load("../../../lib/manual-draft-attempt.ts", {}, {
    crypto: { randomUUID },
    window: { localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    } },
  });
  let memo: unknown;
  const scopedStorage = load("../../../lib/use-manual-draft-attempt.ts", {
    "./manual-draft-attempt": store,
    react: { useMemo: (init: () => unknown) => memo ??= init(), useSyncExternalStore: (_: unknown, read: () => unknown) => read() },
  });
  let found = false;
  const opens: string[] = [], checks: string[] = [];
  type Draft = { save: (action: (key: string) => Promise<{ id: string } | { error: string; verify?: boolean }>) => Promise<unknown>; notice: unknown };
  const { useProcurementDraft } = load<{ useProcurementDraft: (...args: unknown[]) => Draft }>("../components/use-procurement-draft.tsx", {
    ...env.dependencies,
    "@/lib/use-manual-draft-attempt": scopedStorage,
    "next/navigation": { useRouter: () => ({ replace: (path: string) => opens.push(path), refresh() {} }) },
    "../procurement-draft-actions": { verifyProcurementDraftAction: async (document: string, id: string, scope: typeof draftActor & { companyId: string; projectId: string }) => {
      assert.equal(document, kind);
      assert.deepEqual({ ...scope }, { ...draftActor, companyId, projectId });
      checks.push(id);
      return found;
    } },
  });
  const render = () => env.render(() => useProcurementDraft(kind, draftActor, companyId, projectId, env.hook.useProcurementAction(), undefined, files));
  const click = (name: string) => {
    const notice = render().notice;
    const target = [...elements(notice, "Button"), ...elements(notice, "Link")].find(node => text(node) === name);
    assert.ok(target, name); (target.props.onClick as () => void)();
  };
  return { render, click, settle: env.settle, opens, checks, saved() { found = true; } };
}

for (const kind of ["order", "request"] as const) {
  test(`T02/T04 ${kind} recovers a lost response after a reload and another tab keeps that exact attempt`, async () => {
    const storage = new Map<string, string>();
    const first = draftRecovery(kind, storage);
    let original = "";
    await assert.rejects(first.render().save(async id => { original = id; throw new Error("Lost response"); }));
    assert.match(text(first.render().notice), /Verificar guardado/);
    assert.deepEqual([...storage.values()], [original]);
    assert.equal(draftRecovery(kind, storage, "other").render().notice, null);
    assert.equal(draftRecovery(kind, storage, "company", "other").render().notice, null);
    const second = draftRecovery(kind, storage);
    second.click("Verificar guardado");
    await second.settle();
    assert.deepEqual(second.checks, [original]);
    assert.equal(second.opens.length, 0);
    assert.equal(storage.size, 1);
    second.saved();
    second.click("Verificar guardado");
    await second.settle();
    assert.deepEqual(second.opens, ["/proyectos/project/" + (kind === "order" ? "ordenes-compra/" : "solicitudes-compra/") + original]);
    assert.equal(storage.size, 0);
    await first.render().save(async id => { assert.equal(id, original); return { id }; });
    assert.equal(first.render().notice, null);
    // A navigation failure in either still-mounted tab must not create a second record.
    for (const tab of [first, second]) await tab.render().save(async id => { assert.equal(id, original); return { id }; });
  });

  test(`T02/T04 ${kind} rotates only when the operator starts another document after checking the list`, async () => {
    const tab = draftRecovery(kind, new Map());
    const keys: string[] = [];
    const conflict = async (id: string) => { keys.push(id); return { error: "Conflicto", verify: true }; };
    await tab.render().save(conflict);
    await tab.render().save(conflict);
    assert.equal(keys[0], keys[1]);
    assert.doesNotMatch(text(tab.render().notice), /Empezar otra/);
    tab.click("Revisar listado");
    tab.click(kind === "order" ? "Empezar otra orden" : "Empezar otra solicitud");
    await tab.render().save(async id => { assert.notEqual(id, keys[0]); return { id }; });
  });
}

test("T04 verification preserves selected request files until a matching submission retries the upload", async () => {
  const storage = new Map<string, string>();
  const tab = draftRecovery("request", storage, "company", "project", true);
  let original = "";
  await assert.rejects(tab.render().save(async id => { original = id; throw new Error("Lost response"); }));
  tab.saved();
  tab.click("Verificar guardado");
  await tab.settle();
  assert.equal(tab.opens.length, 0);
  assert.match(text(tab.render().notice), /archivos pendientes/);
  assert.deepEqual([...storage.values()], [original]);
  await tab.render().save(async id => { assert.equal(id, original); return { id }; });
  assert.equal(storage.size, 0);
});

test("quote mapping keeps the selected item when React defers the update and restores the select", () => {
  const line = { id: "line", description: "Material", quantity: "2", unit: "un" };
  const preview = { lines: [{ ...line, offerKind: "QUOTED", unitPrice: "100", taxRate: "21", discountPct: "0" }], blockingReasons: [], warnings: [] };
  const slots: unknown[] = [true, true, null, preview, [""], false, false, null, null];
  let index = 0;
  const queued: Array<() => void> = [];
  const react = {
    useState(initial: unknown) {
      const position = index++; if (!(position in slots)) slots[position] = initial;
      return [slots[position], (next: unknown) => {
        const update = () => { slots[position] = typeof next === "function" ? next(slots[position]) : next; };
        if (typeof next === "function") queued.push(update); else update();
      }];
    },
    useRef: () => ({ current: null }), useEffect() {},
  };
  const { QuoteDocumentAssistant } = load<{ QuoteDocumentAssistant: (props: unknown) => Element }>("../components/quote-document-assistant.tsx", {
    react, "../lib/quote-document-mapping": quoteDocumentMapping,
  });
  const render = () => { index = 0; return QuoteDocumentAssistant({ projectId: "project", purchaseRequestId: "request", lines: [line], disabled: false, onApply() {} }); };
  const target = { value: "line" };
  (elements(render(), "select")[0]!.props.onChange as (event: unknown) => void)({ target, currentTarget: target });
  target.value = ""; // Controlled DOM restoration before the queued state update runs.
  queued.splice(0).forEach(update => update());
  assert.equal(elements(render(), "select")[0]!.props.value, "line");
  assert.equal(elements(render(), "input")[0]!.props.disabled, false);
});

for (const kind of ["order", "request"] as const) {
  test(`${kind} export follows live local search and state filters, including cancelled and empty lists`, () => {
    const env = environment();
    const name = kind === "order" ? "PurchaseOrderListFilters" : "PurchaseRequestListFilters";
    const section = kind === "order" ? "ordenes-compra" : "solicitudes-compra";
    const { [name]: ListFilters } = load<Record<string, (props: unknown) => Element>>(`../components/purchase-${kind}-list-filters.tsx`, {
      ...env.dependencies,
      "next/link": { default: "Link" },
      "lucide-react": { Search: "Search", X: "X" },
      "@/lib/utils": { cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") },
      "@/features/reports/report-export-actions": { ReportExportActions: "ReportExportActions" },
      "../lib/matches-list-status-filter": listStatus,
      "./purchase-order-list-section": { PurchaseOrderListSection: "PurchaseOrderListSection" },
      "./purchase-request-mobile-cards": { PurchaseRequestMobileCards: "PurchaseRequestMobileCards" },
      "./purchase-request-table": { PurchaseRequestTable: "PurchaseRequestTable" },
    });
    const row = { id: "document", code: "DOC-001", status: "SUBMITTED", supplierName: "Proveedor", lines: [] };
    const props = { orders: [row], requests: [row], projectId: "project", initialStatus: "SUBMITTED", canCreate: false };
    const render = (input: unknown = props) => env.render(() => ListFilters!(input));
    const exportProps = (tree: Element) => elements(tree, "ReportExportActions")[0]!.props;
    const initial = exportProps(render());
    assert.equal(initial.exportPath, `/api/proyectos/project/${section}/export`);
    assert.equal(initial.xlsx, true);
    assert.equal(initial.pdf, true);
    assert.equal(initial.csv, false);
    assert.deepEqual({ ...(initial.params as object) }, { search: "", status: "SUBMITTED" });

    (elements(render(), "Input")[0]!.props.onChange as (event: unknown) => void)({ target: { value: "  Materiales  " } });
    assert.deepEqual({ ...(exportProps(render()).params as object) }, { search: "Materiales", status: "SUBMITTED" });
    const cancelled = elements(render(), "Button").find((button) => text(button).startsWith("Anulada"))!;
    (cancelled.props.onClick as () => void)();
    assert.deepEqual({ ...(exportProps(render()).params as object) }, { search: "Materiales", status: "CANCELLED" });
    const active = elements(render(), "Button").find((button) => text(button).startsWith("Activas"))!;
    (active.props.onClick as () => void)();
    assert.deepEqual({ ...(exportProps(render()).params as object) }, { search: "Materiales", status: undefined });
    assert.equal(elements(render({ ...props, orders: [], requests: [] }), "ReportExportActions").length, 1);
  });
}

test("procurement mutation locks before rerender, sanitizes network errors and allows retry", async () => {
  const env = environment(), request = deferred<void>(), pending: boolean[] = []; let writes = 0;
  const render = () => env.render(() => env.hook.useProcurementAction((value) => pending.push(value)));
  const first = render(); first.run(() => { writes++; return request.promise; }); first.run(async () => { writes++; });
  assert.equal(writes, 1); assert.equal(first.isRunning(), true); assert.equal(render().pending, true);
  request.reject(new Error("private transport details")); await env.settle();
  assert.equal(env.errors.length, 1); assert.ok(!env.errors[0]!.includes("private"));
  assert.deepEqual(pending, [true, false]); assert.equal(render().pending, false);
  render().run(async () => { writes++; }); await env.settle(); assert.equal(writes, 2);
});

for (const kind of ["order", "request"] as const) {
  test(`new ${kind} dialog cannot discard its draft while the child is saving`, () => {
    const env = environment();
    const dependencies = {
      ...env.dependencies, "next/link": {},
      "@/lib/media-query": { useHasMounted: () => true, useIsMdUp: () => true },
      "@/features/procurement/lib/procurement-form-layout": { PROCUREMENT_FORM_DIALOG_CLASS: "dialog" },
      "./purchase-order-form": { PurchaseOrderForm: "PurchaseOrderForm" },
      "./purchase-request-create-composer": { PurchaseRequestCreateComposer: "PurchaseRequestCreateComposer" },
    };
    const name = kind === "order" ? "NewPurchaseOrderDialog" : "NewPurchaseRequestDialog";
    const loaded = load<Record<string, (props: unknown) => Element>>(`../components/new-purchase-${kind}-dialog.tsx`, dependencies);
    const render = () => env.render(() => loaded[name]!({ projectId: "project", suppliers: [], wbsOptions: [], productOptions: [], defaultOpen: true }));
    const opened = render(), child = elements(opened, kind === "order" ? "PurchaseOrderForm" : "PurchaseRequestCreateComposer")[0]!;
    (child.props.onPendingChange as (pending: boolean) => void)(true);
    (opened.props.onOpenChange as (open: boolean) => void)(false);
    assert.equal(render().props.open, true);
    (child.props.onPendingChange as (pending: boolean) => void)(false);
    (render().props.onOpenChange as (open: boolean) => void)(false);
    assert.equal(render().props.open, false);
  });
}

test("T24 quick award confirms the displayed items and closes for a fresh review when the offer changed", async () => {
  const env = environment();
  const group = { procurementQuoteId: "supplier-x", awardRevision: "a".repeat(64), purchaseRequestLineIds: ["one", "two"] };
  let submissions = 0, refreshes = 0;
  const { SelectQuoteButton } = load<{ SelectQuoteButton: (props: unknown) => Element }>("../components/procurement-quote-form.tsx", {
    ...env.dependencies, "@bloqer/utils": money, "@bloqer/domain": domain, "@/lib/format-money": formatMoney,
    "next/navigation": { useRouter: () => ({ push: () => assert.fail("stale offer"), refresh: () => { refreshes++; } }) },
    "@/features/finance/components/manual-fx-field": {}, "@/features/finance/components/invoice-letter-fields": {},
    "@/features/finance/components/iibb-perception-fields": {}, "@/lib/searchable-options": {},
    "../lib/quote-line-edit-values": quoteEdit, "./po-line-budget-ref": {},
    "@/app/(app)/proyectos/[id]/solicitudes-compra/actions": {
      selectQuoteAndCreatePoAction: async (submitted: unknown, project: string, request: string) => {
        submissions++;
        assert.equal(submitted, group);
        assert.equal(project, "site");
        assert.equal(request, "request");
        return { error: "La oferta cambió", refreshOffer: true };
      },
    },
  });
  const render = () => env.render(() => SelectQuoteButton({ projectId: "site", purchaseRequestId: "request", group, supplierName: "A" }));
  const button = elements(render(), "Button")[0]!;
  assert.match(text(button), /Adjudicar cotizados \(2\)/);
  (button.props.onClick as () => void)();
  const dialog = elements(render(), "ConfirmAlertDialog")[0]!;
  assert.equal(dialog.props.open, true);
  const confirm = dialog.props.onConfirm as () => void;
  confirm(); confirm(); await env.settle();
  assert.equal(submissions, 1);
  assert.equal(refreshes, 1);
  assert.deepEqual(env.errors, ["La oferta cambió"]);
  assert.equal(elements(render(), "ConfirmAlertDialog")[0]?.props.open, false);
});

test("a multi-supplier award reports only the returned orders while a single award opens its order", async () => {
  for (const outcome of ["single", "batch", "denied", "disconnected", "stale"]) {
    const env = environment();
    const notices: string[][] = [], links: string[] = [];
    let refreshes = 0, writes = 0;
    const { PurchaseRequestAwardMatrix } = load<{ PurchaseRequestAwardMatrix: (props: unknown) => Element }>(
      "../components/purchase-request-award-matrix.tsx", {
        ...env.dependencies,
        "next/navigation": { useRouter: () => ({ push: (link: string) => links.push(link), refresh: () => { refreshes++; } }) },
        "./purchase-request-award-feedback": { useAwardResult: () => ({ setCreated: (ids: string[]) => notices.push(ids) }) },
        "../lib/purchase-request-award-selection": awardSelection,
        "./po-line-budget-ref": { PoLineBudgetRef: "PoLineBudgetRef" },
        "@/lib/format": { formatDbDate: String },
        "@/lib/format-money": formatMoney,
        "@/app/(app)/proyectos/[id]/solicitudes-compra/actions": {
          createPurchaseOrdersFromAwardsAction: async (project: string, input: { purchaseRequestId: string; groups: unknown[] }) => {
            writes++;
            assert.equal(project, "site");
            assert.equal(input.purchaseRequestId, "request");
            assert.equal(input.groups.length, outcome === "single" ? 1 : 2);
            assert.deepEqual(input.groups[0], { procurementQuoteId: "x", awardRevision: "review-x",
              purchaseRequestLineIds: outcome === "single" ? ["a", "b"] : ["a"] });
            if (outcome !== "single") {
              assert.deepEqual(input.groups[1], { procurementQuoteId: "y", awardRevision: "review-y", purchaseRequestLineIds: ["b"] });
            }
            if (outcome === "stale") return { error: "La oferta cambió", refreshOffer: true };
            if (outcome === "disconnected") throw new Error("Lost response");
            if (outcome === "denied") return { error: "Sin permiso" };
            return { purchaseOrderIds: outcome === "single" ? ["new"] : ["new", "another"] };
          },
        },
      });
    const prLines = ["a", "b", "c"].map(id => ({ id, description: id, unit: "u", quantity: "1", budgetCurrency: "ARS" }));
    const quotes = ["x", "y"].map(id => ({ id, awardRevision: "review-" + id, supplierName: id, currency: "ARS", status: "RECEIVED",
      lines: prLines.map(line => ({ purchaseRequestLineId: line.id, offerKind: "QUOTED", unitPrice: "1", lineTotal: "1" })) }));
    const render = () => env.render(() => PurchaseRequestAwardMatrix({
      projectId: "site", purchaseRequestId: "request", prLines, quotes, canAward: true, minimum: 1, blocked: new Map(), missing: new Map(),
    }));
    const select = (line: string, value: string) => {
      const input = elements(render(), "select").find(node => node.props.id === "award-mobile-" + line)!;
      (input.props.onChange as (event: unknown) => void)({ currentTarget: { value } });
    };
    select("a", "x");
    select("b", outcome === "single" ? "x" : "y");
    const generate = elements(render(), "Button").find(node => node.props["data-testid"] === "award-generate-pos")!.props.onClick as () => void;
    generate(); generate(); await env.settle();
    assert.equal(writes, 1);
    assert.deepEqual(links, outcome === "single" ? ["/proyectos/site/ordenes-compra/new"] : []);
    const refreshed = outcome === "batch" || outcome === "stale";
    assert.equal(refreshes, refreshed ? 1 : 0);
    if (outcome === "stale") assert.deepEqual(env.errors, ["La oferta cambió"]);
    assert.deepEqual(notices, outcome === "batch" ? [["new", "another"]] : []);
    if (outcome === "denied") assert.match(text(render()), /Sin permiso/);
    if (outcome === "disconnected") assert.equal(env.errors.length, 1);
    if (outcome !== "single") assert.equal(elements(render(), "select")[0]!.props.value, refreshed ? "" : "x");
  }
});

test("award feedback waits for every authorized link and separates earlier orders", () => {
  const state = { created: ["fresh", "other"] };
  const calls: string[] = [];
  const { AwardedOrders } = load<{ AwardedOrders: (props: unknown) => Element }>("../components/purchase-request-award-feedback.tsx", {
    react: {
      createContext: () => ({}), useContext: () => state, Children: { toArray: (children: unknown[]) => children },
      useEffect: (work: () => void) => work(),
      useRef: () => ({ current: { focus: () => calls.push("focus"), scrollIntoView: () => calls.push("scroll") } }),
    },
  });
  const render = (ids: string[], remaining: number) => AwardedOrders({ remaining, orderIds: ids, children: ids.map(id => jsx("Link", { children: id })) });
  assert.equal(text(render(["old", "fresh"], 1)), "oldfresh");
  assert.equal(text(render([], 0)), "");
  assert.deepEqual(calls, []);
  const result = render(["old", "fresh", "other"], 1);
  assert.match(text(result), /Se crearon 2 órdenes en borrador.*Queda 1 ítem sin adjudicar/);
  assert.deepEqual(calls, ["focus", "scroll"]);
  assert.deepEqual(elements(result, "ul").map(text), ["freshother", "old"]);
  assert.match(text(render(["fresh", "other"], 0)), /Todos los ítems quedaron adjudicados/);
  assert.doesNotMatch(text(render(["fresh", "other"], 0)), /Órdenes anteriores/);
  state.created = [];
  assert.doesNotMatch(text(render(["fresh", "other"], 0)), /Se crearon/);
});

test("receipt sends a positive over-receipt quantity to canonical tolerance validation and preserves it on rejection", async () => {
  const env = environment(), request = deferred<{ error: string }>(), payloads: Record<string, unknown>[] = [];
  const { ReceiptForm } = load<{ ReceiptForm: (props: unknown) => Element }>("../components/receipt-form.tsx", {
    ...env.dependencies,
    "./receipt-document-assistant": { ReceiptDocumentAssistant: "ReceiptDocumentAssistant" },
    "@bloqer/utils": { toIsoDateInTimeZone },
    "@/app/(app)/proyectos/[id]/ordenes-compra/actions": { createPurchaseReceiptAction: (_project: string, payload: Record<string, unknown>) => { payloads.push(payload); return request.promise; } },
    "@/lib/format-money": { formatQtyFromString: (value: string) => value, isPositiveQty: (value: string) => value !== "" && compareDecimal(value, "0") > 0, compareQty: compareDecimal },
    "@/lib/use-idempotency-key": { useIdempotencyKey: () => ({ idempotencyKey: "receipt-attempt", rotateIdempotencyKey() {} }) },
    "@/features/procurement/lib/procurement-ui": { procurementActionBtnClass: "action" },
  }, { FormData: class { constructor(private form: { fields: Record<string, string> }) {} get(key: string) { return this.form.fields[key] ?? null; } } });
  const props = { projectId: "project", purchaseOrderId: "order", purchaseOrderCode: "OC-001", poLines: [{ id: "line", description: "Material", unit: "un", quantity: "1", receivedQuantity: "0", remainingQuantity: "1" }] };
  const render = () => env.render(() => ReceiptForm(props));
  const withoutWarehouses = render();
  assert.equal(elements(withoutWarehouses, "SelectTrigger").some((node) => node.props.id === "receipt-warehouse"), false);
  assert.ok(text(withoutWarehouses).includes("sin producto asociado no generan stock"));
  assert.ok(!text(withoutWarehouses).includes("pedí acceso"), "No deposit warning for an item without inventory");
  const [quantity, ...duplicates] = elements(withoutWarehouses, "DecimalInput");
  assert.ok(quantity);
  assert.equal(duplicates.length, 0, "The same input must carry the draft across responsive layouts");
  assert.equal(elements(withoutWarehouses, "Label").filter((node) => node.props.htmlFor === quantity.props.id).length, 1);
  assert.equal(quantity.props["aria-label"], "Cantidad recibida de Material");
  assert.equal(quantity.props.precision, 4);
  (quantity.props.onValueChange as (value: string) => void)("1.0525");
  const event = { preventDefault() {}, currentTarget: { fields: { receiptDate: "2026-11-04" } } };
  const submit = elements(render(), "form")[0]!.props.onSubmit as (event: unknown) => void;
  submit(event); submit(event); assert.equal(payloads.length, 1);
  assert.equal((payloads[0]!.lines as { quantityReceived: string }[])[0]!.quantityReceived, "1.0525");
  request.resolve({ error: "Cantidad fuera de la tolerancia permitida" }); await env.settle();
  assert.ok(text(render()).includes("Cantidad fuera de la tolerancia permitida"));
  assert.equal(elements(render(), "DecimalInput")[0]!.props.value, "1.0525");
});

test("request return keeps its reason and overlay when transport fails and blocks closing while pending", async () => {
  const env = environment(), request = deferred<void>(); let writes = 0;
  const { PurchaseRequestReturnActions } = load<{ PurchaseRequestReturnActions: (props: unknown) => Element }>("../components/purchase-request-return-actions.tsx", {
    ...env.dependencies,
    "@/app/(app)/proyectos/[id]/solicitudes-compra/actions": { returnPurchaseRequestAction: () => { writes++; return request.promise; } },
    "@/components/feedback/action-error-banner": { ActionErrorBanner: "ActionErrorBanner" },
    "../lib/procurement-ui": { procurementActionBtnClass: "action", procurementDialogBtnClass: "dialog" },
  });
  const render = () => env.render(() => PurchaseRequestReturnActions({ prId: "request", projectId: "project" }));
  const button = (tree: Element, id: string) => elements(tree, "Button").find((node) => node.props["data-testid"] === id)!;
  (button(render(), "purchase-request-return-button").props.onClick as () => void)();
  (elements(render(), "Textarea")[0]!.props.onChange as (event: unknown) => void)({ target: { value: "Conservar este motivo" } });
  const opened = render(), confirm = button(opened, "purchase-request-return-confirm").props.onClick as () => void;
  confirm(); confirm(); assert.equal(writes, 1);
  (elements(opened, "Sheet")[0]!.props.onOpenChange as (open: boolean) => void)(false);
  assert.equal(elements(render(), "Sheet")[0]!.props.open, true);
  request.reject(new Error("private")); await env.settle();
  assert.equal(elements(render(), "Textarea")[0]!.props.value, "Conservar este motivo");
  assert.equal(elements(render(), "Sheet")[0]!.props.open, true); assert.equal(env.errors.length, 1);
});

test("late events from a cancelled recording cannot stop a newer microphone stream", async () => {
  const env = environment();
  const stopped = [0, 0]; let streamIndex = 0;
  const recorders: FakeRecorder[] = [];
  class FakeRecorder {
    state = "inactive"; onstop?: () => void;
    static isTypeSupported() { return true; }
    constructor() { recorders.push(this); }
    start() { this.state = "recording"; }
    stop() { this.state = "inactive"; }
  }
  const { PurchaseRequestAudioAssistant } = load<{ PurchaseRequestAudioAssistant: (props: unknown) => Element }>("../components/purchase-request-audio-assistant.tsx", env.dependencies, {
    AbortController, FormData, File, MediaRecorder: FakeRecorder,
    setTimeout: () => 1, clearTimeout() {},
    navigator: { mediaDevices: { getUserMedia: async () => { const index = streamIndex++; return { getTracks: () => [{ stop: () => { stopped[index]!++; } }] }; } } },
  });
  const render = () => env.render(() => PurchaseRequestAudioAssistant({ projectId: "project", onApply() {}, onCancel() {} }));
  const click = (name: string) => (elements(render(), "Button").find((node) => text(node) === name)!.props.onClick as () => void)();
  click("Grabar pedido"); await env.settle();
  click("Cancelar procesamiento"); click("Grabar pedido"); await env.settle();
  recorders[0]!.onstop?.();
  assert.equal(recorders[1]!.state, "recording"); assert.equal(stopped[1], 0);
  assert.ok(text(render()).includes("Detener grabación"));
  click("Cancelar procesamiento"); assert.ok(stopped[1]! > 0);
});

test("declining or cancelling a new request recording keeps the original audio, edited text and reviewed proposal", async () => {
  const env = environment(), recorders: FakeRecorder[] = [];
  const corrected = "Dos bolsas de cemento para la platea.";
  let denyPermission = true, calls = 0;
  class FakeRecorder {
    state = "inactive";
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    static isTypeSupported() { return true; }
    constructor() { recorders.push(this); }
    start() { this.state = "recording"; }
    stop() { this.state = "inactive"; }
    flush() { this.ondataavailable?.({ data: new Blob(["nuevo pedido"]) }); this.onstop?.(); }
  }
  const { PurchaseRequestAudioAssistant } = load<{ PurchaseRequestAudioAssistant: (props: unknown) => Element }>("../components/purchase-request-audio-assistant.tsx", env.dependencies, {
    AbortController, FormData, File, MediaRecorder: FakeRecorder, setTimeout: () => 1, clearTimeout() {},
    navigator: { mediaDevices: { getUserMedia: async () => {
      if (denyPermission) throw new Error("NotAllowedError");
      return { getTracks: () => [{ stop() {} }] };
    } } },
    fetch: async () => {
      calls++;
      return Response.json({ proposal: { lines: [{ description: "Cemento", quantity: "2", unit: "bolsa" }] } });
    },
  });
  const render = () => env.render(() => PurchaseRequestAudioAssistant({ projectId: "project", onApply() {}, onCancel() {} }));
  const button = (name: string) => elements(render(), "Button").find((node) => text(node) === name)!;
  const click = (name: string) => { const node = button(name); assert.notEqual(node.props.disabled, true); (node.props.onClick as () => void)(); };
  const transcript = () => elements(render(), "AutoGrowTextarea")[0]!;
  const review = () => elements(render(), "input").find(node => node.props.type === "checkbox")!;
  const choose = (files: File[]) => (elements(render(), "Input")[0]!.props.onChange as (event: unknown) => void)({ target: { files, value: "" } });
  choose([new File(["audio aceptado"], "anterior.wav", { type: "audio/wav" })]);
  (transcript().props.onChange as (event: unknown) => void)({ target: { value: corrected } });
  (review().props.onChange as (event: unknown) => void)({ target: { checked: true } });
  click("Preparar renglones"); await env.settle();
  function assertPreviousRequest() {
    assert.match(text(render()), /anterior.wav/); assert.equal(transcript().props.value, corrected);
    assert.equal(review().props.checked, true); assert.equal(button("Usar propuesta y completar").props.disabled, false);
    assert.equal(calls, 1);
  }

  click("Grabar pedido"); await env.settle();
  assert.match(text(render()), /No se pudo acceder al micrófono/); assertPreviousRequest();
  denyPermission = false;
  click("Grabar pedido"); await env.settle(); click("Cancelar procesamiento"); recorders[0]!.flush();
  assertPreviousRequest();
  choose([]); choose([new File(["txt"], "rechazado.txt", { type: "text/plain" })]); assertPreviousRequest();

  click("Grabar pedido"); await env.settle(); recorders[1]!.state = "inactive"; recorders[1]!.flush();
  assert.match(text(render()), /material anterior sigue disponible/); assertPreviousRequest();
  click("Grabar pedido"); await env.settle(); click("Detener grabación"); recorders[2]!.flush();
  assert.match(text(render()), /pedido.webm/); assert.doesNotMatch(text(render()), /anterior.wav|Usar propuesta y completar/);
  assert.equal(transcript().props.value, ""); assert.equal(review().props.checked, false); assert.equal(calls, 1);
});

test("audio assistant cancels stale proposals, keeps editable text and prevents duplicate requests", async () => {
  const env = environment(), first = deferred<Response>(); let calls = 0, applied = 0;
  const { PurchaseRequestAudioAssistant } = load<{ PurchaseRequestAudioAssistant: (props: unknown) => Element }>("../components/purchase-request-audio-assistant.tsx", env.dependencies, {
    AbortController, FormData, setTimeout, clearTimeout,
    fetch: () => { calls++; return first.promise; },
  });
  const render = () => env.render(() => PurchaseRequestAudioAssistant({ projectId: "project", onApply: () => applied++, onCancel() {} }));
  const button = (name: string) => elements(render(), "Button").find((node) => text(node) === name)!;
  const transcript = () => elements(render(), "AutoGrowTextarea")[0]!;
  (transcript().props.onChange as (event: unknown) => void)({ target: { value: "Dos bolsas" } });
  const check = elements(render(), "input").find((node) => node.props.type === "checkbox")!;
  (check.props.onChange as (event: unknown) => void)({ target: { checked: true } });
  const prepare = button("Preparar renglones").props.onClick as () => void;
  prepare(); prepare(); assert.equal(calls, 1);
  (button("Cancelar procesamiento").props.onClick as () => void)();
  assert.equal(transcript().props.value, "Dos bolsas"); assert.equal(transcript().props.disabled, false);
  first.resolve(Response.json({ proposal: { neededByDate: null, observations: null, lines: [{ description: "STALE", quantity: "2", unit: "bolsa" }] } }));
  await env.settle();
  assert.equal(text(render()).includes("STALE"), false); assert.equal(applied, 0);
});

test("GA-AG-06-051 mobile boards show manual requests without claiming a shortage or a covered item", () => {
  const deps = {
    ...environment().dependencies,
    "@bloqer/services/materials-field": materialsField,
    "@bloqer/services/resource-field": resourceField,
    "@/lib/gantt-date-format": { formatDateRangeShortAr: () => "" }, "@/lib/format-money": formatMoney,
    "@/lib/utils": { cn: (...values: unknown[]) => values.filter(Boolean).join(" ") },
    "@/features/cost-control": { WbsItemDrilldownDialog: "WbsItemDrilldownDialog" },
    "@/lib/control-costos-href": { controlCostosItemHref: () => "/costos" },
    "@/lib/budget-units": { budgetUnitLabel: (value: string) => value },
    "./materials-field-format": load("../../materials/materials-field-format.ts", { "@/lib/format-money": formatMoney }),
  };
  const { MaterialsFieldView } = load<{ MaterialsFieldView: (props: unknown) => Element }>("../../materials/materials-field-view.tsx", {
    ...deps, "./material-field-card": load("../../materials/material-field-card.tsx", deps),
  });
  const { MaterialFieldDetailSheet } = load<{ MaterialFieldDetailSheet: (props: unknown) => Element }>("../../materials/material-field-detail-sheet.tsx", deps);
  const { ResourceFieldExperience } = load<{ ResourceFieldExperience: (props: unknown) => Element }>("../../resources/resource-field-experience.tsx", deps);
  const row = { rowKey: "line", wbsNodeId: "wbs", wbsName: "Pisos", wbsCode: "01", description: "Insumo",
    needQty: "10", orderedQty: "0", receivedQty: "0", invoicedQty: "0", shortfallQty: null, pendingReceiptQty: null,
    unit: "un", costAnalysisLineId: "apu", unscheduled: true, requiredStart: null, requiredEnd: null,
    ordersAvailable: false, invoicesAvailable: false };
  for (const canRequest of [true, false]) {
    const common = { projectId: "project", rows: [row], canRequest };
    const views = [
      MaterialsFieldView({ ...common, fieldParam: "shortfall", searchQuery: "" }),
      MaterialFieldDetailSheet({ ...common, row, open: true }),
      ResourceFieldExperience({ ...common, costCategory: "LABOR", canInvoice: false }),
    ];
    for (const view of views) {
      assert.match(text(view), /Faltante sin verificar/);
      assert.doesNotMatch(text(view), /Sin pedir|Cubierto|sin faltantes|No hay materiales con faltantes|Por recibir/);
      const requests = elements(view, "Link").filter(node => text(node) === "Pedir manualmente");
      assert.equal(requests.length, canRequest ? 1 : 0);
      if (canRequest) {
        const params = new URL(String(requests[0]!.props.href), "https://example.test").searchParams;
        assert.equal(params.has("quantity"), false);
        assert.equal(params.get("costAnalysisLineId"), "apu");
      }
    }
  }
});

test("GA-AG-06-051 Pedir refreshes board suggestions and keeps manual quantities when coverage is unavailable", async () => {
  for (const [category, source] of [["MATERIAL", "materiales"], ["LABOR", "mano-obra"], ["EQUIPMENT", "equipos"]]) {
    for (const current of [null, "0.0000", "2.5000"]) {
      const env = environment();
      const writes: string[] = [];
      const { PurchaseRequestForm } = load<{ PurchaseRequestForm: (props: unknown) => Element }>("../components/purchase-request-form.tsx", {
        ...env.dependencies, "lucide-react": { Trash2: "Trash2" },
        "@/lib/searchable-options": { SEARCHABLE_NONE: "none", wbsToSearchableOptions: () => [], toSearchableOptions: (value: unknown) => value, withNoneOption: (value: unknown) => value },
        "@/features/budgets/components/unit-select": { UnitSelect: "UnitSelect" }, "@/lib/budget-units": { budgetUnitLabel: (value: string) => value },
        "@/lib/format-money": formatMoney, "../lib/purchase-request-form-lines": requestDrafts,
        "../lib/procurement-ui": { procurementAmberCalloutClass: "warning" },
        "@/app/(app)/proyectos/[id]/solicitudes-compra/actions": {
          createPurchaseRequestAction: async (_project: string, data: { lines: { quantity: string }[] }) => {
            writes.push(data.lines[0]!.quantity);
            return { id: "request" };
          },
        },
      }, { FormData: class { get(key: string) { return key === "neededByDate" ? "2026-12-01" : ""; } } });
      const apu = { id: "apu", category, unit: "h", description: "Insumo", unitCost: "", productId: null,
        needQty: "10", orderedQty: "0", quantity: current, shortfallQty: current };
      const render = () => env.render(() => PurchaseRequestForm({
        draftActor, projectId: "project", companyId: "company-a",
        wbsOptions: [{ id: "wbs", budgetUnit: "m2", apuLines: [apu, { ...apu, id: "other", shortfallQty: null, quantity: null }] }],
        initialLine: { wbsNodeId: "wbs", costAnalysisLineId: "apu", quantity: "10", description: "Insumo" },
        prefilledFromMaterials: true, prefillFrom: source,
      }));
      const quantity = () => elements(render(), "DecimalInput")[0]!;
      assert.equal(quantity().props.value, current === "2.5000" ? current : "");
      assert.ok(!text(render()).includes("Agregar faltantes"));
      if (current == null) {
        assert.match(text(render()), /Cantidad a definir/);
        const save = () => (elements(render(), "form")[0]!.props.onSubmit as (event: unknown) => void)({ preventDefault() {}, currentTarget: {} });
        save(); await env.settle(); assert.deepEqual(writes, []);
        (quantity().props.onValueChange as (value: string) => void)("1.5");
        save(); await env.settle(); assert.deepEqual(writes, ["1.5"]);
      }
    }
  }
});

test("assisted request preserves missing units, enforces review and invalidates it even after reverting an edit", async () => {
  const env = environment(); let writes = 0; let expectedCompany: unknown;
  const { PurchaseRequestForm } = load<{ PurchaseRequestForm: (props: unknown) => Element }>("../components/purchase-request-form.tsx", {
    ...env.dependencies, "lucide-react": { Trash2: "Trash2" },
    "@/lib/searchable-options": { SEARCHABLE_NONE: "none", wbsToSearchableOptions: () => [], toSearchableOptions: (value: unknown) => value, withNoneOption: (value: unknown) => value },
    "@/features/budgets/components/unit-select": { UnitSelect: "UnitSelect" }, "@/lib/budget-units": { budgetUnitLabel: (value: string) => value },
    "@/lib/format-money": formatMoney, "../lib/purchase-request-form-lines": requestDrafts,
    "../lib/procurement-ui": { procurementAmberCalloutClass: "warning" },
    "@/app/(app)/proyectos/[id]/solicitudes-compra/actions": { createPurchaseRequestAction: async (_project: string, data: { idempotencyKey: string }, company: unknown, actor: unknown) => {
      assert.equal(data.idempotencyKey, "request-attempt"); assert.equal(actor, draftActor);
      writes++; expectedCompany = company; return { id: "request" };
    } },
  }, { FormData: class { get(key: string) { return key === "neededByDate" ? "2026-12-01" : ""; } } });
  const render = () => env.render(() => PurchaseRequestForm({ draftActor, requireAudioReview: true, projectId: "project", companyId: "company-a", wbsOptions: [{ id: "wbs", budgetUnit: "kg" }], initialValues: { wbsNodeId: "wbs", neededByDate: "2026-12-01", lines: [{ description: "Cemento", quantity: "2", unit: "" }] } }));
  const review = () => elements(render(), "input").find((node) => node.props.type === "checkbox")!;
  const save = () => elements(render(), "Button").find((node) => node.props.type === "submit")!;
  assert.equal(elements(render(), "UnitSelect")[0]!.props.value, "");
  assert.equal(review().props.disabled, true); assert.equal(save().props.disabled, true);
  (elements(render(), "form")[0]!.props.onSubmit as (event: unknown) => void)({ preventDefault() {}, currentTarget: {} }); await env.settle(); assert.equal(writes, 0);
  (elements(render(), "UnitSelect")[0]!.props.onChange as (value: string) => void)("un");
  (review().props.onChange as (event: unknown) => void)({ target: { checked: true } }); assert.equal(save().props.disabled, false);
  const changeQty = (value: string) => (elements(render(), "DecimalInput")[0]!.props.onValueChange as (value: string) => void)(value);
  changeQty("3"); changeQty("2"); assert.equal(review().props.checked, false); assert.equal(save().props.disabled, true);
  (review().props.onChange as (event: unknown) => void)({ target: { checked: true } });
  (elements(render(), "form")[0]!.props.onSubmit as (event: unknown) => void)({ preventDefault() {}, currentTarget: {} }); await env.settle(); assert.equal(writes, 1);
  assert.equal(expectedCompany, "company-a");
});

test("historical request header editing never serializes replacement lines", async () => {
  const env = environment(); let payload: Record<string, unknown> | undefined;
  const review = { id: "request", projectId: "project", companyId: "company", expectedUpdatedAt: "2026-12-15T12:00:00.123Z" };
  const { PurchaseRequestForm } = load<{ PurchaseRequestForm: (props: unknown) => Element }>("../components/purchase-request-form.tsx", {
    ...env.dependencies, "lucide-react": { Trash2: "Trash2" },
    "@/lib/searchable-options": { SEARCHABLE_NONE: "none", wbsToSearchableOptions: () => [], toSearchableOptions: (value: unknown) => value, withNoneOption: (value: unknown) => value },
    "@/features/budgets/components/unit-select": { UnitSelect: "UnitSelect" }, "@/lib/budget-units": { budgetUnitLabel: (value: string) => value },
    "@/lib/format-money": formatMoney, "../lib/purchase-request-form-lines": requestDrafts,
    "../lib/procurement-ui": { procurementAmberCalloutClass: "warning" },
    "@/app/(app)/proyectos/[id]/solicitudes-compra/actions": { updatePurchaseRequestAction: async (_id: string, _project: string, data: Record<string, unknown>, displayed: unknown) => { assert.equal(displayed, review); payload = data; return { id: "request" }; } },
  }, { FormData: class { constructor(private form: { fields: Record<string, string> }) {} get(key: string) { return this.form.fields[key] ?? null; } } });
  const tree = env.render(() => PurchaseRequestForm({ draftActor, mode: "edit", projectId: "project", purchaseRequestId: "request", review, readOnlyLines: true, wbsOptions: [], initialValues: { lines: [{ description: "Historical", quantity: "2", unit: "un" }] } }));
  const form = elements(tree, "form")[0]!;
  assert.equal(form.props.action, undefined);
  (form.props.onSubmit as (event: unknown) => void)({ preventDefault() {}, currentTarget: { fields: { notes: "Only header" } } });
  await env.settle();
  assert.equal(payload?.notes, "Only header"); assert.equal(Object.hasOwn(payload!, "lines"), false); assert.equal(Object.hasOwn(payload!, "neededByDate"), false);
});

test("APU selection replaces its quantity draft and copies its price only for a matching document currency", () => {
  for (const currency of ["ARS", "USD"]) {
    const env = environment(); let changed: { unitPrice: string; quantity: string }[] | undefined;
    const { PurchaseOrderLinesEditor } = load<{ PurchaseOrderLinesEditor: (props: unknown) => Element }>("../components/purchase-order-lines-editor.tsx", {
      ...env.dependencies, "@bloqer/utils": money, "@bloqer/domain": domain, "@bloqer/services/purchase-variance-pure": variance,
      "@/lib/format-money": formatMoney, "@/lib/searchable-options": { SEARCHABLE_NONE: "none", productsToSearchableOptions: () => [], toSearchableOptions: (value: unknown) => value, withNoneOption: (value: unknown) => value, wbsToSearchableOptions: () => [] },
      "@/features/budgets/components/unit-select": { UnitSelect: "UnitSelect" }, "@/lib/budget-units": { budgetUnitLabel: (value: string) => value },
      "@/features/finance/components/iibb-perception-fields": { DocumentTaxTotalsFooter: "DocumentTaxTotalsFooter" },
      "@/lib/cost-category-colors": { COST_CATEGORY_OPTIONS: [{ value: "MATERIAL", label: "Materiales" }] },
    }, { crypto: { randomUUID: () => "row" } });
    const render = () => env.render(() => PurchaseOrderLinesEditor({ currency, lines: changed ?? [{ wbsNodeId: "wbs", costType: "MATERIAL", productId: null, costAnalysisLineId: null, description: "Item", unit: "un", quantity: "2", unitPrice: "", taxRate: "21", discountPct: "0" }], onChange: (lines: typeof changed) => { changed = lines; }, wbsOptions: [{ id: "wbs", code: "1", name: "Item", budgetName: "Base", budgetCurrency: "USD", apuLines: [{ id: "apu", description: "APU", category: "MATERIAL", unit: "un", unitCost: "25.0000", quantity: "2" }] }] }));
    const tree = render();
    const apu = elements(tree, "SearchableCombobox").find((node) => String(node.props.id).endsWith("-apu"))!;
    (apu.props.onValueChange as (value: string) => void)("apu");
    assert.equal(changed?.[0]?.unitPrice, currency === "USD" ? "25.0000" : ""); assert.equal(changed?.[0]?.quantity, "2");
    const after = render();
    const decimal = (root: Element, suffix: string) => elements(root, "DecimalInput").find((node) => String(node.props.id).endsWith(suffix))!;
    assert.notEqual(decimal(after, "-quantity").key, decimal(tree, "-quantity").key);
    assert.equal(decimal(after, "-unit-price").key === decimal(tree, "-unit-price").key, currency !== "USD");
  }
});

test("reference and balance shortcuts replace only the decimal drafts they fill", () => {
  const env = environment();
  const discountScope = {};
  let invalidScope: object | null = null;
  let nextId = 0;
  const { PurchaseOrderLinesEditor } = load<{ PurchaseOrderLinesEditor: (props: unknown) => Element }>("../components/purchase-order-lines-editor.tsx", {
    ...env.dependencies, "@bloqer/utils": money, "@bloqer/domain": domain, "@bloqer/services/purchase-variance-pure": variance,
    "@/lib/format-money": formatMoney, "@/lib/searchable-options": { SEARCHABLE_NONE: "none", productsToSearchableOptions: () => [], toSearchableOptions: (value: unknown) => value, withNoneOption: (value: unknown) => value, wbsToSearchableOptions: () => [] },
    "@/features/budgets/components/unit-select": { UnitSelect: "UnitSelect" }, "@/lib/budget-units": { budgetUnitLabel: (value: string) => value },
    "@/features/finance/components/iibb-perception-fields": { DocumentTaxTotalsFooter: "DocumentTaxTotalsFooter" },
    "@/lib/cost-category-colors": { COST_CATEGORY_OPTIONS: [{ value: "MATERIAL", label: "Materiales" }] },
    "@/components/ui/decimal-input": { DecimalInput: "DecimalInput", reportInvalidDecimalInputs: (scope: object | null) => !invalidScope || scope !== invalidScope },
  }, { crypto: { randomUUID: () => `row-${nextId++}` } });
  const line = { wbsNodeId: "wbs", costType: "MATERIAL", productId: null, costAnalysisLineId: null, description: "Item", unit: "un", quantity: "2.0000", unitPrice: "25.0000", taxRate: "21", discountPct: "0" };
  let lines = [line, { ...line }];
  const render = () => env.render(() => PurchaseOrderLinesEditor({ currency: "ARS", lines, onChange: (value: typeof lines) => { lines = value; }, wbsOptions: [{ id: "wbs", code: "1", name: "Item", budgetName: "Base", budgetCurrency: "ARS", budgetUnitCost: "25.0000", availableSaldo: "100.00", budgetUnit: "un" }] }));
  const keys = (tree: Element) => elements(tree, "DecimalInput").filter((node) => /-(quantity|unit-price)$/.test(String(node.props.id))).map((node) => node.key);
  const shortcut = (tree: Element, title: string) => elements(tree, "button").find((node) => node.props.title === title)!;
  const before = render();
  (shortcut(before, "Usar este costo como precio unitario").props.onClick as () => void)();
  const priceFilled = render();
  assert.deepEqual(keys(priceFilled), [0, 1, 0, 0]);
  assert.equal(lines[0]!.unitPrice, line.unitPrice);

  const fillBalance = (tree: Element) => (shortcut(tree, "Ajustar la cantidad para consumir este saldo").props.onClick as (event: unknown) => void)({
    currentTarget: { closest: () => ({ querySelector: (selector: string) => selector.includes("discount") ? discountScope : null }) },
  });
  invalidScope = discountScope;
  fillBalance(priceFilled);
  assert.deepEqual(keys(render()), [0, 1, 0, 0]);
  invalidScope = null;
  fillBalance(render());
  assert.deepEqual(keys(render()), [1, 1, 0, 0]);
  assert.equal(lines[0]!.quantity, line.quantity);
});

test("T19 the approval and commitment dialogs forward exactly the displayed order and show a conflict", async () => {
  for (const shortcut of [true, false]) {
    const env = environment();
    const name = shortcut ? "AuthorizeAndCommitPoButton" : "PurchaseOrderApprovalActions";
    const action = shortcut ? "authorizeAndCommitPurchaseOrderAction" : "approvePurchaseOrderAction";
    const calls: unknown[][] = [];
    const { [name]: Component } = load<Record<string, (props: unknown) => Element>>(
      shortcut ? "../components/authorize-and-commit-po-button.tsx" : "../components/purchase-order-approval-actions.tsx", {
        ...env.dependencies,
        "@/components/feedback/action-error-banner": { ActionErrorBanner: "ActionErrorBanner" },
        "@/app/(app)/proyectos/[id]/ordenes-compra/actions": {
          [action]: async (...args: unknown[]) => { calls.push(args); return { error: "El total vigente es ARS 20" }; },
        },
      },
    );
    const review = { id: "order", projectId: "project", companyId: "company", expectedUpdatedAt: "2026-12-15T12:00:00.123Z", willAutoConfirm: true };
    const render = () => env.render(() => Component!({ poId: "order", projectId: "project", orderSummary: "Proveedor · ARS 10", review }));
    (elements(render(), "Button")[0]!.props.onClick as () => void)();
    assert.match(text(elements(render(), "AlertDialogDescription")[0]), /Proveedor · ARS 10/);
    (elements(render(), "AlertDialogAction")[0]!.props.onClick as (e: unknown) => void)({ preventDefault() {} });
    await env.settle();
    assert.deepEqual(calls, [["order", "project", review]]);
    assert.equal(elements(render(), "AlertDialog")[0]!.props.open, false);
    assert.equal(elements(render(), "ActionErrorBanner")[0]!.props.message, "El total vigente es ARS 20");
  }
});

test("foreign confirmation requires an explicit rate, preserves it and forwards it exactly once", async () => {
  const env = environment(), payloads: unknown[] = [];
  const review = { id: "order", projectId: "project", companyId: "company", expectedUpdatedAt: "2026-12-15T12:00:00.123Z" };
  let validDecimal = true;
  const { ConfirmPurchaseOrderButton } = load<{ ConfirmPurchaseOrderButton: (props: unknown) => Element }>("../components/confirm-purchase-order-button.tsx", {
    ...env.dependencies, "@/features/finance/components/manual-fx-field": { ManualFxField: "ManualFxField" },
    "@/components/ui/decimal-input": { reportInvalidDecimalInputs: () => validDecimal },
    "@/app/(app)/proyectos/[id]/ordenes-compra/actions": { confirmPurchaseOrderAction: async (_id: string, _project: string, payload: unknown, displayed: unknown) => { assert.equal(displayed, review); payloads.push(payload); return { ok: true }; } },
  });
  const render = () => env.render(() => ConfirmPurchaseOrderButton({ poId: "order", projectId: "project", currency: "USD", initialFxRate: "", review }));
  (elements(render(), "ConfirmAlertDialog")[0]!.props.onConfirm as () => void)(); await env.settle();
  assert.equal(payloads.length, 0); assert.ok(text(elements(render(), "ConfirmAlertDialog")[0]!.props.description).includes("Ingresá el tipo de cambio"));
  (elements(render(), "ManualFxField")[0]!.props.onValueChange as (value: string) => void)("1234.567890");
  validDecimal = false;
  (elements(render(), "ConfirmAlertDialog")[0]!.props.onConfirm as () => void)(); await env.settle();
  assert.equal(payloads.length, 0, "an invalid visible rate cannot send the previous canonical rate");
  validDecimal = true;
  const confirm = elements(render(), "ConfirmAlertDialog")[0]!.props.onConfirm as () => void;
  confirm(); confirm(); await env.settle();
  assert.equal(payloads.length, 1); assert.equal((payloads[0] as { fxRate: string }).fxRate, "1234.567890");
});

test("quote form labels each budget currency and updates only comparison notices when document currency changes", () => {
  const env = environment();
  const { PoLineBudgetRef } = load<{ PoLineBudgetRef: (props: Record<string, unknown>) => Element }>("../components/po-line-budget-ref.tsx", { "@/lib/format-money": formatMoney, "@/lib/budget-units": { budgetUnitLabel: (unit: string) => unit } });
  const { ProcurementQuoteForm } = load<{ ProcurementQuoteForm: (props: unknown) => Element }>("../components/procurement-quote-form.tsx", {
    ...env.dependencies, "@bloqer/utils": money, "@bloqer/domain": domain, "@/lib/format-money": formatMoney,
    "@/features/finance/components/manual-fx-field": { ManualFxField: "ManualFxField" }, "@/features/finance/components/invoice-letter-fields": { PricesIncludeTaxCheckbox: "PricesIncludeTaxCheckbox" }, "@/features/finance/components/iibb-perception-fields": { DocumentTaxTotalsFooter: "DocumentTaxTotalsFooter", IibbPerceptionFields: "IibbPerceptionFields" },
    "@/lib/searchable-options": { CONTACT_PICKER_SEARCH_PLACEHOLDER: "Supplier", toSearchableOptions: () => [] }, "../lib/quote-line-edit-values": quoteEdit, "./po-line-budget-ref": { PoLineBudgetRef }, "@/app/(app)/proyectos/[id]/solicitudes-compra/actions": {},
  });
  const props = { projectId: "project", purchaseRequestId: "request", suppliers: [], lines: ["USD", "ARS", null].map((budgetCurrency, index) => ({ id: `line-${index}`, description: `Item ${index}`, quantity: "1", unit: "un", budgetUnitCostSnapshot: `${index + 10}`, budgetCurrency })) };
  const render = () => env.render(() => ProcurementQuoteForm(props));
  const initial = render();
  assert.ok(text(initial).includes(`${formatMoney.formatUnitPriceFromString("10")} USD`));
  assert.ok(text(initial).includes("Referencia en USD y cotización en ARS: desvío no calculable"));
  assert.ok(text(initial).includes("Moneda de referencia no disponible"));
  (elements(initial, "CurrencySelect")[0]!.props.onValueChange as (value: string) => void)("USD");
  const changed = text(render());
  assert.ok(changed.includes("Referencia en ARS y cotización en USD: desvío no calculable"));
  assert.ok(!changed.includes("Referencia en USD y cotización en USD"));
  assert.ok(changed.includes(`${formatMoney.formatUnitPriceFromString("10")} USD`));
});

test("assisted quote leaves unknowns blank, requires review and invalidates it after reverting an edit", async () => {
  const env = environment(), calls: Record<string, unknown>[] = [];
  const { ProcurementQuoteForm } = load<{ ProcurementQuoteForm: (props: unknown) => Element }>("../components/procurement-quote-form.tsx", {
    ...env.dependencies, "@bloqer/utils": money, "@bloqer/domain": domain, "@/lib/format-money": formatMoney,
    "@/features/finance/components/manual-fx-field": { ManualFxField: "ManualFxField" }, "@/features/finance/components/invoice-letter-fields": { PricesIncludeTaxCheckbox: "PricesIncludeTaxCheckbox" },
    "@/features/finance/components/iibb-perception-fields": { DocumentTaxTotalsFooter: "DocumentTaxTotalsFooter", IibbPerceptionFields: "IibbPerceptionFields" },
    "@/lib/searchable-options": { toSearchableOptions: () => [] }, "../lib/quote-line-edit-values": quoteEdit, "./po-line-budget-ref": { PoLineBudgetRef: "PoLineBudgetRef" },
    "@/app/(app)/proyectos/[id]/solicitudes-compra/actions": { createProcurementQuoteAction: async (_id: string, payload: Record<string, unknown>) => { calls.push(payload); return { error: "Fixture keeps form" }; } },
  }, { FormData: class { get() { return null; } } });
  const render = () => env.render(() => ProcurementQuoteForm({ projectId: "project", purchaseRequestId: "request", suppliers: [{ id: "supplier", name: "Fixture" }], lines: [{ id: "line", description: "Material", quantity: "2", unit: "un", budgetCurrency: "ARS" }] }));
  const apply = (preview: Record<string, unknown>, line: Record<string, unknown>) => (elements(render(), "QuoteDocumentAssistant")[0]!.props.onApply as (value: unknown) => void)({ preview, lines: { line } });
  const confirm = () => (elements(render(), "input").find(e => e.props.name === "quoteDocumentReviewed")!.props.onChange as (e: unknown) => void)({ target: { checked: true } });
  const submit = async () => { (elements(render(), "form")[0]!.props.onSubmit as (e: unknown) => void)({ preventDefault() {}, currentTarget: {} }); await env.settle(); };
  const preview = { currency: "ARS", iibbPerceptionRate: null, pricesIncludeTax: null, supplierName: null, total: null, validUntil: null, leadTimeDays: null };
  apply(preview, { offerKind: "QUOTED", unitPrice: "100", taxRate: null, discountPct: null });
  assert.equal(elements(render(), "IibbPerceptionFields")[0]!.props.rate, "");
  assert.equal(elements(render(), "DecimalInput").find(e => e.props.id === "discountPct_line")!.props.value, "");
  confirm(); await submit(); assert.equal(calls.length, 0);
  apply({ ...preview, iibbPerceptionRate: "0", pricesIncludeTax: false }, { offerKind: "QUOTED", unitPrice: "100", taxRate: "21", discountPct: "0" });
  (elements(render(), "SearchableCombobox")[0]!.props.onValueChange as (value: string) => void)("supplier");
  confirm();
  for (const value of ["200", "100"]) (elements(render(), "DecimalInput").find(e => e.props.id === "unitPrice_line")!.props.onValueChange as (value: string) => void)(value);
  assert.equal(elements(render(), "input").find(e => e.props.name === "quoteDocumentReviewed")!.props.checked, false);
  await submit(); assert.equal(calls.length, 0);
  confirm(); await submit(); assert.equal(calls.length, 1); assert.equal(calls[0]!.supplierContactId, "supplier");
  assert.equal(calls[0]!.purchaseRequestId, "request"); assert.equal(calls[0]!.iibbPerceptionRate, "0");
  const moneyField = (id: string) => elements(render(), "DecimalInput").find(e => e.props.id === id)!;
  const change = (id: string, value: string) => (moneyField(id).props.onValueChange as (v: string) => void)(value);
  const kind = (value: string) => (elements(render(), "Select").find(e => elements(e, "SelectTrigger").some(t => t.props.id === "offerKind_line"))!.props.onValueChange as (v: string) => void)(value);
  const incomplete = () => elements(render(), "DocumentTaxTotalsFooter")[0]!.props.incomplete;
  change("lineTaxRate_line", "10.5"); kind("NOT_QUOTED"); kind("QUOTED");
  assert.equal(moneyField("lineTaxRate_line").props.value, "10.5");
  change("unitPrice_line", "100"); change("discountPct_line", "101");
  assert.equal(incomplete(), true);
  confirm(); await submit(); assert.equal(calls.length, 1);
  change("discountPct_line", "5"); assert.equal(incomplete(), false);
  change("lineTaxRate_line", ""); assert.equal(incomplete(), true);
  apply(preview, {}); kind("BONIFIED");
  assert.equal(moneyField("unitPrice_line").props.value, "0");
  assert.equal(moneyField("discountPct_line").props.value, "0");
  assert.equal(moneyField("lineTaxRate_line").props.value, "");
  assert.equal(incomplete(), true);
});

test("changed confirmation FX preserves canonical approval errors and the entered rate until the service accepts", async () => {
  const env = environment(), rejected = deferred<{ error: string }>(), payloads: { fxRate: string }[] = [];
  let refreshes = 0;
  const { ConfirmPurchaseOrderButton } = load<{ ConfirmPurchaseOrderButton: (props: unknown) => Element }>("../components/confirm-purchase-order-button.tsx", {
    ...env.dependencies, "next/navigation": { useRouter: () => ({ refresh: () => refreshes++ }) },
    "@/features/finance/components/manual-fx-field": { ManualFxField: "ManualFxField" },
    "@/app/(app)/proyectos/[id]/ordenes-compra/actions": { confirmPurchaseOrderAction: (_id: string, _project: string, payload: { fxRate: string }) => { payloads.push(payload); return payloads.length === 1 ? rejected.promise : Promise.resolve({ ok: true }); } },
  });
  const render = () => env.render(() => ConfirmPurchaseOrderButton({ poId: "order", projectId: "project", currency: "USD", initialFxRate: "1000.000000" }));
  (elements(render(), "Button")[0]!.props.onClick as () => void)();
  (elements(render(), "ManualFxField")[0]!.props.onValueChange as (value: string) => void)("2500.000000");
  const dialog = elements(render(), "ConfirmAlertDialog")[0]!;
  assert.ok(text(dialog.props.description).includes("Si cambiás el tipo de cambio aprobado, necesitás poder aprobar el nuevo importe"));
  (dialog.props.onConfirm as () => void)(); (dialog.props.onConfirm as () => void)();
  (dialog.props.onOpenChange as (open: boolean) => void)(false);
  assert.equal(payloads.length, 1); assert.equal(elements(render(), "ConfirmAlertDialog")[0]!.props.open, true);
  const message = "El nuevo importe requiere un aprobador habilitado. La OC permanece aprobada.";
  rejected.resolve({ error: message }); await env.settle();
  const failed = render();
  assert.equal(elements(failed, "ConfirmAlertDialog")[0]!.props.open, true);
  assert.ok(text(elements(failed, "ConfirmAlertDialog")[0]!.props.description).includes(message));
  assert.equal(elements(failed, "ManualFxField")[0]!.props.value, "2500.000000");
  assert.equal(refreshes, 0); assert.equal(env.errors.length, 0);
  (elements(failed, "ManualFxField")[0]!.props.onValueChange as (value: string) => void)("2750.000000");
  (elements(render(), "ConfirmAlertDialog")[0]!.props.onConfirm as () => void)(); await env.settle();
  assert.deepEqual(payloads.map((payload) => payload.fxRate), ["2500.000000", "2750.000000"]);
  assert.equal(elements(render(), "ConfirmAlertDialog")[0]!.props.open, false); assert.equal(refreshes, 1);
});

function directOrderEditor(catalog?: ProductOption[], creating = true) {
  const env = environment();
  let next = 0;
  const { PurchaseOrderLinesEditor, DEFAULT_PURCHASE_ORDER_LINE } = load<{
    PurchaseOrderLinesEditor: (props: unknown) => Element;
    DEFAULT_PURCHASE_ORDER_LINE: PurchaseOrderLine;
  }>("../components/purchase-order-lines-editor.tsx", {
    ...env.dependencies, "@bloqer/utils": money, "@bloqer/domain": domain, "@bloqer/services/purchase-variance-pure": variance,
    "@/lib/format-money": formatMoney,
    "@/lib/searchable-options": {
      SEARCHABLE_NONE: "none", productsToSearchableOptions: () => [], toSearchableOptions: (v: unknown) => v,
      withNoneOption: (v: unknown) => v, wbsToSearchableOptions: () => [],
    },
    "@/features/budgets/components/unit-select": { UnitSelect: "UnitSelect" },
    "@/lib/budget-units": { budgetUnitLabel: (value: string) => value },
    "@/features/finance/components/iibb-perception-fields": { DocumentTaxTotalsFooter: "DocumentTaxTotalsFooter" },
    "@/lib/cost-category-colors": { COST_CATEGORY_OPTIONS: [{ value: "MATERIAL", label: "Materiales" }, { value: "LABOR", label: "Mano de obra" }] },
  }, { crypto: { randomUUID: () => `new-${next++}` } });
  const sand = { id: "sand", description: "Arena", unit: "m3", unitCost: "22.3333", category: "MATERIAL", productId: "prod", quantity: "2.5001" };
  const labor = { id: "labor", description: "Oficial", unit: "h", unitCost: "8", category: "LABOR", productId: null, quantity: "0" };
  const gravel = { ...sand, id: "gravel", description: "Piedra", productId: null, unitCost: "10.5555", quantity: "0" };
  const wbsOptions = [
    { id: "one", code: "1", name: "Estructura", budgetName: "Base", budgetCurrency: "ARS", apuLines: [sand, gravel] },
    { id: "two", code: "2", name: "Cierre", budgetName: "Base", budgetCurrency: "USD", apuLines: [labor] },
  ];
  const choices = wbsOptions.map((wbs) => ({ wbs, apu: wbs.apuLines[0]! }));
  let lines = [{ ...DEFAULT_PURCHASE_ORDER_LINE }];
  const render = (structureLocked = false) => env.render(() => PurchaseOrderLinesEditor({
    creating, currency: "ARS", wbsOptions, lines, structureLocked, showVarianceJustification: true,
    productOptions: catalog ?? [{ name: "Arena", id: "prod", unit: "m3", sku: "SKU" }],
    onChange: (updated: PurchaseOrderLine[]) => { lines = updated; },
  }));
  const add = () => (elements(render(), "PurchaseOrderBudgetPicker")[0]!.props.onAdd as (value: typeof choices) => void)(choices);
  return {
    render, add, getLines: () => lines, choices, wbsOptions: wbsOptions as WbsOption[],
    renderControlled: (props: unknown) => env.render(() => PurchaseOrderLinesEditor(props)),
    pick(suffix: string, value: string) {
      const picker = elements(render(), "SearchableCombobox").find((node) => String(node.props.id).endsWith(suffix))!;
      (picker.props.onValueChange as (id: string) => void)(value);
    },
  };
}

test("direct budget entry replaces only the blank line and preserves APU scope, precision and currency", () => {
  const entry = directOrderEditor();
  assert.equal(elements(entry.render(), "SearchableCombobox").length, 2);
  entry.add();
  const result = entry.getLines();
  assert.equal(result.length, 2);
  assert.deepEqual(Array.from(result, (l) => [l.wbsNodeId, l.costAnalysisLineId, l.productId, l.costType, l.unit, l.quantity, l.unitPrice]), [
    ["one", "sand", "prod", "MATERIAL", "m3", "2.5001", "22.3333"],
    ["two", "labor", null, "LABOR", "h", "", ""],
  ]);
  const tree = entry.render();
  assert.ok(text(tree).includes("Ingresá el precio en ARS"));
  assert.equal(elements(tree, "DocumentTaxTotalsFooter")[0]?.props.compactCurrency, "ARS");
  assert.equal(elements(tree, "DocumentTaxTotalsFooter")[0]?.props.incomplete, true);
  const locked = entry.render(true);
  assert.equal(elements(locked, "PurchaseOrderBudgetPicker").length, 0);
  assert.equal(elements(locked, "Button").some((b) => b.props["aria-label"] || text(b).includes("Agregar línea")), false);
});

test("catalog completion preserves explicit unit, description and existing manual rows when selecting from the budget", () => {
  const entry = directOrderEditor();
  function pickProduct(value: string) {
    const picker = elements(entry.render(), "SearchableCombobox").find((e) => String(e.props.id).endsWith("-product"))!;
    (picker.props.onValueChange as (value: string) => void)(value);
  }
  pickProduct("prod");
  assert.equal(entry.getLines()[0]!.description, "Arena");
  assert.equal(entry.getLines()[0]!.unit, "m3");
  (elements(entry.render(), "UnitSelect")[0]!.props.onChange as (value: string) => void)("kg");
  (elements(entry.render(), "Input")[0]!.props.onChange as (event: unknown) => void)({ target: { value: "Descripción manual" } });
  pickProduct("none");
  pickProduct("prod");
  const original = entry.getLines()[0]!;
  assert.equal(original.description, "Descripción manual");
  assert.equal(original.unit, "kg");
  assert.match(text(entry.render()), /Revisá la unidad/);
  entry.add();
  assert.equal(entry.getLines().length, 3);
  assert.equal(entry.getLines()[0], original);
  const remove = elements(entry.render(), "Button").find((e) => e.props["aria-label"] === "Eliminar línea 2")!;
  (remove.props.onClick as () => void)();
  assert.equal(entry.getLines()[0], original);
  assert.equal(entry.getLines()[1]!.costAnalysisLineId, "labor");
});

test("budget picker searches across partidas, keeps selections across filters and ignores stale or already used items", () => {
  const env = environment();
  const { PurchaseOrderBudgetPicker } = load<{ PurchaseOrderBudgetPicker: (props: unknown) => Element }>("../components/purchase-order-budget-picker.tsx", {
    ...env.dependencies, "@/lib/format-money": formatMoney, "@/lib/budget-units": { budgetUnitLabel: (value: string) => value },
  });
  const entry = directOrderEditor();
  const wbsOptions = entry.choices.map((item) => item.wbs);
  let chosen: typeof entry.choices = [];
  const render = (used = false) => env.render(() => PurchaseOrderBudgetPicker({
    wbsOptions, lines: used ? [{ costAnalysisLineId: "labor" }] : [], currency: "ARS", onAdd: (items: typeof chosen) => { chosen = items; },
  }));
  (render().props.onOpenChange as (value: boolean) => void)(true);
  const search = (value: string) => (elements(render(), "Input")[0]!.props.onChange as (event: unknown) => void)({ target: { value } });
  for (const word of ["estructura aréna", "cierre"]) {
    search(word);
    const matches = elements(render(), "input");
    assert.equal(matches.length, 1);
    (matches[0]!.props.onChange as () => void)();
  }
  assert.match(text(render()), /Agregar 2 ítems/);
  assert.equal(elements(render(true), "input")[0]!.props.disabled, true);
  const submit = elements(render(true), "Button").find((b) => text(b) === "Agregar 1 ítem")!;
  (submit.props.onClick as () => void)();
  assert.deepEqual(Array.from(chosen, (item) => item.apu.id), ["sand"]);
  assert.equal(render().props.open, false);
});

test("new OC sends company, project, lines and optional fields once, after explicit FX review", async () => {
  const env = environment();
  const entry = directOrderEditor();
  entry.add();
  const lines = entry.getLines();
  const calls: { projectId: string; data: Record<string, unknown> & { lines: PurchaseOrderLine[] }; companyId: string }[] = [];
  const orders = { PurchaseOrderLinesEditor: "PurchaseOrderLinesEditor", DEFAULT_PURCHASE_ORDER_LINE: lines[0] };
  const { PurchaseOrderForm } = load<{ PurchaseOrderForm: (props: unknown) => Element }>("../components/purchase-order-form.tsx", {
    ...env.dependencies, "@bloqer/utils": money, "@bloqer/domain": domain,
    "@/lib/format-money": formatMoney, "@/lib/searchable-options": { toSearchableOptions: (v: unknown) => v },
    "@/features/finance/components/manual-fx-field": { ManualFxField: "ManualFxField" },
    "./purchase-order-lines-editor": orders,
    "@/lib/budget-units": { budgetUnitLabel: (unit: string) => unit },
    "@/app/(app)/proyectos/[id]/ordenes-compra/actions": {
      createPurchaseOrderAction: async (projectId: string, data: typeof calls[number]["data"], companyId: string) => {
        calls.push({ projectId, data, companyId });
        return { error: "Cambió la empresa" };
      },
    },
  }, { FormData: class { constructor(private fields: Record<string, string>) {} get(key: string) { return this.fields[key] ?? null; } } });
  const render = (emergency = false) => env.render(() => PurchaseOrderForm({
    draftActor, companyId: "A", projectId: "project", suppliers: [{ id: "supplier", label: "Proveedor" }], allowDirectPo: true,
    wbsOptions: entry.choices.map((item) => item.wbs), allowEmergencyDirectPo: emergency, purchaseRequestRequiredAboveArs: "10000",
  }));
  assert.equal(elements(render(), "Input").find((node) => node.props.name === "issueDate")!.props.defaultValue, toIsoDateInTimeZone());
  assert.ok(!text(render()).includes("Motivo de emergencia"));
  assert.ok(text(render(true)).includes("Motivo de emergencia"));
  const form = () => elements(render(true), "form")[0]!;
  const editor = () => elements(form(), "PurchaseOrderLinesEditor")[0]!;
  assert.equal(editor().props.creating, true);
  const setLines = (items: PurchaseOrderLine[]) => (editor().props.onChange as (value: PurchaseOrderLine[]) => void)(items);
  (elements(form(), "SearchableCombobox")[0]!.props.onValueChange as (value: string) => void)("supplier");
  setLines(lines);
  (elements(form(), "CurrencySelect")[0]!.props.onValueChange as (value: string) => void)("USD");
  assert.ok((editor().props.lines as PurchaseOrderLine[]).every((line) => line.unitPrice === ""));
  (elements(form(), "ManualFxField")[0]!.props.onValueChange as (value: string) => void)("1210.234567");
  (editor().props.onIibbPerceptionRateChange as (value: string) => void)("1.25");
  const priced = [{ ...lines[0]!, unitPrice: "4.4567", discountPct: "2.1234", varianceJustification: "Cambio de moneda" }, { ...lines[1]!, quantity: "3", unitPrice: "8" }];
  const fields = { issueDate: "2026-12-14", expectedDeliveryDate: "2026-12-23", notes: "Portón 2", emergencyReason: "Reposición urgente" };
  setLines([priced[0]!, { ...priced[1]!, discountPct: "101" }]);
  assert.equal(elements(form(), "Button").find((button) => button.props.type === "submit")!.props.disabled, true);
  (form().props.onSubmit as (event: unknown) => void)({ preventDefault() {}, currentTarget: fields });
  await env.settle();
  assert.equal(calls.length, 0);
  assert.match(text(form()), /descuento de la línea 2/);
  setLines(priced);
  const submit = form().props.onSubmit as (event: unknown) => void;
  for (let n = 0; n < 2; n++) submit({ preventDefault() {}, currentTarget: fields });
  await env.settle();
  assert.equal(calls.length, 1);
  const call = calls[0]!;
  assert.equal(call.data.idempotencyKey, "order-attempt");
  assert.equal(call.companyId, "A");
  assert.equal(call.projectId, "project");
  assert.equal(call.data.projectId, "project");
  assert.equal(call.data.supplierContactId, "supplier");
  for (const [key, value] of Object.entries(fields)) assert.equal(call.data[key], value);
  assert.equal(call.data.currency, "USD");
  assert.equal(call.data.fxRate, "1210.234567");
  assert.equal(call.data.iibbPerceptionRate, "1.25");
  assert.deepEqual(Array.from(call.data.lines, (l) => [l.wbsNodeId, l.costAnalysisLineId, l.unitPrice, l.sortOrder]), [
    ["one", "sand", "4.4567", 0], ["two", "labor", "8", 1],
  ]);
  assert.equal(call.data.lines[0]!.discountPct, "2.1234");
  assert.equal(call.data.lines[0]!.varianceJustification, "Cambio de moneda");
  assert.match(text(form()), /Cambió la empresa/);
  assert.equal((editor().props.lines as PurchaseOrderLine[]).length, 2);
});

test("changing the selected APU refreshes price, product, justification and shortfall without transferring the previous insumo", () => {
  const entry = directOrderEditor();
  entry.add();
  const first = entry.getLines()[0]!;
  first.unitPrice = "14.5555";
  first.varianceJustification = "Motivo específico de Arena";
  const other = entry.getLines()[1];
  const picker = elements(entry.render(), "SearchableCombobox").find((node) => String(node.props.id).endsWith("-apu"))!;
  (picker.props.onValueChange as (value: string) => void)("gravel");
  const updated = entry.getLines()[0]!;
  assert.equal(updated.description, "Piedra");
  assert.equal(updated.unitPrice, "10.5555");
  assert.equal(updated.productId, null);
  assert.equal(updated.varianceJustification, null);
  assert.equal(updated.quantity, "");
  assert.equal(entry.getLines()[1], other);
});

test("GA-AG-06-048 editing a saved line resets the old APU even with identical units or a hidden catalog", () => {
  for (const catalog of [undefined, []]) {
    const entry = directOrderEditor(catalog, false);
    const first = entry.getLines()[0]!;
    Object.assign(first, {
      id: "stored", wbsNodeId: "one", costAnalysisLineId: "sand", productId: "prod", description: "Arena",
      unit: "m3", quantity: "11", unitPrice: "29", varianceJustification: "Solo para arena",
    });
    entry.pick("-apu", "sand");
    assert.equal(entry.getLines()[0], first);
    const decimalKey = (suffix: string) => elements(entry.render(), "DecimalInput").find((el) => String(el.props.id).endsWith(suffix))!.key;
    const prevQty = decimalKey("-quantity");
    const prevPrice = decimalKey("-unit-price");
    entry.pick("-apu", "gravel");
    const second = entry.getLines()[0]!;
    assert.equal(second.id, "stored");
    assert.equal(second.costAnalysisLineId, "gravel");
    assert.equal(second.productId, null);
    assert.equal(second.description, "Piedra");
    assert.equal(second.unit, "m3");
    assert.equal(second.unitPrice, "10.5555");
    assert.equal(second.quantity, "");
    assert.equal(second.varianceJustification, null);
    assert.notEqual(decimalKey("-quantity"), prevQty);
    assert.notEqual(decimalKey("-unit-price"), prevPrice);
    for (const [selector, value] of [["-apu", "none"], ["-wbs", "two"]] as const) {
      entry.pick("-apu", "sand");
      const linked = entry.getLines()[0]!;
      assert.equal(linked.productId, catalog ? null : "prod");
      assert.equal(linked.quantity, "2.5001");
      linked.varianceJustification = "Solo para arena";
      entry.pick(selector, value);
      const detached = entry.getLines()[0]!;
      assert.equal(detached.costAnalysisLineId, null);
      assert.equal(detached.productId, null);
      assert.equal(detached.quantity, "");
      assert.equal(detached.unitPrice, "");
      assert.equal(detached.varianceJustification, null);
    }
  }
});

test("GA-AG-06-048 the edit form sends the reviewed replacement without the old SKU or variance, even above budget", async () => {
  const env = environment();
  const entry = directOrderEditor([], false);
  entry.wbsOptions[0]!.availableSaldo = "100";
  const review = { id: "order", projectId: "project", companyId: "A", expectedUpdatedAt: "2026-12-16T12:00:00.123Z" };
  const stored = {
    id: "stored", wbsNodeId: "one", costAnalysisLineId: "sand", productId: "prod", description: "Arena", unit: "m3",
    quantity: "1", unitPrice: "20", taxRate: "21", lineSubtotal: "20", lineTax: "4.20", lineTotal: "24.20",
    varianceJustification: "Solo para arena",
  };
  const order = { id: "order", supplierContactId: "supplier", currency: "ARS", lines: [stored] };
  const calls: PurchaseOrderLine[][] = [];
  const { PurchaseOrderEditForm } = load<{ PurchaseOrderEditForm: (props: unknown) => Element }>("../components/purchase-order-edit-form.tsx", {
    ...env.dependencies, "@bloqer/utils": money, "@bloqer/domain": domain, "@/lib/format-money": formatMoney,
    "@/lib/searchable-options": { toSearchableOptions: (value: unknown) => value },
    "@/lib/date-input": { toDateInput: () => "2026-12-16" },
    "@/features/finance/components/manual-fx-field": { ManualFxField: "ManualFxField" },
    "./purchase-order-lines-editor": { PurchaseOrderLinesEditor: "PurchaseOrderLinesEditor" },
    "@/app/(app)/proyectos/[id]/ordenes-compra/actions": {
      updatePurchaseOrderAction: async (id: string, project: string, data: { lines: PurchaseOrderLine[] }, displayed: unknown) => {
        assert.equal(id, review.id);
        assert.equal(project, review.projectId);
        assert.equal(displayed, review);
        calls.push(data.lines);
        return { id };
      },
    },
  }, { FormData: class { get(key: string) { return key === "issueDate" ? "2026-12-16" : null; } } });
  const form = () => env.render(() => elements(PurchaseOrderEditForm({
    projectId: review.projectId, review, order, suppliers: [], wbsOptions: entry.wbsOptions,
  }), "form")[0]!);
  const editor = () => entry.renderControlled(elements(form(), "PurchaseOrderLinesEditor")[0]!.props);
  const apu = elements(editor(), "SearchableCombobox").find(el => String(el.props.id).endsWith("-apu"))!;
  (apu.props.onValueChange as (value: string) => void)("gravel");
  const qty = elements(editor(), "DecimalInput").find(el => String(el.props.id).endsWith("-quantity"))!;
  (qty.props.onValueChange as (value: string) => void)("10");
  assert.match(text(editor()), /Saldo proyectado ARS -5,56/);
  assert.equal(elements(form(), "Button").find(el => el.props.type === "submit")!.props.disabled, false);
  (form().props.onSubmit as (event: unknown) => void)({ preventDefault() {}, currentTarget: {} });
  await env.settle();
  assert.equal(calls.length, 1);
  assert.deepEqual(Array.from(calls[0]!, l => [l.id, l.costAnalysisLineId, l.quantity, l.unitPrice, l.productId, l.varianceJustification]), [
    ["stored", "gravel", "10", "10.5555", null, null],
  ]);
});

test("GA-AG-06-049 editing a manual line compares the direct PU when the material differs", () => {
  const entry = directOrderEditor(undefined, false);
  const wbs = entry.wbsOptions[0]!;
  Object.assign(wbs, {
    budgetUnit: "m2", budgetUnitCost: "37000", directUnitCost: "45000",
    materialReferences: [{ ...wbs.apuLines![0]!, purchasable: true }],
  });
  Object.assign(entry.getLines()[0]!, {
    id: "saved", wbsNodeId: "one", description: "Piso", unit: "m2", quantity: "1", unitPrice: "45000",
  });
  const output = text(entry.render());
  assert.match(output, /Ref \(ARS\) 45\.000/);
  assert.doesNotMatch(output, /sin referencial|Justificación desvío \(obligatoria\)/);
});

test("GA-AG-06-050 the projected balance includes every net line in its partida once, with a non-blocking warning", () => {
  for (const creating of [true, false]) {
    const entry = directOrderEditor(undefined, creating);
    const wbs = entry.wbsOptions[0]!;
    wbs.availableSaldo = "100.00";
    const first = entry.getLines()[0]!;
    Object.assign(first, { wbsNodeId: "one", description: "Manual", unit: "un", quantity: "11", unitPrice: "10" });
    const output = () => text(entry.render());
    assert.match(output(), /Saldo para esta línea ARS 100,00/);
    assert.match(output(), /Saldo proyectado ARS -10,00/);
    assert.match(output(), /supera el presupuesto de la partida\. Podés continuar/);
    const second = { ...first, quantity: "1", discountPct: "10" };
    entry.getLines().push({ ...first, wbsNodeId: "two" }, second);
    assert.equal(output().match(/Saldo proyectado/g)?.length, 1);
    assert.match(output(), /Saldo proyectado ARS -19,00/);
    assert.match(output(), /Saldo para esta línea ARS 91,00/);
    first.quantity = "9.1";
    assert.match(output(), /Saldo proyectado ARS 0,00/);
    assert.doesNotMatch(output(), /supera el presupuesto/);
    second.unitPrice = "";
    assert.doesNotMatch(output(), /Saldo proyectado/);
    second.unitPrice = "10";
    second.discountPct = "101";
    assert.doesNotMatch(output(), /Saldo proyectado/);
    second.discountPct = "0";
    wbs.budgetCurrency = "USD";
    assert.doesNotMatch(output(), /Saldo proyectado|Saldo para esta línea/);
    wbs.budgetCurrency = "ARS";
    wbs.budgetWarning = "Importes no disponibles";
    assert.doesNotMatch(output(), /Saldo proyectado|Saldo para esta línea/);
  }
});

test("changing partida and then APU clears the previous suggestion and preserves deliberate cost typing", () => {
  const entry = directOrderEditor();
  entry.wbsOptions[1]!.budgetCurrency = "ARS";
  entry.add();
  const old = entry.getLines()[0]!;
  old.varianceJustification = "Solo para arena";
  old.quantity = "31";
  const other = entry.getLines()[1]!;
  entry.pick("-wbs", "one");
  entry.pick("-apu", "sand");
  assert.equal(entry.getLines()[0], old, "reselecting the same partida or APU is not a replacement");
  const costType = elements(entry.render(), "Select").find((option) => option.props.value === "MATERIAL")!;
  (costType.props.onValueChange as (value: string) => void)("LABOR");
  entry.pick("-wbs", "two");
  const detached = entry.getLines()[0]!;
  assert.equal(detached.wbsNodeId, "two");
  assert.equal(detached.costAnalysisLineId, null);
  assert.equal(detached.productId, null);
  assert.equal(detached.unit, "");
  assert.equal(detached.description, "");
  assert.equal(detached.quantity, "");
  assert.equal(detached.unitPrice, "");
  assert.equal(detached.varianceJustification, null);
  entry.pick("-apu", "labor");
  const replacement = entry.getLines()[0]!;
  assert.equal(replacement.description, "Oficial");
  assert.equal(replacement.unitPrice, "8");
  assert.equal(replacement.quantity, "");
  assert.equal(replacement.productId, null);
  assert.equal(replacement.varianceJustification, null);
  entry.pick("-wbs", "one");
  entry.pick("-apu", "gravel");
  assert.equal(entry.getLines()[0]!.costType, "LABOR");
  entry.pick("-apu", "none");
  assert.equal(entry.getLines()[0]!.costType, "LABOR");
  assert.equal(entry.getLines()[1], other);
});

test("detaching an APU resets its defaults, never a manual row or a catalog permission", () => {
  const entry = directOrderEditor([]);
  const labor = entry.wbsOptions[1]!.apuLines![0]!;
  Object.assign(labor, { quantity: null, needQty: "10", shortfallQty: null, orderedQty: "2" });
  entry.add();
  assert.equal(entry.getLines()[0]!.productId, null);
  assert.match(text(entry.render()), /Cantidad a definir/);
  const first = entry.getLines()[0]!;
  first.varianceJustification = "Solo para arena";
  entry.pick("-apu", "none");
  entry.pick("-apu", "gravel");
  const changed = entry.getLines()[0]!;
  assert.equal(changed.unitPrice, "10.5555");
  assert.equal(changed.quantity, "");
  assert.equal(changed.varianceJustification, null);
  entry.pick("-wbs", "two");
  entry.pick("-apu", "labor");
  assert.equal(entry.getLines()[0]!.costType, "LABOR");
  entry.pick("-apu", "none");
  assert.equal(entry.getLines()[0]!.costType, "MATERIAL");
  const manual = entry.getLines()[0]!;
  Object.assign(manual, { description: "Carga manual", quantity: "17", unitPrice: "234" });
  entry.pick("-wbs", "one");
  assert.equal(entry.getLines()[0]!.unitPrice, "234");
  assert.equal(entry.getLines()[0]!.description, "Carga manual");
});

test("manual references follow the material match, never a different unit, aggregated MATERIAL or implicit FX", () => {
  const entry = directOrderEditor();
  const wbs = entry.wbsOptions[0]!;
  Object.assign(wbs, {
    budgetUnitCost: "37000", budgetUnit: "m2", directUnitCost: "45000", availableSaldo: "300",
    materialReferences: [
      { id: "legacy", productId: "prod", description: "Otro", unit: "m3", unitCost: "100", purchasable: false },
      { id: "other", productId: "prod", description: "Arena", unit: "kg", unitCost: "7", purchasable: true },
      { id: "sand", productId: "prod", description: "Arena fina", unit: "m3", unitCost: "22.3333", purchasable: true },
    ],
  });
  entry.pick("-wbs", "one");
  entry.pick("-product", "prod");
  const ref = elements(entry.render(), "button").find((el) => el.props.title === "Usar este costo como precio unitario")!;
  assert.match(text(ref), /22,33/);
  (ref.props.onClick as () => void)();
  const current = entry.getLines()[0]!;
  assert.equal(current.unitPrice, "22.3333");
  const match = { ...current, productId: null, description: "  ARENA   fiNa " };
  const reference = (line: PurchaseOrderLine, currency = "ARS") => purchaseOrderPreview.lineBudgetReference(line, wbs, currency);
  assert.equal(reference(match).copyPrice, "22.3333");
  assert.equal(reference({ ...match, unit: "m2" }).copyPrice, null);
  assert.equal(reference({ ...match, description: "Sin insumo", unit: "m2" }).copyPrice, "45000");
  assert.equal(reference({ ...match, description: "Sin insumo", unit: "" }).copyPrice, null);
  assert.equal(reference({ ...match, costAnalysisLineId: "gravel" }).copyPrice, "10.5555");
  assert.equal(reference({ ...match, costAnalysisLineId: "unknown" }).copyPrice, null);
  assert.equal(reference(match, "USD").copyPrice, null);
  wbs.budgetUnit = "gl";
  assert.equal(reference({ ...match, description: "Sin insumo" }).budgetUnitCost, null);
  assert.equal(reference({ ...match, description: "Sin insumo", unit: "gl" }).copyPrice, null);
  assert.equal(reference(match).copyPrice, "22.3333");
  (elements(entry.render(), "UnitSelect")[0]!.props.onChange as (value: string) => void)("bolsa");
  const disabled = elements(entry.render(), "button").find((el) => text(el).includes("Ref."))!;
  assert.equal(disabled.props.disabled, true);
  (disabled.props.onClick as () => void)();
  assert.equal(entry.getLines()[0]!.unitPrice, "22.3333");
});

test("the balance shortcut uses the selected APU price even with a blank price field and prevents overspending after rounding", () => {
  const entry = directOrderEditor();
  const wbs = entry.wbsOptions[0]!;
  Object.assign(wbs, { availableSaldo: "1896000.00", budgetUnitCost: "37000.0000", budgetUnit: "m2" });
  Object.assign(wbs.apuLines![0]!, { unitCost: "10850", quantity: "30", unit: "bolsa" });
  Object.assign(wbs.apuLines![1]!, { unitCost: "27500", quantity: "4" });
  entry.add();
  const second = entry.getLines()[1]!;
  Object.assign(second, { wbsNodeId: "one", costAnalysisLineId: "gravel", unit: "m3", unitPrice: "", quantity: "4" });
  const shortcuts = () => elements(entry.render(), "button").filter((el) => el.props.title === "Ajustar la cantidad para consumir este saldo");
  const controls = shortcuts();
  assert.equal(controls.length, 1, "an incomplete sibling prevents a misleading balance");
  assert.match(text(controls[0]!), /1.570.500,00/);
  (controls[0]!.props.onClick as (event: unknown) => void)({ currentTarget: { closest: () => null } });
  const result = entry.getLines()[1]!;
  assert.equal(result.unitPrice, "27500");
  assert.equal(result.quantity, "57.1090");
  const preview = purchaseOrderPreview.purchaseOrderPreview(entry.getLines(), "3");
  assert.equal(preview.incomplete, false);
  assert.equal(preview.subtotal, "1895997.50");
  assert.equal(preview.availableForRow(1, "1896000.00"), "1570500.00");
  assert.equal(compareDecimal(preview.subtotal, "1896000.00"), -1);
  assert.equal(shortcuts().length, 2);
  result.quantity = "100";
  assert.equal(shortcuts()[0]!.props.disabled, true);
  assert.match(text(shortcuts()[0]!), /-854.000,00/);
});

test("balance uses net after line discounts, ignores separate partidas and handles no feasible quantity", () => {
  const entry = directOrderEditor();
  entry.add();
  const [one, two] = entry.getLines() as [PurchaseOrderLine, PurchaseOrderLine];
  Object.assign(one, { quantity: "3", unitPrice: "20", discountPct: "10", taxRate: "21" });
  Object.assign(two, { quantity: "1", unitPrice: "10", discountPct: "25", taxRate: "10.5" });
  const same = { ...two, wbsNodeId: one.wbsNodeId };
  const preview = purchaseOrderPreview.purchaseOrderPreview([one, same, two], "3");
  assert.equal(preview.availableForRow(1, "100"), "46.00");
  assert.equal(preview.availableForRow(2, "100"), "100.00");
  const q = purchaseOrderPreview.quantityForBalance;
  assert.equal(q(same, "10", "46.00"), "6.1333");
  assert.equal(q(same, "10000", "0.01"), null);
  assert.equal(q({ ...same, discountPct: "100" }, "10", "46"), null);
  assert.equal(q({ ...same, discountPct: "0" }, "0.0001", "1"), "10000.0000");
  assert.equal(q(same, "0", "46"), null);
});

test("invalid row discounts expose the affected field and never report a partial document as complete", () => {
  const entry = directOrderEditor();
  entry.add();
  const rows = entry.getLines();
  Object.assign(rows[0]!, { quantity: "2", unitPrice: "50", taxRate: "21" });
  Object.assign(rows[1]!, { quantity: "1", unitPrice: "100", taxRate: "21" });
  const discount = (v: string) => {
    const field = elements(entry.render(), "DecimalInput").find((el) => el.props.id === "po-line-new-1-discount")!;
    (field.props.onValueChange as (raw: string) => void)(v);
    return purchaseOrderPreview.purchaseOrderPreview(entry.getLines(), "3");
  };
  for (const bad of ["101", "-0.0001", "100.0001"]) {
    const result = discount(bad);
    const tree = entry.render();
    assert.equal(result.invalidDiscountIndex, 1);
    assert.equal(result.incomplete, true);
    assert.equal(result.rows[1]!.amounts, null);
    assert.match(text(tree), /Línea 2 · Ingresá un descuento entre 0 y 100/);
    assert.equal(elements(tree, "details").find((el) => text(el).includes("Revisar descuento"))!.props.open, true);
    assert.equal(elements(tree, "DocumentTaxTotalsFooter")[0]!.props.incomplete, true);
    assert.equal(elements(tree, "DecimalInput").some((el) => el.props["aria-invalid"] === true), true);
  }
  assert.equal(discount("0").total, "248.00");
  const bonified = discount("100");
  assert.equal(bonified.total, "124.00");
  assert.equal(bonified.invalidDiscountIndex, -1);
  assert.equal(bonified.incomplete, false);
  assert.equal(elements(entry.render(), "DocumentTaxTotalsFooter")[0]!.props.incomplete, false);
});

test("resizing an open direct order leaves the same form mounted until closing it", () => {
  const env = environment();
  let desktop = true;
  const { NewPurchaseOrderDialog } = load<{ NewPurchaseOrderDialog: (props: unknown) => Element }>("../components/new-purchase-order-dialog.tsx", {
    ...env.dependencies,
    "@/lib/media-query": { useHasMounted: () => true, useIsMdUp: () => desktop },
    "./purchase-order-form": { PurchaseOrderForm: "PurchaseOrderForm" },
  });
  const render = () => env.render(() => NewPurchaseOrderDialog({
    projectId: "P", companyId: "A", suppliers: [], wbsOptions: [], productOptions: [],
  }));
  (render().props.onOpenChange as (open: boolean) => void)(true);
  const before = elements(render(), "PurchaseOrderForm")[0]!;
  desktop = false;
  const resized = render();
  const after = elements(resized, "PurchaseOrderForm")[0]!;
  assert.equal(resized.props.open, true);
  assert.equal(after.props.companyId, "A");
  assert.equal(before.key, after.key);
  (after.props.onCancel as () => void)();
  assert.equal(elements(render(), "PurchaseOrderForm").length, 0);
  assert.equal(elements(render(), "Link")[0]!.props.href, "/proyectos/P/ordenes-compra/nueva");
});

test("direct order handoff requires permission and explicit confirmation, survives back, and never submits the order", async () => {
  const env = environment();
  const entry = directOrderEditor();
  entry.add();
  const sent: { data: Record<string, unknown>; companyId: string; project: string }[] = [];
  const { PurchaseOrderForm } = load<{ PurchaseOrderForm: (props: unknown) => Element }>("../components/purchase-order-form.tsx", {
    ...env.dependencies, "@bloqer/utils": money, "@bloqer/domain": domain,
    "@/lib/format-money": formatMoney,
    "@/lib/budget-units": { budgetUnitLabel: (unit: string) => unit },
    "@/lib/searchable-options": { toSearchableOptions: (v: unknown) => v },
    "@/features/finance/components/manual-fx-field": { ManualFxField: "ManualFxField" },
    "./purchase-order-lines-editor": {
      PurchaseOrderLinesEditor: "PurchaseOrderLinesEditor", DEFAULT_PURCHASE_ORDER_LINE: entry.getLines()[0],
    },
    "@/app/(app)/proyectos/[id]/ordenes-compra/actions": {
      createPurchaseOrderAction: () => assert.fail("Must not save an order"),
    },
    "@/app/(app)/proyectos/[id]/solicitudes-compra/actions": {
      createPurchaseRequestAction: async (project: string, data: Record<string, unknown>, companyId: string) => {
        sent.push({ project, data, companyId });
        return { id: "new" };
      },
    },
  }, { FormData: class { constructor(private fields: Record<string, string>) {} get(key: string) { return this.fields[key] ?? null; } } });
  const render = (canCreateRequest = true) => env.render(() => PurchaseOrderForm({
    draftActor, projectId: "P", companyId: "A", canCreateRequest, allowDirectPo: true,
    suppliers: [{ id: "supplier", label: "Supplier" }], wbsOptions: entry.wbsOptions, purchaseRequestRequiredAboveArs: "1",
  }));
  const editor = () => elements(render(), "PurchaseOrderLinesEditor")[0]!;
  const filled = entry.getLines().map((line) => ({ ...line, quantity: "2.1275", unitPrice: "10" }));
  (editor().props.onChange as (lines: PurchaseOrderLine[]) => void)(filled);
  const order = elements(render(), "form")[0]!;
  (order.props.ref as { current: unknown }).current = { expectedDeliveryDate: "2026-12-23" };
  const click = (name: string) => (elements(render(), "Button").find((node) => text(node) === name)!.props.onClick as () => void)();
  assert.doesNotMatch(text(render(false)), /Continuar como solicitud/);
  click("Continuar como solicitud");
  const review = () => elements(render(), "form")[1]!;
  assert.equal(elements(review(), "Input")[0]!.props.defaultValue, "2026-12-23");
  assert.match(text(review()), /Estructura/);
  assert.match(text(review()), /Cierre/);
  click("Volver a la orden");
  assert.equal(editor().props.lines, filled);
  assert.equal(sent.length, 0);
  click("Continuar como solicitud");
  const submit = review().props.onSubmit as (event: unknown) => void;
  for (let n = 0; n < 2; n++) submit({ preventDefault() {}, currentTarget: { neededByDate: "2026-12-23", requestNotes: "Puerta norte" } });
  await env.settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.project, "P");
  assert.equal(sent[0]!.companyId, "A");
  assert.equal(sent[0]!.data.idempotencyKey, "request-attempt");
  assert.equal(sent[0]!.data.notes, "Puerta norte");
  assert.equal((sent[0]!.data.lines as unknown[]).length, 2);
  assert.doesNotMatch(JSON.stringify(sent), /unitPrice|supplierContactId|taxRate|iibbPerceptionRate/);
});
