import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

type Element = { type: unknown; props: Record<string, unknown> };
function find(value: unknown, type: string): Element | undefined {
  if (Array.isArray(value)) {
    for (const child of value) { const result = find(child, type); if (result) return result; }
  } else if (value && typeof value === "object" && "props" in value) {
    const node = value as Element;
    return node.type === type ? node : find(node.props.children, type);
  }
}

/** Execute the actual composer with a controlled capability response and no DB/storage. */
function fixture() {
  const hooks: unknown[] = []; let cursor = 0;
  const effects: Array<() => unknown> = [];
  let resolveCapability!: (response: Response) => void;
  const capability = new Promise<Response>((resolve) => { resolveCapability = resolve; });
  const evidence = { files: [] as Array<{ file: File; clientId: string }>, createdId: null, retryVisible: false,
    setFiles(files: Array<{ file: File; clientId: string }>) { evidence.files = files; }, handleCreated: async () => {} };
  function useState(initial: unknown) {
    const index = cursor++; if (!(index in hooks)) hooks[index] = initial;
    return [hooks[index], (value: unknown) => { hooks[index] = value; }];
  }
  function useRef(initial: unknown) {
    const index = cursor++; if (!(index in hooks)) hooks[index] = { current: initial };
    return hooks[index];
  }
  function useEffect(effect: () => unknown) {
    const index = cursor++; if (!(index in hooks)) { hooks[index] = true; effects.push(effect); }
  }
  const dependencies: Record<string, unknown> = {
    react: { useState, useRef, useEffect },
    "react/jsx-runtime": { jsx: (type: unknown, props: Record<string, unknown>) => ({ type, props }), jsxs: (type: unknown, props: Record<string, unknown>) => ({ type, props }) },
    "@/components/ui/button": { Button: "Button" },
    "./jobsite-log-form": { JobsiteLogForm: "JobsiteLogForm" },
    "./jobsite-log-evidence-picker": { JobsiteLogEvidencePicker: "JobsiteLogEvidencePicker" },
    "@/features/documents/components/pending-evidence-retry-panel": { PendingEvidenceRetryPanel: "RetryPanel" },
    "@/features/documents/lib/use-pending-entity-evidence": { usePendingEntityEvidence: () => evidence },
  };
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL("../components/jobsite-log-create-composer.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  runInNewContext(code, { exports, AbortController, crypto, fetch: () => capability,
    require(name: string) { assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`); return dependencies[name]; } });
  const props = { projectId: "project", companyId: "company", action: async () => ({ id: "unused" }) };
  function render() {
    cursor = 0;
    const result = (exports as { JobsiteLogCreateComposer: (props: unknown) => unknown }).JobsiteLogCreateComposer(props);
    while (effects.length) effects.shift()!();
    return result;
  }
  async function resolve(enabled: boolean) {
    resolveCapability(Response.json({ enabled })); await capability;
    // Allow the capability handler to consume response.json() and its continuation.
    await new Promise<void>((done) => setTimeout(done, 0));
  }
  return { render, resolve, evidence };
}

test("late capability cannot replace a manually started jobsite form", async () => {
  const f = fixture();
  const form = find(f.render(), "JobsiteLogForm");
  assert.ok(form);
  assert.equal(form.props.onSourcePhoto, undefined);
  await f.resolve(true);
  assert.equal(typeof find(f.render(), "JobsiteLogForm")?.props.onSourcePhoto, "function");
});
test("selecting a source photo keeps it unqueued until explicit attachment", async () => {
  const f = fixture(); f.render(); await f.resolve(true);
  const photo = new File(["synthetic"], "original.png", { type: "image/png" });
  const picker = find(f.render(), "JobsiteLogForm")!;
  (picker.props.onSourcePhoto as (photo: File) => void)(photo);
  const form = find(f.render(), "JobsiteLogForm")!;
  assert.equal(f.evidence.files.length, 0);
  const section = (form.props.extraSections as (saving: boolean) => unknown)(false);
  const attach = find(section, "Button"); assert.ok(attach);
  (attach.props.onClick as () => void)();
  assert.equal(f.evidence.files.length, 1); assert.equal(f.evidence.files[0]?.file, photo);
  const rerendered = find(f.render(), "JobsiteLogForm")!;
  assert.equal(find((rerendered.props.extraSections as (saving: boolean) => unknown)(false), "Button"), undefined);
});

test("disabled assistance leaves manual creation available immediately", async () => {
  const f = fixture(); f.render(); await f.resolve(false);
  const form = find(f.render(), "JobsiteLogForm");
  assert.ok(form);
  assert.equal(form.props.onSourcePhoto, undefined);
});
