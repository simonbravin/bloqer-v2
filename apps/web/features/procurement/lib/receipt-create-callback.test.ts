import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as quantities from "./receipt-quantities";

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
  const state = { updates: [] as Array<{ lines: quantities.ReceiptDraftItem[]; version: string }>, confirmed: [] as string[], failFirstCreate: false, creates: [] as Array<Record<string, unknown>>, attached: [] as string[], navigate: [] as string[], rotateCalls: 0 };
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
    "react": { useState, useRef, useEffect(effect: () => void) {
      const index = cursor++;
      if (!(index in hooks)) { hooks[index] = true; effect(); }
    } },
    "react/jsx-runtime": { jsx: (type: unknown, props: Record<string, unknown>) => ({ type, props }), jsxs: (type: unknown, props: Record<string, unknown>) => ({ type, props }), Fragment: "fragment" },
    "next/navigation": { useRouter: () => ({ push: (path: string) => state.navigate.push(path), refresh: () => undefined, back: () => undefined }) },
    "sonner": { toast: { warning: () => undefined, success: () => undefined } },
    "@/components/ui/button": { Button: "Button" }, "@/components/ui/input": { Input: "Input" },
    "@/components/ui/label": { Label: "Label" }, "@/components/ui/textarea": { Textarea: "Textarea" },
    "@/components/ui/reason-alert-dialog": { ConfirmAlertDialog: "ConfirmAlertDialog" },
    "@/components/ui/select": { Select: "Select", SelectContent: "SelectContent", SelectItem: "SelectItem", SelectTrigger: "SelectTrigger", SelectValue: "SelectValue" },
    "@/components/ui/decimal-input": { DecimalInput: "DecimalInput" },
    "@bloqer/utils": { toIsoDateInTimeZone: () => "2026-11-30" },
    "../lib/receipt-quantities": quantities,
    "../lib/procurement-form-layout": {}, "@/features/procurement/lib/procurement-ui": {},
    "@/lib/format-money": { formatQtyFromString: (quantity: string) => quantity, isPositiveQty: (quantity: string) => Number(quantity) > 0, compareQty: (a: string, b: string) => Number(a) - Number(b) },
    "@/lib/use-idempotency-key": { useIdempotencyKey: () => ({ idempotencyKey: "stable-operation", rotateIdempotencyKey: () => { state.rotateCalls++; } }) },
    "../lib/use-procurement-action": { useProcurementAction: () => ({ pending: false, isRunning: () => false, run: (callback: () => Promise<unknown>) => { task = callback(); } }) },
    "./receipt-document-assistant": { ReceiptDocumentAssistant: "ReceiptDocumentAssistant" },
    "@/app/(app)/proyectos/[id]/ordenes-compra/actions": {
      updatePurchaseReceiptAction: async (_receipt: string, _project: string, _order: string, input: { lines: quantities.ReceiptDraftItem[] }, version: string) => {
        state.updates.push({ lines: input.lines, version });
        return { id: "saved-receipt", updatedAt: "v" + (state.updates.length + 1) };
      },
      confirmPurchaseReceiptAction: async (_receipt: string, _project: string, _order: string, version: string) => {
        state.confirmed.push(version);
        return { ok: true };
      },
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
  const window = new EventTarget();
  const navigator = { onLine: true };
  const connect = (online: boolean) => {
    navigator.onLine = online;
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  };
  runInNewContext(code, { exports, window, navigator, FormData: class { get(name: string) { return name === "receiptDate" ? "2026-11-30" : ""; } },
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
  return { state, render, submit, connect, wait: () => task };
}

test("offline delivery keeps the form, cancels an open annulment and never submits on reconnect", async () => {
  const create = formFixture();
  create.render();
  create.connect(false);
  assert.equal(findElement(create.render(), node => node.props.children === "Guardar borrador")!.props.disabled, true);
  await create.submit();
  create.connect(true);
  assert.equal(create.state.creates.length, 0);
  assert.equal(findElement(create.render(), node => node.props.children === "Guardar borrador")!.props.disabled, false);
  await create.submit();
  assert.equal(create.state.creates.length, 1);

  const edit = formFixture();
  const render = () => edit.render({ mode: "edit", receiptId: "saved", initialReceiptDate: "2026-11-30", initialUpdatedAt: "v1",
    initialWarehouseId: null, initialLines: [{ id: "r1", purchaseOrderLineId: "line", quantityReceived: "1", notes: null }] });
  const cancel = () => findElement(render(), node => node.props.children === "Anular recepción")!;
  (cancel().props.onClick as () => void)();
  const open = () => findElement(render(), node => node.type === "ConfirmAlertDialog")!.props.open;
  assert.equal(open(), true);
  edit.connect(false);
  assert.equal(open(), false);
  assert.equal(cancel().props.disabled, true);
  edit.connect(true);
  assert.equal(open(), false);
  assert.equal(edit.state.confirmed.length, 0);
});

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
  const tree = form.render({ mode: "edit", receiptId: "saved-receipt", initialReceiptDate: "2026-11-30", initialNotes: null, initialWarehouseId: null, initialLines: [{ id: "r1", purchaseOrderLineId: "line", quantityReceived: "2.1250", notes: null }] });
  const quantity = (id: string) => {
    const node = findElement(tree, element => Boolean(element.props.line && (element.props.line as { purchaseOrderLineId: string }).purchaseOrderLineId === id));
    assert.ok(node);
    return (node.props.line as { quantityReceived: string }).quantityReceived;
  };
  assert.equal(quantity("line"), "2.1250");
  assert.equal(quantity("other-line"), "0");
  assert.equal(form.state.creates.length, 0);
});

test("save and confirm keep split entries, notes and the exact version reviewed", async () => {
  const form = formFixture();
  const rows = [
    { purchaseOrderLineId: "line", quantityReceived: "2", notes: "A" },
    { purchaseOrderLineId: "line", quantityReceived: "3", notes: "B" },
  ];
  const edit = () => form.render({ mode: "edit", receiptId: "saved-receipt", initialReceiptDate: "2026-11-30",
    initialUpdatedAt: "v1", initialNotes: null, initialWarehouseId: null, initialLines: rows.map((row, id) => ({ ...row, id: String(id) })) });
  const editor = findElement(edit(), node => node.type === "form")!;
  (editor.props.ref as {current: unknown}).current = { reportValidity: () => true };
  (editor.props.onSubmit as (event: unknown) => void)({ preventDefault() {}, currentTarget: {} });
  await form.wait();
  const confirm = findElement(edit(), node => node.props.children === "Confirmar recepción")!;
  (confirm.props.onClick as () => void)();
  await form.wait();
  assert.deepEqual(JSON.parse(JSON.stringify(form.state.updates)), [{ lines: rows, version: "v1" }, { lines: rows, version: "v2" }]);
  assert.deepEqual(form.state.confirmed, ["v3"]);
});

test("a pending document prevents sending the default full delivery, manual partials include only selected lines", async () => {
  const form = formFixture();
  const assistant = findElement(form.render({ onDocumentApplied: () => {} }), node => node.type === "ReceiptDocumentAssistant")!;
  const setPending = assistant.props.onPendingFileChange as (pending: boolean) => void;
  setPending(true);
  await form.submit(); assert.equal(form.state.creates.length, 0);
  setPending(false);
  const click = (label: string) => (findElement(form.render(), node => node.props.children === label || node.props["aria-label"] === label)!.props.onClick as () => void)();
  click("Poner en cero"); await form.submit(); assert.equal(form.state.creates.length, 0);
  click("Completar todo"); click("Omitir Otro material"); await form.submit();
  assert.deepEqual(JSON.parse(JSON.stringify(form.state.creates[0]!.lines)), [{ purchaseOrderLineId: "line", quantityReceived: "5", notes: null }]);
});

function mobileSummary(form: unknown) {
  const summary = findElement(form, node => node.props["aria-label"] === "Resumen de la entrega");
  assert.ok(summary);
  function content(value: unknown): string {
    if (Array.isArray(value)) return value.map(content).join(" ");
    if (value && typeof value === "object" && "props" in value) return content((value as ElementNode).props.children);
    return typeof value === "number" || typeof value === "string" ? String(value) : "";
  }
  return content(summary).replace(/\s+/g, " ");
}

test("mobile delivery summary keeps units separate and counts a partial line even when all items arrive", () => {
  const { render } = formFixture();
  assert.match(mobileSummary(render()), /OC-1 Cubre todo el pendiente.*2 de 2 ítems.*0 ítems/);
  const button = (name: string) => (findElement(render(), node => node.props.children === name)!.props.onClick as () => void)();
  const change = (value: string) => {
    const input = findElement(render(), node => node.props.index === 0 && Boolean(node.props.line))!;
    (input.props.onChange as (index: number, value: string) => void)(0, value);
  };
  change("4.9999");
  assert.match(mobileSummary(render()), /Entrega parcial.*2 de 2 ítems.*1 ítem/);
  assert.doesNotMatch(mobileSummary(render()), /Depósito|kg|unidades/);
  change("6");
  assert.match(mobileSummary(render()), /Supera el saldo.*tolerancia/);
  button("Poner en cero");
  assert.match(mobileSummary(render()), /Sin cantidades.*0 de 2 ítems.*2 ítems/);
  button("Completar todo");
  assert.match(mobileSummary(render()), /Cubre todo el pendiente/);
});

test("a split delivery shows the combined quantity of one order item and its remaining balance once", () => {
  const { render } = formFixture();
  const tree = render({ mode: "edit", initialLines: ["0.5", "1.0001"].map((quantityReceived, id) => ({
    id: String(id), purchaseOrderLineId: "line", quantityReceived, notes: null,
  })), poLines: [{ id: "line", unit: "m", description: "Cable", quantity: "8", receivedQuantity: "6", remainingQuantity: "2" }] });
  assert.match(mobileSummary(tree), /Entrega parcial.*1,5001 m.*0,4999 m/);
});

test("only positive stock items need a warehouse to confirm and the draft can still be saved", () => {
  const form = formFixture();
  const edit = () => form.render({ mode: "edit", receiptId: "saved", initialReceiptDate: "2026-11-30", initialUpdatedAt: "v1",
    initialLines: [{ id: "r1", purchaseOrderLineId: "line", quantityReceived: "0.0001", notes: null }],
    poLines: [{ id: "line", unit: "m", productId: "stock", description: "Material", remainingQuantity: "1", receivedQuantity: "0", quantity: "1" }],
    warehouseOptions: [{ id: "warehouse", name: "Obra" }] });
  const disabled = (value: string) => findElement(edit(), node => node.props.children === value)!.props.disabled;
  assert.equal(disabled("Confirmar recepción"), true);
  assert.equal(disabled("Guardar borrador"), false);
  assert.match(mobileSummary(edit()), /0,0001 m.*0,9999 m.*Elegir depósito/);
  (findElement(edit(), node => node.type === "Select")!.props.onValueChange as (s: string) => void)("warehouse");
  assert.equal(disabled("Confirmar recepción"), false);
  assert.match(mobileSummary(edit()), /Depósito Obra/);
});

test("receipt balances preserve four decimals and never combine different items or units", () => {
  const rows = quantities.buildReceiptLines([
    { id: "one", quantity: "1000", remainingQuantity: "1000.0000", receivedQuantity: "0", description: "A", unit: "m", productId: null },
    { id: "two", quantity: "5", remainingQuantity: "5", receivedQuantity: "0", description: "B", unit: "kg", productId: "product" },
  ], undefined, { one: "999.9999" });
  const progress = quantities.receiptProgress(rows);
  assert.equal(quantities.receiptQuantity(progress.pending.get("one")!, "m"), "0,0001 m");
  assert.equal(quantities.receiptQuantity(progress.pending.get("two")!, "kg"), "5 kg");
  assert.equal(quantities.receiptQuantity("1000.0000", "kg"), "1.000 kg");
  assert.equal(progress.requiresWarehouse, false);
  assert.equal(progress.selected, 1); assert.equal(progress.count, 2);
});

test("removing the original after applying a remito requires a new explicit review", () => {
  const form = formFixture();
  const file = new File(["evidence"], "remito.pdf", { type: "application/pdf" });
  const render = (evidenceFiles: File[]) => form.render({ evidenceFiles, onDocumentApplied() {} });
  const assistant = findElement(render([]), node => node.type === "ReceiptDocumentAssistant")!;
  (assistant.props.onApply as (input: unknown, file: File) => void)({ quantities: { line: "2" }, receiptDate: "2026-11-30" }, file);
  const check = findElement(render([file]), node => node.props.type === "checkbox")!;
  (check.props.onChange as (event: unknown) => void)({ target: { checked: true } });
  const disabled = (files: File[]) => findElement(render(files), node => node.props.children === "Guardar borrador")!.props.disabled;
  assert.equal(disabled([file]), false);
  assert.equal(disabled([]), true);
  assert.ok(findElement(render([]), node => node.props.role === "alert"));
  assert.equal(findElement(render([]), node => node.props.type === "checkbox")!.props.checked, false);
});

test("an inactive saved warehouse can be cleared even when there are no other authorized options", () => {
  const form = formFixture();
  const render = () => form.render({ mode: "edit", receiptId: "saved", initialReceiptDate: "2026-11-30", initialUpdatedAt: "v1",
    initialWarehouseId: "inactive", initialLines: [{ id: "r1", purchaseOrderLineId: "line", quantityReceived: "1", notes: null }],
    warehouseOptions: [] });
  const save = () => findElement(render(), node => node.props.children === "Guardar borrador")!;
  assert.equal(save().props.disabled, true);
  (findElement(render(), node => node.type === "Select")!.props.onValueChange as (s: string) => void)("__none__");
  assert.equal(save().props.disabled, false);
});
