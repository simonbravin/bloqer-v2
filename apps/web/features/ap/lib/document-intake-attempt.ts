import type { SupplierInvoiceCaptureScope } from "@bloqer/services";
import { DOCUMENT_INTAKE_MAX_FILES, type DocumentIntakeSource } from "@bloqer/validators";
import { draftStorageKey, manualDraftAttempt } from "@/lib/manual-draft-attempt";

function attemptKey(scope: SupplierInvoiceCaptureScope, source: string) {
  return draftStorageKey("document-intake", [scope.tenantId, scope.actorUserId, scope.activeCompanyId, scope.companyId, scope.projectId, source]);
}

export function manualIntakeAttempt(scope: SupplierInvoiceCaptureScope) {
  return manualDraftAttempt(attemptKey(scope, "manual"));
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

// Persist only the attempt and its original batch, never bytes or filenames.
// Reselecting the same file is the explicit retry after a tab was closed.
async function reserve(scope: SupplierInvoiceCaptureScope, source: DocumentIntakeSource, batch: string, claimed: Set<string>) {
  const metadata = JSON.stringify([source.sha256, source.originalFileName, source.mimeType, source.sizeBytes]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(metadata));
  const prefix = attemptKey(scope, Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join(""));
  function claim() {
    let idempotencyKey: string = crypto.randomUUID(), batchKey = batch;
    // Deliberately choosing identical files in one batch still creates one
    // intent per occurrence. Prefer an unconfirmed slot, even if a sibling
    // already completed and the user only reselected the failed original.
    const slots = Array.from({ length: DOCUMENT_INTAKE_MAX_FILES }, (_, i) => prefix + ":" + i).filter(slot => !claimed.has(slot));
    let key = slots[0]!;
    try {
      key = slots.find(slot => window.localStorage.getItem(slot)) ?? key;
      const [id, group, extra] = (window.localStorage.getItem(key) ?? "").split(":");
      if (id && group && extra === undefined && uuid.test(id) && uuid.test(group)) {
        idempotencyKey = id;
        batchKey = group;
      } else {
        window.localStorage.setItem(key, idempotencyKey + ":" + batchKey);
      }
    } catch { /* The upload row still holds its keys in this tab. */ }
    claimed.add(key);
    return {
      idempotencyKey, batchKey,
      complete() {
        try {
          if (window.localStorage.getItem(key) === idempotencyKey + ":" + batchKey) window.localStorage.removeItem(key);
        } catch { /* A subsequent selection safely recovers the previous attempt. */ }
      },
    };
  }
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request(prefix, claim) : claim();
}

export function intakeFileAttempt(scope: SupplierInvoiceCaptureScope, batchKey: string, claimed: Set<string>) {
  let reservation: Awaited<ReturnType<typeof reserve>> | undefined;
  return async (source: DocumentIntakeSource) => reservation ??= await reserve(scope, source, batchKey, claimed);
}
