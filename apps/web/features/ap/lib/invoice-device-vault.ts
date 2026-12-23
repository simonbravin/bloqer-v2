import type { SupplierInvoiceCaptureScope } from "@bloqer/services";
import type { InvoiceAttempt } from "@/lib/manual-draft-attempt";

export type DeviceAccess = { bucket: string; cipher: CryptoKey; fingerprint: CryptoKey };
/** Keep the opaque invoice, payment and upload references together inside
 * the encrypted header. Older uncertain copies cannot be retried blindly. */
type Delivery =
  | { kind: "pending"; attempt?: InvoiceAttempt }
  | { kind: "uncertain"; attempt?: InvoiceAttempt }
  | { kind: "attachment"; invoiceId: string; uploadKey: string; attempt?: InvoiceAttempt };
type Details = { name: string; mime: string; modified: number; captured: number; example: boolean; delivery: Delivery };
export type InvoiceCopy = Details & { id: string; revision: string };
type Envelope = { iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };
type Stored = { id: string; revision: string; header: Envelope; body: Blob };

const encoder = new TextEncoder();
const conflict = "La copia cambió en otra pestaña. Volvé a abrir Nueva factura y revisá el listado antes de continuar.";
const storeName = "originals";

export async function invoiceDeviceAccess(scope: SupplierInvoiceCaptureScope, signal?: AbortSignal): Promise<DeviceAccess> {
  if (!globalThis.crypto?.subtle || !globalThis.indexedDB || navigator.onLine === false) throw new Error("unavailable");
  const timeout = AbortSignal.timeout(process.env.NODE_ENV === "development" ? 45000 : 15000);
  const response = await fetch("/api/documents/invoice-capture-key", {
    method: "GET", redirect: "error", cache: "no-store", credentials: "same-origin",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { "x-bloqer-invoice-scope": JSON.stringify(scope) },
  });
  if (!response.ok) throw new Error("unavailable");
  const { key, bucket } = await response.json();
  return importDeviceAccess(key, bucket);
}

export async function importDeviceAccess(key: string, bucket: string): Promise<DeviceAccess> {
  if (typeof key !== "string" || typeof bucket !== "string" || !/^[0-9a-f]{64}$/.test(bucket)) throw new Error("unavailable");
  const bytes = Uint8Array.from(atob(key), char => char.charCodeAt(0));
  if (bytes.length !== 32) throw new Error("unavailable");
  const root = await crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveKey"]);
  bytes.fill(0);
  const params = (purpose: string) => ({ name: "HKDF", hash: "SHA-256", salt: encoder.encode(bucket), info: encoder.encode(purpose) });
  const [cipher, fingerprint] = await Promise.all([
    crypto.subtle.deriveKey(params("original"), root, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
    crypto.subtle.deriveKey(params("identity"), root, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]),
  ]);
  return { cipher, fingerprint, bucket };
}

async function seal(key: CryptoKey, label: string, data: ArrayBuffer): Promise<Envelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(label) }, key, data);
  return { iv, ciphertext };
}

function unseal(key: CryptoKey, label: string, { iv, ciphertext }: Envelope) {
  return crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(label) }, key, ciphertext);
}

async function encryptHeader(access: DeviceAccess, copy: InvoiceCopy) {
  return seal(access.cipher, copy.id + "/header/" + copy.revision, encoder.encode(JSON.stringify(copy)).buffer);
}

async function readHeader(access: DeviceAccess, row: Stored): Promise<InvoiceCopy> {
  if (!row.id.startsWith(access.bucket + "/")) throw new Error(conflict);
  const plain = await unseal(access.cipher, row.id + "/header/" + row.revision, row.header);
  const copy = JSON.parse(new TextDecoder().decode(plain)) as InvoiceCopy;
  if (copy.id !== row.id || copy.revision !== row.revision) throw new Error(conflict);
  return copy;
}

/** The file and its original name are never written to the store in plaintext. */
export async function encryptInvoiceOriginal(access: DeviceAccess, file: File, example: boolean): Promise<Stored> {
  const data = await file.arrayBuffer();
  const mac = await crypto.subtle.sign("HMAC", access.fingerprint, data);
  const digest = Array.from(new Uint8Array(mac), byte => byte.toString(16).padStart(2, "0")).join("");
  const id = access.bucket + "/" + (example ? "e" : "r") + digest;
  const revision = crypto.randomUUID();
  const copy: InvoiceCopy = { name: file.name, mime: file.type, modified: file.lastModified, example,
    captured: Date.now(), delivery: { kind: "pending" }, id, revision };
  const [header, body] = await Promise.all([encryptHeader(access, copy), seal(access.cipher, id + "/body", data)]);
  return { id, revision, header, body: new Blob([body.iv, body.ciphertext]) };
}

export async function decryptInvoiceOriginal(access: DeviceAccess, row: Stored) {
  const copy = await readHeader(access, row);
  const data = await row.body.arrayBuffer();
  const bytes = await unseal(access.cipher, copy.id + "/body", { iv: new Uint8Array(data, 0, 12), ciphertext: data.slice(12) });
  return { copy, file: new File([bytes], copy.name, { type: copy.mime, lastModified: copy.modified }) };
}

function openDeviceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("bloqer-invoice-device-v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: "id" });
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("blocked"));
    request.onsuccess = () => resolve(request.result);
  });
}

/** IndexedDB serializes read-write transactions across tabs. Never await crypto while a
 * transaction is open, and only report durability after the browser commits the write. */
async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, finish: (result: T) => void) => void): Promise<T> {
  const db = await openDeviceDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode, { durability: "strict" });
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(new Error(conflict));
      run(tx.objectStore(storeName), value => { result = value; });
    });
  } finally { db.close(); }
}

export async function persistInvoiceCopy(access: DeviceAccess, file: File, example: boolean) {
  const row = await encryptInvoiceOriginal(access, file, example);
  const saved = await transaction<Stored>("readwrite", (store, done) => {
    const current = store.get(row.id);
    current.onsuccess = () => {
      if (!current.result) store.add(row);
      done(current.result ?? row);
    };
  });
  return readHeader(access, saved);
}

export async function listInvoiceCopies(access: DeviceAccess) {
  const rows = await transaction<Stored[]>("readonly", (store, done) => {
    const request = store.getAll(IDBKeyRange.bound(access.bucket + "/", access.bucket + "/\uffff"));
    request.onsuccess = () => done(request.result);
  });
  const decoded = await Promise.allSettled(rows.map(row => readHeader(access, row)));
  const copies = decoded.flatMap(entry => entry.status === "fulfilled" ? [entry.value] : []);
  return { copies: copies.sort((a, b) => b.captured - a.captured), damaged: copies.length !== rows.length };
}

export async function reopenInvoiceCopy(access: DeviceAccess, copy: InvoiceCopy) {
  const row = await transaction<Stored | undefined>("readonly", (store, done) => {
    const request = store.get(copy.id);
    request.onsuccess = () => done(request.result);
  });
  if (!row || row.revision !== copy.revision) throw new Error(conflict);
  return decryptInvoiceOriginal(access, row);
}

async function replaceHeader(copy: InvoiceCopy, next?: Pick<Stored, "revision" | "header">) {
  await transaction<void>("readwrite", (store, done) => {
    const request = store.get(copy.id);
    request.onsuccess = () => {
      const row = request.result as Stored | undefined;
      if (!row || row.revision !== copy.revision) { store.transaction.abort(); return; }
      if (next) store.put({ ...row, ...next });
      else store.delete(copy.id);
      done();
    };
  });
}

export async function updateInvoiceCopy(access: DeviceAccess, copy: InvoiceCopy, delivery: Delivery): Promise<InvoiceCopy> {
  if (!copy.id.startsWith(access.bucket + "/") ||
      (delivery.kind === "uncertain" ? copy.delivery.kind !== "pending" : copy.delivery.kind !== "uncertain")) {
    throw new Error(conflict);
  }
  const next = { ...copy, delivery, revision: crypto.randomUUID() };
  const header = await encryptHeader(access, next);
  await replaceHeader(copy, { revision: next.revision, header });
  return next;
}

export async function removeInvoiceCopy(access: DeviceAccess, copy: InvoiceCopy) {
  if (!copy.id.startsWith(access.bucket + "/")) throw new Error(conflict);
  await replaceHeader(copy);
}
