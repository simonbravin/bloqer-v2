import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { formatPartialEntityUploadMessage, type PendingEntityEvidenceUploadResult } from "./pending-entity-evidence-messages";
import type { usePendingEntityEvidence } from "./use-pending-entity-evidence";

type Evidence = ReturnType<typeof usePendingEntityEvidence>;
type Element = { type: unknown; props: Record<string, unknown> };
type Upload = { entityId: string; projectId: string; files: Array<{ file: File; clientId: string }> };
function elements(value: unknown, type: string): Element[] {
  if (Array.isArray(value)) return value.flatMap(item => elements(item, type));
  if (!value || typeof value !== "object" || !("props" in value)) return [];
  const node = value as Element;
  return [...(node.type === type ? [node] : []), ...elements(node.props.children, type)];
}
function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(text).join("");
  return value && typeof value === "object" && "props" in value ? text((value as Element).props.children) : "";
}

/** Actual hook and shared panel, with deferred upload I/O and stable hook slots.
 * CI's authenticated smoke also exercises the React/Next transition end to end. */
function fixture() {
  const slots: unknown[] = []; let cursor = 0;
  const uploads: Array<{ input: Upload; resolve: (result: PendingEntityEvidenceUploadResult) => void }> = [];
  const navigations: string[] = [];
  const router = { replace: (path: string) => navigations.push(path) };
  const dependencies: Record<string, unknown> = {
    react: {
      useState(initial: unknown) {
        const index = cursor++; if (!(index in slots)) slots[index] = initial;
        return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? (value as (previous: unknown) => unknown)(slots[index]) : value; }];
      },
      useRef(initial: unknown) {
        const index = cursor++; if (!(index in slots)) slots[index] = { current: initial };
        return slots[index];
      },
    },
    "react/jsx-runtime": { jsx: (type: unknown, props: Record<string, unknown>) => ({ type, props }), jsxs: (type: unknown, props: Record<string, unknown>) => ({ type, props }) },
    "next/navigation": { useRouter: () => router }, "next/link": { default: "link" },
    sonner: { toast: { success() {}, warning() {} } }, "@/components/ui/button": { Button: "button" },
    "@/features/documents/lib/upload-pending-entity-evidence": { formatPartialEntityUploadMessage,
      uploadPendingEntityEvidence: (input: Upload) => new Promise<PendingEntityEvidenceUploadResult>(resolve => uploads.push({ input, resolve })),
    },
  };
  function load<T>(path: string): T {
    const exports = {};
    const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    runInNewContext(code, { exports, require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name]; } });
    return exports as T;
  }
  const hook = load<{ usePendingEntityEvidence: typeof usePendingEntityEvidence }>("./use-pending-entity-evidence.ts");
  const { PendingEvidenceRetryPanel } = load<{ PendingEvidenceRetryPanel: (props: unknown) => Element }>("../components/pending-evidence-retry-panel.tsx");
  const render = () => {
    cursor = 0;
    return hook.usePendingEntityEvidence({ projectId: "project", linkedEntityType: "PURCHASE_RECEIPT", category: "RECEIPT",
      afterUploadPath: id => `/receipt/${id}`, detailHref: id => `/receipt/${id}`, createdLabel: "Guardado", itemNounSingular: "archivo", itemNounPlural: "archivos" });
  };
  const panel = (evidence: Evidence) => PendingEvidenceRetryPanel({ title: "Guardado", description: `${evidence.failedCount} archivos no pudieron subirse`,
    queue: evidence.queue, retrying: evidence.retrying, detailHref: `/receipt/${evidence.createdId}`, detailLabel: "Ver recepción", onRetryAll() {}, onRetryOne() {} });
  return { render, panel, uploads, navigations };
}
const failed = (name: string): PendingEntityEvidenceUploadResult => ({ uploaded: 0, failures: [{ index: 0, fileName: name, error: "Upload failed" }] });
const uploaded: PendingEntityEvidenceUploadResult = { uploaded: 1, failures: [] };

for (const retry of ["all", "one"] as const) {
  test(`retry ${retry} keeps the saved entity panel during upload and pending navigation, with one locked request`, async () => {
    const f = fixture(), original = new File(["original"], "remito.pdf", { type: "application/pdf" });
    f.render().setFiles([{ file: original, clientId: "stable-file" }]);
    const creation = f.render().handleCreated("saved-id");
    f.uploads[0]!.resolve(failed(original.name));
    assert.equal((await creation)?.navigate, false);
    let evidence = f.render(); assert.equal(evidence.retryVisible, true);
    const start = () => retry === "all" ? evidence.retryFailed() : evidence.retryOne("stable-file");
    const attempt = start(); await start();
    evidence = f.render();
    assert.equal(f.uploads.length, 2, "a second activation before rerender cannot start another upload");
    assert.equal(evidence.failedCount, 0); assert.equal(evidence.retrying, true);
    assert.equal(evidence.retryVisible, true, "the create form must not remount when error becomes uploading");
    assert.equal(evidence.createdId, "saved-id");
    assert.equal(evidence.queue[0]?.file, original); assert.equal(evidence.queue[0]?.clientId, "stable-file");
    const progressing = f.panel(evidence);
    assert.ok(text(progressing).includes("Subiendo archivos pendientes."));
    assert.ok(!text(progressing).includes("0 archivos no pudieron"));
    assert.equal(elements(progressing, "button").find(node => node.props.onClick)?.props.disabled, true);
    f.uploads[1]!.resolve(uploaded); await attempt;
    evidence = f.render();
    assert.equal(evidence.retryVisible, true, "router.replace may remain pending after upload completes");
    assert.equal(evidence.queue[0]?.status, "ok");
    assert.deepEqual(f.navigations, ["/receipt/saved-id"]);
    assert.ok(text(f.panel(evidence)).includes("Archivos subidos."));
    assert.ok(!text(f.panel(evidence)).includes("0 archivos no pudieron"));
    const retryButton = elements(f.panel(evidence), "button").find(node => text(node) === "Archivos subidos");
    assert.equal(retryButton?.props.disabled, true);
    assert.deepEqual(f.uploads.map(call => ({ id: call.input.entityId, key: call.input.files[0]?.clientId })),
      [{ id: "saved-id", key: "stable-file" }, { id: "saved-id", key: "stable-file" }]);
  });
}

test("partial evidence retries skip uploaded originals and retain a repeated failure for another attempt", async () => {
  const f = fixture(), files = [new File(["first"], "first.pdf"), new File(["second"], "second.pdf")];
  f.render().setFiles(files.map((file, index) => ({ file, clientId: `file-${index}` })));
  const creation = f.render().handleCreated("saved-id");
  f.uploads[0]!.resolve(failed(files[0]!.name)); await setImmediate();
  f.uploads[1]!.resolve(uploaded); await creation;
  const retry = f.render().retryFailed();
  assert.equal(f.render().retryVisible, true);
  f.uploads[2]!.resolve(failed(files[0]!.name)); await retry;
  assert.equal(f.render().failedCount, 1); assert.deepEqual(f.navigations, []);
  const final = f.render().retryFailed(); f.uploads[3]!.resolve(uploaded); await final;
  assert.equal(f.render().retryVisible, true);
  assert.deepEqual(f.uploads.map(call => call.input.files[0]?.clientId), ["file-0", "file-1", "file-0", "file-0"]);
  assert.deepEqual(f.navigations, ["/receipt/saved-id"]);
});
