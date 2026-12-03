"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { prepareSupplierInvoiceReplacementAction, previewSupplierInvoiceReplacementDraftAction } from "@/app/(app)/proyectos/[id]/facturas-proveedor/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOperationalAction } from "@/hooks/use-operational-action";
import { formatDate } from "@/lib/format";
import { formatMoneyAmount } from "@/lib/format-money";

type ReviewedDraft = Extract<Awaited<ReturnType<typeof previewSupplierInvoiceReplacementDraftAction>>, { draft: unknown }>["draft"];

export function SupplierInvoiceReplacementForm({ projectId, originalId, expectedVersion, issued }: {
  projectId: string; originalId: string; expectedVersion: string; issued: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [draftNumber, setDraftNumber] = useState("");
  const [reviewedDraft, setReviewedDraft] = useState<ReviewedDraft | null>(null);
  const { pending, run } = useOperationalAction({ onError: setError });
  const draftCode = draftNumber.trim();
  function reviewDraft() {
    const match = /^(?:FP-)?(\d+)$/i.exec(draftCode);
    if (!match) { setError("Ingresá el código FP del borrador de reemplazo."); return; }
    void run(async () => {
      setError(null);
      setReviewedDraft(null);
      const result = await previewSupplierInvoiceReplacementDraftAction(projectId, originalId, Number(match[1]));
      if ("error" in result) setError(result.error);
      else setReviewedDraft(result.draft);
    });
  }
  return (
    <details className="rounded-lg border bg-card p-4">
      <summary className="cursor-pointer font-medium">Regularizar esta compra</summary>
      <form className="mt-4 grid max-w-xl gap-3" onSubmit={event => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        if (draftCode && !reviewedDraft) { setError("Revisá el borrador antes de confirmarlo."); return; }
        void run(async () => {
          setError(null);
          const result = await prepareSupplierInvoiceReplacementAction(projectId, originalId, {
            expectedVersion, reason: String(values.get("reason") ?? ""), evidence: String(values.get("evidence") ?? ""),
            ...(reviewedDraft ? { existingDraftNumber: reviewedDraft.number, expectedDraftVersion: reviewedDraft.version } : {}),
          });
          if ("error" in result) { setError(result.error); return; }
          router.push(`/proyectos/${projectId}/facturas-proveedor/${result.id}`);
          router.refresh();
        });
      }}>
        <p className="text-sm text-muted-foreground">{issued
          ? "Al confirmar, se anulan esta factura y su cuenta por pagar y se prepara un borrador para corregir. Los pagos y las notas vigentes bloquean el cambio."
          : "El reemplazo queda en borrador para corregir sus renglones y fechas antes de emitirlo."}</p>
        <Label htmlFor="replacement-reason">Motivo de la corrección</Label>
        <Input id="replacement-reason" name="reason" maxLength={1000} required />
        <Label htmlFor="replacement-evidence">Documento de respaldo</Label>
        <Input id="replacement-evidence" name="evidence" maxLength={500} placeholder="Factura, remito o constancia identificable" required />
        <Label htmlFor="replacement-draft">Borrador de reemplazo existente (opcional)</Label>
        <div className="flex flex-wrap gap-2">
          <Input id="replacement-draft" name="draft" placeholder="FP-00001" aria-describedby="replacement-draft-hint" maxLength={15}
            className="max-w-xs" disabled={pending} value={draftNumber} onChange={event => {
              setDraftNumber(event.target.value); setReviewedDraft(null); setError(null);
            }} />
          {draftCode && <Button type="button" variant="outline" onClick={reviewDraft} disabled={pending}>Revisar borrador</Button>}
        </div>
        <p id="replacement-draft-hint" className="text-xs text-muted-foreground">Dejalo vacío para preparar un borrador con los renglones de esta factura.</p>
        {reviewedDraft && <p className="text-sm" role="status"><Link className="text-primary underline"
          href={`/proyectos/${projectId}/facturas-proveedor/${reviewedDraft.id}`}>{reviewedDraft.code}</Link>
          {" · "}{formatDate(reviewedDraft.issueDate)}{" · "}{formatMoneyAmount(reviewedDraft.total, reviewedDraft.currency)}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button className="justify-self-start" disabled={pending || Boolean(draftCode && !reviewedDraft)} type="submit">{issued ? "Anular y preparar reemplazo" : "Preparar reemplazo"}</Button>
      </form>
    </details>
  );
}
