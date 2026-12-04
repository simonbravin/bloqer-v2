"use client";

import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";
import type { MultiOrderPilotCase } from "@bloqer/database/multi-order-pilot-fixture";
import { roundQty } from "@bloqer/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Label } from "@/components/ui/label";
import { formatMoneyAmount, formatQtyDisplay, formatRatePctWithSymbol } from "@/lib/format-money";
import { recordPilotPriceDebit, type readPilot } from "./actions";

type Pilot = NonNullable<Awaited<ReturnType<typeof readPilot>>>;
type Invoice = NonNullable<Pilot["invoice"]>;

export function PriceDebitForm({ invoiceId, projectId, source, debit, canSave, pilotCase }: {
  invoiceId: string; projectId: string; source: Invoice["sources"][number]; debit: Pilot["debit"];
  canSave: boolean; pilotCase: MultiOrderPilotCase;
}) {
  const [difference, setDifference] = useState(debit?.difference ?? "");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const editable = canSave && (!debit || debit.status === "DRAFT");
  const reviewed = debit?.status === "DRAFT" && !!difference && roundQty(difference) === roundQty(debit.difference);
  const payables = `/proyectos/${projectId}/cuentas-por-pagar`;

  function record(command: Parameters<typeof recordPilotPriceDebit>[2]) {
    setError("");
    start(async () => {
      const result = await recordPilotPriceDebit(pilotCase, invoiceId, command);
      if (!result.ok) setError(result.error);
    });
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    record({ action: "save", unitPriceDifference: difference, expectedVersion: debit?.version ?? null });
  }

  return (
    <section aria-labelledby="price-debit-heading" className="space-y-3">
      <h2 id="price-debit-heading" className="text-lg font-semibold">Nota de débito por diferencia de precio</h2>
      <Card className="space-y-4 p-4 sm:p-5">
        <p className="text-sm"><strong>{source.orderCode}</strong> · {source.description} · {formatQtyDisplay(source.quantity)} un facturadas</p>
        <p className="text-sm">Ingresá el aumento neto por unidad. Esta nota de prueba lleva IVA del {formatRatePctWithSymbol(source.taxRate)} y percepción de $0,00.</p>
        <form className="space-y-3" onSubmit={save}>
          <div className="max-w-xs space-y-2">
            <Label htmlFor="debit-unit-difference">Diferencia neta por unidad</Label>
            <DecimalInput id="debit-unit-difference" value={difference} onValueChange={setDifference}
              precision={4} scale={4} required disabled={pending || !editable} />
          </div>
          {editable && <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="outline" disabled={pending || !difference || reviewed}>Guardar borrador de ND</Button>
            {debit && <Button type="button" disabled={pending || !reviewed} onClick={event => {
              if (event.currentTarget.form?.reportValidity()) record({ action: "issue", noteId: debit.id, version: debit.version });
            }}>Emitir nota de débito</Button>}
          </div>}
        </form>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {debit && <div role="status" className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
          <p className="font-semibold">{debit.code} · {debit.status === "ISSUED" ? "Emitida" : debit.status === "DRAFT" ? "Borrador guardado" : "Anulada"}</p>
          <p>Neto {formatMoneyAmount(debit.subtotal, "ARS")} · IVA {formatMoneyAmount(debit.tax, "ARS")}</p>
          <p>Total de la nota {formatMoneyAmount(debit.total, "ARS")}</p>
          {debit.balance !== null && <p>Saldo de la cuenta por pagar propia {formatMoneyAmount(debit.balance, "ARS")}</p>}
        </div>}
        {debit?.payableId && <Link className="text-sm text-primary underline" href={`${payables}/${debit.payableId}`}>Ver cuenta por pagar de la nota</Link>}
      </Card>
    </section>
  );
}
