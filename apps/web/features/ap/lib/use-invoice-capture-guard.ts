"use client";

import { useCallback, useEffect, useRef } from "react";
import { jobsiteLogoutChannel } from "@/lib/jobsite-draft-session";

/** The File and the reading live only in the mounted form. Do not cache private responses. */
export function useInvoiceCaptureGuard(open: boolean, setOpen: (value: boolean) => void) {
  const selected = useRef(false);
  const protectedCopy = useRef(false);
  const sharedReview = useRef(false);
  const onFileChange = useCallback((hasFile: boolean, saved = false, shared = false) => {
    sharedReview.current = hasFile && shared;
    selected.current = hasFile;
    protectedCopy.current = hasFile && (saved || shared);
  }, []);
  useEffect(() => {
    if (!open) {
      selected.current = false;
      return;
    }
    function clearSession() {
      selected.current = false;
      setOpen(false);
    }
    function beforeUnload(event: BeforeUnloadEvent) {
      if (!selected.current || protectedCopy.current) return;
      event.preventDefault();
      event.returnValue = true;
    }
    function pageHidden(event: PageTransitionEvent) {
      if (event.persisted) clearSession();
    }
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(jobsiteLogoutChannel);
      channel.onmessage = event => { if (event.data === "logout") clearSession(); };
    } catch { /* Session and workspace are always checked again on the server. */ }
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("pagehide", pageHidden);
    return () => {
      channel?.close();
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("pagehide", pageHidden);
    };
  }, [open, setOpen]);

  function canClose() {
    if (!selected.current) return true;
    if (sharedReview.current) return window.confirm("El original y la última revisión guardada quedan en Ingreso documental. Al cerrar perdés los cambios posteriores. ¿Querés cerrar?");
    if (protectedCopy.current) return window.confirm("El original queda guardado en este dispositivo. Al cerrar se pierden los datos del formulario. ¿Querés cerrar?");
    return window.confirm("Al cerrar se pierden los cambios del formulario. Para retomar, necesitás el archivo en tu dispositivo. ¿Querés cerrar?");
  }
  return { canClose, onFileChange };
}
