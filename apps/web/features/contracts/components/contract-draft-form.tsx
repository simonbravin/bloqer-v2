"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useHasMounted } from "@/lib/media-query";

type DraftAction = (data: FormData) => Promise<{ id: string } | { error: string; conflict?: boolean }>;
type Props = { projectId: string; saveAction: DraftAction } & (
  | { kind: "contract"; currencies: string[]; clientName: string }
  | { kind: "addendum"; contractId: string; currency: string; returnPath?: string;
      existing?: { reason: string; amountDelta: string; effectiveDate: string; newEndDate: string | null; version: string } }
);

export function ContractDraftForm(props: Props) {
  const prefix = useId();
  const router = useRouter();
  const mounted = useHasMounted();
  const [pending, startTransition] = useTransition();
  const [id] = useState(() => crypto.randomUUID());
  const existing = props.kind === "addendum" ? props.existing : undefined;
  const [amount, setAmount] = useState(existing?.amountDelta ?? "");
  const [version, setVersion] = useState(existing?.version);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const base = `/proyectos/${props.projectId}/contratos`;
  const back = props.kind === "contract" ? base : `${base}/${props.contractId}`;
  const changed = !!existing && existing.version !== version;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changed) return;
    const data = new FormData(event.currentTarget);
    data.set("id", id);
    if (version) data.set("version", version);
    setError("");
    startTransition(async () => {
      try {
        const result = await props.saveAction(data);
        if ("error" in result) {
          setError(result.error);
          if (result.conflict && existing) router.refresh();
          return;
        }
        if (props.kind === "contract") router.push(`${base}/${result.id}`);
        else if (existing) { setSaved(true); router.refresh(); }
        else router.push(props.returnPath ? `${back}#adenda-${result.id}` : back);
      } catch { setError("La conexión se interrumpió. Los datos siguen en este formulario para reintentar."); }
    });
  }

  if (saved && existing) return <div className="flex flex-wrap items-center gap-3">
    <p role="status">Cambios guardados.</p>
    <Button type="button" className="min-h-11" variant="outline" disabled={pending} onClick={() => {
      setVersion(existing.version); setAmount(existing.amountDelta); setSaved(false);
    }}>Volver a editar</Button>
  </div>;

  return <form onSubmit={submit}><fieldset disabled={!mounted || pending} className="space-y-4">
    <legend className="sr-only">{props.kind === "contract" ? "Datos del contrato original" : "Condiciones de la adenda"}</legend>
    {props.kind === "contract" ? <>
      <p className="text-sm"><span className="text-muted-foreground">Cliente de la obra</span><strong className="block">{props.clientName}</strong></p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor={prefix + "-currency"}>Moneda</Label>
          <select id={prefix + "-currency"} name="currency" required defaultValue={props.currencies.length === 1 ? props.currencies[0] : ""}
            className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:ring-2 focus-visible:ring-ring md:text-sm">
            <option value="" disabled>Elegí la moneda</option>
            {props.currencies.map(currency => <option key={currency}>{currency}</option>)}
          </select>
        </div>
        <div className="space-y-1.5"><Label htmlFor={prefix + "-amount"}>Monto original</Label>
          <DecimalInput id={prefix + "-amount"} name="baseAmount" required value={amount} onValueChange={setAmount} />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor={prefix + "-start"}>Fecha de inicio</Label>
          <Input id={prefix + "-start"} type="date" name="startDate" required /></div>
        <div className="space-y-1.5"><Label htmlFor={prefix + "-end"}>Fecha de fin original</Label>
          <Input id={prefix + "-end"} type="date" name="endDate" required /></div>
      </div>
    </> : <>
      <div className="space-y-1.5"><Label htmlFor={prefix + "-reason"}>Motivo de la adenda</Label>
        <Textarea id={prefix + "-reason"} name="reason" required rows={3} defaultValue={existing?.reason} /></div>
      <div className="space-y-1.5"><Label htmlFor={prefix + "-delta"}>Variación del monto ({props.currency})</Label>
        <DecimalInput id={prefix + "-delta"} name="amountDelta" value={amount} onValueChange={setAmount} required aria-describedby={prefix + "-hint"} />
        <p id={prefix + "-hint"} className="text-sm text-muted-foreground">Usá un importe negativo para una reducción o cero si solo cambia el plazo.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor={prefix + "-effective"}>Vigencia pactada</Label>
          <Input id={prefix + "-effective"} name="effectiveDate" type="date" required defaultValue={existing?.effectiveDate} /></div>
        <div className="space-y-1.5"><Label htmlFor={prefix + "-end"}>Nueva fecha de fin (opcional)</Label>
          <Input id={prefix + "-end"} name="newEndDate" type="date" defaultValue={existing?.newEndDate ?? ""} /></div>
      </div>
    </>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {changed && <div className="space-y-2 rounded-md border p-3 text-sm">
      <p role="alert">Otra persona modificó la propuesta. Compará estos datos con los de la ficha.</p>
      <Button type="button" variant="outline" onClick={() => { setVersion(existing!.version); setError(""); }}>Conservar mis cambios</Button>
    </div>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" className="min-h-11" disabled={changed || pending}>{pending ? "Guardando…" : existing ? "Guardar cambios" : "Guardar borrador"}</Button>
      {!existing && <Button asChild className="min-h-11" variant="outline"><Link href={props.kind === "addendum" && props.returnPath ? props.returnPath : back}>Volver sin guardar</Link></Button>}
    </div>
  </fieldset></form>;
}
