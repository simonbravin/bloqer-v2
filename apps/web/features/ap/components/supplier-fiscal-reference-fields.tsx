"use client";

import type { IntakeFiscalReference } from "@bloqer/validators";
import { Input } from "@/components/ui/input";

export function SupplierFiscalReferenceFields({ value, onChange }: {
  value: IntakeFiscalReference; onChange: (value: IntakeFiscalReference) => void;
}) {
  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2">{([
      ["text", "Referencia literal", 160], ["issuerCuit", "CUIT del emisor argentino", 32],
      ["pointOfSale", "Punto de venta", 16], ["voucherNumber", "Número del comprobante", 32],
    ] as const).map(([key, label, maxLength]) => <label key={key} className="space-y-2 text-sm">{label}<Input value={value[key]} maxLength={maxLength}
      onChange={e => onChange({ ...value, [key]: e.target.value, confirmed: false })} /></label>)}</div>
    <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={value.confirmed}
      onChange={e => onChange({ ...value, confirmed: e.target.checked })} />Confirmo CUIT, letra, punto de venta y número contra el original</label>
  </div>;
}
