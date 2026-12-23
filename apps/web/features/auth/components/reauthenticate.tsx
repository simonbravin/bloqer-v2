"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function Reauthenticate({ email, allowGoogle = true }: { email: string; allowGoogle?: boolean }) {
  const [err, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function login(password?: string) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const callbackUrl = window.location.pathname + window.location.search;
      if (password === undefined) {
        await signIn("google", { callbackUrl }, { max_age: "0", prompt: "select_account", login_hint: email });
        return;
      }
      const result = await signIn("credentials", { email, password, redirect: false, callbackUrl });
      if (!result?.ok || result.error) { setError("No se pudo verificar tu cuenta. Revisá tu contraseña."); return; }
      window.location.reload();
    } catch { setError("No se pudo verificar tu identidad. Volvé a intentar."); }
    finally { setBusy(false); }
  }
  return <details className="rounded-lg border p-3 text-sm">
    <summary className="cursor-pointer font-medium">Verificar mi identidad para continuar</summary>
    <p className="my-3 text-muted-foreground">
      Volvé a ingresar con la misma cuenta.
      {allowGoogle && " Si Google no acredita un ingreso reciente, la operación quedará bloqueada."}
    </p>
    <form method="post" className="flex flex-wrap items-center gap-2" onSubmit={event => {
      event.preventDefault();
      void login(String(new FormData(event.currentTarget).get("password")));
      event.currentTarget.reset();
    }}>
      <input type="hidden" autoComplete="username" value={email} />
      <Input name="password" className="min-w-36 flex-1" aria-label="Contraseña de Bloqer" type="password" autoComplete="current-password" required/>
      <Button disabled={busy} type="submit">Verificar</Button>
      {allowGoogle && <Button disabled={busy} type="button" variant="outline" onClick={() => void login()}>Usar Google</Button>}
    </form>
    {err && <p role="alert" className="mt-2 text-destructive">{err}</p>}
  </details>;
}
