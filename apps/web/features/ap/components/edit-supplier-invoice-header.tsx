"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { updateCompanySupplierInvoiceAction } from "@/app/(app)/finanzas/facturas-proveedor/actions";
import { updateSupplierInvoiceAction } from "@/app/(app)/proyectos/[id]/facturas-proveedor/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ExpandableNotesField } from "@/features/finance/components/expandable-notes-field";
import { useOperationalAction } from "@/hooks/use-operational-action";

type Props = { projectId: string | null; invoiceId: string; issueDate: string; dueDate: string; notes: string | null };

export function EditSupplierInvoiceHeader({ projectId, invoiceId, issueDate, dueDate, notes }: Props) {
  const router = useRouter();
  const [error, setError] = useState("");
  const { pending, run, isBusy } = useOperationalAction({ onError: setError });
  const detailHref = projectId === null
    ? `/finanzas/facturas-proveedor/${invoiceId}`
    : `/proyectos/${projectId}/facturas-proveedor/${invoiceId}`;

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy()) return;
    const fields = new FormData(event.currentTarget);
    const nextIssue = String(fields.get("issueDate") ?? "");
    const nextDue = String(fields.get("dueDate") ?? "");
    const nextNotes = String(fields.get("notes") ?? "") || null;
    const changes = {
      ...(nextIssue !== issueDate && { issueDate: nextIssue }),
      ...(nextDue !== dueDate && { dueDate: nextDue }),
      ...(nextNotes !== notes && { notes: nextNotes }),
    };
    setError("");
    void run(async () => {
      if (Object.keys(changes).length > 0) {
        const result = projectId === null
          ? await updateCompanySupplierInvoiceAction(invoiceId, changes)
          : await updateSupplierInvoiceAction(invoiceId, projectId, changes);
        if ("error" in result) { setError(result.error); return; }
      }
      router.push(detailHref);
    });
  }

  return (
    <form className="max-w-2xl space-y-4 rounded-lg border bg-card p-5 sm:p-6" onSubmit={save}>
      <p className="text-sm text-muted-foreground">Con tu acceso actual podés editar las fechas y las notas del borrador.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <fieldset className="space-y-4" disabled={pending} aria-busy={pending}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="issueDate">Fecha de emisión</Label>
            <Input id="issueDate" name="issueDate" type="date" defaultValue={issueDate} required /></div>
          <div className="space-y-1"><Label htmlFor="dueDate">Fecha de vencimiento</Label>
            <Input id="dueDate" name="dueDate" type="date" defaultValue={dueDate} required /></div>
        </div>
        <ExpandableNotesField defaultValue={notes ?? ""} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => router.push(detailHref)}>Cancelar</Button>
          <Button type="submit">{pending ? "Guardando…" : "Guardar cambios"}</Button>
        </div>
      </fieldset>
    </form>
  );
}
