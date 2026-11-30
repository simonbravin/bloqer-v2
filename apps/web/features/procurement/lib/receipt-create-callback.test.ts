import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

type ElementNode = { type: unknown; props: Record<string, unknown> };
function findElement(value: unknown, match: (node: ElementNode) => boolean): ElementNode | undefined {
  if (Array.isArray(value)) {
    for (const item of value) { const found = findElement(item, match); if (found) return found; }
  } else if (value && typeof value === "object" && "props" in value) {
    const node = value as ElementNode;
    if (match(node)) return node;
    return findElement(node.props.children, match);
  }
}

/** Execute the real form handlers with an in-memory hook lifecycle and fake I/O.
 * The browser smoke separately verifies rendering, multipart upload and persistence. */
function formFixture() {
  const hooks: unknown[] = [];
  let cursor = 0, task: Promise<unknown> = Promise.resolve();
  const state = { failFirstCreate: false, creates: [] as Array<Record<string, unknown>>, attached: [] as string[], navigate: [] as string[], rotateCalls: 0 };
  function useState<T>(initial: T | (() => T)): [T, (value: T | ((previous: T) => T)) => void] {
    const index = cursor++;
    if (!(index in hooks)) hooks[index] = typeof initial === "function" ? (initial as () => T)() : initial;
    return [hooks[index] as T, value => { hooks[index] = typeof value === "function" ? (value as (previous: T) => T)(hooks[index] as T) : value; }];
  }
  function useRef<T>(initial: T): { current: T } {
    const index = cursor++;
    if (!(index in hooks)) hooks[index] = { current: initial };
    return hooks[index] as { current: T };
  }
  const dependencies: Record<string, unknown> = {
    "react": { useState, useRef },
    "react/jsx-runtime": { jsx: (type: unknown, props: Record<string, unknown>) => ({ type, props }), jsxs: (type: unknown, props: Record<string, unknown>) => ({ type, props }), Fragment: "fragment" },
    "next/navigation": { useRouter: () => ({ push: (path: string) => state.navigate.push(path), refresh: () => undefined, back: () => undefined }) },
    "sonner": { toast: { warning: () => undefined, success: () => undefined } },
    "@/components/ui/button": { Button: "Button" }, "@/components/ui/input": { Input: "Input" },
    "@/components/ui/label": { Label: "Label" }, "@/components/ui/textarea": { Textarea: "Textarea" },
    "@/components/ui/reason-alert-dialog": { ConfirmAlertDialog: "ConfirmAlertDialog" },
    "@/components/ui/select": { Select: "Select", SelectContent: "SelectContent", SelectItem: "SelectItem", SelectTrigger: "SelectTrigger", SelectValue: "SelectValue" },
    "@/components/ui/decimal-input": { DecimalInput: "DecimalInput" },
    "@bloqer/utils": { toIsoDateInTimeZone: () => "2026-11-30" },
    "../lib/procurement-form-layout": {}, "@/features/procurement/lib/procurement-ui": {},
    "@/lib/format-money": { formatQtyFromString: (quantity: string) => quantity, isPositiveQty: (quantity: string) => Number(quantity) > 0, compareQty: (a: string, b: string) => Number(a) - Number(b) },
    "@/lib/use-idempotency-key": { useIdempotencyKey: () => ({ idempotencyKey: "stable-operation", rotateIdempotencyKey: () => { state.rotateCalls++; } }) },
    "../lib/use-procurement-action": { useProcurementAction: () => ({ pending: false, isRunning: () => false, run: (callback: () => Promise<unknown>) => { task = callback(); } }) },
    "./receipt-document-assistant": { ReceiptDocumentAssistant: "ReceiptDocumentAssistant" },
    "@/app/(app)/proyectos/[id]/ordenes-compra/actions": {
      createPurchaseReceiptAction: async (_projectId: string, input: Record<string, unknown>) => {
        state.creates.push(input);
        if (state.failFirstCreate && state.creates.length === 1) throw new Error("Response lost after commit");
        return { id: "same-receipt" };
      },
    },
  };
  const code = ts.transpileModule(readFileSync(new URL("../components/receipt-form.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, FormData: class { get(name: string) { return name === "receiptDate" ? "2026-11-30" : ""; } },
    require(name: string) { assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`); return dependencies[name]; },
  });
  const props = { projectId: "project", purchaseOrderId: "order", purchaseOrderCode: "OC-1",
    poLines: [
      { id: "line", description: "Material", unit: "un", quantity: "5", receivedQuantity: "0", remainingQuantity: "5" },
      { id: "other-line", description: "Otro material", unit: "kg", quantity: "7", receivedQuantity: "0", remainingQuantity: "7" },
    ],
    // mode is deliberately omitted: this is how ReceiptCreateComposer invokes the form.
    onCreated: async (id: string) => { state.attached.push(id); return { navigate: false }; },
  };
  const render = (overrides: Record<string, unknown> = {}) => { cursor = 0; return (exports as { ReceiptForm: (value: unknown) => unknown }).ReceiptForm({ ...props, ...overrides }); };
  async function submit() {
    const form = findElement(render(), node => node.type === "form"); assert.ok(form);
    (form.props.onSubmit as (event: unknown) => void)({ preventDefault() {}, currentTarget: {} });
    await task;
  }
  return { state, render, submit, wait: () => task };
}

test("default create mode invokes evidence callback and retries only the saved receipt after upload failure", async () => {
  const form = formFixture();
  await form.submit();
  assert.deepEqual(form.state.attached, ["same-receipt"]);
  assert.equal(form.state.creates.length, 1);
  assert.equal(findElement(form.render(), node => node.type === "form"), undefined);
  const retry = findElement(form.render(), node => node.props.children === "Reintentar carga de archivos"); assert.ok(retry);
  (retry.props.onClick as () => void)(); await form.wait();
  assert.deepEqual(form.state.attached, ["same-receipt", "same-receipt"]);
  assert.equal(form.state.creates.length, 1); assert.equal(form.state.rotateCalls, 0);
});

test("a lost create response retains the same idempotency key and calls evidence only after recovery", async () => {
  const form = formFixture(); form.state.failFirstCreate = true;
  await form.submit(); assert.equal(form.state.attached.length, 0);
  await form.submit();
  assert.equal(form.state.creates.length, 2);
  assert.deepEqual(form.state.creates.map(input => input.idempotencyKey), ["stable-operation", "stable-operation"]);
  assert.deepEqual(form.state.attached, ["same-receipt"]); assert.equal(form.state.rotateCalls, 0);
});

test("reopening a partial draft preserves its quantities and leaves absent OC items at zero", () => {
  const form = formFixture();
  const tree = form.render({ mode: "edit", receiptId: "saved-receipt", initialReceiptDate: "2026-11-30", initialNotes: null, initialWarehouseId: null, initialQuantities: { line: "2.1250" } });
  const quantity = (id: string) => {
    const node = findElement(tree, element => Boolean(element.props.line && (element.props.line as { purchaseOrderLineId: string }).purchaseOrderLineId === id));
    assert.ok(node);
    return (node.props.line as { quantityReceived: string }).quantityReceived;
  };
  assert.equal(quantity("line"), "2.1250");
  assert.equal(quantity("other-line"), "0");
  assert.equal(form.state.creates.length, 0);
});
