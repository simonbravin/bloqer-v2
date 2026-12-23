"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SupplierInvoiceCaptureScope } from "@bloqer/services";

type Reading = "checking" | "ready" | "unavailable" | "unreachable" | "session";

export function invoiceOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function invoiceAccessRejected(response: Response) {
  return response.type === "opaqueredirect" || response.redirected || [401, 403, 404, 409].includes(response.status);
}

async function probe(scope: string, signal?: AbortSignal): Promise<Reading> {
  const timeout = AbortSignal.timeout(15000);
  try {
    const response = await fetch("/api/ai/supplier-invoice-preview", {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: "no-store", redirect: "manual", headers: { "x-bloqer-invoice-scope": scope },
    });
    if (invoiceAccessRejected(response)) return "session";
    const data = response.ok ? await response.json() as { enabled?: boolean } : null;
    if (typeof data?.enabled !== "boolean") return "unreachable";
    return data.enabled ? "ready" : "unavailable";
  } catch {
    return "unreachable";
  }
}

/** Only a capability and access probe may run on reconnect. Never send a file or repeat a save. */
export function useInvoiceConnection(scope: SupplierInvoiceCaptureScope, storageConfigured: boolean) {
  const [offline, setOffline] = useState(false);
  const [resumed, setResumed] = useState(false);
  const [reading, setReading] = useState<Reading>(storageConfigured ? "checking" : "unavailable");
  const [attempt, setAttempt] = useState(0);
  const scopeHeader = JSON.stringify(scope);
  const [initial] = useState(scope);
  const changed = initial.tenantId !== scope.tenantId || initial.actorUserId !== scope.actorUserId ||
    initial.activeCompanyId !== scope.activeCompanyId || initial.companyId !== scope.companyId ||
    initial.projectId !== scope.projectId;
  // A rejection ends this capture. Neither a reconnect nor a late successful
  // probe may re-expose an original from the previous session.
  const rejected = useRef(false);
  const denyAccess = useCallback(() => {
    rejected.current = true;
    setReading("session");
  }, []);

  useEffect(() => {
    if (changed) { denyAccess(); return; }
    let request: AbortController | undefined;
    function disconnected() {
      request?.abort();
      setOffline(true);
      setResumed(false);
    }
    function check() {
      if (invoiceOffline()) { disconnected(); return; }
      setOffline(false);
      if (!storageConfigured || rejected.current) return;
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setReading("checking");
      void probe(scopeHeader, controller.signal).then(result => {
        if (controller.signal.aborted || rejected.current) return;
        if (result === "session") denyAccess();
        else setReading(result);
      });
    }
    function connected() { setResumed(true); check(); }
    check();
    if (typeof window !== "undefined") {
      window.addEventListener("offline", disconnected);
      window.addEventListener("online", connected);
      window.addEventListener("focus", check);
    }
    return () => {
      request?.abort();
      if (typeof window !== "undefined") {
        window.removeEventListener("offline", disconnected);
        window.removeEventListener("online", connected);
        window.removeEventListener("focus", check);
      }
    };
  }, [scopeHeader, storageConfigured, attempt, changed, denyAccess]);
  async function canSubmitFile() {
    if (invoiceOffline() || changed || rejected.current) return false;
    const result = await probe(scopeHeader);
    if (rejected.current) return false;
    if (result === "session") { denyAccess(); return false; }
    if (result === "unreachable") {
      setReading(result);
      return false;
    }
    return !invoiceOffline();
  }

  return { offline, resumed, reading: changed ? "session" as const : reading, canSubmitFile, denyAccess, retry: () => setAttempt(n => n + 1) };
}
