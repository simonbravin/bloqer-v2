"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { PurchaseOrderClosureHistoryItem, PurchaseOrderClosurePreview, PurchaseOrderView } from "@bloqer/services";
import type { PurchaseOrderClosureInput } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatMoneyAmount, formatQtyFromString } from "@/lib/format-money";
import { reviewPurchaseOrderBalanceAction, changePurchaseOrderBalanceAction } from "@/app/(app)/proyectos/[id]/ordenes-compra/actions";
import { useProcurementAction } from "../lib/use-procurement-action";

type Attempt = { action: "close" | "reopen"; input: PurchaseOrderClosureInput };
export function PurchaseOrderClosurePanel({ order, history, canManage }: { order: PurchaseOrderView; history: PurchaseOrderClosureHistoryItem[]; canManage: boolean }) {
  const router = useRouter();
  const [preview, setPreview] = useState<PurchaseOrderClosurePreview | null>(null);
  const [reason, setReason] = useState("");
  const [ack, setAck] = useState(false);
  const { pending: busy, run, isRunning } = useProcurementAction();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const storageKey = `bloqer:po-balance:${order.tenantId}:${order.id}`;
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) { const value = JSON.parse(saved) as Attempt; if (value.input?.purchaseOrderId === order.id) setAttempt(value); }
    } catch { /* Storage is optional; the current mounted attempt still keeps its key. */ }
  }, [storageKey, order.id]);
  const active = order.balanceClosure;
  function review() {
    run(async () => {
      setError(null); setResult(null);
      try {
        const response = await reviewPurchaseOrderBalanceAction(order.projectId, order.id, active ? "reopen" : "close");
        if ("error" in response) setError(response.error);
        else { setPreview(response.preview); setReason(""); setAck(false); }
      } catch { setError("No se pudo cargar la revisión. Volvé a intentarlo; no se modificó la OC."); }
    });
  }
  function confirm() {
    if (isRunning() || (!attempt && (!preview || !ack || reason.trim().length < 3))) return;
    const pending: Attempt = attempt ?? { action: preview!.action, input: { purchaseOrderId: order.id, requestKey: crypto.randomUUID(), reviewFingerprint: preview!.reviewFingerprint, reason: reason.trim(), acknowledgesObligations: true } };
    // Use the shared action transition so controls stay pending until the
    // revalidated server tree is committed, not just until the result arrives.
    run(async () => {
      setAttempt(pending); setError(null);
      try { sessionStorage.setItem(storageKey, JSON.stringify(pending)); } catch { /* Keep the same key in mounted state. */ }
      try {
        const response = await changePurchaseOrderBalanceAction(order.projectId, pending.action, pending.input);
        if ("error" in response) {
          setError(response.error);
          if (!response.uncertain) { setAttempt(null); setPreview(null); try { sessionStorage.removeItem(storageKey); } catch { /* optional */ } router.refresh(); }
        } else {
          setAttempt(null); setPreview(null); try { sessionStorage.removeItem(storageKey); } catch { /* optional */ }
          setResult(`${response.recovered ? "Resultado recuperado" : "Operación registrada"}. El saldo está ${response.activeClosureId ? "cerrado" : "abierto"}.`);
          // The action already revalidates this page and returns its server tree.
        }
      } catch { setError("No pudimos confirmar la respuesta. Recuperá el resultado para comprobar qué quedó registrado."); }
    });
  }
  if (!active && !canManage && !history.length) return null;
  const amounts = (canManage && preview ? preview.amounts : active?.amounts);
  return <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6" aria-label="Saldo de la orden de compra" data-testid="po-balance-panel">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div><h2 className="font-semibold">{active ? "Saldo cerrado" : "Saldo de la orden"}</h2><p className="mt-1 text-sm text-muted-foreground">{active ? "Lo desistido ya no se espera como entrega. Para recibir más o anular una recepción confirmada, primero hay que reabrir." : canManage ? "Podés cerrar todo lo que ya no esperás recibir. Se conserva el documento original." : "Consultá el historial de cierres y reaperturas de la orden."}</p></div>
      {canManage && !attempt && !preview && <Button variant="outline" disabled={busy} onClick={review}>{busy ? "Cargando revisión…" : active ? "Revisar reapertura" : "Revisar cierre de saldo"}</Button>}
    </div>
    <p className="text-sm">Cerrar entregas no anula facturas, notas, deuda ni pagos. Tampoco modifica stock ni libera la adjudicación de una solicitud.</p>
    {amounts && <dl className="grid gap-3 sm:grid-cols-3">
      {([["Original", amounts.original], ["Vigente con cierre", amounts.retained], ["Liberado", amounts.released]] as const).map(([label, values]) => <div key={label} className="min-w-0 rounded-md bg-muted/40 p-3"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="break-words text-lg font-semibold tabular-nums">{order.currency} {formatMoneyAmount(values.totalAmount)}</dd><dd className="text-xs text-muted-foreground">Neto {formatMoneyAmount(values.subtotal)} · IVA {formatMoneyAmount(values.taxAmount)} · IIBB {formatMoneyAmount(values.iibbPerceptionAmount)}</dd></div>)}
    </dl>}
    {active && !preview && <div className="grid gap-2 sm:grid-cols-2">{order.lines.map(l => <p key={l.id} className="rounded border p-3 text-sm"><strong className="break-words">{l.description}</strong><br/>Original {formatQtyFromString(l.quantity)} · Recibido {formatQtyFromString(l.receivedQuantity)} · Desistido {formatQtyFromString(l.closedQuantity ?? "0")} {l.unit}</p>)}</div>}
    {canManage && preview && <div className="space-y-4" aria-label="Revisión de saldo">
      <h3 className="font-medium">{preview.action === "close" ? "Revisá el cierre completo" : "Revisá la reapertura completa"}</h3>
      {preview.action === "reopen" && <p className="text-sm font-medium">Se restaurará el compromiso original de {order.currency} {formatMoneyAmount(preview.amounts.original.totalAmount)}. Las recepciones y obligaciones conservan su situación actual.</p>}
      <div className="grid gap-2 sm:grid-cols-2">{preview.lines.map(l => <div key={l.purchaseOrderLineId} className="rounded border p-3 text-sm"><p className="break-words font-medium">{l.description}</p><p>Original {formatQtyFromString(l.originalQuantity)} · Recibido {formatQtyFromString(l.receivedQuantity)}</p><p>Desistido {formatQtyFromString(l.closedQuantity)} · Retenido {formatQtyFromString(l.retainedQuantity)} {l.unit}</p></div>)}</div>
      {preview.blockedReason && <p role="alert" className="rounded border border-amber-400 p-3 text-sm">{preview.blockedReason}</p>}
      {preview.draftReceipts.map(r => <Link key={r.id} className="block text-sm underline" href={`/proyectos/${order.projectId}/recepciones/${r.id}`}>Revisar recepción en borrador #{r.number}</Link>)}
      <div className="space-y-2">
        <h4 className="font-medium">Facturas, notas y obligaciones</h4>
        {preview.warnings.map(w => <p key={w} role="status" className="rounded bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">{w}</p>)}
        {preview.invoices.length === 0 ? <p className="text-sm text-muted-foreground">No hay comprobantes activos vinculados.</p> :
          preview.invoices.map(i => <div key={i.id} className="rounded border p-3 text-sm">
            <p>{i.documentKind === "CREDIT_NOTE" ? "Nota de crédito" : i.documentKind === "DEBIT_NOTE" ? "Nota de débito" : "Factura"} #{i.number} · {i.status === "DRAFT" ? "Borrador" : "Emitida"}</p>
            {i.orderAmount != null && <p>De esta OC sin percepciones {i.currency} {formatMoneyAmount(i.orderAmount)}</p>}
            <p>{i.orderAmount != null ? "Total de la factura compartida" : "Total"} {i.currency} {formatMoneyAmount(i.totalAmount)} · {i.outstandingAmount === null ? "Sin obligación emitida" : `${i.orderAmount != null ? "Saldo compartido" : "Saldo"} ${i.currency} ${formatMoneyAmount(i.outstandingAmount)}`}</p>
            {i.unlinkedLines && <p>Hay líneas sin vínculo a renglones de la OC.</p>}
          </div>)}
      </div>
      {!preview.blockedReason && <><label className="block space-y-2 text-sm"><span>Motivo de {preview.action === "close" ? "cierre" : "reapertura"}</span><Textarea value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={2000} disabled={busy || !!attempt} /></label><label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 size-4 shrink-0" checked={ack} onChange={e => setAck(e.target.checked)} disabled={busy || !!attempt}/><span>Revisé los importes y entiendo que esta acción no elimina facturas, deudas ni pagos.</span></label></>}
      {!attempt && <div className="flex flex-col gap-2 sm:flex-row"><Button disabled={busy || !!preview.blockedReason || !ack || reason.trim().length < 3} onClick={confirm}>{busy ? "Registrando…" : preview.action === "close" ? "Cerrar todo el saldo" : "Reabrir todo el saldo"}</Button><Button variant="ghost" disabled={busy} onClick={() => setPreview(null)}>Volver sin cambios</Button></div>}
    </div>}
    {canManage && attempt && <div className="space-y-2 rounded border p-3"><p className="text-sm">Hay una operación cuya respuesta falta comprobar. La recuperación usa la misma clave para evitar repetirla.</p><Button disabled={busy} onClick={confirm}>{busy ? "Comprobando…" : "Recuperar resultado"}</Button></div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}{result && <p role="status" className="text-sm">{result}</p>}
    {!!history.length && <details><summary className="cursor-pointer text-sm font-medium">Historial de cierres y reaperturas ({history.length})</summary><ol className="mt-3 space-y-3">{history.map(h => <li key={h.id} className="rounded border p-3 text-sm"><p>Cierre: {new Date(h.closedAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })} · {h.closedByName}</p><p className="whitespace-pre-wrap break-words">{h.reason}</p>{h.reopenedAt && <><p className="mt-2">Reapertura: {new Date(h.reopenedAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })} · {h.reopenedByName}</p><p className="whitespace-pre-wrap break-words">{h.reopenReason}</p></>}</li>)}</ol></details>}
  </section>;
}
