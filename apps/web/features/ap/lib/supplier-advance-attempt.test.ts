import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as validators from "@bloqer/validators";
import * as scope from "./supplier-advance-attempt";

// Exercise real form callbacks, key ownership, actions and input validation.
// Only React scheduling, transport and the service boundary are simulated here.
function load<T>(path: string, imports: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { fileName: path, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const exports = {};
  runInNewContext(code, { exports, ...globals, require(name: string) {
    assert.ok(Object.hasOwn(imports, name), name);
    return imports[name];
  } });
  return exports as T;
}

type Node = { type: string; props: Record<string, unknown> & { onClick(): void; onSubmit(event: unknown): Promise<void> } };
function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Node;
  return [node, ...nodes(node.props.children)];
}
const jsx = (type: string, props: Node["props"]) => ({ type, props });
const button = (tree: unknown, text: string) => nodes(tree).find(n => n.type === "button" && n.props.children === text);
const actor = { actorUserId: randomUUID(), tenantId: randomUUID(), activeCompanyId: randomUUID(), projectId: randomUUID() };
const order = { id: randomUUID(), companyId: actor.activeCompanyId, currency: "ARS",
  supplierContactId: randomUUID(), companyName: "Compañía de ejemplo", supplierName: "Proveedor", code: "OC-012" };
const account = { id: randomUUID(), name: "Banco de ejemplo", currency: "ARS", companyId: order.companyId };
const register = { kind: "register", initialOrderId: order.id, orders: [order], accounts: [account] };
const refund = { kind: "refund", advanceId: randomUUID(), companyId: order.companyId, currency: "ARS", available: "150.00" };
const date = "2026-12-17";
const outbound = { purchaseOrderId: order.id, accountId: account.id, supplierContactId: order.supplierContactId,
  currency: "ARS", paymentDate: date, amount: "150.00", notes: "Observación privada" };
const inbound = { refundDate: date, amount: "150.00", reference: "Referencia privada" };
type Actions = typeof import("../supplier-advance-actions");

function fixture() {
  const data = new Map<string, string>();
  const storage = {
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (name: string) => data.get(name) ?? null,
    setItem: (name: string, value: string) => data.set(name, value),
    removeItem: (name: string) => data.delete(name),
  };
  const attempts = load<typeof import("../../../lib/manual-draft-attempt")>("../../../lib/manual-draft-attempt.ts", {},
    { window: { localStorage: storage }, crypto: { randomUUID } });
  const seen: string[] = [], checked: string[] = [], saved = new Map<string, string>(), reversed = new Set<string>();
  const session = { tenantId: actor.tenantId, actorUserId: actor.actorUserId, companyId: actor.activeCompanyId as string | null };
  const keep = async (entry: {idempotencyKey: string}, ctx: typeof session) => {
    assert.equal(ctx.companyId, actor.activeCompanyId);
    seen.push(entry.idempotencyKey);
    saved.set(entry.idempotencyKey, refund.advanceId);
  };
  const actions = load<Actions>("../supplier-advance-actions.ts", {
    "@bloqer/services": {
      ServiceError: class extends Error {},
      registerSupplierAdvance: keep,
      refundSupplierAdvance: async (site: string, id: string, entry: Parameters<typeof keep>[0], ctx: typeof session) => {
        assert.equal(site, actor.projectId); assert.equal(id, refund.advanceId);
        return keep(entry, ctx);
      },
      verifySupplierAdvanceAttempt: async (site: string, operation: scope.AdvanceOperation, key: string) => {
        assert.equal(site, actor.projectId);
        assert.equal(operation.kind === "register" ? operation.purchaseOrderId : operation.advanceId,
          operation.kind === "register" ? order.id : refund.advanceId);
        checked.push(key);
        return saved.has(key) ? { id: saved.get(key), movementId: "movement", reversed: reversed.has(key) } : null;
      },
    },
    "@bloqer/validators": validators,
    "@/lib/tenant-service-context": { buildTenantServiceContext: async () => session },
    "@/lib/revalidate-project-paths": { revalidateOperationalFinancePaths: (id: string) => assert.equal(id, actor.projectId) },
    "./lib/supplier-advance-attempt": scope,
  });
  let failure: "before" | "after" | undefined;
  const transport = {
    ...actions,
    saveSupplierAdvanceAction: async (...args: Parameters<Actions["saveSupplierAdvanceAction"]>) => {
      if (failure === "before") throw new Error("offline");
      const result = await actions.saveSupplierAdvanceAction(...args);
      if (failure === "after") throw new Error("response lost");
      return result;
    },
  };
  function mount() {
    const slots: unknown[] = [], jobs: Promise<unknown>[] = [];
    let cursor = 0;
    const react = {
      useState(value: unknown) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = value;
        return [slots[index], (next: unknown) => { slots[index] = next; }];
      },
      useRef(value: unknown) { return slots[cursor++] ??= { current: value }; },
      useMemo(fn: () => unknown, deps: unknown[]) {
        const index = cursor++, key = JSON.stringify(deps);
        const cached = slots[index] as { key: string; value: unknown } | undefined;
        if (cached?.key === key) return cached.value;
        const value = fn();
        slots[index] = { key, value };
        return value;
      },
      useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
      useCallback: (fn: unknown) => fn,
      useTransition: () => [false, (fn: () => Promise<unknown>) => jobs.push(fn())],
    };
    class Fields extends FormData {
      constructor(fields: Record<string, string>) {
        super();
        for (const [name, value] of Object.entries(fields)) this.set(name, value);
      }
    }
    const { SupplierAdvanceForm } = load<{ SupplierAdvanceForm(props: unknown): Node }>("../components/supplier-advance-form.tsx", {
      "react/jsx-runtime": { jsx, jsxs: jsx }, react,
      "next/navigation": { useRouter: () => ({ refresh() {} }) }, "next/link": { default: "link" },
      "@/components/ui/button": { Button: "button" }, "@/components/ui/decimal-input": { DecimalInput: "decimal" },
      "@/components/ui/input": { Input: "input" }, "@/lib/jobsite-draft-session": {},
      "@/lib/manual-draft-attempt": attempts,
      "@/lib/use-manual-draft-attempt": load("../../../lib/use-manual-draft-attempt.ts", { react, "./manual-draft-attempt": attempts }),
      "@/hooks/use-operational-action": load("../../../hooks/use-operational-action.ts", { react, sonner: {} }),
      "../lib/supplier-advance-attempt": scope, "../supplier-advance-actions": transport,
    }, { FormData: Fields });
    function render(options: unknown, identity = actor) {
      cursor = 0;
      return SupplierAdvanceForm({ actor: identity, options, today: date });
    }
    async function submit(options: unknown, fields: Record<string, string>) {
      const form = nodes(render(options)).find(n => n.type === "form");
      assert.ok(form);
      const event = { preventDefault() {}, currentTarget: fields };
      await Promise.all([form.props.onSubmit(event), form.props.onSubmit(event)]);
    }
    return { render, submit, settle: () => Promise.all(jobs) };
  }
  return { mount, data, checked, seen, saved, reversed, actions, session, fail: (kind?: typeof failure) => { failure = kind; } };
}

for (const [options, fields, label] of [[register, outbound, "Verificar anticipo"], [refund, inbound, "Verificar devolución"]] as const) {
  test("T39 " + options.kind + " keeps the key across a lost response and remount, then accepts an identical new operation", async () => {
    const env = fixture();
    env.fail("after");
    const tab = env.mount();
    await tab.submit(options, fields);
    assert.ok(button(tab.render(options), label));
    const id = env.seen[0];
    assert.ok(id);
    assert.deepEqual(env.seen, [id]);
    assert.deepEqual([...env.data.values()], [id]);
    assert.doesNotMatch(JSON.stringify([...env.data]), /privada|150\.00|Banco de ejemplo/);
    for (const key of Object.keys(actor)) {
      assert.equal(button(env.mount().render(options, { ...actor, [key]: randomUUID() }), label), undefined);
    }
    env.fail();
    const next = env.mount();
    assert.ok(button(next.render(options), label));
    await next.submit(options, fields);
    assert.deepEqual(env.seen, [id, id]);
    assert.equal(env.saved.size, 1);
    assert.equal(env.data.size, 0);
    await env.mount().submit(options, fields);
    assert.notEqual(env.seen.at(-1), id);
    assert.equal(env.saved.size, 2);
  });
}

test("T39 verifies a lost acknowledgement after the order selector resets or the refund consumes the available balance", async () => {
  for (const [options, fields, label] of [[register, outbound, "Verificar anticipo"], [refund, inbound, "Verificar devolución"]] as const) {
    const env = fixture();
    env.fail("after");
    await env.mount().submit(options, fields);
    const next = env.mount();
    const reopened = options === register ? { ...register, initialOrderId: undefined } : { ...refund, available: "0.00" };
    if (options === register) assert.ok(button(next.render({ ...reopened, orders: [] }), label));
    else assert.equal(nodes(next.render(reopened)).some(n => n.type === "form"), false);
    const verify = button(next.render(reopened), label);
    assert.ok(verify);
    verify.props.onClick();
    await next.settle();
    assert.deepEqual(env.checked, env.seen);
    assert.equal(env.seen.length, 1);
    assert.equal(env.data.size, 0);
    assert.ok(nodes(next.render(reopened)).some(n => n.props.href === `/proyectos/${actor.projectId}/anticipos-proveedor?anticipo=${refund.advanceId}`));
  }
});

test("T39 a missing result is not a new transfer, and a stale session cannot submit or recover the original", async () => {
  const env = fixture();
  env.fail("before");
  await env.mount().submit(register, outbound);
  const [key] = env.data.values();
  assert.ok(key);
  const next = env.mount();
  button(next.render(register), "Verificar anticipo")!.props.onClick();
  await next.settle();
  assert.deepEqual(env.checked, [key]);
  assert.deepEqual(env.seen, []);
  env.fail();
  for (const replacement of [{ companyId: randomUUID() }, { tenantId: randomUUID() }, { actorUserId: randomUUID() }]) {
    const original = { ...env.session };
    Object.assign(env.session, replacement);
    const tab = env.mount();
    await tab.submit(register, outbound);
    button(tab.render(register), "Verificar anticipo")!.props.onClick();
    await tab.settle();
    Object.assign(env.session, original);
  }
  assert.deepEqual(env.checked, [key]);
  assert.deepEqual(env.seen, []);
  await next.submit(register, outbound);
  assert.deepEqual(env.seen, [key]);
});

test("T39 verification of a reversed movement explicitly clears the old intent without posting it again", async () => {
  const env = fixture();
  env.fail("after");
  await env.mount().submit(refund, inbound);
  const [key] = env.seen;
  assert.ok(key);
  env.reversed.add(key);
  env.fail();
  const next = env.mount();
  button(next.render(refund), "Verificar devolución")!.props.onClick();
  await next.settle();
  assert.match(JSON.stringify(next.render(refund)), /El movimiento ya fue revertido/);
  assert.equal(env.data.size, 0);
  assert.deepEqual(env.seen, [key]);
  await next.submit(refund, inbound);
  assert.notEqual(env.seen.at(-1), key);
});

test("T39 parallel tabs submit the same UUID, while a different order or advance has its own key", async () => {
  const env = fixture();
  env.fail("after");
  const left = env.mount(), right = env.mount();
  left.render(register);
  right.render(register);
  await Promise.all([left.submit(register, outbound), right.submit(register, outbound)]);
  assert.equal(env.seen.length, 2);
  assert.equal(env.seen[0], env.seen[1]);
  assert.equal(env.saved.size, 1);
  const another = { ...order, id: randomUUID() };
  const otherOptions = { ...register, initialOrderId: another.id, orders: [another] };
  const anotherTab = env.mount();
  assert.equal(button(anotherTab.render(otherOptions), "Verificar anticipo"), undefined);
  await anotherTab.submit(otherOptions, { ...outbound, purchaseOrderId: another.id });
  await env.mount().submit(refund, inbound);
  assert.equal(env.data.size, 3);
  assert.equal(env.saved.size, 3);
  assert.equal(button(env.mount().render({ ...refund, advanceId: randomUUID() }), "Verificar devolución"), undefined);
  env.fail();
  await left.submit(register, outbound);
  assert.equal(env.data.size, 2);
  await right.submit(register, outbound);
  assert.equal(env.seen.at(-1), env.seen[0]);
  assert.equal(env.saved.size, 3);
});

test("T39 the server pins a shared worksite to the selected company and checks the reviewed OC", async () => {
  const env = fixture();
  env.session.companyId = null;
  const expected = { ...actor, companyId: order.companyId, activeCompanyId: null };
  const operation = { kind: "register" as const, purchaseOrderId: order.id };
  const data = new FormData();
  for (const [name, value] of Object.entries(outbound)) data.set(name, value);
  const key = randomUUID();
  data.set("idempotencyKey", key);
  const changed = await env.actions.saveSupplierAdvanceAction(expected, { ...operation, purchaseOrderId: randomUUID() }, data);
  assert.ok(changed.error);
  assert.equal(env.seen.length, 0);
  assert.ok((await env.actions.saveSupplierAdvanceAction(expected, operation, data)).success);
  assert.deepEqual(env.seen, [key]);
});

test("T39 cross-tab sign-out unmounts private order data before another operator signs in", () => {
  let closed = false, notify!: (event: { data: string }) => void, cleanup!: () => void, released = false;
  class Channel {
    set onmessage(handler: typeof notify) { notify = handler; }
    close() { released = true; }
  }
  const { SupplierAdvanceWorkspace } = load<{ SupplierAdvanceWorkspace(props: unknown): unknown }>("../components/supplier-advance-form.tsx", {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: { useState: () => [closed, (flag: boolean) => { closed = flag; }], useEffect: (init: () => () => void) => { cleanup = init(); } },
    "next/navigation": {}, "next/link": {}, "@/components/ui/button": { Button: "button" },
    "@/components/ui/decimal-input": {}, "@/components/ui/input": {}, "@/lib/jobsite-draft-session": {},
    "@/lib/manual-draft-attempt": {}, "@/lib/use-manual-draft-attempt": {}, "@/hooks/use-operational-action": {},
    "../lib/supplier-advance-attempt": scope, "../supplier-advance-actions": {},
  }, { BroadcastChannel: Channel });
  assert.equal(SupplierAdvanceWorkspace({ children: "private" }), "private");
  notify({ data: "logout" });
  const hidden = SupplierAdvanceWorkspace({ children: "private" });
  assert.doesNotMatch(JSON.stringify(hidden), /private/);
  assert.ok(button(hidden, "Volver a abrir Anticipos"));
  cleanup();
  assert.ok(released);
});
