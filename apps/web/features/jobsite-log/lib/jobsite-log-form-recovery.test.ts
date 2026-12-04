import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as money from "@bloqer/utils";
import * as validators from "@bloqer/validators";
import * as formatMoney from "../../../lib/format-money";
import * as searchOptions from "../../../lib/searchable-options";
import * as lines from "./jobsite-log-form-lines";
import * as options from "./jobsite-log-options";
import * as proposal from "./jobsite-log-proposal";
import * as tabDraft from "./jobsite-log-tab-draft";

type Element = { type: unknown; props: Record<string, unknown> };
function elements(tree: unknown, type: string): Element[] {
  if (Array.isArray(tree)) return tree.flatMap(child => elements(child, type));
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [...(node.type === type ? [node] : []), ...elements(node.props.children, type)];
}

function loadModule<T>(path: string, require: (name: string) => unknown, globals: Record<string, unknown>) {
  const output = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  runInNewContext(output, { exports, require, ...globals });
  return exports as T;
}

function component(file: string, name: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  let cursor = 0;
  const slots: unknown[] = [];
  const effects: Array<() => void> = [];
  const react = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (next: unknown) => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }];
    },
    useRef(initial: unknown) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useId: () => "form", useCallback: (callback: unknown) => callback, useMemo: (read: () => unknown) => read(),
    useEffect(effect: () => void, deps: unknown[]) {
      const index = cursor++, previous = slots[index] as unknown[] | undefined;
      if (!previous || deps.some((value, i) => value !== previous[i])) {
        slots[index] = deps; effects.push(effect);
      }
    },
  };
  const jsx = (type: unknown, props: Record<string, unknown>) => ({ type, props });
  const exports = loadModule<Record<string, (props: unknown) => Element>>(`../components/${file}`, (path) => {
    if (path === "react") return react;
    if (path === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "Fragment" };
    if (path.startsWith("@/components/ui/")) return new Proxy({}, { get: (_target, key) => key });
    assert.ok(Object.hasOwn(dependencies, path), `Unexpected dependency: ${path}`);
    return dependencies[path];
  }, { crypto, URLSearchParams, ...globals });
  return (props: unknown) => {
    cursor = 0;
    const tree = exports[name]!(props);
    while (effects.length) effects.shift()!();
    return tree;
  };
}

test("an open desktop log survives the field breakpoint and ignores a close in the same turn as save", () => {
  let width = 768;
  const paths: string[] = [];
  const router = { replace: (path: string) => paths.push(path) };
  const dependencies = {
    "next/link": { default: "Link" },
    "next/navigation": { usePathname: () => "/libro-obra", useRouter: () => router, useSearchParams: () => new URLSearchParams("create=1") },
    "@/lib/media-query": { useHasMounted: () => true, useIsMdUp: () => width >= 768 },
    "./recoverable-jobsite-log": { RecoverableJobsiteLog: "Composer" },
  };
  const props = { projectId: "obra", defaultOpen: true };
  const render = component("new-jobsite-log-dialog.tsx", "NewJobsiteLogDialog", dependencies);
  render(props);
  const desktop = render(props);
  assert.equal(desktop.props.open, true);
  const onPending = elements(desktop, "Composer")[0]!.props.onSavingChange as (busy: boolean) => void;
  onPending(true);
  (desktop.props.onOpenChange as (open: boolean) => void)(false);
  for (const newWidth of [767, 390, 768]) {
    width = newWidth;
    const open = render(props);
    assert.equal(open.props.open, true);
    assert.equal(elements(open, "Composer").length, 1);
  }
  assert.deepEqual(paths, []);
  onPending(false);
  (render(props).props.onOpenChange as (open: boolean) => void)(false);
  assert.equal(render(props).props.open, false);

  width = 430;
  const mobile = component("new-jobsite-log-dialog.tsx", "NewJobsiteLogDialog", dependencies);
  mobile(props); mobile(props);
  assert.equal(paths.filter(path => path === "/proyectos/obra/libro-obra/nuevo").length, 1);
});

function formFixture() {
  const paths: string[] = [];
  class BrowserFormData extends FormData {
    constructor(fields: Record<string, string>) { super(); for (const [key, value] of Object.entries(fields)) this.set(key, value); }
  }
  const render = component("jobsite-log-form.tsx", "JobsiteLogForm", {
    "next/navigation": { useRouter: () => ({ replace: (path: string) => paths.push(path) }) },
    sonner: { toast: { success() {}, warning() {} } }, "@bloqer/utils": money,
    "@/lib/searchable-options": searchOptions, "@/lib/format-money": formatMoney,
    "@/lib/use-idempotency-key": { useIdempotencyKey: () => ({ idempotencyKey: "same-intent" }) },
    "../lib/jobsite-log-options": options, "../lib/jobsite-log-form-lines": lines,
    "../lib/jobsite-log-tab-draft": tabDraft, "../lib/jobsite-log-proposal": proposal,
    "@bloqer/validators": validators, "./jobsite-log-preparation": { JobsiteLogPreparation: "Preparation" },
  }, { FormData: BrowserFormData });
  const props = {
    projectId: "obra", companyId: "empresa", wbsOptions: [], contactOptions: [], subcontractOptions: [], warehouseOptions: [], productOptions: [],
  };
  return { paths, render, props };
}

test("a lost creation response retries the original payload and a confirmed rejection releases the same form for correction", async () => {
  const { paths, render, props: fields } = formFixture();
  const submissions: FormData[] = [];
  let resolve!: (result: { error: string; sessionChanged?: boolean } | { id: string }) => void, reject!: () => void;
  const props = { ...fields, action: (fd: FormData) => {
    submissions.push(fd);
    return new Promise((ok, fail) => { resolve = ok; reject = fail; });
  } };
  const submit = (fields: Record<string, string>) =>
    (render(props).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {}, currentTarget: fields });
  const locked = () => elements(render(props), "fieldset")[0]!.props.disabled;
  const first = submit({ title: "Excavación", logDate: "2026-12-02" });
  assert.equal(locked(), true);
  reject(); await first;
  assert.equal(locked(), true);
  assert.ok(elements(render(props), "Button").some(node => node.props.children === "Reintentar guardado"));
  const retry = submit({});
  assert.equal(submissions[1], submissions[0]);
  assert.equal(submissions[1]!.get("title"), "Excavación");
  assert.equal(submissions[1]!.get("idempotencyKey"), "same-intent");
  resolve({ error: "Cambió la sesión.", sessionChanged: true }); await retry;
  assert.equal(locked(), true);
  const sameActorRetry = submit({});
  assert.equal(submissions[2], submissions[0]);
  resolve({ error: "Revisá la fecha de ejecución." }); await sameActorRetry;
  assert.equal(locked(), false);
  const corrected = submit({ title: "Excavación corregida", logDate: "2026-12-01" });
  assert.equal(submissions[3]!.get("logDate"), "2026-12-01");
  resolve({ id: "parte" }); await corrected;
  assert.deepEqual(paths, ["/proyectos/obra/libro-obra/parte"]);
});

test("a route refresh keeps the version and notes from the edit form that is still open", async () => {
  const { render, props } = formFixture();
  const versions: FormDataEntryValue[] = [];
  const edit = { ...props, mode: "edit", action: async (fd: FormData) => {
    versions.push(fd.get("reviewedVersion")!);
    return { error: "El parte cambió." };
  } };
  render({ ...edit, defaultValues: { reviewedVersion: "v1", generalNotes: "<p>Lectura inicial</p>" } });
  const refreshed = render({ ...edit, defaultValues: { reviewedVersion: "v2", generalNotes: "<p>Otro editor</p>" } });
  assert.equal(elements(refreshed, "RichNoteEditor")[0]!.props.defaultValue, "<p>Lectura inicial</p>");
  await (refreshed.props.onSubmit as (event: unknown) => Promise<void>)({
    preventDefault() {}, currentTarget: { title: "Mi edición" },
  });
  assert.deepEqual(versions, ["v1"]);
});

test("create action returns a committed ID on cache failure and keeps an unknown write outcome retryable", async () => {
  class ServiceError extends Error {}
  let failure: Error | null = null;
  const dependencies: Record<string, unknown> = {
    "@bloqer/services": { ServiceError, createJobsiteLog: async () => {
      if (failure) throw failure;
      return { id: "parte", projectId: "obra" };
    } },
    "@bloqer/validators": validators,
    "@/features/jobsite-log/lib/jobsite-log-tab-draft": tabDraft,
    "@/lib/auth": { getCurrentUser: async () => ({ session: { user: { id: "usuario" } }, tenantCtx: { tenantId: "tenant", companyId: "company" } }) },
    "@/lib/revalidate-project-paths": {}, "next/navigation": {},
    "next/cache": { revalidatePath() { throw new Error("cache unavailable"); } },
  };
  const actions = loadModule<{ createJobsiteLogAction(fd: FormData): Promise<{ id?: string; error?: string }> }>(
    "../../../app/(app)/proyectos/[id]/libro-obra/actions.ts", name => {
      assert.ok(Object.hasOwn(dependencies, name));
      return dependencies[name];
    }, { console: { warn() {} } },
  );
  const data = new FormData();
  data.set("projectId", crypto.randomUUID());
  data.set("idempotencyKey", crypto.randomUUID());
  data.set("logDate", "2026-12-02");
  data.set("title", "Parte");
  data.set("companyId", "company");
  const projectId = String(data.get("projectId"));
  data.set("draftScope", tabDraft.jobsiteDraftScope("tenant", "otro-usuario", "company", projectId));
  assert.match((await actions.createJobsiteLogAction(data)).error!, /Cambió la sesión/);
  data.delete("companyId"); data.delete("draftScope");
  assert.equal((await actions.createJobsiteLogAction(data)).id, "parte");
  failure = new Error("internal write failure");
  await assert.rejects(actions.createJobsiteLogAction(data), /No se pudo confirmar/);
  failure = new ServiceError("Revisá la obra");
  assert.equal((await actions.createJobsiteLogAction(data)).error, "Revisá la obra");
});

test("dictation uses the current editor contents and preserves previously entered header fields", () => {
  const { render, props } = formFixture();
  const form = { ...props, onSourcePhoto: () => {}, action: async () => ({ id: "unused" }) };
  const tree = render(form);
  const notes = elements(tree, "RichNoteEditor")[0]!;
  let html = "<p><strong>Nota escrita.</strong></p>";
  (notes.props.ref as { current: unknown }).current = {
    sync: () => html,
    setValue(value: string) { html = value; (notes.props.onValueChange as (v: string) => void)(value); },
  };
  const append = elements(tree, "Preparation")[0]!.props.onTranscript as (v: string) => boolean;
  assert.ok(append("Otra tarea <3 m."));
  assert.equal(html, "<p><strong>Nota escrita.</strong></p><p>Otra tarea &lt;3 m.</p>");
  const before = html;
  assert.equal(append("x".repeat(8000)), false);
  assert.equal(html, before);
  const title = elements(tree, "Input").find(node => node.props.name === "title")!;
  (title.props.onChange as (e: unknown) => void)({ target: { value: "Título manual" } });
  const apply = elements(render(form), "Preparation")[0]!.props.onApply as (p: unknown, f: File | null) => boolean;
  assert.ok(apply({ title: "Otra sugerencia", workFront: "Norte", logDate: "2026-12-03" }, null));
  const updated = elements(render(form), "Input");
  assert.equal(updated.find(n => n.props.name === "title")?.props.value, "Título manual");
  assert.equal(updated.find(n => n.props.name === "workFront")?.props.value, "Norte");
  assert.equal(html, before);
});
