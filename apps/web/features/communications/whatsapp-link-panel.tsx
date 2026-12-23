"use client";

import Link from "next/link";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { RefreshCw, ShieldCheck, Smartphone } from "lucide-react";
import type { getMyWhatsAppLinks, getWhatsAppLinkAdministration } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { whatsappLinkAction } from "./whatsapp-link-actions";

type Identity = { user: string; tenant: string; activeCompany: string; email: string };
type Personal = Awaited<ReturnType<typeof getMyWhatsAppLinks>>;
type Inbox = Awaited<ReturnType<typeof getWhatsAppLinkAdministration>>;
type Operation = "request" | "verify" | "block" | "approve" | "reject" | "cancel";
const masked = (suffix: string) => "•••• " + suffix;

function useOperation(identity: Identity, companyId: string) {
  const router = useRouter();
  const inProgress = useRef(false);
  const [busy, start] = useTransition();
  const [result, setResult] = useState<{ error?: string; message?: string }>();
  function run(operation: Operation, values: Record<string,string>) {
    if (busy || inProgress.current) return;
    if (operation === "block" && !window.confirm("Se bloqueará el número y se cancelarán las solicitudes pendientes. Los avisos comerciales se administran aparte. ¿Continuar?")) return;
    const form = new FormData();
    for (const [key, value] of Object.entries({ ...values, user: identity.user, tenant: identity.tenant,
      activeCompany: identity.activeCompany, companyId, operation })) form.set(key, value);
    inProgress.current = true;
    setResult(undefined);
    start(async () => {
      try { setResult(await whatsappLinkAction(form)); }
      catch { setResult({ error: "Se interrumpió la conexión. Actualizá para comprobar el resultado." }); }
      finally { inProgress.current = false; router.refresh(); }
    });
  }
  return { run, busy, feedback: <div aria-live="polite" className="text-sm">
    {busy ? "Comprobando…" : result?.error ? <p role="alert" className="text-destructive">{result.error}</p> : result?.message}
  </div> };
}

function Reauthenticate({ email }: { email: string }) {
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
    <p className="my-3 text-muted-foreground">Volvé a ingresar con la misma cuenta. Si Google no acredita un ingreso reciente, la operación quedará bloqueada.</p>
    <form method="post" className="flex flex-wrap items-center gap-2" onSubmit={event => {
      event.preventDefault();
      void login(String(new FormData(event.currentTarget).get("password")));
      event.currentTarget.reset();
    }}>
      <input type="hidden" autoComplete="username" value={email} />
      <Input name="password" className="min-w-36 flex-1" aria-label="Contraseña de Bloqer" type="password" autoComplete="current-password" required/>
      <Button disabled={busy} type="submit">Verificar</Button>
      <Button disabled={busy} type="button" variant="outline" onClick={() => void login()}>Usar Google</Button>
    </form>
    {err && <p role="alert" className="mt-2 text-destructive">{err}</p>}
  </details>;
}

function Refresh() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return <Button variant="ghost" type="button" disabled={pending} onClick={() => start(() => router.refresh())}>
    <RefreshCw className="size-4" aria-hidden />Actualizar</Button>;
}

export function MyWhatsAppLinks({ data, identity }: { data: Personal; identity: Identity }) {
  const [choice, select] = useState("");
  const selected = data.companies.length === 1 ? data.companies[0] : data.companies.find(c => c.id === choice);
  return <section aria-label="Mi WhatsApp" className="space-y-4 rounded-xl border bg-card p-4 text-sm sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-base font-semibold"><Smartphone aria-hidden className="size-4"/>Mi WhatsApp</h2>
      <Refresh/>
    </div>
    {!data.companies.length && <p className="text-muted-foreground">Todavía no hay un número de empresa conectado para vincular tu cuenta.</p>}
    {data.companies.length > 1 && <label className="grid gap-2">Empresa
      <select className="h-10 w-full rounded-md border bg-background px-3" value={choice} onChange={e => select(e.target.value)}>
        <option value="">Elegí una empresa</option>
        {data.companies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>}
    {selected && <MyCompany key={selected.id} item={selected} identity={identity} fresh={data.fresh} enabled={data.enabled}/>}
  </section>;
}

function MyCompany({ item, identity, fresh, enabled }: { item: Personal["companies"][number]; identity: Identity; fresh: boolean; enabled: boolean }) {
  const { pending, connection, link } = item;
  const { busy, run, feedback } = useOperation(identity, item.id);
  const [editing, setEditing] = useState(false);
  const attempt = useRef<{ phone: string; key: string } | null>(null);
  const canStart = enabled && connection && !pending;
  function request(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canStart) return;
    const phone = String(new FormData(e.currentTarget).get("number"));
    if (!attempt.current || attempt.current.phone !== phone) attempt.current = { phone, key: crypto.randomUUID() };
    run("request", { phoneNumber: phone, connectionId: connection.id, replacesLinkId: link?.id ?? "", requestKey: attempt.current.key });
    setEditing(false);
  }
  return <div className="space-y-3">
    <div>
      <p className="font-medium">{item.name}</p>
      {connection && <p className="text-muted-foreground">Número de la empresa · {connection.displayPhoneNumber}</p>}
    </div>
    {link && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 p-3">
      <p className="font-medium">Vinculado · {masked(link.suffix)}</p>
      <Button type="button" variant="outline" disabled={busy} onClick={() => run("block", { linkId: link.id })}>Bloquear ahora</Button>
    </div>}
    {link && enabled && item.invoiceIntake && <p className="text-muted-foreground">
      Para cargar una factura, mandá un PDF o una foto de hasta 3 MiB al número de la empresa.
      {" "}<Link href="/ingreso-documental" className="font-medium text-foreground underline underline-offset-4">Revisar en Ingreso documental</Link>
    </p>}
    {!enabled && <p>La verificación de números está deshabilitada. Podés bloquear un vínculo existente.</p>}
    {pending && <div className="space-y-3 rounded-lg border p-3">
      <p className="font-medium">{pending.status === "PENDING_APPROVAL" ? "Pendiente de aprobación" :
        pending.codeChecked ? "Esperando constancia de entrega" : "Verificá tu número"} · {masked(pending.suffix)}</p>
      {pending.status === "PENDING_APPROVAL" ? <p>Otro administrador o propietario de {item.name} debe aprobar la solicitud.</p>
        : pending.codeChecked ? <p>Usá Actualizar para consultar el resultado. No vuelvas a enviar el código.</p>
        : !pending.sameSession ? <p>Volvé a la sesión donde pediste el código o cancelá la solicitud.</p>
        : <form method="post" className="space-y-2" onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          run("verify", { requestId: pending.id, code: String(new FormData(form).get("code")) });
          form.reset();
        }}>
          <Label htmlFor="wa-otp">Código recibido por WhatsApp</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input className="max-w-48 text-base tracking-widest" name="code" id="wa-otp" type="text" inputMode="numeric"
              autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required/>
            <Button type="submit" disabled={busy}>Verificar código</Button>
          </div>
          <p className="text-muted-foreground">Ingresalo sólo en Bloqer. Nunca lo compartas por chat.</p>
        </form>}
      <p className="text-muted-foreground">Vence el {new Date(pending.expiresAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })} (Argentina).</p>
      <Button type="button" variant="outline" disabled={busy} onClick={() => {
        attempt.current = null;
        run("cancel", { requestId: pending.id });
      }}>Cancelar solicitud</Button>
    </div>}
    {canStart && !fresh && <Reauthenticate email={identity.email}/>}
    {canStart && fresh && !editing && <Button disabled={busy} onClick={() => { attempt.current = null; setEditing(true); }}>
      {link ? "Solicitar cambio" : "Vincular mi WhatsApp"}</Button>}
    {canStart && fresh && editing && <form method="post" className="space-y-3" onSubmit={request}>
      <Label htmlFor="wa-personal">Tu número con código de país</Label>
      <Input type="tel" autoComplete="tel" name="number" id="wa-personal" placeholder="+54 9 …" maxLength={32} required/>
      <p>Al pedir el código autorizás un mensaje de verificación. La vinculación requiere la aprobación de otra persona autorizada.</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} type="submit">Enviar código por WhatsApp</Button>
        <Button variant="ghost" type="button" disabled={busy} onClick={() => setEditing(false)}>Cancelar</Button>
      </div>
    </form>}
    {link && <p className="text-muted-foreground">El número actual sigue activo hasta que se apruebe el cambio. Si perdiste el celular, bloquealo ahora y pedí al administrador que revise los avisos al número anterior.</p>}
    {feedback}
  </div>;
}

export function WhatsAppLinkInbox({ data, identity, companyId }: { data: Inbox; identity: Identity; companyId: string }) {
  const { run, busy, feedback } = useOperation(identity, companyId);
  if (!data.enabled && !data.pending.length && !data.active.length) return null;
  return <section className="space-y-3 rounded-xl border p-4 text-sm" aria-label="Vinculaciones personales">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-base font-semibold"><ShieldCheck aria-hidden className="size-4"/>Vinculaciones personales</h2>
      <Refresh />
    </div>
    {data.pending.length ? <>
      <p>Confirmá el pedido con el titular por otro medio conocido. No le pidas el código. Cada persona gestiona su propio número en Mi perfil.</p>
      {!data.fresh && <Reauthenticate email={identity.email}/>}
      <ul className="divide-y">
        {data.pending.map(req => <li className="flex flex-wrap items-center justify-between gap-3 py-3" key={req.id}>
          <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
            <p className="font-medium">{req.name}</p>
            <p>{req.previous ? "Cambio de " + masked(req.previous) + " a " : "Alta · "}{masked(req.suffix)}</p>
            <p className="text-muted-foreground">Verificado el {new Date(req.verifiedAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })} (Argentina)</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={busy || !data.fresh} onClick={() => run("reject", { requestId: req.id })}>Rechazar</Button>
            <Button type="button" disabled={busy || !data.fresh || !data.enabled} onClick={() => {
              if (window.confirm("¿Aprobar el número " + masked(req.suffix) + " para " + req.name + "?")) run("approve", { requestId: req.id });
            }}>Aprobar</Button>
          </div>
        </li>)}
      </ul>
    </> : <p className="text-muted-foreground">No tenés pedidos para revisar. Tus propias solicitudes las revisa otro administrador o propietario.</p>}
    {!!data.active.length && <details>
      <summary className="cursor-pointer py-2 font-medium">Números vinculados ({data.active.length})</summary>
      <ul className="divide-y">{data.active.map(link => <li className="flex flex-wrap items-center justify-between gap-3 py-2" key={link.id}>
        <span className="min-w-0 [overflow-wrap:anywhere]">{link.name} · {masked(link.suffix)}</span>
        <Button disabled={busy} type="button" variant="outline" onClick={() => run("block", { linkId: link.id })}>Bloquear ahora</Button>
      </li>)}</ul>
    </details>}
    {feedback}
  </section>;
}
