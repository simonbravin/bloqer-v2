import assert from "node:assert/strict";
import { test } from "node:test";
import { draftStorageKey, manualDraftAttempt } from "./manual-draft-attempt";

const scope = ["tenant", "user", "company", "worksite"];
const slot = draftStorageKey("invoice", scope);

test("an uncertain creation survives reload and two tabs, completion cannot clear a later attempt", async t => {
  const data = new Map<string, string>();
  const existing = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage: {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  } } });
  t.after(() => {
    if (existing) Object.defineProperty(globalThis, "window", existing);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const a = manualDraftAttempt(slot), b = manualDraftAttempt(slot);
  assert.equal(a.snapshot(), null);
  assert.equal(b.snapshot(), null);
  const [id, parallel] = await Promise.all([a.claim(), b.claim()]);
  assert.equal(id, parallel);
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.deepEqual([...data.values()], [id]);
  const reloaded = manualDraftAttempt(slot);
  assert.equal(reloaded.snapshot(), id);
  assert.equal(reloaded.key(), id);
  // A different identity, destination, or operation must not offer this recovery.
  for (const i of [0, 1, 2, 3]) {
    assert.equal(manualDraftAttempt(draftStorageKey("invoice", scope.map((v, j) => i === j ? "other" : v))).snapshot(), null);
  }
  for (const other of ["request", "order", "payment"] as const) {
    assert.equal(manualDraftAttempt(draftStorageKey(other, scope)).snapshot(), null);
  }
  a.complete();
  assert.equal(reloaded.key(), id);
  assert.equal(data.size, 0);
  const next = manualDraftAttempt(slot).key();
  assert.notEqual(next, id);
  b.complete();
  reloaded.complete();
  assert.equal(data.get(slot), next);
  const last = manualDraftAttempt(slot);
  assert.equal(last.snapshot(), next);
  last.reset();
  assert.notEqual(last.key(), next);
  last.complete();

  for (const mode of ["MANUAL", "ORDERS", "PAID", "ORDERS_PAID"] as const) {
    const attempt = manualDraftAttempt(slot);
    const invoice = await attempt.claimInvoice(mode);
    assert.equal(invoice.kind, mode);
    assert.equal(new Set([invoice.id, invoice.paymentKey, invoice.uploadKey]).size, 3);
    const restored = manualDraftAttempt(slot);
    assert.equal(restored.snapshot(), invoice.id);
    assert.deepEqual(restored.pendingInvoice(), invoice);
    assert.deepEqual(await restored.claimInvoice(mode === "MANUAL" ? "PAID" : "MANUAL"), invoice);
    restored.complete();
    assert.equal(data.size, 0);
  }
});

test("without browser storage the same tab still recovers a lost response", async () => {
  const a = manualDraftAttempt(slot);
  assert.equal(a.snapshot(), null);
  const id = await a.claim();
  assert.equal(await a.claim(), id);
  a.complete();
  assert.notEqual(a.key(), id);
});
