export type DraftKind = "request" | "order" | "invoice" | "payment" | "supplier-advance" | "document-intake" | "supplier-note";
export type DraftScope = readonly (string | null | undefined)[];
export type InvoiceAttemptKind = "MANUAL" | "ORDERS" | "PAID" | "ORDERS_PAID";
export type InvoiceAttempt = { id: string; kind: InvoiceAttemptKind; paymentKey: string; uploadKey: string };
type Attempt = { id: string; kind?: never } | InvoiceAttempt;

function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
}

function invoiceAttempt(kind: InvoiceAttemptKind, id: string): InvoiceAttempt {
  return { kind, id, paymentKey: crypto.randomUUID(), uploadKey: crypto.randomUUID() };
}

export function draftStorageKey(kind: DraftKind, scope: DraftScope) {
  return "bloqer:draft:v1:" + JSON.stringify([kind, ...scope]);
}

/** Find an opaque pending target without loading the related business data.
 * Only inspect this signed-in actor's matching scope. Storage is not authority. */
export function pendingDraftTarget(kind: DraftKind, scope: DraftScope): string | null {
  const prefix = draftStorageKey(kind, scope).slice(0, -1) + ",";
  try {
    const storage = window.localStorage;
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix) || !uuid(storage.getItem(key))) continue;
      try {
        const target: unknown = JSON.parse("[" + key.slice(prefix.length));
        if (Array.isArray(target) && target.length === 2 && target.every(id => typeof id === "string" && id.length > 0)
          && draftStorageKey(kind, [...scope, ...target]) === key) return JSON.stringify(target);
      } catch { /* Ignore a malformed storage entry. */ }
    }
  } catch { /* A restricted browser can still reuse the mounted attempt. */ }
  return null;
}

/** Persist only an opaque attempt ID. Reading a draft still requires the user's
 * current permissions. Once a tab has seen an ID, a success in another tab must
 * not turn its retry into a new creation. */
export function manualDraftAttempt(storageKey: string) {
  let current: Attempt | null = null;
  let recovered: string | null | undefined;
  const listeners = new Set<() => void>();

  function read(): Attempt | null {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return null;
      if (uuid(raw)) return { id: raw };
      const saved = JSON.parse(raw);
      if (saved && uuid(saved.id) && uuid(saved.uploadKey) && uuid(saved.paymentKey) &&
          ["MANUAL", "ORDERS", "PAID", "ORDERS_PAID"].includes(saved.kind)) {
        return { id: saved.id, kind: saved.kind, uploadKey: saved.uploadKey, paymentKey: saved.paymentKey };
      }
      return null;
    } catch { return null; }
  }

  function persist(attempt: Attempt) {
    try {
      window.localStorage.setItem(storageKey, attempt.kind ? JSON.stringify(attempt) : attempt.id);
    } catch { /* In-memory retries still work. */ }
  }

  function snapshot() {
    if (recovered === undefined) {
      const saved = current ? null : read();
      recovered = saved?.id ?? null;
      current ??= saved;
    }
    return recovered;
  }

  function key() {
    if (!current) {
      current = read() ?? { id: crypto.randomUUID() };
      persist(current);
    }
    return current.id;
  }

  function serialized<T>(take: () => T): Promise<T> {
    return typeof navigator !== "undefined" && navigator.locks
      ? navigator.locks.request(storageKey, take)
      : Promise.resolve(take());
  }

  function claimInvoice(kind: InvoiceAttemptKind) {
    return serialized(() => {
      current ??= read();
      if (!current?.kind) {
        current = invoiceAttempt(current ? "MANUAL" : kind, current?.id ?? crypto.randomUUID());
        persist(current);
      }
      return current;
    });
  }

  function finish() {
    if (current && read()?.id === current.id) {
      try { window.localStorage.removeItem(storageKey); } catch { /* Keep the previous ID for recovery. */ }
    }
    current = null;
    recovered = null;
    listeners.forEach(notify => notify());
  }

  return {
    key, claim: () => serialized(key), claimInvoice, complete: finish, reset: finish, snapshot,
    pendingInvoice(): InvoiceAttempt | null {
      if (!recovered || !current) return null;
      if (!current.kind) current = invoiceAttempt("MANUAL", current.id);
      return current;
    },
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
  };
}
