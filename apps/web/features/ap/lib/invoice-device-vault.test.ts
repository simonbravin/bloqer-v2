import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decryptInvoiceOriginal, encryptInvoiceOriginal, importDeviceAccess, listInvoiceCopies, persistInvoiceCopy,
  removeInvoiceCopy, reopenInvoiceCopy, updateInvoiceCopy,
} from "./invoice-device-vault";

const file = new File(["%PDF-1.7\nPRIVATE SYNTHETIC INVOICE\n%%EOF"], "factura-secreta.pdf", {
  type: "application/pdf", lastModified: 1732633442000,
});
const unlock = (seed = 1, bucket = "a") => importDeviceAccess(Buffer.alloc(32, seed).toString("base64"), bucket.repeat(64));

test("the original and name round-trip with a fresh grant, without persisting plaintext or keys", async () => {
  const access = await unlock();
  const stored = await encryptInvoiceOriginal(access, file, false);
  assert.equal(access.cipher.extractable, false);
  assert.equal(access.fingerprint.extractable, false);
  assert.deepEqual(Object.keys(stored).sort(), ["body", "header", "id", "revision"]);
  assert.ok(!Buffer.from(stored.header.ciphertext).includes(file.name));
  assert.ok(!Buffer.from(await stored.body.arrayBuffer()).includes("PRIVATE SYNTHETIC"));
  const recovered = await decryptInvoiceOriginal(await unlock(), structuredClone(stored));
  assert.equal(recovered.file.name, file.name);
  assert.equal(recovered.file.type, file.type);
  assert.equal(recovered.file.lastModified, file.lastModified);
  assert.deepEqual(await recovered.file.arrayBuffer(), await file.arrayBuffer());
  assert.equal(recovered.copy.delivery.kind, "pending");
  assert.equal(recovered.copy.example, false);
});

test("different grants, altered metadata and mismatched bodies cannot recover a copy", async () => {
  const access = await unlock();
  const row = await encryptInvoiceOriginal(access, file, false);
  const another = await encryptInvoiceOriginal(access, new File(["other"], file.name), false);
  const duplicate = await encryptInvoiceOriginal(access, file, false);
  assert.equal(duplicate.id, row.id);
  assert.notEqual(duplicate.revision, row.revision);
  assert.notDeepEqual(await duplicate.body.arrayBuffer(), await row.body.arrayBuffer());
  assert.notEqual((await encryptInvoiceOriginal(access, file, true)).id, row.id);
  await assert.rejects(decryptInvoiceOriginal(await unlock(2), row));
  await assert.rejects(decryptInvoiceOriginal(await unlock(1, "b"), row));
  await assert.rejects(decryptInvoiceOriginal(access, { ...row, revision: duplicate.revision }));
  await assert.rejects(decryptInvoiceOriginal(access, { ...row, body: another.body }));
  await assert.rejects(decryptInvoiceOriginal(access, { ...row, body: row.body.slice(0, -1) }));
  await assert.rejects(importDeviceAccess("AQ==", "a".repeat(64)));
});

// Model serialized IDB callbacks and commit/abort, not browser persistence. The browser
// scenario separately closes the full page and reopens it against the real store.
function memoryTransactions() {
  type Stored = Awaited<ReturnType<typeof encryptInvoiceOriginal>>;
  const data = new Map<string, Stored>();
  let quotaExceeded = false;
  const db = {
    close() {},
    transaction() {
      let aborted = false;
      const tx = {
        oncomplete: () => {}, onabort: () => {}, abort() { aborted = true; },
        objectStore() {
          function read<T>(value: () => T) {
            const req = { result: undefined as T, onsuccess: () => {} };
            queueMicrotask(() => {
              req.result = value();
              req.onsuccess();
              if (aborted) tx.onabort(); else tx.oncomplete();
            });
            return req;
          }
          function write(row: Stored) {
            if (quotaExceeded) tx.abort();
            else data.set(row.id, structuredClone(row));
          }
          return { transaction: tx, get: (id: string) => read(() => data.get(id)),
            getAll: ([a, b]: string[]) => read(() => [...data.values()].filter(row => row.id >= a! && row.id <= b!)),
            add: write, put: write, delete: (id: string) => data.delete(id) };
        },
      };
      return tx;
    },
  };
  const indexedDB = { open() {
    const req = { result: db, onsuccess: () => {} };
    queueMicrotask(() => req.onsuccess());
    return req;
  } };
  const previous = { indexedDB: globalThis.indexedDB, IDBKeyRange: globalThis.IDBKeyRange };
  Object.assign(globalThis, { indexedDB, IDBKeyRange: { bound: (a: string, b: string) => [a, b] } });
  return { full: () => { quotaExceeded = true; }, reset: () => { Object.assign(globalThis, previous); } };
}

test("two opens cannot both create, losing the reply blocks another save and the same upload key survives", async t => {
  const store = memoryTransactions();
  t.after(store.reset);
  const access = await unlock();
  const copy = await persistInvoiceCopy(access, file, false);
  const same = await persistInvoiceCopy(await unlock(), file, false);
  assert.deepEqual(copy, same);
  assert.equal((await listInvoiceCopies(access)).copies.length, 1);
  assert.deepEqual((await listInvoiceCopies(await unlock(2, "b"))).copies, []);
  const outcomes = await Promise.allSettled([copy, same].map(row => updateInvoiceCopy(access, row, { kind: "uncertain" })));
  assert.equal(outcomes.filter(outcome => outcome.status === "fulfilled").length, 1);
  const interrupted = (await listInvoiceCopies(await unlock())).copies[0]!;
  assert.equal(interrupted.delivery.kind, "uncertain");
  await assert.rejects(removeInvoiceCopy(access, copy));
  await assert.rejects(reopenInvoiceCopy(access, copy));
  await assert.rejects(updateInvoiceCopy(access, interrupted, { kind: "uncertain" }));
  const sent = { kind: "attachment" as const, invoiceId: "invoice-1", uploadKey: "key-of-original" };
  const saved = await updateInvoiceCopy(access, interrupted, sent);
  const recovered = await reopenInvoiceCopy(await unlock(), saved);
  assert.deepEqual(recovered.copy.delivery, sent);
  assert.deepEqual(await recovered.file.arrayBuffer(), await file.arrayBuffer());
  await assert.rejects(updateInvoiceCopy(access, saved, { kind: "pending" }));
  await assert.rejects(removeInvoiceCopy(await unlock(2, "b"), saved));
  await removeInvoiceCopy(access, saved);
  assert.equal((await listInvoiceCopies(access)).copies.length, 0);
});

test("T09: a new session can recover the encrypted manual attempt but a stale tab cannot consume it", async t => {
  const store = memoryTransactions();
  t.after(store.reset);
  const access = await unlock();
  const copy = await persistInvoiceCopy(access, file, false);
  const attempt = { kind: "MANUAL" as const, id: crypto.randomUUID(), uploadKey: crypto.randomUUID(), paymentKey: crypto.randomUUID() };
  const reserved = await updateInvoiceCopy(access, copy, { kind: "uncertain", attempt });
  const restored = await reopenInvoiceCopy(await unlock(), reserved);
  assert.deepEqual(restored.copy.delivery, { kind: "uncertain", attempt });
  const editable = await updateInvoiceCopy(access, restored.copy, { kind: "pending", attempt });
  assert.deepEqual((await reopenInvoiceCopy(await unlock(), editable)).copy.delivery, editable.delivery);
  await assert.rejects(updateInvoiceCopy(access, reserved, { kind: "attachment", invoiceId: attempt.id, uploadKey: attempt.uploadKey }));
});

test("an explicit rejection releases the copy, and a failed commit never reports success", async t => {
  const store = memoryTransactions();
  t.after(store.reset);
  const access = await unlock();
  const pending = await persistInvoiceCopy(access, file, false);
  const reserved = await updateInvoiceCopy(access, pending, { kind: "uncertain" });
  const released = await updateInvoiceCopy(access, reserved, { kind: "pending" });
  assert.equal(released.delivery.kind, "pending");
  store.full();
  await assert.rejects(persistInvoiceCopy(access, new File(["second"], "second.jpg"), false));
  await assert.rejects(updateInvoiceCopy(access, released, { kind: "uncertain" }));
  assert.deepEqual((await listInvoiceCopies(access)).copies, [released]);
});
