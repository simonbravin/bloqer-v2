"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Input } from "@/components/ui/input";
import { useOperationalAction } from "@/hooks/use-operational-action";
import { useIdempotencyKey } from "@/lib/use-idempotency-key";
import { saveSupplierAdvanceAction } from "../supplier-advance-actions";

type Options = { kind: "register"; orders: { id: string; code: string; currency: string; supplierContactId: string; supplierName: string; companyId: string }[];
  accounts: { id: string; name: string; currency: string; companyId: string | null }[]; initialOrderId?: string } |
  { kind: "refund"; advanceId: string; currency: string; available: string } |
  { kind: "reverse"; advanceId: string; movementId: string };

const subscribeToHydration = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function SupplierAdvanceForm({ projectId, options, today }: { projectId: string; options: Options; today: string }) {
  const router = useRouter();
  const { idempotencyKey, rotateIdempotencyKey } = useIdempotencyKey();
  const [orderId, setOrderId] = useState(options.kind === "register" ? options.initialOrderId ?? "" : "");
  const [amount, setAmount] = useState(options.kind === "refund" ? options.available : "");
  const [fx, setFx] = useState("");
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const { pending, run, isBusy } = useOperationalAction({ onError: error => setMessage({ error }) });
  const ready = useSyncExternalStore(subscribeToHydration, clientReady, serverReady);
  const order = options.kind === "register" ? options.orders.find(o => o.id === orderId) : undefined;
  const currency = order?.currency ?? (options.kind === "refund" ? options.currency : "");
  const selectClass = "block h-10 w-full rounded-md border bg-background px-3 text-sm";
  const labelClass = "grid gap-1 text-sm font-medium";
  const label = options.kind === "register" ? "Registrar anticipo" : options.kind === "refund" ? "Registrar devolución" : "Revertir movimiento";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy()) return;
    const element = event.currentTarget;
    const data = new FormData(element);
    if (options.kind !== "reverse") data.set("idempotencyKey", idempotencyKey);
    const operation = options.kind === "register" ? { kind: "register" as const } :
      options.kind === "refund" ? { kind: "refund" as const, advanceId: options.advanceId } : options;
    setMessage({});
    await run(async () => {
      const result = await saveSupplierAdvanceAction(projectId, operation, data);
      if (result.error) { setMessage({ error: result.error }); return; }
      rotateIdempotencyKey();
      element.reset();
      setAmount("");
      setFx("");
      setOrderId("");
      setMessage({ success: options.kind === "register" ? "Anticipo registrado." : options.kind === "refund" ? "Devolución registrada." : "Movimiento revertido." });
      router.refresh();
    });
  }
  return <form onSubmit={submit} className="grid gap-3 rounded-md border p-4">
    <fieldset disabled={!ready || pending} className="grid gap-3 sm:grid-cols-2">
      {options.kind === "register" && <>
        <label className={labelClass}>Orden de compra<select required className={selectClass} name="purchaseOrderId"
          value={orderId} onChange={e => { setOrderId(e.target.value); setFx(""); }}>
          <option value="">Elegí una OC</option>{options.orders.map(o => <option key={o.id} value={o.id}>{o.code} · {o.supplierName} · {o.currency}</option>)}
        </select></label>
        <input type="hidden" name="supplierContactId" value={order?.supplierContactId ?? ""} />
        <input type="hidden" name="currency" value={currency} />
        <label className={labelClass}>Cuenta de origen<select key={order?.companyId + currency} className={selectClass} name="accountId" defaultValue="" required>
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
      {options.kind === "register" && <label className={labelClass}>Referencia u observación (opcional)<Input maxLength={2000} name="notes" /></label>}
      {options.kind === "reverse" && <label className={labelClass}>Motivo de la reversión<Input required maxLength={2000} name="reason" /></label>}
    </fieldset>
    <Button type="submit" className="justify-self-start" disabled={!ready || pending || (options.kind === "register" && !order)}>{pending ? "Guardando…" : label}</Button>
    {message.error && <p role="alert" className="text-sm text-destructive">{message.error}</p>}
    {message.success && <p role="status" className="text-sm">{message.success}</p>}
  </form>;
}
