"use client";

import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

const WhatsAppPending = createContext(false);

/** Apply the action result with a fresh document navigation. Admin state must not
 * depend on an RSC transition committing after a mutation has already succeeded. */
export function WhatsAppForm({ action, children, className, autoComplete }: {
  action: (form: FormData) => Promise<string>; children: ReactNode; className?: string; autoComplete?: string;
}) {
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  const busy = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const form = new FormData(event.currentTarget);
    busy.current = true; setPending(true); setError(null);
    try { window.location.assign(await action(form)); }
    catch { busy.current = false; setPending(false); setError("No se pudo confirmar el resultado. Actualizá la página antes de repetir la operación."); }
  }
  return <WhatsAppPending.Provider value={pending}><form method="post" onSubmit={submit} autoComplete={autoComplete} aria-busy={pending}>
    <fieldset disabled={!ready || pending} className={className}>{children}</fieldset>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </form></WhatsAppPending.Provider>;
}

export function WhatsAppSubmit({ children, disabled = false, destructive = false }: { children: React.ReactNode; disabled?: boolean; destructive?: boolean }) {
  const pending = useContext(WhatsAppPending);
  return <Button type="submit" disabled={disabled || pending} variant={destructive ? "destructive" : "outline"}>{pending ? "Procesando…" : children}</Button>;
}
