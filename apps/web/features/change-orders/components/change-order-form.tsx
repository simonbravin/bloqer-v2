"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import type { getChangeOrderOptions, getProjectChangeOrder } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatQtyWithUnit } from "@/lib/format-money";
import { useHasMounted } from "@/lib/media-query";

type Options = Awaited<ReturnType<typeof getChangeOrderOptions>>;
type Detail = Awaited<ReturnType<typeof getProjectChangeOrder>>;
type Draft = Pick<Detail, "id" | "description" | "currency" | "requiresAddendum" | "sourceRfi" | "contract" | "lines" | "version">;
type Line = { key: string; costItemId: string; quantityDelta: string; estimatedUnitCost: string };
type Props = {
  projectId: string; options: Options; initialSource?: string; existing?: Draft;
  saveAction: (data: FormData) => Promise<{ id: string } | { error: string; conflict?: boolean }>;
};
const selectClass = "block min-h-11 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base text-foreground focus-visible:ring-2 focus-visible:ring-ring md:text-sm";
function emptyLine(): Line { return { key: crypto.randomUUID(), costItemId: "", quantityDelta: "", estimatedUnitCost: "" }; }

export function ChangeOrderForm({ projectId, options, initialSource, existing, saveAction }: Props) {
  const router = useRouter();
  const prefix = useId();
  const mounted = useHasMounted();
  const [requestId] = useState(() => crypto.randomUUID());
  const [version] = useState(existing?.version);
  const [currency, setCurrency] = useState(existing?.currency ?? (options.currencies.length === 1 ? options.currencies[0]! : ""));
  const [contractual, setContractual] = useState(existing?.requiresAddendum ?? false);
  const [contractId, setContractId] = useState(existing?.contract?.id ?? "");
  const [selectedSource, setSelectedSource] = useState("");
  const [lines, setLines] = useState<Line[]>(() => existing?.lines.map(line => ({
    key: line.costItemId, costItemId: line.costItemId, quantityDelta: line.quantityDelta, estimatedUnitCost: line.estimatedUnitCost,
  })) ?? [emptyLine()]);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const list = `/proyectos/${projectId}/ordenes-cambio`;
  const back = existing ? `${list}/${existing.id}` : initialSource ? `/proyectos/${projectId}/consultas-tecnicas/${initialSource}` : list;
  const fixedSource = existing?.sourceRfi ?? options.rfis.find(source => source.id === initialSource);
  const sourceId = fixedSource?.id ?? options.rfis.find(source => source.id === selectedSource)?.id;
  const stale = Boolean(existing && existing.version !== version);
  const available = options.items.filter(item => item.currency === currency);
  const unavailableContract = Boolean(contractId && !options.contracts.some(contract => contract.id === contractId));

  function updateLine(key: string, update: Partial<Omit<Line, "key">>) {
    setLines(current => current.map(line => line.key === key ? { ...line, ...update } : line));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stale || unavailableContract) return;
    const data = new FormData(event.currentTarget);
    data.set("id", requestId);
    if (version) data.set("version", version);
    if (existing?.sourceRfi) data.set("previousRfiId", existing.sourceRfi.id);
    setError("");
    startTransition(async () => {
      try {
        const result = await saveAction(data);
        if ("error" in result) {
          setError(result.error);
          if (result.conflict) router.refresh();
        } else {
          router.push(`${list}/${result.id}`);
          router.refresh();
        }
      } catch { setError("La conexión se interrumpió. Los datos siguen en el formulario para reintentar."); }
    });
  }

  return <form onSubmit={submit}><fieldset className="min-w-0 space-y-6" disabled={pending || !mounted}>
    <legend className="sr-only">Datos de la orden de cambio</legend>
    {fixedSource ? <div className="space-y-1"><p className="text-sm text-muted-foreground">Consulta técnica de origen</p>
      <strong className="block break-words font-medium">{fixedSource.subject}</strong><input type="hidden" name="sourceRfiId" value={fixedSource.id} /></div> :
      <div className="space-y-1.5">
        <Label htmlFor={prefix + "-source"}>Consulta técnica de origen</Label>
        <select id={prefix + "-source"} name="sourceRfiId" required={!existing} value={sourceId ?? ""}
          onChange={event => setSelectedSource(event.target.value)} className={selectClass} aria-describedby={prefix + "-source-help"}>
          <option value="">Elegí una consulta técnica</option>
          {options.rfis.map(rfi => <option key={rfi.id} value={rfi.id}>{rfi.subject} · {rfi.id.slice(-8).toUpperCase()}</option>)}
        </select>
        <p id={prefix + "-source-help"} className="text-sm text-muted-foreground">{options.rfis.length
          ? "La consulta debe estar enviada, respondida o cerrada para respaldar el envío a aprobación."
          : "Esta obra todavía no tiene consultas técnicas disponibles para respaldar el envío a aprobación."}</p>
        {!options.rfis.length && options.canViewRfis && <Link href={`/proyectos/${projectId}/consultas-tecnicas`}
          className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4">Ir a consultas técnicas</Link>}
      </div>}
    {sourceId && <Link href={`/proyectos/${projectId}/consultas-tecnicas/${sourceId}`} target="_blank" rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4">
      Revisar consulta {sourceId.slice(-8).toUpperCase()} (abre otra pestaña)
    </Link>}
    <div className="space-y-1.5"><Label htmlFor={prefix + "-description"}>Descripción del cambio</Label>
      <Textarea name="description" id={prefix + "-description"} required defaultValue={existing?.description} rows={3} /></div>
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5"><Label htmlFor={prefix + "-impact"}>Impacto del cambio</Label>
        <select id={prefix + "-impact"} name="impact" className={selectClass} value={contractual ? "contractual" : "internal"}
          onChange={event => setContractual(event.target.value === "contractual")}>
          <option value="internal">Interno de obra</option>
          <option value="contractual" disabled={!options.canViewContracts}>Contractual · requiere adenda</option>
        </select>
        {!options.canViewContracts && <p className="text-sm text-muted-foreground">Para un cambio contractual necesitás acceso a Contratos de la obra.</p>}
      </div>
      {(contractual || options.contracts.length > 0 || unavailableContract) && <div className="space-y-1.5">
        <Label htmlFor={prefix + "-contract"}>{contractual ? "Contrato de la obra" : "Contrato de la obra (opcional)"}</Label>
        <select id={prefix + "-contract"} name="contractId" className={selectClass} required={contractual} value={contractId}
          onChange={event => setContractId(event.target.value)} aria-invalid={unavailableContract}
          aria-describedby={unavailableContract ? prefix + "-contract-error" : undefined}>
          <option value="">{contractual ? "Elegí el contrato" : "Sin contrato vinculado"}</option>
          {unavailableContract && <option value={contractId} disabled>
            Contrato {contractId.slice(-8).toUpperCase()} (no disponible)
          </option>}
          {options.contracts.map(contract =>
            <option key={contract.id} value={contract.id}>{contract.clientName} · {contract.currency} · {contract.id.slice(-8).toUpperCase()}</option>)}
        </select>
        {unavailableContract ? <p id={prefix + "-contract-error"} role="alert" className="text-sm text-destructive">
          El contrato elegido ya no está disponible. {contractual ? "Elegí un contrato activo." : "Elegí otro contrato o seleccioná Sin contrato vinculado."}
        </p> : contractual && !options.contracts.length && <p role="status" className="text-sm text-muted-foreground">Para un cambio contractual hace falta un contrato activo en la obra.</p>}
      </div>}
    </div>
    <fieldset className="min-w-0 space-y-4 border-t pt-3">
      <legend className="px-1 text-lg font-semibold">Partidas y estimación</legend>
      <div className="max-w-xs space-y-1.5"><Label htmlFor={prefix + "-currency"}>Moneda de la estimación</Label>
        <select name="currency" id={prefix + "-currency"} className={selectClass} value={currency} required onChange={event => setCurrency(event.target.value)}>
          <option value="" disabled>Elegí la moneda</option>{options.currencies.map(code => <option key={code}>{code}</option>)}
        </select></div>
      {!currency ? <p className="text-sm text-muted-foreground">Elegí la moneda para ver las partidas del presupuesto.</p> :
        !available.length && <p role="status" className="text-sm text-muted-foreground">No hay partidas disponibles en esta moneda.</p>}
      {lines.map((line, index) => {
        const item = available.find(candidate => candidate.id === line.costItemId);
        return <fieldset key={line.key} className="min-w-0 space-y-3 rounded-lg border p-3 sm:p-4">
          <legend className="px-1 text-sm font-semibold">Partida {index + 1}</legend>
          <div className="space-y-1.5"><Label htmlFor={`${prefix}-item-${index}`}>Partida del presupuesto</Label>
            <select id={`${prefix}-item-${index}`} name="costItemId" className={selectClass} required value={item?.id ?? ""}
              onChange={event => {
                const selected = available.find(candidate => candidate.id === event.target.value);
                updateLine(line.key, { costItemId: event.target.value, estimatedUnitCost: selected?.unitCost ?? "" });
              }}>
              <option value="" disabled>Elegí una partida</option>
              {available.map(candidate => <option key={candidate.id} value={candidate.id}
                disabled={lines.some(other => other.key !== line.key && other.costItemId === candidate.id)}>
                {candidate.wbsCode} · {candidate.wbsName} · {candidate.budgetName}
              </option>)}
            </select>
            {item && <p className="text-sm text-muted-foreground">Cantidad base · {formatQtyWithUnit(item.baseQuantity, item.unit)}</p>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor={`${prefix}-qty-${index}`}>Variación de cantidad</Label>
              <DecimalInput id={`${prefix}-qty-${index}`} name="quantityDelta" precision={4} required value={line.quantityDelta}
                onValueChange={value => updateLine(line.key, { quantityDelta: value })} /></div>
            <div className="space-y-1.5"><Label htmlFor={`${prefix}-cost-${index}`}>Costo unitario estimado</Label>
              <DecimalInput id={`${prefix}-cost-${index}`} name="estimatedUnitCost" precision={4} required value={line.estimatedUnitCost}
                onValueChange={value => updateLine(line.key, { estimatedUnitCost: value })} /></div>
          </div>
          {lines.length > 1 && <Button type="button" className="min-h-11" variant="ghost"
            aria-label={`Quitar partida ${index + 1}`} onClick={() => setLines(current => current.filter(other => other.key !== line.key))}>Quitar partida</Button>}
        </fieldset>;
      })}
      <Button type="button" className="min-h-11" variant="outline" disabled={lines.length >= available.length}
        onClick={() => setLines(current => [...current, emptyLine()])}>Agregar partida</Button>
    </fieldset>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {stale && <div role="alert" className="space-y-1 text-sm">
      <p>La orden cambió desde que abriste el formulario. Volvé a la ficha para revisar la versión vigente.</p>
      <Link href={back} className="inline-flex min-h-11 items-center font-medium text-primary underline">Revisar la orden</Link>
    </div>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" className="min-h-11" disabled={stale || unavailableContract || pending}>{pending ? "Guardando…" : existing ? "Guardar cambios" : "Guardar borrador"}</Button>
      <Button variant="outline" asChild className="min-h-11"><Link href={back}>Volver sin guardar</Link></Button>
    </div>
  </fieldset></form>;
}
