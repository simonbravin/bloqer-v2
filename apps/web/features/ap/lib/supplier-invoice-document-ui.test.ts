import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { createHash, randomUUID } from "node:crypto";
import ts from "typescript";
import * as domain from "@bloqer/domain";
import * as utils from "@bloqer/utils";
import * as validators from "@bloqer/validators";
import type { SupplierInvoiceDocumentPreview } from "@bloqer/ai";
import type { SupplierInvoiceCaptureScope } from "@bloqer/services";
import * as money from "../../../lib/format-money";
import * as options from "../../../lib/searchable-options";
import * as costCategories from "../../../lib/cost-category-colors";
import type { InvoiceLine } from "../components/invoice-lines-editor";
import * as projectOrderInvoice from "./project-order-invoice";
import * as prefill from "./supplier-invoice-document-prefill";
import * as review from "./supplier-invoice-document-review";
import * as submission from "./supplier-invoice-draft-submission";
import type { InvoiceAttempt, InvoiceAttemptKind } from "../../../lib/manual-draft-attempt";

// Real component event handlers, pure helpers and mutation guard; no browser, DB or provider.
// This verifies transitions/recovery, not layout or physical-device behavior.
type Element = { type: string; props: Record<string, unknown> & {
  onClick: () => void;
  onSubmit: (event: unknown) => void;
  onChange: (value: unknown) => void;
  onValueChange: (value: string) => void;
  onFileSelect: (file: File) => void;
  onApply: (value: SupplierInvoiceDocumentPreview, file: File) => void;
  onIibbPerceptionRateChange: (value: string) => void;
  lines: InvoiceLine[];
} };
function elements(tree: unknown, type: string): Element[] {
  if (Array.isArray(tree)) return tree.flatMap((child) => elements(child, type));
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const element = tree as Element;
  return [...(element.type === type ? [element] : []), ...Object.values(element.props).flatMap((child) => elements(child, type))];
}
function content(tree: unknown): string {
  if (Array.isArray(tree)) return tree.map(content).join("");
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  return tree && typeof tree === "object" && "props" in tree ? content((tree as Element).props.children) : "";
}
const named = (tree: unknown, type: string, label: string) => {
  const result = elements(tree, type).find((node) => content(node).includes(label));
  assert.ok(result, `${type}: ${label}`);
  return result;
};

function environment() {
  let index = 0;
  const attempt = {
    id: randomUUID(), pendingInvoice: null as InvoiceAttempt | null, current: null as InvoiceAttempt | null,
    get pendingId() { return this.pendingInvoice?.id ?? null; },
    completions: 0, claims: 0,
    async claimInvoice(kind: InvoiceAttemptKind) {
      this.claims++;
      return this.current ??= this.pendingInvoice ?? { id: this.id, kind, paymentKey: randomUUID(), uploadKey: randomUUID() };
    },
    complete() { this.pendingInvoice = null; this.current = null; this.completions++; },
    reset() { this.pendingInvoice = null; this.current = null; this.id = randomUUID(); },
  };
  const slots: unknown[] = [], effects: Array<() => void> = [], jobs: Promise<unknown>[] = [], navigation: string[] = [];
  const react = {
    useId() { return `test-id-${index++}`; },
    useState(initial: unknown) {
      const i = index++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [slots[i], (value: unknown) => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }];
    },
    useRef(initial: unknown) { const i = index++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
    useMemo: (fn: () => unknown) => fn(),
    useCallback(fn: unknown, deps: unknown[]) {
      const i = index++, previous = slots[i] as { deps: unknown[]; fn: unknown } | undefined;
      if (previous && deps.every((value, j) => Object.is(value, previous.deps[j]))) return previous.fn;
      slots[i] = { deps, fn };
      return fn;
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const i = index++, previous = slots[i] as { deps: unknown[]; cleanup?: () => void } | undefined;
      if (!previous || deps.some((value, j) => !Object.is(value, previous.deps[j]))) {
        const next = { deps, cleanup: previous?.cleanup };
        slots[i] = next;
        effects.push(() => { next.cleanup?.(); next.cleanup = effect() || undefined; });
      }
    },
    useTransition() {
      const [pending, setPending] = react.useState(false) as [boolean, (value: boolean) => void];
      return [pending, (work: () => Promise<unknown>) => { setPending(true); jobs.push(Promise.resolve(work()).finally(() => setPending(false))); }];
    },
  };
  const components = new Proxy({}, { get: (_, name) => String(name) });
  const dependencies: Record<string, unknown> = {
    react, "@bloqer/domain": domain, "@bloqer/utils": utils,
    "@/lib/format-money": money, "@/lib/searchable-options": options,
    "@/lib/utils": { cn: (...items: unknown[]) => items.filter(Boolean).join(" ") },
    "@/components/ui/decimal-input": { DecimalInput: "DecimalInput", reportInvalidDecimalInputs: () => true },
    "@/lib/cost-category-colors": costCategories,
    "@/lib/use-manual-draft-attempt": { useManualDraftAttempt: () => attempt },
    "next/navigation": { useRouter: () => ({ push: (href: string) => navigation.push(href), back() {} }) },
    sonner: { toast: { success() {}, warning() {}, error() {} } },
    "../lib/use-invoice-device": { useInvoiceDeviceCopies: () => ({ copies: [], transition: async () => {}, clearAfterUpload: async () => {} }) },
    "../lib/project-order-invoice": projectOrderInvoice,
    "../lib/supplier-invoice-document-prefill": prefill,
    "../lib/supplier-invoice-document-review": review,
    "../lib/supplier-invoice-draft-submission": submission,
  };
  const globals: Record<string, unknown> = { AbortController, AbortSignal, FormData, File, crypto: { randomUUID }, URL: { createObjectURL: () => "blob:fixture", revokeObjectURL() {} } };
  function load<T>(path: string): T {
    const compiled = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const exports = {};
    const jsx = (type: string | { name: string }, props: Record<string, unknown>) => ({
      type: typeof type === "string" ? type : type.name, props,
    });
    runInNewContext(compiled, { exports, ...globals, require(name: string) {
      if (name === "../lib/use-invoice-connection") return load("./use-invoice-connection.ts");
      if (name === "@/lib/use-ai-quota-cooldown") return { useAiQuotaCooldown: () => ({ blocked: false, isBlocked: () => false, onResponse: (_response: unknown, message: string) => message }) };
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith("@/components/") || name.startsWith("@/features/") || name.startsWith("./") || name === "lucide-react") return components;
      assert.fail(`Unexpected dependency ${name}`);
    } });
    return exports as T;
  }
  dependencies["../lib/invoice-example"] = { makeInvoiceExample: () => { throw new Error("Demo not enabled"); } };
  dependencies["@/hooks/use-operational-action"] = load("../../../hooks/use-operational-action.ts");
  return { load, dependencies, globals, navigation, attempt,
    render<T>(component: () => T) { index = 0; const result = component(); effects.splice(0).forEach((run) => run()); return result; },
    async settle() { await Promise.all(jobs.splice(0)); await setImmediate(); },
  };
}

const companyCapture = { tenantId: "tenant", actorUserId: "actor", activeCompanyId: "company", companyId: "company", projectId: null };

function intakeInbox(storage?: Map<string, string>) {
  const env = environment();
  const calls: { step: string; scope: SupplierInvoiceCaptureScope; key: string; batchKey?: string }[] = [];
  const file = new File(["Synthetic original"], "A.pdf", { type: "application/pdf" });
  const state = { refreshes: 0, uncertain: false, denied: false, wait: Promise.resolve(),
    offline: false, success: false, verified: false, finalized: false, discarded: false };
  env.globals.window = Object.assign(new EventTarget(), { localStorage: storage && {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } });
  env.globals.TextEncoder = TextEncoder;
  // The component and its transport share one browser realm.
  env.globals.Error = Error;
  env.globals.crypto = { randomUUID, subtle: { digest: async (_: string, bytes: Uint8Array) => createHash("sha256").update(bytes).digest() } };
  env.dependencies["@bloqer/validators"] = { DOCUMENT_INTAKE_MAX_FILES: 20, DOCUMENT_INTAKE_MAX_BYTES: 3 * 1024 * 1024 };
  env.dependencies["@/lib/manual-draft-attempt"] = env.load("../../../lib/manual-draft-attempt.ts");
  env.dependencies["../lib/document-intake-attempt"] = env.load("./document-intake-attempt.ts");
  env.globals.fetch = async () => ({ ok: false });
  env.dependencies["next/navigation"] = { useRouter: () => ({ refresh: () => { state.refreshes++; }, push: (href: string) => env.navigation.push(href) }) };
  env.dependencies["next/link"] = { default: "Link" };
  env.dependencies["../lib/document-intake-preview"] = {};
  env.dependencies["@/app/(app)/ingreso-documental/actions"] = {
    prepareIntakeAction: async (input: { idempotencyKey: string; projectId: string | null; batchKey?: string }, scope: SupplierInvoiceCaptureScope) => {
      calls.push({ step: "prepare", scope, key: input.idempotencyKey, batchKey: input.batchKey });
      assert.equal(input.projectId, scope.projectId);
      await state.wait;
      if (state.offline) throw new Error("Offline");
      if (state.success) return { data: { id: "original", verified: state.verified } };
      return { error: "No se completó", uncertain: state.uncertain, denied: state.denied };
    },
    recoverIntakeAction: async (key: string, scope: SupplierInvoiceCaptureScope) => {
      calls.push({ step: "recover", scope, key });
      if (state.offline) throw new Error("Offline");
      return { data: { id: "original", verified: state.verified, finalized: state.finalized, discarded: state.discarded } };
    },
  };
  env.dependencies["../lib/document-intake-client"] = {
    ...env.load<typeof import("./document-intake-client")>("./document-intake-client.ts"),
    intakeSourceFromFile: async (f: File) => ({ originalFileName: f.name }),
    uploadIntakeFile: async (id: string, f: File, _progress: unknown, scope: SupplierInvoiceCaptureScope, signal: AbortSignal) => {
      assert.equal(f, file); assert.equal(signal.aborted, false);
      calls.push({ step: "upload", scope, key: id });
    },
  };
  const { DocumentIntakeInbox } = env.load<{ DocumentIntakeInbox: (p: unknown) => Element }>("../components/document-intake-inbox.tsx");
  const render = (scope: SupplierInvoiceCaptureScope) => env.render(() => DocumentIntakeInbox({ items: [], scope, canCreate: true, storageConfigured: true }));
  const select = (scope: SupplierInvoiceCaptureScope, count = 1, selected = file) => {
    elements(render(scope), "Input")[0]!.props.onChange({ target: { files: Array.from({ length: count }, () => selected) } });
  };
  const manual = (scope: SupplierInvoiceCaptureScope) => named(render(scope), "Button", "Ingreso manual sin archivo").props.onClick();
  return { render, select, manual, state, calls, settle: env.settle, navigation: env.navigation };
}

test("an intake batch reads only the selected visible and still editable versions", async () => {
  const env = environment();
  const reads: string[] = [];
  env.globals.window = new EventTarget();
  env.globals.fetch = async () => ({ ok: true, json: async () => ({ enabled: true }) });
  env.dependencies["@bloqer/validators"] = validators;
  env.dependencies["next/navigation"] = { useRouter: () => ({}) };
  env.dependencies["next/link"] = { default: "Link" };
  env.dependencies["@/app/(app)/ingreso-documental/actions"] = {};
  env.dependencies["../lib/document-intake-client"] = env.load("./document-intake-client.ts");
  env.dependencies["../lib/document-intake-attempt"] = { manualIntakeAttempt: () => ({ snapshot() {} }) };
  env.dependencies["../lib/document-intake-preview"] = {
    readIntakeOriginal: async (id: string) => { reads.push(id); },
  };
  const { DocumentIntakeInbox } = env.load<{ DocumentIntakeInbox: (p: unknown) => Element }>("../components/document-intake-inbox.tsx");
  const render = (items: unknown[]) => env.render(() => DocumentIntakeInbox({
    items, scope: companyCapture, canCreate: true, storageConfigured: true,
  }));
  const original = { reviewVersion: 1, canEdit: true, projectId: null,
    source: { originalFileName: "original.pdf", verified: true } };
  const items = ["selected", "discarded", "changed", "inaccessible", "finalized"].map(id => ({ ...original, id }));
  render(items);
  await env.settle();
  const checks = elements(render(items), "input");
  assert.equal(checks.length, items.length);
  for (const checkbox of checks) checkbox.props.onChange({ target: { checked: true } });
  assert.equal(named(render([]), "Button", "Leer seleccionados").props.disabled, true);
  const refreshed = [items[0], { ...items[1], discardedAt: "today" }, { ...items[2], reviewVersion: 2 },
    { ...items[3], canEdit: false }, { ...items[4], resultInvoiceId: "invoice" }];
  const next = render(refreshed);
  assert.deepEqual(elements(next, "input").map(input => input.props.checked), [true, false]);
  named(next, "Button", "Leer seleccionados (1)").props.onClick();
  await env.settle();
  assert.deepEqual(reads, ["selected"]);
  assert.match(content(render(refreshed)), /Lectura lista/);
  assert.doesNotMatch(content(render([{ ...items[0], reviewVersion: 2 }])), /Lectura lista/);
});

test("T30 an unacknowledged manual intake keeps the key on reload until the server responds", async () => {
  const storage = new Map<string, string>();
  const first = intakeInbox(storage);
  first.state.offline = true;
  first.manual(companyCapture);
  first.manual(companyCapture);
  await first.settle();
  assert.deepEqual(first.calls.map(c => c.step), ["prepare", "recover"]);
  assert.equal(storage.size, 1);
  const recovered = intakeInbox(storage);
  recovered.state.uncertain = true;
  recovered.manual(companyCapture);
  await recovered.settle();
  assert.deepEqual(recovered.navigation, ["/ingreso-documental/original"]);
  assert.equal(new Set([...first.calls, ...recovered.calls].map(c => c.key)).size, 1);
  assert.equal(storage.size, 0);
  const next = intakeInbox(storage);
  next.state.success = true;
  next.manual(companyCapture);
  await next.settle();
  assert.notEqual(next.calls[0]?.key, first.calls[0]?.key);
  assert.equal(storage.size, 0);
});

test("T30 an uncertain upload acknowledges a verified, finalized or discarded result without retransmitting", async () => {
  for (const status of ["verified", "finalized", "discarded"] as const) {
    const storage = new Map<string, string>();
    const tab = intakeInbox(storage);
    tab.state.uncertain = true;
    tab.state[status] = true;
    tab.select(companyCapture);
    await tab.settle();
    assert.deepEqual(tab.calls.map(c => c.step), ["prepare", "recover"]);
    assert.equal(storage.size, 0);
    assert.match(content(tab.render(companyCapture)), /Abrir ingreso/);
  }
});

test("T30 a manual retry without browser storage keeps the same key in the open tab", async () => {
  const tab = intakeInbox();
  tab.state.offline = true;
  tab.manual(companyCapture);
  await tab.settle();
  assert.match(content(tab.render(companyCapture)), /Al recuperar la señal/);
  tab.state.offline = false;
  tab.state.success = true;
  tab.manual(companyCapture);
  await tab.settle();
  assert.deepEqual(tab.calls.map(c => c.step), ["prepare", "recover", "prepare"]);
  assert.equal(new Set(tab.calls.map(c => c.key)).size, 1);
  assert.deepEqual(tab.navigation, ["/ingreso-documental/original"]);
});

test("T30 two equal originals intentionally selected together keep separate attempts in one recoverable batch", async () => {
  const storage = new Map<string, string>();
  const first = intakeInbox(storage);
  first.select(companyCapture, 2);
  await first.settle();
  const firstKeys = first.calls.map(c => c.key);
  assert.equal(new Set(firstKeys).size, 2);
  assert.equal(new Set(first.calls.map(c => c.batchKey)).size, 1);
  assert.equal(storage.size, 2);
  const replay = intakeInbox(storage);
  replay.state.success = true;
  replay.select(companyCapture);
  await replay.settle();
  assert.equal(storage.size, 1);
  const remaining = intakeInbox(storage);
  remaining.state.success = true;
  remaining.select(companyCapture);
  await remaining.settle();
  assert.equal(storage.size, 0);
  const attempts = [replay.calls[0]!, remaining.calls[0]!];
  assert.deepEqual(attempts.map(c => c.key).sort(), firstKeys.sort());
  assert.ok(attempts.every(c => c.batchKey === first.calls[0]!.batchKey));
});

test("T30 reselecting the same original restores its attempt and batch across tabs until acknowledged", async () => {
  const storage = new Map<string, string>();
  const first = intakeInbox(storage);
  first.state.offline = true;
  first.select(companyCapture);
  await first.settle();
  assert.deepEqual(first.calls.map(c => c.step), ["prepare", "recover"]);
  const { key, batchKey } = first.calls[0]!;
  assert.ok(batchKey);
  assert.doesNotMatch(JSON.stringify([...storage]), /A\.pdf|Synthetic original/);
  const original = new Map(storage);
  for (const change of [{ actorUserId: "other" }, { tenantId: "other" }, { companyId: "other" }, { projectId: "other" }]) {
    const another = intakeInbox(new Map(original));
    another.select({ ...companyCapture, ...change });
    await another.settle();
    assert.notEqual(another.calls[0]?.key, key);
  }
  const renamed = intakeInbox(new Map(original));
  renamed.select(companyCapture, 1, new File(["Synthetic original"], "B.pdf", { type: "application/pdf" }));
  await renamed.settle();
  assert.notEqual(renamed.calls[0]?.key, key);
  const a = intakeInbox(storage), b = intakeInbox(storage);
  const pending = Promise.withResolvers<void>();
  a.state.wait = pending.promise;
  for (const tab of [a, b]) {
    tab.state.success = true;
    tab.state.verified = true;
    tab.select(companyCapture);
    await tab.settle();
    assert.equal(tab.calls[0]?.key, key);
    assert.equal(tab.calls[0]?.batchKey, batchKey);
    assert.equal(tab.calls.length, 1);
  }
  assert.equal(storage.size, 0);
  const next = intakeInbox(storage);
  next.select(companyCapture);
  await next.settle();
  assert.notEqual(next.calls[0]?.key, key);
  pending.resolve();
  await a.settle();
  assert.equal(storage.size, 1, "old tab cannot erase a new attempt");
  assert.match(content(a.render(companyCapture)), /Original verificado/);
});

test("a lost intake write response requires recovery before saving, applying AI, or finalizing again", async () => {
  for (const step of ["save", "discard", "finalize", "uncertain-discard"]) {
    const env = environment();
    const initial = { id: "intake", reviewLabels: { parent: null, orderCodes: {} }, reviewVersion: 1,
      canEdit: true, projectId: null, source: { verified: true } };
    const writes: string[] = [];
    const lost = (operation: string) => async () => {
      writes.push(operation);
      if (step === "uncertain-discard") return { error: "No se pudo confirmar", uncertain: true };
      throw new Error("Lost response");
    };
    env.globals.window = new EventTarget();
    env.dependencies["@bloqer/validators"] = validators;
    env.dependencies["next/link"] = { default: "Link" };
    env.dependencies["@/app/(app)/ingreso-documental/actions"] = {
      getIntakeAction: async () => ({ data: initial }),
      saveIntakeReviewAction: step === "finalize"
        ? async (input: { review: unknown }) => ({ data: { ...initial, review: input.review } })
        : lost("save"),
      intakeMatchesAction: async () => ({ data: [] }),
      discardIntakeAction: lost("discard"),
      finalizeIntakeAction: lost("finalize"),
    };
    env.dependencies["../lib/document-intake-preview"] = {
      takeIntakeProposal: () => ({ canApply: true, blockingReasons: [], reviewReasons: [], warnings: [] }),
    };
    env.dependencies["../lib/document-intake-orders"] = {};
    env.dependencies["../lib/document-intake-client"] = env.load("./document-intake-client.ts");
    const { DocumentIntakeReviewForm } = env.load<{ DocumentIntakeReviewForm: (p: unknown) => Element }>("../components/document-intake-review.tsx");
    const render = () => env.render(() => DocumentIntakeReviewForm({
      initial, scope: companyCapture, suppliers: [], poOptions: [], wbsOptions: [], aiEnabled: true, sourcesAvailable: true,
    }));
    const submit = () => elements(render(), "form")[0]!.props.onSubmit({ preventDefault() {} });
    if (step === "save") submit();
    else if (step === "finalize") {
      submit();
      await env.settle();
      elements(render(), "input").at(-1)!.props.onChange({ target: { checked: true } });
      const create = named(render(), "Button", "Crear borrador");
      assert.equal(create.props.disabled, false);
      create.props.onClick();
    } else named(render(), "Button", "Descartar ingreso").props.onClick();
    await env.settle();
    const tree = render();
    assert.match(content(tree), /Recuperá este mismo ingreso/);
    assert.equal(elements(tree, "fieldset")[0]!.props.disabled, true);
    for (const label of ["Aplicar propuesta", "Crear borrador", "Descartar ingreso"]) {
      assert.equal(named(tree, "Button", label).props.disabled, true);
    }
    submit();
    await env.settle();
    assert.deepEqual(writes, [step.replace("uncertain-", "")]);
    named(render(), "Button", "Recuperar última").props.onClick();
    await env.settle();
    assert.equal(elements(render(), "fieldset")[0]!.props.disabled, false);
  }
});

test("T38 an explicit denial closes the intake header, review and signed original but a network failure preserves edits", async () => {
  for (const step of ["recover", "read", "matches", "offline"]) {
    const env = environment();
    const rejected = { error: "Private detail", denied: true };
    const initial = { id: "intake", reviewLabels: { parent: null, orderCodes: {} }, reviewVersion: 1,
      canEdit: true, projectId: null, source: { verified: true } };
    env.globals.Error = Error;
    env.globals.window = Object.assign(new EventTarget(), { setTimeout: () => 1, clearTimeout() {} });
    env.dependencies["@bloqer/validators"] = validators;
    env.dependencies["next/link"] = { default: "Link" };
    env.dependencies["@/app/(app)/ingreso-documental/actions"] = {
      intakeOriginalAction: async () => ({ data: { url: "synthetic-original" } }),
      getIntakeAction: async () => { if (step === "offline") throw new Error("Offline"); return rejected; },
      saveIntakeReviewAction: async () => ({ data: initial }),
      intakeMatchesAction: async () => rejected,
    };
    env.dependencies["../lib/document-intake-preview"] = {
      takeIntakeProposal: () => null,
      readIntakeOriginal: async () => { throw Object.assign(new Error("Unavailable"), { status: 404 }); },
    };
    env.dependencies["../lib/document-intake-orders"] = {};
    env.dependencies["../lib/document-intake-client"] = env.load("./document-intake-client.ts");
    const { DocumentIntakeReviewForm } = env.load<{ DocumentIntakeReviewForm: (p: unknown) => Element }>("../components/document-intake-review.tsx");
    const render = () => env.render(() => DocumentIntakeReviewForm({
      initial, children: "private-header.pdf", scope: companyCapture, suppliers: [], poOptions: [], wbsOptions: [],
      aiEnabled: true, sourcesAvailable: true,
    }));
    elements(render(), "Input").at(-1)!.props.onChange({ target: { value: "Private note" } });
    named(render(), "Button", "Consultar original").props.onClick();
    await env.settle();
    assert.equal(elements(render(), "a")[0]!.props.href, "synthetic-original");
    if (step === "matches") elements(render(), "form")[0]!.props.onSubmit({ preventDefault() {} });
    else named(render(), "Button", step === "read" ? "Leer comprobante" : "Recuperar última").props.onClick();
    await env.settle();
    const tree = render();
    assert.equal(elements(tree, "a").length, 0);
    if (step === "offline") {
      assert.equal(elements(tree, "Input").at(-1)!.props.value, "Private note");
      assert.match(content(tree), /Offline/);
    } else {
      assert.equal(elements(tree, "form").length, 0);
      assert.doesNotMatch(JSON.stringify(tree), /synthetic-original|private-header|Private/);
      assert.equal(named(tree, "Link", "Volver a la bandeja").props.href, "/ingreso-documental");
    }
  }
});

test("T38 sign-out in another tab removes the mounted workspace and clears pending readings", () => {
  const env = environment();
  let notify!: (event: { data: string }) => void;
  let cleared = 0;
  env.globals.BroadcastChannel = class {
    constructor(channel: string) { assert.equal(channel, "session-exit"); }
    set onmessage(listener: typeof notify) { notify = listener; }
    close() {}
  };
  env.dependencies["@/lib/jobsite-draft-session"] = { jobsiteLogoutChannel: "session-exit" };
  env.dependencies["@/features/ap/lib/document-intake-preview"] = { clearIntakeProposals() { cleared++; } };
  const { default: Layout } = env.load<{ default: (p: unknown) => Element }>("../../../app/(app)/ingreso-documental/layout.tsx");
  const render = () => env.render(() => Layout({ children: "A.pdf" }));
  assert.equal(content(render()), "A.pdf");
  notify({ data: "other" }); assert.equal(content(render()), "A.pdf");
  notify({ data: "logout" });
  assert.equal(cleared, 1);
  const after = content(render());
  assert.doesNotMatch(after, /A\.pdf/);
  assert.match(after, /Se cerró la sesión/);
});

test("T38 refreshing a failed upload never retargets a file across accounts, companies or worksites", async () => {
  const original = { ...companyCapture, projectId: "shared" };
  for (const patch of [{ actorUserId: "different" }, { tenantId: "other" }, { activeCompanyId: "B", companyId: "B" },
    { projectId: "other" }, { projectId: null }]) {
    const box = intakeInbox();
    box.select(original);
    await box.settle();
    assert.equal(box.state.refreshes, 1);
    assert.match(content(box.render(original)), /Reintentar esta carga/);
    const after = box.render({ ...original, ...patch });
    assert.doesNotMatch(content(after), /A\.pdf|Reintentar esta carga/);
    assert.equal(elements(after, "Input").length, 0);
    assert.deepEqual(box.calls.map(c => c.step), ["prepare"]);
  }
});

test("T38 a transport retry in the same context keeps the key, file and destination including no worksite", async () => {
  for (const scope of [companyCapture, { ...companyCapture, projectId: "shared" }]) {
    const box = intakeInbox();
    box.select(scope);
    await box.settle();
    box.state.uncertain = true;
    named(box.render({ ...scope }), "Button", "Reintentar esta carga").props.onClick();
    await box.settle();
    assert.deepEqual(box.calls.map(c => c.step), ["prepare", "prepare", "recover", "upload"]);
    assert.equal(new Set(box.calls.slice(0, 3).map(c => c.key)).size, 1);
    assert.ok(box.calls.every(c => c.scope === scope));
    assert.match(content(box.render(scope)), /Original verificado/);
  }
});

test("T38 a changed account or rejection during preparation stops the queued files and any recovery", async () => {
  for (const denied of [false, true]) {
    const box = intakeInbox();
    const gate = Promise.withResolvers<void>();
    box.state.wait = gate.promise;
    box.state.uncertain = !denied;
    box.state.denied = denied;
    box.select(companyCapture, 4);
    await box.settle();
    assert.equal(box.calls.length, 2);
    if (!denied) box.render({ ...companyCapture, actorUserId: "different" });
    gate.resolve();
    await box.settle();
    assert.deepEqual(box.calls.map(c => c.step), ["prepare", "prepare"]);
    assert.equal(box.state.refreshes, denied ? 1 : 0);
    if (denied) assert.doesNotMatch(content(box.render(companyCapture)), /A\.pdf|Reintentar esta carga/);
  }
});

const preview: SupplierInvoiceDocumentPreview = {
  documentKind: "INVOICE", currency: "ARS", supplierName: "Proveedor fixture", supplierTaxId: null, fiscalReference: "FIXTURE",
  invoiceLetter: null, issueDate: null, dueDate: null, pricesIncludeTax: null,
  iibbPerceptionRate: null, iibbPerceptionAmount: null, subtotal: "100.00", taxTotal: null, total: "100.00",
  lines: [{ description: "Material", quantity: "1", unitPrice: "100", taxRate: null, discountPercent: null }],
  warnings: [], reviewReasons: ["Completá IVA e IIBB."], canApply: true, blockingReasons: [],
};

test("new invoice applies only an unambiguous supplier and waits for a click on a similar name", async () => {
  for (const decision of ["select", "confirm", "conflict"] as const) {
    const env = environment();
    env.globals.fetch = async () => ({ ok: true, json: async () => ({ enabled: true }) });
    env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] = {};
    env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] = {
      createCompanySupplierInvoiceAction: () => assert.fail("matching must not save"),
    };
    const { SupplierInvoiceForm } = env.load<{ SupplierInvoiceForm(p: unknown): Element }>("../components/supplier-invoice-form.tsx");
    const { InvoiceSupplierChoice } = env.load<{ InvoiceSupplierChoice(p: unknown): Element }>("../components/invoice-supplier-choice.tsx");
    const supplier = { id: "supplier", label: "Materiales del Norte", supplierNames: { legalName: "Materiales del Norte", fantasyName: "Norte" } };
    const render = () => env.render(() => SupplierInvoiceForm({ captureScope: companyCapture, companyFinanzas: true, storageConfigured: true, suppliers: [supplier] }));
    const payee = () => elements(render(), "SearchableCombobox").find(node => node.props.id === "invoice-payee")!.props;
    render(); await env.settle();
    named(render(), "button", "Desde un comprobante").props.onClick();
    const file = new File(["test"], "demo.jpg", { type: "image/jpeg" });
    elements(render(), "DocumentUploadZone")[0]!.props.onFileSelect(file);
    const reading = { ...preview, supplierMatch: { decision, candidates: [{ id: supplier.id, basis: decision === "select" ? "legal" : "similar" }] } };
    elements(render(), "SupplierInvoiceDocumentAssistant")[0]!.props.onApply(reading, file);
    const choice = () => InvoiceSupplierChoice(elements(render(), "InvoiceSupplierChoice")[0]!.props);
    if (decision === "select") {
      assert.equal(payee().value, supplier.id);
      assert.match(content(choice()), /Seleccionado por razón social/);
      assert.doesNotMatch(content(choice()), /Proveedor leído/);
    } else {
      assert.equal(payee().value, "");
      if (decision === "conflict") assert.match(content(choice()), /no coinciden/);
      elements(choice(), "button")[0]!.props.onClick();
      assert.equal(payee().value, supplier.id);
    }
    assert.equal(named(render(), "Button", "Guardar borrador").props.disabled, true);
    assert.deepEqual(env.navigation, []);
  }
});

test("company capture: partial prefill requires completion/reconfirmation and retries only the saved draft's attachment", async () => {
  const env = environment(), creates: unknown[] = [], uploads: string[] = [];
  let uploadFails = true;
  env.globals.fetch = async () => ({ ok: true, json: async () => ({ enabled: true }) });
  env.globals.FormData = class { get(name: string) { return name === "issueDate" ? "2026-11-19" : name === "dueDate" ? "2026-12-19" : null; } };
  env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] = {};
  env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] = {
    createCompanySupplierInvoiceAction: async (input: unknown) => { creates.push(input); return { id: "saved-draft" }; },
  };
  env.dependencies["@/features/documents/lib/client-upload-document"] = {
    clientUploadDocument: async (input: { linkedEntityId: string }) => { uploads.push(input.linkedEntityId); return uploadFails ? { error: "Sin conexión" } : { id: "attachment" }; },
  };
  const { SupplierInvoiceForm } = env.load<{ SupplierInvoiceForm: (props: unknown) => Element }>("../components/supplier-invoice-form.tsx");
  const props = { captureScope: companyCapture, companyFinanzas: true, companyCountry: "AR", storageConfigured: true, suppliers: [{ id: "supplier", label: "Proveedor", country: "AR" }] };
  const render = () => env.render(() => SupplierInvoiceForm(props));
  const submit = (tree: Element) => elements(tree, "form")[0]!.props.onSubmit({ preventDefault() {}, currentTarget: {} });
  render(); await env.settle();
  named(render(), "button", "Desde un comprobante").props.onClick();
  assert.equal(elements(render(), "fieldset")[1]!.props.disabled, true);
  submit(render()); assert.equal(creates.length, 0);
  const file = new File(["fixture"], "factura.pdf", { type: "application/pdf" });
  elements(render(), "DocumentUploadZone")[0]!.props.onFileSelect(file);
  elements(render(), "SupplierInvoiceDocumentAssistant")[0]!.props.onApply(preview, file);
  let tree = render();
  const editor = () => elements(render(), "InvoiceLinesEditor")[0]!;
  assert.equal(editor().props.lines[0]!.taxRate, "");
  assert.equal(editor().props.iibbPerceptionRate, "");
  assert.equal(editor().props.amountsPending, true);
  assert.equal(named(tree, "Button", "Guardar borrador").props.disabled, true);
  submit(tree); assert.equal(creates.length, 0);
  elements(tree, "SearchableCombobox").find((node) => node.props.id === "invoice-payee")!.props.onValueChange("supplier");
  elements(tree, "InvoiceLetterSelect")[0]!.props.onValueChange("A");
  for (const [id, value] of [["issueDate", "2026-11-19"], ["dueDate", "2026-12-19"]]) elements(tree, "Input").find((node) => node.props.id === id)!.props.onChange({ target: { value } });
  elements(tree, "Select")[0]!.props.onValueChange("net");
  editor().props.onIibbPerceptionRateChange("0");
  editor().props.onChange([{ ...editor().props.lines[0], taxRate: "0", discountPct: "0" }]);
  tree = render();
  const confirm = () => elements(render(), "input").find((node) => node.props.type === "checkbox")!;
  assert.equal(confirm().props.disabled, false);
  confirm().props.onChange({ target: { checked: true } });
  assert.equal(named(render(), "Button", "Guardar borrador").props.disabled, false);
  elements(render(), "ExpandableNotesField")[0]!.props.onChange({ target: { value: "Nota revisada" } });
  assert.equal(confirm().props.checked, false);
  confirm().props.onChange({ target: { checked: true } });
  editor().props.onChange([{ ...editor().props.lines[0], unitPrice: "99" }]);
  assert.equal(confirm().props.checked, false);
  // Returning to the previous amount is another edit, not a new human review.
  editor().props.onChange([{ ...editor().props.lines[0], unitPrice: "100" }]);
  assert.equal(confirm().props.checked, false);
  assert.equal(named(render(), "Button", "Guardar borrador").props.disabled, true);
  submit(render()); assert.equal(creates.length, 0);
  confirm().props.onChange({ target: { checked: true } });
  tree = render(); submit(tree); submit(tree); await env.settle();
  assert.equal(creates.length, 1);
  assert.equal((creates[0] as { manualAttempt: { sourceSha256: string } }).manualAttempt.sourceSha256,
    createHash("sha256").update("fixture").digest("hex"));
  assert.deepEqual(uploads, ["saved-draft"]);
  assert.deepEqual(env.navigation, []);
  tree = render();
  assert.equal(elements(tree, "fieldset")[0]!.props.disabled, true);
  uploadFails = false;
  named(tree, "Button", "Reintentar adjunto").props.onClick(); await env.settle();
  assert.equal(creates.length, 1);
  assert.deepEqual(uploads, ["saved-draft", "saved-draft"]);
  assert.deepEqual(env.navigation, ["/finanzas/facturas-proveedor/saved-draft"]);
});

test("resuming an existing attachment retains its key and never enters creation again", async () => {
  const env = environment();
  const file = new File(["jpg"], "demo.jpg", { type: "image/jpeg" });
  const uploads: string[] = [];
  let removed = 0;
  const known = { delivery: { kind: "attachment", invoiceId: "same-invoice", uploadKey: "same-upload" } };
  env.globals.fetch = async () => ({ ok: true, json: async () => ({ enabled: true }) });
  env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] = {};
  env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] = {
    createCompanySupplierInvoiceAction: () => assert.fail("cannot create from a confirmed invoice"),
  };
  env.dependencies["@/features/documents/lib/client-upload-document"] = {
    clientUploadDocument: async (input: { linkedEntityId: string; idempotencyKey: string }) => {
      uploads.push(input.linkedEntityId + "/" + input.idempotencyKey);
      return { documentId: "existing", storageConfigured: true };
    },
  };
  env.dependencies["../lib/use-invoice-device"] = {
    useInvoiceDeviceCopies: (_scope: unknown, _session: unknown, attached: File | null) => ({
      copies: [known], active: attached ? known : null, restore: async () => ({ file, copy: known }),
      transition: () => assert.fail("should not reserve a second creation"), clearAfterUpload: async () => { removed++; },
    }),
  };
  const { SupplierInvoiceForm } = env.load<{ SupplierInvoiceForm(p: unknown): Element }>("../components/supplier-invoice-form.tsx");
  const render = () => env.render(() => SupplierInvoiceForm({ captureScope: companyCapture, companyFinanzas: true, storageConfigured: true, suppliers: [] }));
  render(); await env.settle();
  const restore = elements(render(), "InvoiceDeviceList")[0]!.props.onRestore as (copy: unknown) => void;
  restore(known);
  await env.settle();
  render();
  assert.deepEqual(uploads, []);
  assert.equal(removed, 0);
  named(render(), "Button", "Reintentar adjunto").props.onClick();
  await env.settle();
  assert.deepEqual(uploads, ["same-invoice/same-upload"]);
  assert.equal(removed, 1);
  assert.deepEqual(env.navigation, ["/finanzas/facturas-proveedor/same-invoice"]);
});

test("a download click or same-size wrong file is not proof that the original was saved", async () => {
  const env = environment();
  const { InvoiceOfflineCopy } = env.load<{ InvoiceOfflineCopy(p: unknown): Element }>("../components/invoice-offline-copy.tsx");
  const file = new File(["123"], "original.pdf");
  const render = () => env.render(() => InvoiceOfflineCopy({ file, originalUrl: "blob:local" }));
  named(render(), "a", "Descargar copia").props.onClick();
  assert.doesNotMatch(content(render()), /Copia verificada/);
  const compare = async (data: string) => {
    elements(render(), "input")[0]!.props.onChange({ target: { files: [new File([data], "copy.pdf")] } });
    await env.settle();
  };
  await compare("124");
  assert.match(content(render()), /copia es distinta/);
  await compare("123");
  assert.match(content(render()), /Copia verificada/);
});

test("the capture guard warns on close, releases on discard and clears the dialog on sign-out", () => {
  const env = environment();
  const events = new EventTarget();
  let prompts = 0, closed = false, accepted = false, logout: ((event: { data: string }) => void) | undefined;
  env.globals.window = Object.assign(events, { confirm() { prompts++; return accepted; } });
  env.globals.BroadcastChannel = class {
    set onmessage(fn: (event: { data: string }) => void) { logout = fn; }
    close() { logout = undefined; }
  };
  env.dependencies["@/lib/jobsite-draft-session"] = { jobsiteLogoutChannel: "scope-exit" };
  const { useInvoiceCaptureGuard } = env.load<{
    useInvoiceCaptureGuard(open: boolean, change: (next: boolean) => void): {
      onFileChange(selected: boolean): void; canClose(): boolean;
    };
  }>("./use-invoice-capture-guard.ts");
  const guard = env.render(() => useInvoiceCaptureGuard(true, next => { closed = !next; }));
  assert.equal(guard.canClose(), true);
  assert.equal(prompts, 0);
  guard.onFileChange(true);
  assert.equal(guard.canClose(), false);
  accepted = true;
  assert.equal(guard.canClose(), true);
  guard.onFileChange(false);
  assert.equal(guard.canClose(), true);
  assert.equal(prompts, 2);
  guard.onFileChange(true);
  logout!({ data: "logout" });
  assert.equal(closed, true);
  assert.equal(guard.canClose(), true);
  assert.equal(prompts, 2);
});

test("a sign-in redirect during a read hides the original and reports loss of access to the form", async () => {
  const env = environment();
  let policy = "";
  let denied = 0;
  env.globals.fetch = async (_url: string, init: RequestInit) => {
    policy = init.redirect ?? "";
    return { type: "opaqueredirect", status: 0, ok: false };
  };
  const { SupplierInvoiceDocumentAssistant } = env.load<{ SupplierInvoiceDocumentAssistant(p: unknown): Element }>(
    "../components/supplier-invoice-document-assistant.tsx",
  );
  const file = new File(["%PDF"], "original.pdf", { type: "application/pdf" });
  const render = () => env.render(() => SupplierInvoiceDocumentAssistant({
    file, originalUrl: "blob:fixture", disabled: false, offline: false, onBusyChange() {}, onApply() { assert.fail(); },
    onAccessDenied() { denied++; },
  }));
  assert.equal(named(render(), "a", "Descargar copia").props.download, file.name);
  named(render(), "Button", "Leer comprobante").props.onClick();
  await env.settle();
  assert.equal(policy, "manual");
  assert.equal(denied, 1);
  assert.equal(render(), null);
});

test("offline capture retains the original, reconnect only checks access and stale sessions cannot save", async () => {
  const env = environment();
  const network = new EventTarget();
  const nav = { onLine: false };
  const requests: string[] = [];
  let allowed = true, signalLost = false;
  let creates = 0;
  const captureScope = { tenantId: "tenant", actorUserId: "viewer", activeCompanyId: "A", companyId: "A", projectId: null };
  Object.assign(env.globals, {
    window: network, navigator: nav,
    fetch: async (_url: string, init: RequestInit) => {
      requests.push(init.method ?? "GET");
      assert.equal(init.body, undefined);
      assert.equal((init.headers as Record<string, string>)["x-bloqer-invoice-scope"], JSON.stringify(captureScope));
      if (signalLost) throw new TypeError("Network unavailable");
      return { status: allowed ? 200 : 409, ok: allowed, json: async () => ({ enabled: true }) };
    },
  });
  env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] = {};
  env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] = {
    createCompanySupplierInvoiceAction: async () => { creates++; return { id: "should-not-run" }; },
  };
  const { SupplierInvoiceForm } = env.load<{ SupplierInvoiceForm(p: unknown): Element }>("../components/supplier-invoice-form.tsx");
  const props = { captureScope, companyFinanzas: true, storageConfigured: true, suppliers: [{ id: "supplier", label: "Proveedor" }] };
  const render = () => env.render(() => SupplierInvoiceForm(props));
  const read = () => elements(render(), "SupplierInvoiceDocumentAssistant")[0]!.props;
  const submit = () => elements(render(), "form")[0]!.props.onSubmit({ preventDefault() {}, currentTarget: {} });
  render();
  named(render(), "button", "Desde un comprobante").props.onClick();
  const file = new File(["%PDF-1.7"], "factura.pdf", { type: "application/pdf" });
  elements(render(), "DocumentUploadZone")[0]!.props.onFileSelect(file);
  render();
  assert.equal(read().file, file);
  assert.equal(read().disabled, true);
  assert.equal(elements(render(), "InvoiceOfflineCopy")[0]!.props.file, file);
  const invalid = new File(["bad"], "wrong.heic", { type: "image/heic" });
  elements(render(), "DocumentUploadZone")[0]!.props.onFileSelect(invalid);
  assert.equal(read().file, file);
  read().onApply(preview, file);
  submit(); await env.settle();
  assert.equal(creates, 0);
  assert.deepEqual(requests, []);
  nav.onLine = true;
  network.dispatchEvent(new Event("online"));
  await env.settle();
  assert.deepEqual(requests, ["GET"]);
  assert.equal(read().disabled, false);
  assert.equal(read().file, file);
  assert.match(content(render()), /Volvió la conexión/);
  signalLost = true;
  network.dispatchEvent(new Event("focus"));
  await env.settle();
  assert.equal(read().file, file);
  assert.equal(read().originalUrl, "blob:fixture");
  assert.match(content(render()), /No pudimos conectar con Bloqer/);
  signalLost = false;
  nav.onLine = false;
  network.dispatchEvent(new Event("offline"));
  assert.equal(read().disabled, true);
  allowed = false;
  nav.onLine = true;
  network.dispatchEvent(new Event("online"));
  await env.settle();
  const denied = render();
  assert.equal(elements(denied, "SupplierInvoiceDocumentAssistant").length, 0);
  assert.equal(elements(denied, "InvoiceOfflineCopy").length, 0);
  assert.equal(elements(denied, "a").length, 0);
  assert.match(content(denied), /validar tu sesión/);
  assert.equal(creates, 0);
  assert.deepEqual(requests, ["GET", "GET", "GET"]);
});

test("a denied read or a changed workspace releases an open original, even after a late probe or another reconnect", async () => {
  for (const reason of ["post", "account", "tenant", "company", "activeCompany", "project", "focus"]) {
    const env = environment(), network = new EventTarget(), revoked: string[] = [];
    let status = 200, requests = 0, finish!: () => void;
    const delayed = new Promise<void>(resolve => { finish = resolve; });
    Object.assign(env.globals, {
      window: network, navigator: { onLine: true },
      URL: { createObjectURL: () => "blob:private", revokeObjectURL: (url: string) => revoked.push(url) },
      fetch: async (_url: string, init: RequestInit) => {
        assert.equal(init.body, undefined);
        if (++requests > 1 && reason === "post") await delayed;
        return { status, ok: status === 200, json: async () => ({ enabled: true }) };
      },
    });
    env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] = {};
    env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] = {};
    const { SupplierInvoiceForm } = env.load<{ SupplierInvoiceForm(p: unknown): Element }>("../components/supplier-invoice-form.tsx");
    const render = (captureScope: SupplierInvoiceCaptureScope = companyCapture) => env.render(() =>
      SupplierInvoiceForm({ captureScope, companyFinanzas: true, storageConfigured: true, suppliers: [] }));
    render(); await env.settle();
    named(render(), "button", "Desde un comprobante").props.onClick();
    const file = new File(["fixture"], "private.jpg", { type: "image/jpeg" });
    elements(render(), "DocumentUploadZone")[0]!.props.onFileSelect(file);
    render();
    const assistant = elements(render(), "SupplierInvoiceDocumentAssistant")[0]!.props;
    assert.equal(assistant.originalUrl, "blob:private");
    if (reason === "post") {
      network.dispatchEvent(new Event("focus"));
      (assistant.onAccessDenied as () => void)();
    } else {
      assistant.onApply(preview, file);
      assert.match(content(render()), /private.jpg/);
      if (reason === "focus") {
        status = 403;
        network.dispatchEvent(new Event("focus"));
        await env.settle();
      }
    }
    const changed: SupplierInvoiceCaptureScope = { ...companyCapture };
    if (reason === "account") changed.actorUserId = "other";
    if (reason === "tenant") changed.tenantId = "other";
    if (reason === "company") changed.companyId = "other";
    if (reason === "activeCompany") changed.activeCompanyId = "other";
    if (reason === "project") changed.projectId = "other";
    const locked = render(changed);
    assert.match(content(locked), /validar tu sesión/);
    assert.doesNotMatch(content(locked), /private.jpg/);
    assert.equal(elements(locked, "form").length, 0);
    assert.equal(elements(locked, "a").length, 0);
    assert.deepEqual(revoked, ["blob:private"]);
    status = 200;
    finish();
    await env.settle();
    assert.match(content(render()), /validar tu sesión/);
    network.dispatchEvent(new Event("offline"));
    network.dispatchEvent(new Event("online"));
    await env.settle();
    assert.match(content(render()), /validar tu sesión/);
    assert.deepEqual(env.navigation, []);
  }
});

test("document entry clears immediate payment even on manual fallback", async () => {
  const { env, render, mode, paid } = projectForm(true);
  render(); await env.settle();
  elements(render(), "input").find(node => node.props.type === "checkbox")!.props.onChange({ target: { checked: true } });
  assert.match(content(render()), /Cuenta de pago/);
  mode("Desde un comprobante");
  mode("Carga manual");
  assert.doesNotMatch(content(render()), /Cuenta de pago/);
  assert.equal(elements(render(), "input").find(node => node.props.type === "checkbox")!.props.checked, false);
  assert.equal(paid.length, 0);
});

test("a late assistant response after a lost signal does not apply or resend the original", async () => {
  const env = environment(), nav = { onLine: true };
  let reads = 0, resolve!: (value: unknown) => void;
  const captureScope = { tenantId: "tenant", actorUserId: "user", activeCompanyId: "A", companyId: "A", projectId: "obra" };
  env.globals.navigator = nav;
  env.globals.fetch = (_url: string, init: { headers: Record<string, string>; body: FormData }) => {
    assert.equal(init.headers["x-bloqer-invoice-scope"], JSON.stringify(captureScope));
    assert.equal(init.body.get("projectId"), "obra");
    reads++;
    return new Promise(finish => { resolve = finish; });
  };
  const { SupplierInvoiceDocumentAssistant } = env.load<{ SupplierInvoiceDocumentAssistant(p: unknown): Element }>("../components/supplier-invoice-document-assistant.tsx");
  const file = new File(["invoice"], "factura.png", { type: "image/png" });
  const render = () => env.render(() => SupplierInvoiceDocumentAssistant({
    captureScope, projectId: "obra", file, offline: !nav.onLine, disabled: false,
    onBusyChange() {}, onManual() {}, onApply() { assert.fail("never apply"); },
  }));
  const read = named(render(), "Button", "Leer comprobante");
  read.props.onClick();
  nav.onLine = false;
  render();
  resolve({ ok: true, json: async () => ({ preview }) });
  await env.settle();
  assert.doesNotMatch(content(render()), /Usar datos y completar/);
  assert.equal(named(render(), "Button", "Leer comprobante").props.disabled, true);
  nav.onLine = true;
  assert.equal(named(render(), "Button", "Leer comprobante").props.disabled, false);
  assert.equal(reads, 1);
});

test("assistant: selection alone sends nothing, duplicate reads are blocked and a late cancelled response is discarded", async () => {
  const env = environment(), busy: boolean[] = [];
  let calls = 0, finish!: (response: unknown) => void;
  env.globals.fetch = () => { calls++; return new Promise((resolve) => { finish = resolve; }); };
  const { SupplierInvoiceDocumentAssistant } = env.load<{ SupplierInvoiceDocumentAssistant: (props: unknown) => Element }>("../components/supplier-invoice-document-assistant.tsx");
  const file = new File(["fixture"], "test.pdf", { type: "application/pdf" });
  const props = { file, originalUrl: "blob:fixture", disabled: false, onBusyChange: (value: boolean) => busy.push(value), onApply() { assert.fail("must not apply"); }, onManual() {} };
  const render = () => env.render(() => SupplierInvoiceDocumentAssistant(props));
  let tree = render(); assert.equal(calls, 0);
  named(tree, "Button", "Leer comprobante").props.onClick();
  named(tree, "Button", "Leer comprobante").props.onClick();
  assert.equal(calls, 1);
  tree = render(); named(tree, "Button", "Cancelar lectura").props.onClick();
  finish({ ok: true, json: async () => ({ preview }) }); await env.settle();
  assert.deepEqual(busy, [true, false]);
  assert.equal(elements(render(), "details").length, 0);
  assert.equal(named(render(), "Button", "Leer comprobante").props.disabled, false);
});

test("assistant: failed/incompatible reading retains a manual exit and partial data detail is collapsed", async () => {
  const env = environment();
  let manual = 0, applied = 0;
  env.globals.fetch = async () => ({ ok: true, json: async () => ({ preview }) });
  const { SupplierInvoiceDocumentAssistant } = env.load<{ SupplierInvoiceDocumentAssistant: (props: unknown) => Element }>("../components/supplier-invoice-document-assistant.tsx");
  let props = { file: new File(["fixture"], "test.heic", { type: "image/heic" }), originalUrl: null, disabled: false,
    onBusyChange() {}, onApply() { applied++; }, onManual() { manual++; } };
  const render = () => env.render(() => SupplierInvoiceDocumentAssistant(props));
  assert.equal(named(render(), "Button", "Leer comprobante").props.disabled, true);
  named(render(), "Button", "Continuar con carga manual").props.onClick(); assert.equal(manual, 1);
  props = { ...props, file: new File(["fixture"], "test.pdf", { type: "application/pdf" }) };
  render(); named(render(), "Button", "Leer comprobante").props.onClick(); await env.settle();
  assert.ok(elements(render(), "details").every((node) => !node.props.open));
  assert.equal(named(render(), "Button", "Usar datos y completar").props.disabled, true);
  elements(render(), "input")[0]!.props.onChange({ target: { checked: true } });
  named(render(), "Button", "Usar datos y completar").props.onClick(); assert.equal(applied, 1);
  // A different file cannot apply the previous preview, even before reset effects settle.
  props = { ...props, file: new File(["other"], "other.pdf", { type: "application/pdf" }) };
  assert.equal(elements(render(), "Button").some((node) => content(node).includes("Usar datos y completar")), false);
});

test("assisted line editor leaves new rows and unknown cost type empty instead of suggesting tax defaults", () => {
  const env = environment();
  const { InvoiceLinesEditor } = env.load<{ InvoiceLinesEditor: (props: unknown) => Element }>("../components/invoice-lines-editor.tsx");
  let lines: InvoiceLine[] = [{ description: "Material", quantity: "1", unitPrice: "100", taxRate: "", discountPct: "", costType: null }];
  const render = () => env.render(() => InvoiceLinesEditor({ lines, documentReview: true, amountsPending: true, requireWbs: true, onChange: (value: InvoiceLine[]) => { lines = value; } }));
  let tree = render();
  assert.equal(elements(tree, "Select")[0]!.props.value, "");
  assert.ok(elements(tree, "DecimalInput").filter((node) => node.props.id !== "invoice-header-discount").every((node) => node.props.required));
  assert.match(content(tree), /Por completar/);
  named(tree, "Button", "Agregar línea").props.onClick();
  assert.equal(lines.length, 2);
  assert.equal(lines[1]!.quantity, "");
  assert.equal(lines[1]!.taxRate, "");
  assert.equal(lines[1]!.discountPct, "");
  assert.equal(lines[1]!.costType, null);
  tree = render();
  assert.equal(elements(tree, "DocumentTaxTotalsFooter")[0]!.props.incomplete, true);
});

test("shared tax footer preserves missing IIBB only for assisted review and hides provisional amounts", () => {
  const env = environment();
  const { DocumentTaxTotalsFooter } = env.load<{ DocumentTaxTotalsFooter: (props: unknown) => Element }>("../../finance/components/iibb-perception-fields.tsx");
  const changes: string[] = [];
  const props = { subtotal: "100", taxAmount: "21", iibbPerceptionRate: "", onIibbPerceptionRateChange: (value: string) => changes.push(value) };
  let tree = DocumentTaxTotalsFooter({ ...props, incomplete: true, preserveEmptyRate: true });
  assert.match(content(tree), /Por completar/);
  assert.doesNotMatch(content(tree), /121/);
  const input = elements(tree, "DecimalInput")[0]!;
  assert.equal(input.props.required, true);
  assert.equal(input.props.precision, 4);
  input.props.onValueChange("");
  tree = DocumentTaxTotalsFooter(props);
  elements(tree, "DecimalInput")[0]!.props.onValueChange("");
  assert.deepEqual(changes, ["", "0"]);
});

function projectForm(canPayNow = false, firstResponse?: Promise<{ error: string }>, withDevice = false) {
  const env = environment();
  const lookups: string[] = [];
  const submitted: unknown[] = [], consolidated: unknown[] = [], paid: unknown[] = [];
  const sharedOrders = new Set<string>();
  env.globals.fetch = async () => ({ ok: true, json: async () => ({ enabled: true }) });
  env.globals.FormData = class { get() { return "2026-12-15"; } };
  env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] = {};
  env.dependencies["@/features/documents/lib/client-upload-document"] = {};
  env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] = {
    getPurchaseOrderInvoiceDraftPreviewAction: async (projectId: string, id: string) => {
      assert.equal(projectId, "project");
      lookups.push(id);
      if (firstResponse && lookups.length === 1) return firstResponse;
      return { supplierContactId: id === "stale" ? "other" : id === "other" ? "another" : "supplier", currency: "ARS", iibbPerceptionRate: "1",
        summary: { unlinkedInvoiceCount: id === "unlinked" ? 1 : 0, hasConsolidatedInvoice: sharedOrders.has(id) },
        lines: id === "empty" ? [] : [{ purchaseOrderLineId: "line-" + id, description: "Cemento", quantity: sharedOrders.has(id) ? "7" : "4", unitPrice: "1500",
          taxRate: "21", discountPct: "0", wbsNodeId: "wbs", costAnalysisLineId: "apu" }] };
    },
    registerProjectApExpenseAction: async (_projectId: string, payload: unknown) => {
      paid.push(payload);
      return { id: "paid" };
    },
    createProjectOrderInvoiceAction: async (_projectId: string, payload: unknown) => {
      consolidated.push(payload);
      return { id: "merged" };
    },
    createSupplierInvoiceAction: async (_projectId: string, payload: unknown) => {
      submitted.push(payload);
      return { id: "saved" };
    },
  };
  const { SupplierInvoiceForm } = env.load<{ SupplierInvoiceForm: (props: unknown) => Element }>("../components/supplier-invoice-form.tsx");
  const props = { captureScope: { ...companyCapture, projectId: "project" }, projectId: "project", companyCountry: "AR", companyIvaCondition: "RESPONSIBLE_INSCRIPTO",
    deviceSession: withDevice ? { online: true, access: {}, loading: false, retry() {} } : undefined,
    storageConfigured: true, canPayNow, treasuryAccounts: [{ id: "cash", currency: "ARS", label: "Caja" }],
    suppliers: [{ id: "supplier", label: "Corralón", country: "AR", ivaCondition: "RESPONSIBLE_INSCRIPTO" },
      { id: "another", label: "Otro proveedor", country: "AR" }, { id: "employee", label: "Empleado", country: "AR" }],
    poOptions: ["one", "two", "three", "stale", "empty", "unlinked", "foreign", "dollar", "other"].map(id => ({ id, code: id,
      supplierContactId: id === "foreign" ? "unknown" : id === "other" ? "another" : "supplier", currency: id === "dollar" ? "USD" : "ARS" })),
  };
  const render = () => env.render(() => SupplierInvoiceForm(props));
  const orders = () => elements(render(), "InvoiceOrderPicker")[0]!.props as unknown as {
    onImport(): void; onToggle(id: string): void; orders: { id: string }[]; selected: projectOrderInvoice.SelectedInvoiceOrder[];
  };
  return { env, render, lookups, submitted, consolidated, paid, sharedOrders, orders,
    toggle: (id: string) => orders().onToggle(id),
    submit: () => elements(render(), "form")[0]!.props.onSubmit({ preventDefault() {}, currentTarget: {} }),
    setQuantities: (next: projectOrderInvoice.SelectedQuantities) => elements(render(), "ReceivedOrderLinePicker")[0]!.props.onChange(next),
    editor: () => elements(render(), "InvoiceLinesEditor")[0]!.props,
    picker: (id: string) => elements(render(), "SearchableCombobox").find(item => item.props.id === id)!.props,
    mode: (name: string) => named(render(), "button", name).props.onClick(),
  };
}

test("T09: retrying a lost draft response keeps the reviewed payload, original UUID and scope for direct and single-OC purchases", async () => {
  for (const withOrder of [false, true]) {
    const { env, mode, picker, toggle, orders, editor, render, submit } = projectForm();
    const calls: string[] = [];
    const actions = env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] as Record<string, unknown>;
    actions.createSupplierInvoiceAction = async (id: string, payload: { manualAttempt: { idempotencyKey: string } }, scope: unknown) => {
      calls.push(JSON.stringify({ id, payload, scope }));
      assert.equal(payload.manualAttempt.idempotencyKey, env.attempt.id);
      if (calls.length === 1) {
        if (withOrder) throw new Error("Dropped response");
        return { error: "Sin respuesta", uncertain: true };
      }
      return { id: payload.manualAttempt.idempotencyKey };
    };
    if (withOrder) mode("Con OC");
    picker("invoice-payee").onValueChange("supplier");
    if (withOrder) {
      toggle("one"); await env.settle(); orders().onImport();
    } else {
      editor().onChange([{ ...editor().lines[0], description: "Demo", unitPrice: "123", wbsNodeId: "wbs" }]);
    }
    submit(); submit(); await env.settle();
    assert.equal(calls.length, 1);
    assert.equal(env.attempt.completions, 0);
    assert.equal(elements(render(), "fieldset")[0]!.props.disabled, true);
    submit(); await env.settle();
    assert.equal(calls.length, 1);
    const retry = named(render(), "Button", "Reintentar guardado");
    retry.props.onClick(); retry.props.onClick(); await env.settle();
    assert.equal(calls.length, 2);
    assert.equal(calls[0], calls[1]);
    assert.equal(env.attempt.claims, 1);
    assert.equal(env.attempt.completions, 1);
    assert.deepEqual(env.navigation, ["/proyectos/project/facturas-proveedor/" + env.attempt.id]);
  }
});

test("T09: re-opening a manual form checks its previous result without creating another invoice", async () => {
  const { env, render, submit, submitted } = projectForm();
  const actions = env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] as Record<string, unknown>;
  env.attempt.pendingInvoice = { id: env.attempt.id, kind: "MANUAL", uploadKey: randomUUID(), paymentKey: randomUUID() };
  actions.recoverSupplierInvoiceAttemptAction = async (project: string, input: { idempotencyKey: string }) => {
    assert.equal(project, "project");
    assert.equal(input.idempotencyKey, env.attempt.id);
    return { id: input.idempotencyKey };
  };
  submit(); await env.settle();
  assert.equal(submitted.length, 0);
  named(render(), "Button", "Comprobar guardado").props.onClick(); await env.settle();
  assert.equal(env.attempt.completions, 1);
  assert.equal(env.attempt.claims, 0);
  assert.deepEqual(env.navigation, ["/proyectos/project/facturas-proveedor/" + env.attempt.id]);
});

test("T09: a lost response from any order/payment mode can be verified after reloading without submitting or paying again", async () => {
  for (const kind of ["ORDERS", "PAID", "ORDERS_PAID"] as const) {
    const { env, render, submit, submitted, paid, consolidated } = projectForm(true);
    const actions = env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] as Record<string, unknown>;
    const previous = { id: randomUUID(), kind, uploadKey: randomUUID(), paymentKey: randomUUID() };
    env.attempt.pendingInvoice = previous;
    const checks: string[] = [];
    actions.recoverSupplierInvoiceAttemptAction = async (project: string, data: { idempotencyKey: string; kind: string; paymentKey?: string }) => {
      checks.push(data.idempotencyKey);
      assert.equal(project, "project");
      assert.equal(data.kind, kind);
      assert.equal(data.paymentKey, kind === "ORDERS" ? undefined : previous.paymentKey);
      return { id: "stored-invoice" };
    };
    const tree = render();
    assert.equal(elements(tree, "fieldset")[0]!.props.disabled, true);
    submit(); await env.settle();
    assert.deepEqual(checks, []);
    named(tree, "Button", "Comprobar guardado").props.onClick(); await env.settle();
    assert.deepEqual(checks, [previous.id]);
    assert.equal(env.attempt.completions, 1);
    assert.deepEqual(env.navigation, ["/proyectos/project/facturas-proveedor/stored-invoice"]);
    assert.equal(submitted.length + paid.length + consolidated.length, 0);
  }
});

test("T09: an unresolved paid attempt cannot silently turn into a draft, even when the read has not found a record yet", async () => {
  const { env, render, submit, picker, editor, submitted, paid } = projectForm(true);
  const actions = env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] as Record<string, unknown>;
  env.attempt.pendingInvoice = { id: env.attempt.id, kind: "PAID", paymentKey: randomUUID(), uploadKey: randomUUID() };
  actions.recoverSupplierInvoiceAttemptAction = async () => ({ id: null });
  named(render(), "Button", "Comprobar guardado").props.onClick(); await env.settle();
  picker("invoice-payee").onValueChange("supplier");
  editor().onChange([{ ...editor().lines[0], description: "Manual", unitPrice: "80", wbsNodeId: "wbs" }]);
  submit(); await env.settle();
  assert.equal(submitted.length + paid.length, 0);
  assert.equal(env.attempt.completions, 0);
  assert.match(content(render()), /El intento anterior era «Emitir y pagar»/);
});

test("T09: a committed draft or payment stays locked through a failed navigation, including stale click handlers", async () => {
  for (const paying of [false, true]) {
    const { env, render, picker, mode, toggle, orders, submit, submitted, paid } = projectForm(paying);
    const navigation = env.dependencies["next/navigation"] as Record<string, unknown>;
    navigation.useRouter = () => ({ push() { throw new Error("navigation lost"); } });
    mode("Con OC");
    picker("invoice-payee").onValueChange("supplier");
    toggle("one"); await env.settle(); orders().onImport();
    if (paying) {
      elements(render(), "input").find(node => node.props.type === "checkbox")!.props.onChange({ target: { checked: true } });
      picker("invoice-payment-account").onValueChange("cash");
    }
    const submitOld = elements(render(), "form")[0]!.props.onSubmit;
    submitOld({ preventDefault() {}, currentTarget: {} }); await env.settle();
    assert.match(content(render()), /La factura quedó guardada/);
    assert.equal(env.attempt.completions, 1);
    submitOld({ preventDefault() {}, currentTarget: {} }); await env.settle();
    submit(); await env.settle();
    assert.equal(submitted.length, paying ? 0 : 1);
    assert.equal(paid.length, paying ? 1 : 0);
    assert.equal(env.attempt.claims, 1);
  }
});

test("T09: a manual order invoice protects its file before paying, and a failed upload reuses only the attachment key", async () => {
  for (const localStorageAvailable of [true, false]) {
    const { env, render, picker, mode, toggle, orders, submit } = projectForm(true, undefined, true);
    const file = new File(["manual"], "orden.pdf", { type: "application/pdf" });
    const events: string[] = [];
    const uploads: string[] = [];
    const device = env.dependencies["../lib/use-invoice-device"] as Record<string, unknown>;
    let protectedFile = false;
    const copy = { delivery: { kind: "pending" } as { kind: string; attempt?: InvoiceAttempt } };
    device.useInvoiceDeviceCopies = (_scope: unknown, _session: unknown, selected: File | null, protect: boolean) => {
      protectedFile = selected === file && protect;
      return {
        copies: [], active: protectedFile && localStorageAvailable ? copy : null,
        fallback: Boolean(selected && !localStorageAvailable),
        transition: async (next: typeof copy.delivery) => {
          if (!localStorageAvailable) return;
          assert.equal(next.attempt?.id, env.attempt.id);
          events.push(next.kind);
          copy.delivery = next;
        },
        clearAfterUpload: async () => { if (localStorageAvailable) events.push("removed"); },
      };
    };
    const actions = env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] as Record<string, unknown>;
    actions.registerProjectApExpenseAction = async (_project: string, data: { payNow: { idempotencyKey: string } }, _scope: unknown, hash: string) => {
      assert.equal(hash, createHash("sha256").update("manual").digest("hex"));
      assert.equal(data.payNow.idempotencyKey, env.attempt.current?.paymentKey);
      events.push("payment");
      return { id: "paid" };
    };
    const uploader = env.dependencies["@/features/documents/lib/client-upload-document"] as Record<string, unknown>;
    Object.assign(uploader, {
      clientUploadDocument: async (data: { linkedEntityId: string; idempotencyKey: string }) => {
        assert.equal(data.linkedEntityId, "paid");
        uploads.push(data.idempotencyKey);
        return uploads.length === 1 ? { error: "Sin señal" } : { storageConfigured: true };
      },
    });
    mode("Con OC");
    picker("invoice-payee").onValueChange("supplier");
    toggle("one"); await env.settle(); orders().onImport();
    elements(render(), "input").find(node => node.props.type === "checkbox")!.props.onChange({ target: { checked: true } });
    picker("invoice-payment-account").onValueChange("cash");
    elements(render(), "DocumentUploadZone")[0]!.props.onFileSelect(file);
    const attached = render();
    assert.ok(protectedFile);
    if (localStorageAvailable) assert.match(content(attached), /Original guardado en este dispositivo/);
    else {
      assert.match(content(attached), /No se pudo guardar una copia/);
      assert.doesNotMatch(content(attached), /Original guardado en este dispositivo/);
    }
    submit(); await env.settle();
    const uploadKey = env.attempt.current?.uploadKey;
    assert.ok(uploadKey);
    assert.deepEqual(events, localStorageAvailable ? ["uncertain", "payment", "attachment"] : ["payment"]);
    assert.deepEqual(uploads, [uploadKey]);
    submit(); await env.settle();
    named(render(), "Button", "Reintentar adjunto").props.onClick(); await env.settle();
    assert.deepEqual(uploads, [uploadKey, uploadKey]);
    assert.deepEqual(events, localStorageAvailable ? ["uncertain", "payment", "attachment", "removed"] : ["payment"]);
    assert.deepEqual(env.navigation, ["/proyectos/project/facturas-proveedor/paid"]);
    assert.equal(env.attempt.completions, 1);
  }
});

test("T09: restoring an encrypted copy checks the original under its own attempt and never resends it automatically", async () => {
  for (const exists of [true, false]) {
    const env = environment(), draftId = randomUUID(), uploadKey = randomUUID();
    const file = new File(["original"], "foto.jpg", { type: "image/jpeg" });
    const attempt = { kind: "MANUAL" as const, id: draftId, paymentKey: randomUUID(), uploadKey };
    const copy = { delivery: { kind: "uncertain", attempt } as Record<string, unknown> };
    const uploads: string[] = [];
    env.attempt.pendingInvoice = attempt;
    env.globals.fetch = async () => ({ ok: true, json: async () => ({ enabled: true }) });
    env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] = {};
    env.dependencies["@/app/(app)/finanzas/facturas-proveedor/actions"] = {
      createCompanySupplierInvoiceAction: () => assert.fail("restoring must not create"),
      recoverSupplierInvoiceAttemptAction: async (project: null, input: { idempotencyKey: string; sourceSha256: string }, scope: unknown) => {
        assert.equal(project, null);
        assert.equal(scope, companyCapture);
        assert.equal(input.idempotencyKey, draftId);
        assert.equal(input.sourceSha256, createHash("sha256").update("original").digest("hex"));
        return { id: exists ? draftId : null };
      },
    };
    env.dependencies["@/features/documents/lib/client-upload-document"] = {
      clientUploadDocument: async (input: { linkedEntityId: string; idempotencyKey: string }) => {
        uploads.push(input.linkedEntityId + "/" + input.idempotencyKey);
        return { documentId: "original", storageConfigured: true };
      },
    };
    env.dependencies["../lib/use-invoice-device"] = {
      useInvoiceDeviceCopies: (_scope: unknown, _session: unknown, attached: File | null) => ({
        copies: [copy], active: attached ? copy : null, restore: async () => ({ file, copy }),
        transition: async (delivery: Record<string, unknown>) => { copy.delivery = delivery; },
        clearAfterUpload: async () => {},
      }),
    };
    const { SupplierInvoiceForm } = env.load<{ SupplierInvoiceForm(p: unknown): Element }>("../components/supplier-invoice-form.tsx");
    const render = () => env.render(() => SupplierInvoiceForm({ captureScope: companyCapture, companyFinanzas: true, storageConfigured: true, suppliers: [] }));
    render(); await env.settle();
    const restore = elements(render(), "InvoiceDeviceList")[0]!.props.onRestore as (row: unknown) => void;
    restore(copy); await env.settle(); render();
    named(render(), "Button", "Comprobar guardado").props.onClick(); await env.settle();
    assert.deepEqual(uploads, []);
    if (exists) {
      assert.equal(copy.delivery.kind, "attachment");
      named(render(), "Button", "Reintentar adjunto").props.onClick(); await env.settle();
      assert.deepEqual(uploads, [draftId + "/" + uploadKey]);
      assert.equal(env.attempt.completions, 1);
    } else {
      assert.equal(copy.delivery.kind, "pending");
      assert.equal(copy.delivery.attempt, attempt);
      assert.equal(env.attempt.completions, 0);
    }
  }
});

test("Con OC requires a supplier, scopes choices to that supplier and restores direct lines on a switch", async () => {
  const { env, render, lookups, editor, picker, mode, toggle, orders } = projectForm(true);
  render(); await env.settle();
  assert.match(content(render()), /Desde un comprobante/);
  editor().onChange([{ ...editor().lines[0]!, description: "Manual", unitPrice: "750" }]);
  elements(render(), "input").find(node => node.props.type === "checkbox")!.props.onChange({ target: { checked: true } });
  assert.match(content(render()), /Cuenta de pago/);
  mode("Con OC");
  assert.doesNotMatch(content(render()), /Una OC|Varias OC|Desde un comprobante|Cuenta de pago/);
  assert.equal(elements(render(), "InvoiceOrderPicker").length, 0);
  assert.equal(named(render(), "Button", "Guardar borrador").props.disabled, true);
  picker("invoice-payee").onValueChange("supplier");
  assert.deepEqual(Array.from(orders().orders, row => row.id), ["one", "two", "three", "stale", "empty", "unlinked"]);
  toggle("foreign");
  toggle("dollar");
  toggle("other");
  assert.deepEqual(lookups, []);
  toggle("one");
  assert.equal(named(render(), "Button", "Guardar borrador").props.disabled, true);
  await env.settle();
  orders().onImport();
  assert.equal(editor().lines[0]!.purchaseOrderLineId, "line-one");
  assert.equal(editor().lines[0]!.costAnalysisLineId, "apu");
  assert.equal(editor().iibbPerceptionRate, "1");
  picker("invoice-payee").onValueChange("another");
  assert.equal(orders().selected.length, 0);
  assert.deepEqual(Array.from(orders().orders, row => row.id), ["other"]);
  mode("Sin OC");
  assert.equal(editor().lines[0]!.description, "Manual");
  assert.equal(editor().lines[0]!.purchaseOrderLineId, null);
  assert.equal(editor().iibbPerceptionRate, domain.DEFAULT_IIBB_PERCEPTION_RATE_PCT);
  assert.deepEqual(lookups, ["one"]);
});

test("one order keeps editable lines and submits only one header, including the manual path", async () => {
  for (const imported of [true, false]) {
    const { env, mode, picker, toggle, orders, editor, submit, submitted, consolidated } = projectForm();
    mode("Con OC");
    picker("invoice-payee").onValueChange("supplier");
    toggle("one"); await env.settle();
    if (imported) orders().onImport();
    else editor().onChange([{ ...editor().lines[0]!, description: "Manual", unitPrice: "30", wbsNodeId: "wbs" }]);
    submit(); await env.settle();
    assert.equal(submitted.length, 1);
    const payload = submitted[0] as { purchaseOrderId: string; lines: InvoiceLine[] };
    assert.equal(payload.purchaseOrderId, "one");
    assert.equal(payload.lines[0]!.purchaseOrderLineId, imported ? "line-one" : null);
    assert.equal(consolidated.length, 0);
  }
});

test("a manual single-order draft survives a round trip through multiple orders without importing the full balance", async () => {
  const { env, mode, picker, toggle, editor, render, submit, submitted, setQuantities } = projectForm();
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("one"); await env.settle();
  const manual = { ...editor().lines[0]!, description: "Dos bolsas", quantity: "2", unitPrice: "9000", wbsNodeId: "wbs" };
  editor().onChange([manual]);
  editor().onIibbPerceptionRateChange("0");
  toggle("two"); await env.settle();
  assert.match(content(render()), /recuperás tu carga manual/);
  setQuantities({ "line-one": "3", "line-two": "1" });
  toggle("two");
  assert.deepEqual(Array.from(editor().lines, row => ({ ...row })), [manual]);
  assert.equal(editor().iibbPerceptionRate, "0");
  submit(); await env.settle();
  const payload = submitted[0] as { purchaseOrderId: string; lines: InvoiceLine[]; iibbPerceptionRate: string };
  assert.equal(payload.purchaseOrderId, "one");
  assert.equal(payload.iibbPerceptionRate, "0");
  assert.equal(payload.lines[0]!.quantity, "2");
  assert.equal(payload.lines[0]!.unitPrice, "9000");
  assert.equal(payload.lines[0]!.purchaseOrderLineId, null);
});

test("a detached EDT line is never duplicated or moved to a different supplier when uncombining", async () => {
  const { env, mode, picker, toggle, editor, orders, setQuantities } = projectForm();
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("one"); await env.settle();
  orders().onImport();
  const detached = { ...editor().lines[0]!, wbsNodeId: "new-wbs", purchaseOrderLineId: null, costAnalysisLineId: null };
  editor().onChange([detached]);
  toggle("two"); await env.settle();
  setQuantities({ "line-one": "4", "line-two": "1" });
  toggle("two");
  assert.deepEqual(Array.from(editor().lines, row => ({ ...row })), [detached]);
  picker("invoice-payee").onValueChange("another");
  toggle("other"); await env.settle();
  assert.equal(editor().lines[0]!.description, "");
  assert.equal(editor().lines[0]!.wbsNodeId, null);
});

test("a partial quantity still applies to the linked row alongside a manual item", async () => {
  const { env, mode, picker, toggle, editor, orders, setQuantities } = projectForm();
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("one"); await env.settle();
  orders().onImport();
  const linked = editor().lines[0]!;
  const extra = { ...linked, description: "Flete", purchaseOrderLineId: null, costAnalysisLineId: null, quantity: "1" };
  editor().onChange([linked, extra]);
  toggle("two"); await env.settle();
  setQuantities({ "line-one": "1.25" });
  toggle("two");
  assert.equal(editor().lines.length, 2);
  assert.equal(editor().lines[0]!.quantity, "1.25");
  assert.equal(editor().lines[1]!.description, "Flete");
  assert.equal(editor().lines[1]!.purchaseOrderLineId, null);
});

test("a third order without receipts cannot erase a previous partial selection", async () => {
  const { env, mode, picker, toggle, editor, setQuantities } = projectForm();
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("one"); toggle("two"); await env.settle();
  setQuantities({ "line-one": "1.25" });
  toggle("empty"); await env.settle();
  toggle("two"); toggle("empty");
  assert.equal(editor().lines[0]!.quantity, "1.25");
  assert.equal(editor().lines[0]!.purchaseOrderLineId, "line-one");
});

test("a manual entry for the removed order cannot be billed to the remaining order or another supplier", async () => {
  const { env, mode, picker, toggle, editor, setQuantities } = projectForm();
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("one"); await env.settle();
  editor().onChange([{ ...editor().lines[0]!, description: "Sólo OC uno", quantity: "2", unitPrice: "9000" }]);
  toggle("two"); await env.settle();
  setQuantities({ "line-two": "1" });
  toggle("one");
  assert.equal(editor().lines[0]!.purchaseOrderLineId, "line-two");
  assert.equal(editor().lines[0]!.quantity, "1");
  picker("invoice-payee").onValueChange("another");
  toggle("other"); await env.settle();
  assert.equal(editor().lines[0]!.description, "");
  assert.equal(editor().lines[0]!.purchaseOrderLineId, null);
});

test("a single order shared by an active consolidated invoice needs matching lines, EDT and pending quantities", async () => {
  const { env, mode, picker, toggle, editor, orders, render, sharedOrders, submit, submitted } = projectForm();
  sharedOrders.add("one");
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("one"); await env.settle();
  const disabled = () => named(render(), "Button", "Guardar borrador").props.disabled;
  assert.match(content(render()), /Traer líneas pendientes/);
  assert.equal(disabled(), true);
  orders().onImport();
  const line = editor().lines[0]!;
  assert.equal(line.quantity, "7");
  assert.equal(disabled(), false);
  for (const invalid of [
    [{ ...line, purchaseOrderLineId: "line-two" }], [{ ...line, wbsNodeId: "other" }],
    [line, { ...line, purchaseOrderLineId: null }], [{ ...line, quantity: "0" }],
    [{ ...line, quantity: "7.0001" }], [line, { ...line, quantity: "0.0001" }],
  ]) {
    editor().onChange(invalid);
    assert.equal(disabled(), true);
    submit(); await env.settle();
    assert.equal(submitted.length, 0);
  }
  assert.match(content(render()), /supera el saldo disponible/);
  editor().onChange([{ ...line, quantity: "6.9999" }]);
  assert.equal(disabled(), false);
  submit(); await env.settle();
  assert.equal(submitted.length, 1);
});

test("a shared order also guards immediate payment and a fully covered order cannot be charged again", async () => {
  const { env, mode, picker, toggle, editor, orders, render, sharedOrders, submit, paid, submitted } = projectForm(true);
  sharedOrders.add("empty");
  sharedOrders.add("one");
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("empty"); await env.settle();
  assert.match(content(render()), /no quedan cantidades disponibles/);
  assert.equal(named(render(), "Button", "Guardar borrador").props.disabled, true);
  toggle("empty"); toggle("one"); await env.settle();
  elements(render(), "input").find(node => node.props.type === "checkbox")!.props.onChange({ target: { checked: true } });
  picker("invoice-payment-account").onValueChange("cash");
  editor().onChange([{ ...editor().lines[0]!, description: "Manual", wbsNodeId: "wbs", unitPrice: "10" }]);
  assert.equal(named(render(), "Button", "Emitir y pagar").props.disabled, true);
  submit(); await env.settle();
  assert.equal(paid.length, 0);
  assert.equal(submitted.length, 0);
  orders().onImport();
  assert.equal(named(render(), "Button", "Emitir y pagar").props.disabled, false);
  submit(); await env.settle();
  assert.equal(paid.length, 1);
  assert.equal((paid[0] as { lines: InvoiceLine[] }).lines[0]!.purchaseOrderLineId, "line-one");
});

test("an uncertain paid submission protects the device copy and blocks a second charge", async () => {
  for (const failure of ["uncertain", "thrown", "rejected"]) {
    const { env, mode, picker, toggle, render, submit, orders } = projectForm(true);
    const transitions: string[] = [];
    const device = env.dependencies["../lib/use-invoice-device"] as { useInvoiceDeviceCopies(): unknown };
    device.useInvoiceDeviceCopies = () => ({
      copies: [], active: { delivery: { kind: "pending" } },
      transition: async ({ kind }: { kind: string }) => { transitions.push(kind); },
    });
    const actions = env.dependencies["@/app/(app)/proyectos/[id]/facturas-proveedor/actions"] as Record<string, unknown>;
    let calls = 0;
    actions.registerProjectApExpenseAction = async () => {
      calls++;
      if (failure === "thrown") throw new Error("Lost response");
      return { error: "Payment result", uncertain: failure === "uncertain" };
    };
    mode("Con OC");
    picker("invoice-payee").onValueChange("supplier");
    toggle("one"); await env.settle();
    orders().onImport();
    elements(render(), "input").find(node => node.props.type === "checkbox")!.props.onChange({ target: { checked: true } });
    picker("invoice-payment-account").onValueChange("cash");
    submit(); await env.settle();
    assert.equal(calls, 1);
    if (failure === "rejected") {
      assert.deepEqual(transitions, ["uncertain", "pending"]);
      assert.doesNotMatch(content(render()), /Revisar listado/);
    } else {
      assert.deepEqual(transitions, ["uncertain"]);
      assert.match(content(render()), /Revisar listado/);
      submit(); await env.settle();
      assert.equal(calls, 1);
    }
  }
});

test("two orders reserve only the checked sources and require a fresh allocation after quantity edits", async () => {
  const { env, mode, picker, toggle, render, submit, submitted, consolidated, setQuantities } = projectForm();
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("one"); toggle("two"); await env.settle();
  assert.equal(elements(render(), "InvoiceLinesEditor").length, 0);
  assert.equal(elements(render(), "ReceivedOrderLinePicker").length, 1);
  assert.equal(named(render(), "Button", "Guardar borrador").props.disabled, true);
  setQuantities({ "line-two": null });
  assert.equal(elements(render(), "InvoiceOrderShareFields").length, 0);
  setQuantities({ "line-two": "5" });
  assert.equal(elements(render(), "InvoiceOrderShareFields").length, 0);
  setQuantities({ "line-two": "2" });
  const allocate = () => {
    assert.match(content(render()), /Revisar reparto/);
    const shares = elements(render(), "InvoiceOrderShareFields")[0]!.props;
    assert.equal(shares.header, "270.00");
    shares.onChange({ one: "180", two: "90" });
    named(render(), "Button", "Confirmar reparto").props.onClick();
    assert.doesNotMatch(content(render()), /Revisar reparto/);
    assert.equal(named(render(), "Button", "Guardar borrador").props.disabled, false);
  };
  allocate();
  setQuantities({ "line-two": "1" });
  setQuantities({ "line-two": "2" });
  assert.equal(named(render(), "Button", "Guardar borrador").props.disabled, true);
  submit(); await env.settle();
  assert.equal(consolidated.length, 0);
  allocate();
  submit(); await env.settle();
  assert.equal(submitted.length, 0);
  assert.equal(consolidated.length, 1);
  const payload = consolidated[0] as { lines: Array<{ purchaseOrderId: string; quantity: string }>; reviewedTotal: string };
  assert.deepEqual(Array.from(payload.lines, row => [row.purchaseOrderId, row.quantity]), [["one", "4"], ["two", "2"]]);
  assert.equal(payload.reviewedTotal, "11160.00");
});

test("one to three to one retains the right quantities without leaking other orders into an editable invoice", async () => {
  const { env, picker, toggle, orders, editor, render, mode, setQuantities } = projectForm();
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("one"); await env.settle();
  orders().onImport();
  editor().onChange([{ ...editor().lines[0]!, quantity: "2" }]);
  toggle("two"); await env.settle();
  const selected = () => elements(render(), "ReceivedOrderLinePicker")[0]!.props.quantities as Record<string, string>;
  assert.equal(selected()["line-one"], "2");
  setQuantities({ ...selected(), "line-two": "1" });
  toggle("three"); await env.settle();
  toggle("one");
  assert.equal(selected()["line-two"], "1");
  assert.equal(selected()["line-one"], undefined);
  toggle("three");
  assert.equal(editor().lines.length, 1);
  assert.equal(editor().lines[0]!.purchaseOrderLineId, "line-two");
  assert.equal(editor().lines[0]!.quantity, "1");
  mode("Sin OC");
  assert.equal(editor().lines[0]!.purchaseOrderLineId, null);
});

test("removing a pending or incompatible second order preserves edits to the first", async () => {
  const { env, mode, picker, toggle, orders, editor, setQuantities } = projectForm();
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("one"); await env.settle();
  orders().onImport();
  editor().onChange([{ ...editor().lines[0]!, quantity: "2", unitPrice: "1200" }]);
  toggle("two");
  toggle("two"); await env.settle();
  assert.equal(editor().lines[0]!.quantity, "2");
  toggle("empty"); await env.settle();
  toggle("empty");
  assert.equal(editor().lines[0]!.unitPrice, "1200");
  toggle("two"); await env.settle();
  setQuantities({ "line-one": "1" });
  toggle("two");
  assert.equal(editor().lines[0]!.quantity, "1");
  assert.equal(editor().lines[0]!.unitPrice, "1200");
  assert.equal(editor().lines[0]!.purchaseOrderLineId, "line-one");
});

test("stale, unreceived and unlinked orders block combining without losing the remaining selection", async () => {
  const { env, mode, picker, toggle, orders, render } = projectForm();
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("one"); await env.settle();
  for (const bad of ["stale", "empty", "unlinked"]) {
    toggle(bad); await env.settle();
    assert.equal(elements(render(), "ReceivedOrderLinePicker").length, 0);
    assert.equal(named(render(), "Button", "Guardar borrador").props.disabled, true);
    if (bad === "stale") assert.match(orders().selected[1]!.error!, /cambió de proveedor/);
    toggle(bad);
    assert.equal(orders().selected[0]!.id, "one");
  }
});

test("a late order response cannot populate a different supplier or overwrite a new selection", async () => {
  let finish!: (value: { error: string }) => void;
  const stale = new Promise<{ error: string }>(resolve => { finish = resolve; });
  const { env, mode, picker, toggle, orders } = projectForm(false, stale);
  mode("Con OC");
  picker("invoice-payee").onValueChange("supplier");
  toggle("one");
  picker("invoice-payee").onValueChange("another");
  assert.equal(orders().selected.length, 0);
  picker("invoice-payee").onValueChange("supplier");
  toggle("one"); await env.settle();
  assert.ok(orders().selected[0]!.preview);
  finish({ error: "Old result" }); await env.settle();
  assert.equal(orders().selected[0]!.error, undefined);
  assert.ok(orders().selected[0]!.preview);
});

test("project invoice keeps direct capture as draft and never exposes the pay-now controls without permission", async () => {
  const { env, render, editor, picker, submitted, mode } = projectForm();
  render(); await env.settle();
  mode("Con OC");
  assert.doesNotMatch(content(render()), /Emitir y pagar|Cuenta de pago|Desde un comprobante/);
  assert.equal(named(render(), "Button", "Guardar borrador").props.disabled, true);
  mode("Sin OC");
  picker("invoice-payee").onValueChange("supplier");
  render();
  elements(render(), "Input").find(node => node.props.id === "issueDate")!.props.onChange({ target: { value: "2026-12-15" } });
  named(render(), "button", "Mismo día").props.onClick();
  assert.equal(elements(render(), "Input").find(node => node.props.id === "dueDate")!.props.value, "2026-12-15");
  editor().onChange([{ ...editor().lines[0]!, description: "Manual", wbsNodeId: "partida", unitPrice: "750" }]);
  const tree = render();
  assert.doesNotMatch(content(tree), /Emitir y pagar|Cuenta de pago/);
  elements(tree, "form")[0]!.props.onSubmit({ preventDefault() {}, currentTarget: {} });
  await env.settle();
  assert.equal(submitted.length, 1);
  const draft = submitted[0] as { purchaseOrderId: string | null; supplierContactId: string; payNow?: unknown };
  assert.equal(draft.purchaseOrderId, null);
  assert.equal(draft.supplierContactId, "supplier");
  assert.equal(draft.payNow, undefined);
  assert.deepEqual(env.navigation, ["/proyectos/project/facturas-proveedor/saved"]);
});
