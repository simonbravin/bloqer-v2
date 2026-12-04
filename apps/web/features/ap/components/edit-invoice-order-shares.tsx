"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { updateProjectInvoiceOrderSharesAction } from "@/app/(app)/proyectos/[id]/facturas-proveedor/actions";
import { Button } from "@/components/ui/button";
import { useOperationalAction } from "@/hooks/use-operational-action";
import { reviewOrderShares, type InvoiceOrigin } from "../lib/project-order-invoice";
import { InvoiceOrderShareFields } from "./invoice-order-share-fields";

export function EditInvoiceOrderShares({ projectId, invoiceId, version, origins, header, currency }: {
  projectId: string; invoiceId: string; version: string; origins: (InvoiceOrigin & { perceptionAmount: string })[]; header: string; currency: string;
}) {
  const router = useRouter();
  const href = `/proyectos/${projectId}/facturas-proveedor/${invoiceId}`;
  const [values, setValues] = useState(() => Object.fromEntries(origins.map(row => [row.purchaseOrderId, row.perceptionAmount.replace(".", ",")])));
  const [error, setError] = useState("");
  const { pending, run } = useOperationalAction({ onError: setError });
  const shares = reviewOrderShares(origins, values, header);
  return <form className="max-w-2xl space-y-4" onSubmit={event => {
    event.preventDefault();
    if (!shares?.matches) return;
    setError("");
    void run(async () => {
      const result = await updateProjectInvoiceOrderSharesAction(projectId, invoiceId, { allocations: shares.allocations, expectedVersion: version });
      if ("error" in result) { setError(result.error); return; }
      router.push(href);
      router.refresh();
    });
  }}>
    <fieldset disabled={pending}>
      <InvoiceOrderShareFields origins={origins} header={header} currency={currency} values={values}
        onChange={next => { setValues(next); setError(""); }} />
    </fieldset>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={pending || !shares?.matches}>{pending ? "Guardando…" : "Guardar reparto"}</Button>
      <Button variant="outline" asChild><Link href={href}>Volver a la factura</Link></Button>
    </div>
  </form>;
}
