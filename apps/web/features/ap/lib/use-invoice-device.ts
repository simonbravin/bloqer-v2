"use client";

import { useEffect, useRef, useState } from "react";
import type { SupplierInvoiceCaptureScope } from "@bloqer/services";
import { jobsiteLogoutChannel } from "@/lib/jobsite-draft-session";
import {
  invoiceDeviceAccess, listInvoiceCopies, persistInvoiceCopy, removeInvoiceCopy, reopenInvoiceCopy, updateInvoiceCopy,
  type DeviceAccess, type InvoiceCopy,
} from "./invoice-device-vault";

type Prepared = { scope: string; access: DeviceAccess | null; online: boolean };
export type DeviceSession = { access: DeviceAccess | null; online: boolean; loading: boolean; retry: () => void };

/** Prepare while the list still has signal. A cached grant only permits offline capture.
 * Reopening the dialog and returning online both require a fresh authorization to list originals. */
export function useInvoiceDeviceSession(scope: SupplierInvoiceCaptureScope, enabled: boolean, open: boolean): DeviceSession {
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const identity = JSON.stringify(scope);
  const [loading, setLoading] = useState(enabled);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let request: AbortController | undefined;
    function disconnect() {
      request?.abort();
      setLoading(false);
      setPrepared(previous => previous?.scope === identity ? { ...previous, online: false } : null);
    }
    function reset() {
      request?.abort();
      setPrepared(null);
      setLoading(false);
    }
    function prepare() {
      disconnect();
      if (!navigator.onLine) return;
      const controller = new AbortController();
      request = controller;
      setLoading(true);
      void invoiceDeviceAccess(JSON.parse(identity), controller.signal).then(access => {
        if (!controller.signal.aborted) setPrepared({ scope: identity, access, online: open });
      }).catch(() => {
        if (!controller.signal.aborted) setPrepared(null);
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(jobsiteLogoutChannel);
      channel.onmessage = event => { if (event.data === "logout") reset(); };
    } catch { /* The server checks access again on every restore. */ }
    prepare();
    window.addEventListener("offline", disconnect);
    window.addEventListener("online", prepare);
    window.addEventListener("pagehide", reset);
    return () => {
      request?.abort();
      channel?.close();
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", prepare);
      window.removeEventListener("pagehide", reset);
    };
  }, [identity, enabled, open, attempt]);
  const valid = enabled && prepared?.scope === identity ? prepared : null;
  return { access: valid?.access ?? null, online: Boolean(valid?.online && !loading), loading: enabled && loading, retry: () => setAttempt(n => n + 1) };
}

type LocalFile = { file: File; copy: InvoiceCopy; access: DeviceAccess };
const unavailable = "No pudimos abrir esta copia. Verificá la conexión, la cuenta, la empresa y la obra y volvé a abrir Nueva factura.";

export function useInvoiceDeviceCopies(scope: SupplierInvoiceCaptureScope, session: DeviceSession | undefined,
  file: File | null, protect: boolean, example: boolean) {
  const [rows, setRows] = useState<InvoiceCopy[]>([]);
  const [damaged, setDamaged] = useState(false);
  const [local, setLocal] = useState<LocalFile | null>(null);
  const [failed, setFailed] = useState<File | null>(null);
  // Continue a capture that began while offline even if connectivity or the entry mode changes.
  const [started, setStarted] = useState<File | null>(null);
  const capturing = Boolean(file && (protect || started === file));
  const selected = useRef<LocalFile | null>(null);
  const access = session?.access;
  const online = session?.online;
  const active = local?.file === file ? local : null;
  const [version, setVersion] = useState(0);
  const reload = () => setVersion(n => n + 1);
  const loading = Boolean(session?.loading);

  useEffect(() => {
    let ignore = false;
    setRows([]);
    if (access && online) {
      void listInvoiceCopies(access).then(result => {
        if (!ignore) { setRows(result.copies); setDamaged(result.damaged); }
      }).catch(() => { if (!ignore) setDamaged(true); });
    }
    return () => { ignore = true; };
  }, [access, online, version]);

  useEffect(() => {
    if (!file || protect) setStarted(file);
  }, [file, protect]);

  useEffect(() => {
    let ignore = false;
    if (!file || selected.current?.file !== file) {
      selected.current = null;
      setLocal(null);
    }
    if (!capturing || !file || selected.current || !access) return;
    setFailed(null);
    void persistInvoiceCopy(access, file, example).then(copy => {
      if (ignore) return;
      selected.current = { file, copy, access };
      setLocal(selected.current);
      reload();
    }).catch(() => { if (!ignore) setFailed(file); });
    return () => { ignore = true; };
  }, [file, access, capturing, example]);

  async function freshAccess(copy: InvoiceCopy) {
    const grant = await invoiceDeviceAccess(scope).catch(() => null);
    if (!grant || !copy.id.startsWith(grant.bucket + "/")) throw new Error(unavailable);
    return grant;
  }
  async function restore(copy: InvoiceCopy) {
    const grant = await freshAccess(copy);
    const result = await reopenInvoiceCopy(grant, copy).catch(() => null);
    if (!result) { reload(); throw new Error(unavailable); }
    selected.current = { ...result, access: grant };
    setLocal(selected.current);
    return result;
  }
  async function discard(copy: InvoiceCopy) {
    const grant = await freshAccess(copy);
    await removeInvoiceCopy(grant, copy);
    reload();
  }

  const busy = Boolean(file && capturing && !active && failed !== file && (loading || access));
  const conflict = "La copia ya está en uso o cambió en otra pestaña. Revisá el listado antes de volver a cargar.";
  async function transition(delivery: InvoiceCopy["delivery"]) {
    const current = selected.current;
    if (!file || !current || current.file !== file) {
      if (busy || active) throw new Error(conflict);
      return;
    }
    if (!access || current.access.bucket !== access.bucket) throw new Error(unavailable);
    const copy = await updateInvoiceCopy(current.access, current.copy, delivery).catch(() => null);
    if (!copy) throw new Error(conflict);
    selected.current = { ...current, copy };
    setLocal(selected.current);
  }

  async function clearAfterUpload() {
    const current = selected.current;
    if (!current || current.file !== file) return;
    // A failed cleanup must never turn an already confirmed invoice into a new creation.
    await removeInvoiceCopy(current.access, current.copy);
    selected.current = null;
    setLocal(null);
    reload();
  }
  return {
    copies: online ? rows : [], damaged: online && damaged, active: active?.copy, busy,
    fallback: Boolean(file && capturing && !active && !busy), restore, discard, transition, clearAfterUpload,
  };
}
