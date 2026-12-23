import assert from "node:assert/strict";
import { test } from "node:test";
import type { InvoiceCopy } from "../../ap/lib/invoice-device-vault";
import { reserveChatOriginal, startReservedUpload } from "./invoice-chat-delivery";

function device(delivery: InvoiceCopy["delivery"] = { kind: "pending" }) {
  const active: InvoiceCopy = { name: "receipt.pdf", id: "scope/receipt", mime: "application/pdf", revision: "1",
    modified: 1, captured: 1, delivery, example: false };
  const changes: InvoiceCopy["delivery"][] = [];
  const copies = { active, busy: false, async transition(next: InvoiceCopy["delivery"]) {
    changes.push(next);
    active.delivery = next;
  } };
  const reservation = { current: null as string | null };
  const reserve = () => reserveChatOriginal(copies, reservation, "same-key", false);
  return { reserve, copies, reservation, changes };
}

test("a lost start response keeps the claim for the same reading, including after another retry fails", async () => {
  const { reserve, copies, changes } = device();
  const live = () => true;
  await assert.rejects(startReservedUpload(reserve, async () => { throw new TypeError("offline"); }, live));
  const retryElsewhere = () => reserveChatOriginal(copies, { current: null }, "another", false);
  await assert.rejects(retryElsewhere());
  await startReservedUpload(reserve, async () => ({ uncertain: true }), live);
  await startReservedUpload(reserve, async () => ({ data: undefined }), live);
  await assert.rejects(retryElsewhere());
  const outcome = await startReservedUpload(reserve, async () => ({ data: { id: "same-intake" } }), live);
  assert.equal(outcome?.data.id, "same-intake");
  assert.deepEqual(changes, [{ kind: "uncertain" }]);
});

test("T09 the chat cannot take an original reserved for a manual invoice or payment", async () => {
  for (const kind of ["pending", "uncertain"] as const) {
    const attempt = { id: "manual", kind: "ORDERS_PAID" as const, paymentKey: "pay", uploadKey: "file" };
    const tab = device({ kind, attempt });
    await assert.rejects(tab.reserve(), /Nueva factura/);
    await assert.rejects(reserveChatOriginal(tab.copies, tab.reservation, "chat", true), /Nueva factura/);
    assert.deepEqual(tab.changes, []);
  }
});

test("a known rejection before upload releases only the claim obtained by this call", async () => {
  const { reserve, changes, reservation } = device();
  const failure = await startReservedUpload(reserve, async () => ({ denied: false, error: "expired" }), () => true);
  assert.equal(failure?.error, "expired");
  assert.equal(reservation.current, null);
  assert.deepEqual(changes, [{ kind: "uncertain" }, { kind: "pending" }]);
  const restored = device({ kind: "uncertain" });
  await assert.rejects(restored.reserve());
  await startReservedUpload(() => reserveChatOriginal(restored.copies, restored.reservation, "prior", true),
    async () => ({ denied: true }), () => true);
  assert.deepEqual(restored.changes, []);
});

test("an unmounted editor, another tab or an attachment awaiting verification cannot trigger a new upload", async () => {
  let starts = 0;
  const start = async () => ({ data: ++starts });
  const tab = device();
  await startReservedUpload(tab.reserve, start, () => false);
  assert.equal(tab.reservation.current, null);
  tab.copies.busy = true;
  await assert.rejects(startReservedUpload(tab.reserve, start, () => true));
  tab.copies.busy = false;
  tab.copies.transition = async () => { throw new Error("conflict"); };
  await assert.rejects(startReservedUpload(tab.reserve, start, () => true), /conflict/);
  const linked = device({ kind: "attachment", invoiceId: "prior", uploadKey: "kept" });
  await assert.rejects(reserveChatOriginal(linked.copies, linked.reservation, "new", true));
  assert.equal(starts, 0);
});

test("a device conflict on release cannot suppress a permission denial", async () => {
  const outcome = await startReservedUpload(async () => async () => { throw new Error("conflict"); },
    async () => ({ denied: true }), () => true);
  assert.equal(outcome?.denied, true);
});
