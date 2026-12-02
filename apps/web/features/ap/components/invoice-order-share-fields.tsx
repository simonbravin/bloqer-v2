"use client";

import { suggestPerceptionByNet } from "@bloqer/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoneyAmount } from "@/lib/format-money";
import { reviewOrderShares, type InvoiceOrigin } from "../lib/project-order-invoice";

export function InvoiceOrderShareFields({ origins, header, currency, values, onChange }: {
  origins: InvoiceOrigin[]; header: string; currency: string; values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
}) {
  const shares = reviewOrderShares(origins, values, header);
  const suggestion = suggestPerceptionByNet(header, origins.map(row => ({ orderId: row.purchaseOrderId, subtotal: row.subtotal })));
  return <fieldset className="space-y-3 rounded-md border p-3">
    <legend className="px-1 text-sm font-semibold">Reparto de percepción por OC</legend>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm">Percepción del comprobante <strong>{formatMoneyAmount(header, currency)}</strong></span>
      {suggestion && <Button type="button" size="sm" variant="outline" onClick={() =>
        onChange(Object.fromEntries(suggestion.map(row => [row.orderId, row.perception.replace(".", ",")])))}>Aplicar sugerencia</Button>}
    </div>
    {origins.map(row => <div className="flex flex-wrap items-center justify-between gap-2" key={row.purchaseOrderId}>
      <div><Label htmlFor={`share-${row.purchaseOrderId}`}>Percepción de {row.code}</Label>
        <p className="text-xs text-muted-foreground">Neto {formatMoneyAmount(row.subtotal, currency)}</p></div>
      <Input className="w-32" id={`share-${row.purchaseOrderId}`} inputMode="decimal" maxLength={17}
        placeholder="0,00" value={values[row.purchaseOrderId] ?? ""} onChange={event =>
          onChange({ ...values, [row.purchaseOrderId]: event.target.value })} />
    </div>)}
    {shares && !shares.matches && <p role="status" className="text-sm text-destructive">
      Diferencia con el comprobante: {formatMoneyAmount(shares.difference, currency)}.
    </p>}
  </fieldset>;
}
