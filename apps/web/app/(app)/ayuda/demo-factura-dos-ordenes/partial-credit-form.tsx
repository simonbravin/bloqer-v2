"use client";

import { useState, useTransition } from "react";
import type { MultiOrderPilotCase } from "@bloqer/database/multi-order-pilot-fixture";
import { roundQty } from "@bloqer/utils";
import { consolidatedCreditLineSchema } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoneyAmount, formatQtyDisplay } from "@/lib/format-money";
import { recordPilotCredit, type readPilot } from "./actions";

type Pilot = NonNullable<Awaited<ReturnType<typeof readPilot>>>;
const creditFields = consolidatedCreditLineSchema.pick({ sourceInvoiceLineId: true, quantity: true, perception: true });

export function PartialCreditForm({ invoice, credit, canSave, pilotCase }: {
  invoice: NonNullable<Pilot["invoice"]>; credit: Pilot["credit"]; canSave: boolean; pilotCase: MultiOrderPilotCase;
}) {
  const [sourceId, setSourceId] = useState(credit?.sourceId ?? invoice.sources[0]!.id);
  const [quantity, setQuantity] = useState(credit?.quantity.replace(".", ",") ?? "");
  const [perception, setPerception] = useState(credit?.perception.replace(".", ",") ?? "");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const editable = canSave && (!credit || credit.status === "DRAFT");
  const candidate = creditFields.safeParse({
    sourceInvoiceLineId: sourceId, quantity: quantity.trim().replace(",", "."), perception: perception.trim().replace(",", "."),
  });
  const dirty = !credit || !candidate.success || sourceId !== credit.sourceId ||
    candidate.data.quantity !== roundQty(credit.quantity) || candidate.data.perception !== credit.perception;
  function record(command: Parameters<typeof recordPilotCredit>[2]) {
    setError("");
    start(async () => {
      const result = await recordPilotCredit(pilotCase, invoice.id, command);
      if (!result.ok) setError(result.error);
    });
  }
  return <section aria-labelledby="partial-credit-heading" className="space-y-3">
    <h2 id="partial-credit-heading" className="text-lg font-semibold">Nota de crédito parcial</h2>
    <Card className="space-y-4 p-4 sm:p-5">
      <p className="text-sm">Elegí el renglón de {invoice.code} e ingresá la percepción que acredita el proveedor. Al emitir se descuenta el crédito de la cuenta por pagar.</p>
      <form className="space-y-4" onChange={() => setError("")} onSubmit={event => {
        event.preventDefault();
        if (!editable || pending) return;
        if (!candidate.success) {
          setError(candidate.error.issues[0]!.message);
          return;
        }
        record({ action: "save", input: { ...candidate.data, expectedVersion: credit?.version ?? null } });
      }}>
        <div className="space-y-2"><Label htmlFor="credit-source">Renglón de origen</Label>
          <select id="credit-source" className="min-h-11 w-full rounded-md border bg-background px-3 text-sm"
            value={sourceId} disabled={!editable || pending} onChange={event => setSourceId(event.target.value)}>
            {invoice.sources.map(source => <option key={source.id} value={source.id}>{source.orderCode} · {source.description} · {formatQtyDisplay(source.quantity)} un</option>)}
          </select>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="credit-qty">Cantidad a acreditar</Label>
            <Input id="credit-qty" className="min-h-11" required inputMode="decimal" value={quantity} maxLength={19} readOnly={!editable} disabled={pending} onChange={e => setQuantity(e.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="credit-perception">Percepción a acreditar</Label>
            <Input id="credit-perception" className="min-h-11" required inputMode="decimal" value={perception} maxLength={17} readOnly={!editable} disabled={pending} onChange={e => setPerception(e.target.value)} /></div>
        </div>
        {editable && <div className="flex flex-wrap gap-2">
          <Button className="min-h-11" type="submit" variant="outline" disabled={pending}>Guardar borrador de NC</Button>
          {credit && <Button className="min-h-11" type="button" disabled={pending || dirty}
            onClick={() => record({ action: "issue", noteId: credit.id, version: credit.version })}>Emitir nota de crédito</Button>}
        </div>}
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {credit && <div role="status" className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
        <p className="font-semibold">{credit.code} · {credit.status === "ISSUED" ? "Emitida" : credit.status === "DRAFT" ? "Borrador guardado" : "Anulada"}</p>
        <p>Neto {formatMoneyAmount(credit.subtotal, "ARS")} · IVA {formatMoneyAmount(credit.tax, "ARS")} · Percepción {formatMoneyAmount(credit.perception, "ARS")}</p>
        <p>Total de la nota {formatMoneyAmount(credit.total, "ARS")}</p>
      </div>}
    </Card>
  </section>;
}
