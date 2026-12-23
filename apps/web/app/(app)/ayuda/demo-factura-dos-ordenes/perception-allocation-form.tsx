"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import type { MultiOrderInvoiceDemoPreview } from "@bloqer/services/multi-order-invoice-demo";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoneyAmount } from "@/lib/format-money";
import type { MultiOrderPilotCase } from "@bloqer/database/multi-order-pilot-fixture";
import { calculateDemoAllocation, recordPilot, type readPilot } from "./actions";

export function PerceptionAllocationForm({ orders, perception, pilot, pilotCase }: {
  pilot: Awaited<ReturnType<typeof readPilot>>;
  pilotCase: MultiOrderPilotCase;
  orders: MultiOrderInvoiceDemoPreview["orders"];
  perception: string;
}) {
  const saved = pilot?.invoice;
  const [error, setError] = useState("");
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(
    orders.map((order, i) => [order.orderId, saved?.shares[i]?.replace(".", ",") ?? ""]),
  ));
  const submitted = () => ({ allocations: orders.map(({ orderId }) => ({ orderId, perception: (amounts[orderId] ?? "").trim().replace(",", ".") })) });
  const [review, setReview] = useState<MultiOrderInvoiceDemoPreview | null>(null);
  const [pending, startTransition] = useTransition();
  const revision = useRef(0);

  function record(command: Parameters<typeof recordPilot>[1]) {
    setError("");
    startTransition(async () => {
      const result = await recordPilot(pilotCase, command);
      if (!result.ok) setError(result.error);
    });
  }

  function replaceAmounts(next: Record<string, string>) {
    revision.current += 1;
    setError("");
    setReview(null);
    setAmounts(next);
  }

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submittedRevision = revision.current;
    startTransition(async () => {
      const result = await calculateDemoAllocation(submitted());
      if (submittedRevision === revision.current) setReview(result);
    });
  }

  const issued = saved?.status === "ISSUED";
  const changed = !saved || orders.some((order, i) => {
    const amount = review?.valid ? review.orders[i]!.perception : (amounts[order.orderId] ?? "").trim().replace(",", ".");
    return amount !== saved.shares[i];
  });
  return (
    <section aria-labelledby="demo-allocation-heading" className="space-y-3">
      <h2 id="demo-allocation-heading" className="text-lg font-semibold">Reparto de la percepción</h2>
      <Card className="p-4 sm:p-5">
        <form className="space-y-5" onSubmit={confirm}>
          <p className="text-sm">
            Distribuí {formatMoneyAmount(perception, "ARS")} entre las órdenes. Podés usar la sugerencia
            proporcional al neto o ingresar el importe que corresponde a cada una.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {orders.map(({ orderId, code }) => (
              <div key={orderId} className="space-y-2">
                <Label htmlFor={orderId}>Percepción para {code}</Label>
                <Input
                  id={orderId}
                  className="min-h-11 tabular-nums"
                  type="text" inputMode="decimal" autoComplete="off" placeholder="0,00"
                  readOnly={issued || (pilot != null && !pilot.canSave)} disabled={pending} maxLength={18} required value={amounts[orderId] ?? ""}
                  onChange={(event) => replaceAmounts({ ...amounts, [orderId]: event.target.value })}
                />
              </div>
            ))}
          </div>
          {(!pilot || (pilot.canSave && !issued)) && <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => {
              replaceAmounts(Object.fromEntries(orders.map((order) => [
                order.orderId, order.suggestedPerception.replace(".", ","),
              ])));
            }}>
              Aplicar sugerencia
            </Button>
            <Button type="submit" className="min-h-11" disabled={pending || review?.valid}>
              {pending ? "Comprobando…" : "Confirmar reparto"}
            </Button>
            {pilot && <Button type="button" variant="outline" disabled={pending || !review?.valid || !changed}
              onClick={() => record({ action: "save", input: submitted(), version: saved?.version ?? null, afterCancellationId: pilot.cancelled[0]?.id ?? null })}>
              {!saved && pilot.cancelled.length ? "Guardar borrador de reemplazo" : "Guardar borrador"}
            </Button>}
            {saved && <Button type="button" disabled={pending || changed}
              onClick={() => record({ action: "issue", id: saved.id, version: saved.version })}>Emitir factura</Button>}
          </div>}
          {issued && pilot?.canPay && saved.paymentCount === 0 && !saved.hasPilotPayment && <Button type="button" disabled={pending}
            onClick={() => record({ action: "pay", id: saved.id, version: saved.version, reviewedBalance: saved.balance })}>Registrar pago de $150,00</Button>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div role="status" aria-live="polite" aria-atomic="true" className="space-y-2 text-sm">
            {review?.valid ? (
              <div className="rounded-lg border bg-muted/40 p-3">
                <p className="font-semibold">Reparto confirmado en esta simulación.</p>
                <dl className="mt-2 space-y-1">
                  {orders.map((order, i) => (
                    <div key={order.orderId} className="flex flex-wrap justify-between gap-x-3">
                      <dt>Total asignado a {order.code}</dt>
                      <dd className="font-medium tabular-nums">{formatMoneyAmount(review.orders[i]!.allocatedTotal!, "ARS")}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : review ? (
              <div className="space-y-1 rounded-lg border border-destructive/40 p-3 text-destructive">
                {review.errors.map((error) => <p key={error}>{error}</p>)}
                {review.perceptionDifference != null && (
                  <p>Diferencia (percepción menos reparto) {formatMoneyAmount(review.perceptionDifference, "ARS")}</p>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground">{saved && !changed ? "Reparto guardado en la factura." : "Reparto pendiente de confirmación."}</p>
            )}
          </div>
        </form>
      </Card>
    </section>
  );
}
