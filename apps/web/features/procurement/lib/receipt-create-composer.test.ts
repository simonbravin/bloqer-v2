import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

type Element = { type: unknown; props: Record<string, unknown> };
type QueuedFile = { file: File; clientId: string };
function fixture(initialDraft: string | null = null) {
  const slots: unknown[] = []; let cursor = 0;
  const effects: Array<() => void> = [];
  const navigations: string[] = [];
  const router = { replace: (path: string) => navigations.push(path) };
  const evidence = { files: [] as QueuedFile[], retryVisible: false, createdId: null as string | null,
    failedCount: 0, queue: [], retrying: false, handleCreated: async () => {}, retryFailed() {}, retryOne() {},
    setFiles(value: QueuedFile[] | ((previous: QueuedFile[]) => QueuedFile[])) {
      evidence.files = typeof value === "function" ? value(evidence.files) : value;
    },
  };
  function useState(initial: unknown) {
    const index = cursor++; if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value: unknown) => { slots[index] = value; }];
  }
  function useEffect(effect: () => void, dependencies: unknown[]) {
    const index = cursor++, previous = slots[index] as unknown[] | undefined;
    if (!previous || dependencies.some((value, i) => value !== previous[i])) { effects.push(effect); slots[index] = dependencies; }
  }
  const dependencies: Record<string, unknown> = {
    react: { useState, useEffect }, "next/navigation": { useRouter: () => router },
    "react/jsx-runtime": { jsx: (type: unknown, props: Record<string, unknown>) => ({ type, props }), jsxs: (type: unknown, props: Record<string, unknown>) => ({ type, props }) },
    "./receipt-form": { ReceiptForm: "form" }, "@/components/ui/button": { Button: "button" },
    "@/features/documents/components/pending-evidence-picker": { PendingEvidencePicker: "picker" },
    "@/features/documents/components/pending-evidence-retry-panel": { PendingEvidenceRetryPanel: "retry-panel" },
    "@/features/documents/lib/use-pending-entity-evidence": { usePendingEntityEvidence: () => evidence },
  };
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL("../components/receipt-create-composer.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  runInNewContext(code, { exports, crypto, require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name]; } });
  function render(draft = initialDraft) {
    cursor = 0;
    const tree = (exports as { ReceiptCreateComposer: (props: unknown) => Element }).ReceiptCreateComposer({
      projectId: "project", purchaseOrderId: "order", purchaseOrderCode: "OC-1", poLines: [], existingDraftReceiptId: draft,
    });
    while (effects.length) effects.shift()!();
    return tree;
  }
  return { render, evidence, navigations };
}

test("a server refresh after creation cannot resume a draft over the mounted original-file queue", () => {
  const f = fixture(), original = new File(["original"], "remito.pdf", { type: "application/pdf" });
  const form = f.render(); assert.equal(form.type, "form");
  (form.props.onDocumentApplied as (file: File) => void)(original);
  const clientId = f.evidence.files[0]!.clientId;
  // The server learns the new draft before the client receives its create ID.
  const refreshed = f.render("created-receipt");
  assert.equal(refreshed.type, "form"); assert.deepEqual(f.navigations, []);
  assert.equal(f.evidence.files[0]!.file, original); assert.equal(f.evidence.files[0]!.clientId, clientId);
  f.evidence.createdId = "created-receipt"; f.evidence.failedCount = 1; f.evidence.retryVisible = true;
  const retry = f.render("created-receipt");
  assert.equal(retry.type, "retry-panel");
  assert.equal(retry.props.detailHref, "/proyectos/project/recepciones/created-receipt");
  assert.deepEqual(f.navigations, []);
});

test("a fresh entry with an existing draft resumes its detail and never offers a new create form", () => {
  const f = fixture("existing-receipt");
  assert.notEqual(f.render().type, "form");
  assert.deepEqual(f.navigations, ["/proyectos/project/recepciones/existing-receipt"]);
  assert.equal(f.evidence.files.length, 0);
});
