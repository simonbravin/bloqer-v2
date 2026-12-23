"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Input } from "@/components/ui/input";
import { useOperationalAction } from "@/hooks/use-operational-action";
import { jobsiteLogoutChannel } from "@/lib/jobsite-draft-session";
import { pendingDraftTarget } from "@/lib/manual-draft-attempt";
import { useManualDraftAttempt } from "@/lib/use-manual-draft-attempt";
import { advanceAttemptPrefix, advanceAttemptScope, type AdvanceActor, type AdvanceOperation } from "../lib/supplier-advance-attempt";
import { saveSupplierAdvanceAction, verifySupplierAdvanceAction } from "../supplier-advance-actions";

type Options = { kind: "register"; orders: { id: string; code: string; currency: string; supplierContactId: string; supplierName: string; companyId: string; companyName: string }[];
  accounts: { id: string; name: string; currency: string; companyId: string | null }[]; initialOrderId?: string } |
  { kind: "refund"; companyId: string; advanceId: string; currency: string; available: string } |
  { kind: "reverse"; companyId: string; advanceId: string; movementId: string };

const subscribeToHydration = () => () => {};
const clientReady = () => true;
const serverReady = () => false;
const noOrder = () => null;

export function SupplierAdvanceWorkspace({ children }: { children: ReactNode }) {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(jobsiteLogoutChannel);
      channel.onmessage = event => { if (event.data === "logout") setClosed(true); };
    } catch { /* The server also checks the original identity on every operation. */ }
    return () => channel?.close();
  }, []);
  if (!closed) return children;
  return <div className="space-y-3 p-4">
    <p role="alert">Se cerró la sesión. Volvé a ingresar para revisar los anticipos.</p>
    <Button variant="outline" onClick={() => window.location.reload()}>Volver a abrir Anticipos</Button>
  </div>;
}

export function SupplierAdvanceForm({ actor, options, today }: { actor: AdvanceActor; options: Options; today: string }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [orderId, setOrderId] = useState(options.kind === "register" ? options.initialOrderId ?? "" : "");
  const [amount, setAmount] = useState(options.kind === "refund" ? options.available : "");
  const [fx, setFx] = useState("");
  const [message, setMessage] = useState<{ error?: string; success?: string; savedId?: string }>({});
  const [uncertainId, setUncertainId] = useState<string | null>(null);
  const { pending, run, isBusy } = useOperationalAction({ onError: error => setMessage({ error }) });
  const ready = useSyncExternalStore(subscribeToHydration, clientReady, serverReady);
  const order = options.kind === "register" ? options.orders.find(o => o.id === orderId) : undefined;
  // An OC can leave the selector before acknowledgement. Keep verification
  // available independently of whether a new transfer is still allowed.
  const previous = useSyncExternalStore(subscribeToHydration, () => options.kind === "register" && !order
    ? pendingDraftTarget("supplier-advance", advanceAttemptPrefix(actor, "register")) : null, noOrder);
  const [priorCompany, priorOrder]: [string, string] = previous ? JSON.parse(previous) : ["", ""];
  const previousOrder = priorOrder && options.kind === "register"
    ? options.orders.find(o => o.id === priorOrder && o.companyId === priorCompany) : undefined;
  const operation: AdvanceOperation = options.kind === "register" ? { kind: "register", purchaseOrderId: order?.id ?? priorOrder } :
    options.kind === "refund" ? { kind: "refund", advanceId: options.advanceId } :
    { kind: "reverse", advanceId: options.advanceId, movementId: options.movementId };
  const companyId = options.kind === "register" ? order?.companyId ?? priorCompany : options.companyId;
  const expected = { ...actor, companyId };
  const attempt = useManualDraftAttempt("supplier-advance", advanceAttemptScope(actor, companyId, operation));
  const pendingId = uncertainId ?? attempt.pendingId;
  const currency = order?.currency ?? (options.kind === "refund" ? options.currency : "");
  const selectClass = "block min-w-0 h-11 w-full rounded-md border bg-background px-3 text-sm";
  const labelClass = "grid min-w-0 gap-1 text-sm font-medium";
  const label = options.kind === "register" ? "Registrar anticipo" : options.kind === "refund" ? "Registrar devolución" : "Revertir movimiento";
  function selectOrder(id: string) {
    setOrderId(id);
    setAmount("");
    setFx("");
    setMessage({});
    setUncertainId(null);
  }

  function finish(savedId?: string, reversed = false) {
    if (operation.kind !== "reverse") attempt.complete();
    form.current?.reset();
    selectOrder("");
    setMessage({ success: reversed ? "El movimiento ya fue revertido." : options.kind === "register" ? "Anticipo registrado." :
      options.kind === "refund" ? "Devolución registrada." : "Movimiento revertido.", savedId });
    router.refresh();
  }

  function verify() {
    if (!pendingId || !companyId || operation.kind === "reverse" || isBusy()) return;
    setMessage({});
    void run(async () => {
      const result = await verifySupplierAdvanceAction(expected, operation, pendingId);
      if (!result.id) { setMessage({ error: result.error }); return; }
      finish(result.id, result.reversed);
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy() || !companyId || (options.kind === "register" && !order)) return;
    const data = new FormData(event.currentTarget);
    setMessage({});
    await run(async () => {
      const key = operation.kind === "reverse" ? null : await attempt.claim();
      if (key) data.set("idempotencyKey", key);
      let result;
      try { result = await saveSupplierAdvanceAction(expected, operation, data); }
      catch (error) { setUncertainId(key); throw error; }
      if (!result.success) {
        if (result.verify) setUncertainId(key);
        setMessage({ error: result.error });
        return;
      }
      finish();
    });
  }
  const notice = <>
    {pendingId && options.kind !== "reverse" && <div className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm [overflow-wrap:anywhere]">
      {previousOrder && <p>{previousOrder.companyName} · {previousOrder.code} · {previousOrder.supplierName}</p>}
      <p role="status">Quedó una operación sin confirmar. Verificá si se registró antes de volver a enviarla.</p>
      <Button type="button" variant="outline" className="min-h-11" disabled={pending} onClick={verify}>
        {options.kind === "register" ? "Verificar anticipo" : "Verificar devolución"}
      </Button>
    </div>}
    {message.error && <p role="alert" className="text-sm text-destructive">{message.error}</p>}
    {message.success && <p role="status" className="text-sm">{message.success} {message.savedId &&
      <Link className="inline-flex min-h-11 items-center underline"
        href={`/proyectos/${actor.projectId}/anticipos-proveedor?anticipo=${message.savedId}`}>Abrir anticipo</Link>}
    </p>}
  </>;
  // The last refund can empty the balance before the client receives its acknowledgement.
  if (options.kind === "refund" && options.available === "0.00") return notice;
  const fields = <form ref={form} onSubmit={submit} className="grid gap-3 rounded-md border p-4">
    <fieldset disabled={!ready || pending} className="grid min-w-0 gap-3 sm:grid-cols-2">
      {options.kind === "register" && <>
        <label className={labelClass}>Orden de compra<select required className={selectClass} name="purchaseOrderId"
          value={order?.id ?? ""} onChange={e => selectOrder(e.target.value)}>
          <option value="">Elegí una OC</option>{options.orders.map(o => <option key={o.id} value={o.id}>{o.code} · {o.companyName} · {o.supplierName} · {o.currency}</option>)}
        </select></label>
        {order && <p className="order-last text-sm text-muted-foreground [overflow-wrap:anywhere] sm:col-span-2">
          {order.companyName} · {order.supplierName} · {order.code} · {order.currency}
        </p>}
        <input type="hidden" name="supplierContactId" value={order?.supplierContactId ?? ""} />
        <input type="hidden" name="currency" value={currency} />
        <label className={labelClass}>Cuenta de origen<select key={orderId} disabled={!order} className={selectClass} name="accountId" defaultValue="" required>
          <option value="">Elegí la cuenta</option>{options.accounts.filter(a => a.currency === currency && (!a.companyId || a.companyId === order?.companyId)).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select></label>
      </>}
      {options.kind !== "reverse" && <>
        <label className={labelClass}>{options.kind === "register" ? "Fecha de entrega" : "Fecha de devolución"}<Input type="date"
          required name={options.kind === "register" ? "paymentDate" : "refundDate"} defaultValue={today} /></label>
        <label className={labelClass}>Importe{currency && ` (${currency})`}<DecimalInput required name="amount" value={amount} onValueChange={setAmount} /></label>
        {currency && currency !== "ARS" && <label className={labelClass}>Tipo de cambio a ARS<DecimalInput required name="fxRate" value={fx}
          onValueChange={setFx} scale={6} /></label>}
      </>}
      {options.kind === "refund" && <label className={labelClass}>Referencia de la devolución<Input required maxLength={160} name="reference" /></label>}
      {options.kind === "register" && <label className={labelClass}>Referencia u observación (opcional)<Input key={orderId} maxLength={2000} name="notes" /></label>}
      {options.kind === "reverse" && <label className={labelClass}>Motivo de la reversión<Input required maxLength={2000} name="reason" /></label>}
    </fieldset>
    <Button type="submit" className="justify-self-start" disabled={!ready || pending || (options.kind === "register" && !order)}>{pending ? "Guardando…" : label}</Button>
  </form>;
  return <>{notice}{options.kind === "refund" ?
    <details><summary className="cursor-pointer text-sm font-medium">Devolver saldo</summary>{fields}</details> : fields}</>;
}
