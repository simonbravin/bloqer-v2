"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { FileText, MessageCircle, ImageIcon } from "lucide-react";
import type { WhatsAppInvoiceInbox as Inbox } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import { cleanupWhatsAppInvoiceAction, discardWhatsAppInvoiceAction, openWhatsAppInvoiceAction } from "@/app/(app)/ingreso-documental/actions";
import { markStagingCheck, resumeStagingChecks } from "../lib/whatsapp-invoice-cleanup";

type Filter = "pending" | "finalized" | "discarded";
const date = new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit",
  month: "short", hour: "2-digit", minute: "2-digit" });

function Receipt({ receipt, choices, filter, recoveryScope }: {
  recoveryScope: string;
  receipt: Inbox[number]["receipts"][number]; choices: Inbox[number]["choices"]; filter: Filter;
}) {
  const router = useRouter();
  const [destination, setDestination] = useState("");
  const [error, setError] = useState("");
  const [discarding, setDiscarding] = useState(false);
  const [busy, start] = useTransition();
  const selected = choices.find(c => (c.projectId ?? "company") === destination);
  const project = choices.find(c => c.projectId === receipt.projectId);
  const pdf = receipt.mimeType === "application/pdf";
  const Icon = pdf ? FileText : ImageIcon;
  const label = (pdf ? "PDF" : "Imagen") + " · " + date.format(new Date(receipt.receivedAt));
  function run(discard: boolean) {
    if (busy || (!discard && !receipt.intakeId && !selected)) return;
    setError("");
    start(async () => {
      try {
        markStagingCheck(recoveryScope, receipt.id, true);
        if (discard) {
          const result = await discardWhatsAppInvoiceAction(receipt.id);
          if (result.error) setError(result.error);
          else {
            markStagingCheck(recoveryScope, receipt.id, false);
            router.refresh();
          }
        } else {
          const projectId = receipt.intakeId ? receipt.projectId : selected!.projectId;
          const result = await openWhatsAppInvoiceAction({ receiptId: receipt.id, projectId });
          if (result.data) {
            markStagingCheck(recoveryScope, receipt.id, false);
            router.push("/ingreso-documental/" + result.data.intakeId);
          } else setError(result.error ?? "Actualizá la bandeja para retomar el ingreso.");
        }
      } catch {
        setError("Se cortó la conexión. Actualizá la bandeja y retomá este comprobante.");
      }
    });
  }
  return <li className="space-y-2 py-3" aria-busy={busy}>
    <div className="flex flex-col gap-3 md:flex-row md:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0">
          <p className="font-medium">{label}</p>
          {receipt.intakeId ? <p className="break-words text-muted-foreground">{project?.name}</p> :
            <a className="underline underline-offset-4" href={"/api/whatsapp/invoices/" + receipt.id}
              target="_blank" rel="noopener noreferrer">Ver original ({Math.ceil(receipt.sizeBytes / 1024)} KB)</a>}
        </div>
      </div>
      {receipt.ready && receipt.intakeId ?
        <Button asChild variant="outline"><Link href={"/ingreso-documental/" + receipt.intakeId}>
          {filter === "finalized" ? "Ver resultado" : filter === "discarded" ? "Ver descartado" : "Continuar revisión"}
        </Link></Button> :
        discarding ? <div className="flex flex-wrap items-center gap-2">
          <span>Se eliminará el original pendiente.</span>
          <Button variant="outline" disabled={busy} onClick={() => setDiscarding(false)}>Cancelar</Button>
          <Button variant="destructive" disabled={busy} onClick={() => run(true)}>Confirmar descarte</Button>
        </div> : <>
          {!receipt.intakeId && <select className="h-10 min-w-0 rounded-md border bg-background px-3 md:max-w-64"
            aria-label={"Destino de " + label} disabled={busy} value={destination} onChange={event => { setDestination(event.target.value); setError(""); }}>
            <option value="" disabled>Elegí el destino</option>
            {choices.map(c => <option key={c.projectId ?? "company"} value={c.projectId ?? "company"}>{c.name}</option>)}
          </select>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || (!receipt.intakeId && !selected)} onClick={() => run(false)}>
              {busy ? "Abriendo…" : receipt.intakeId ? "Retomar transferencia" : "Revisar"}
            </Button>
            {!receipt.intakeId && <Button variant="ghost" disabled={busy} onClick={() => setDiscarding(true)}>Descartar</Button>}
          </div>
        </>}
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </li>;
}

export function WhatsAppInvoiceInbox({ groups, filter, recoveryScope }: { groups: Inbox; filter: Filter; recoveryScope: string }) {
  useEffect(() => {
    const recover = () => { void resumeStagingChecks(recoveryScope, cleanupWhatsAppInvoiceAction); };
    recover();
    window.addEventListener("online", recover);
    return () => window.removeEventListener("online", recover);
  }, [recoveryScope]);
  if (!groups.length) return null;
  return <section aria-label="Recibidos por WhatsApp" className="space-y-3 rounded-xl border bg-card p-4 text-sm sm:p-5">
    <div className="space-y-1">
      <h2 className="flex items-center gap-2 text-base font-semibold"><MessageCircle aria-hidden className="size-5" />
        Recibidos por WhatsApp ({groups.reduce((n, g) => n + g.receipts.length, 0)})</h2>
      {filter === "pending" && <p className="text-muted-foreground">Solo vos ves estos originales. Al abrir la revisión queda fijado el destino. El borrador se crea cuando confirmás.</p>}
    </div>
    {groups.map(group => <div key={group.receipts[0]!.id}>
      <h3 className="break-words font-semibold">{group.companyName}</h3>
      <ul className="divide-y">{group.receipts.map(receipt =>
        <Receipt key={receipt.id} receipt={receipt} choices={group.choices} filter={filter} recoveryScope={recoveryScope} />)}</ul>
    </div>)}
  </section>;
}
