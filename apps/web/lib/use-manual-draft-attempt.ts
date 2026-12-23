"use client";

import { useMemo, useSyncExternalStore } from "react";
import { draftStorageKey, manualDraftAttempt, type DraftKind, type DraftScope } from "./manual-draft-attempt";

export type { InvoiceAttempt, InvoiceAttemptKind } from "./manual-draft-attempt";

const empty = () => null;

export function useManualDraftAttempt(kind: DraftKind, scope: DraftScope) {
  const storageKey = draftStorageKey(kind, scope);
  const store = useMemo(() => manualDraftAttempt(storageKey), [storageKey]);
  const pendingId = useSyncExternalStore(store.subscribe, store.snapshot, empty);
  return { key: store.key, claim: store.claim, complete: store.complete, reset: store.reset, pendingId,
    pendingInvoice: kind === "invoice" && pendingId ? store.pendingInvoice() : null, claimInvoice: store.claimInvoice };
}
