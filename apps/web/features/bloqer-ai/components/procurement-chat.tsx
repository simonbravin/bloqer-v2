"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ClipboardList, PackageCheck, Plus, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { ProcurementChatDraft, ProcurementDestination, ProcurementOperation } from "@bloqer/services";
import { productCalendarDateUtc } from "@bloqer/utils";
import { Button } from "@/components/ui/button";
import { formatQtyFromString } from "@/lib/format-money";
import { Input } from "@/components/ui/input";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { singleOrderNumber } from "../lib/procurement-intent";
import { confirmProcurementAction, interpretRequestAction, procurementDestinationsAction, receiptOptionsAction,
  receiptOrdersAction, requestOptionsAction, reviewProcurementAction } from "../procurement-actions";

type Props = {
  identity: string; permissions: Record<ProcurementOperation, boolean>;
  start: { kind: ProcurementOperation; text: string }; currentProjectId: string | null;
  onDirty: (value: boolean) => void; onNavigate: () => void; onDeny: () => void;
};
type Result<T> = { data: T; error?: never } | { data?: never; error: string; denied: boolean; uncertain: boolean };
type Reviewed = NonNullable<Awaited<ReturnType<typeof reviewProcurementAction>>["data"]>;
type Saved = NonNullable<Awaited<ReturnType<typeof confirmProcurementAction>>["data"]>;
type RequestLine = Extract<ProcurementChatDraft, { kind: "request" }>["lines"][number];
const blank = (wbsNodeId = ""): RequestLine => ({ description: "", quantity: "", unit: "", lineType: "MATERIAL", wbsNodeId });
const names = { request: "Solicitud", receipt: "Recepción" };
const field = "min-h-10 w-full rounded-md border bg-background px-3 py-2 text-sm";
const network = "Se cortó la conexión. Volvé a intentar.";

function deny(onDeny: () => void, message: string) {
  // The chat is cleared on loss of access. Keep only the safe server action notice.
  toast.error(message);
  onDeny();
}

function useLoad<T extends object>(load: () => Promise<Result<T>>, onDeny: () => void) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void load().then(result => {
      if (!active) return;
      if (result.error === undefined) setData(result.data);
      else if (result.denied) deny(onDeny, result.error);
      else setError(result.error);
    }).catch(() => { if (active) setError(network); });
    return () => { active = false; };
  }, [attempt, load, onDeny]);
  return { data, state: error ? <div role="alert" className="space-y-2"><p>{error}</p>
    <Button variant="outline" onClick={() => { setError(""); setAttempt(n => n + 1); }}>Reintentar</Button></div> :
    <p role="status" className="text-muted-foreground">Consultando Compras…</p> };
}

export function ProcurementChat(props: Props) {
  const { start, permissions, onDirty } = props;
  const [kind, setKind] = useState(start.kind);
  const [dirty, setDirty] = useState(Boolean(start.text));
  const [locked, setLocked] = useState(false);
  const mark = useCallback((value: boolean) => { onDirty(value); setDirty(value); }, [onDirty]);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function leave() {
    if (locked || (dirty && !window.confirm("Se perderán los cambios sin guardar. ¿Querés continuar?"))) return false;
    mark(false);
    return true;
  }
  return <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm">
    <div className="flex gap-2" aria-label="Operación de Compras">
      {(["request", "receipt"] as const).map(value => permissions[value] && <Button key={value} type="button"
        variant={kind === value ? "secondary" : "outline"} className="min-h-11 flex-1 gap-2"
        aria-pressed={kind === value} disabled={locked} onClick={() => { if (kind !== value && leave()) setKind(value); }}>
        {value === "request" ? <ClipboardList className="size-4" /> : <PackageCheck className="size-4" />}{names[value]}
      </Button>)}
    </div>
    <ChooseSite key={kind} {...props} kind={kind} onDirty={mark} leave={leave} locked={locked} lock={setLocked} />
  </div>;
}

type SiteProps = Props & { kind: ProcurementOperation; leave: () => boolean; locked: boolean; lock: (v: boolean) => void };
function ChooseSite(props: SiteProps) {
  const { currentProjectId, identity, kind, onDeny } = props;
  const [selection, setSelection] = useState(currentProjectId ?? "");
  const load = useCallback(() => procurementDestinationsAction(identity, kind, currentProjectId ?? undefined), [identity, kind, currentProjectId]);
  const { data, state } = useLoad<ProcurementDestination[]>(load, onDeny);
  const destination = data?.find(row => row.projectId === selection);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    let generation = 0;
    function pause() { generation++; setPaused(true); }
    function verify() {
      if (document.hidden || !navigator.onLine) return;
      const attempt = ++generation;
      setPaused(true);
      void load().then(result => {
        if (generation !== attempt) return;
        if (result.denied) deny(onDeny, result.error);
        else if (!result.data || JSON.stringify(result.data) !== JSON.stringify(data)) onDeny();
        else setPaused(false);
      }).catch(() => { if (generation === attempt) setPaused(true); });
    }
    function visibility() { if (document.hidden) pause(); else verify(); }
    if (!data) return;
    window.addEventListener("blur", pause);
    window.addEventListener("offline", pause);
    window.addEventListener("online", verify);
    window.addEventListener("focus", verify);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      generation++;
      window.removeEventListener("blur", pause);
      window.removeEventListener("offline", pause);
      window.removeEventListener("online", verify);
      window.removeEventListener("focus", verify);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [data, load, onDeny]);
  if (!data) return state;
  if (!data.length) return <p role="status">No hay una obra activa con empresa y permisos para esta operación.</p>;
  return <>
    {paused && <p role="status">Verificando el acceso a Compras. Si se cortó la conexión, volvé a conectar para continuar.</p>}
    <div className={paused ? "hidden" : "space-y-4"}>
      {!currentProjectId && <SearchableCombobox aria-label="Empresa y obra" value={selection} placeholder="Elegí empresa y obra"
        disabled={props.locked} options={data.map(d => ({ value: d.projectId, label: d.company + " · " + d.project }))}
        onValueChange={id => { if (id !== selection && props.leave()) setSelection(id); }} />}
      {destination && <div className="space-y-4" key={destination.projectId}>
        <Draft {...props} destination={destination} />
      </div>}
    </div>
  </>;
}

function Draft(props: SiteProps & { destination: ProcurementDestination }) {
  const { identity, start, destination, kind, onDirty, onNavigate, onDeny, lock } = props;
  const { companyId, projectId } = destination;
  const [review, setReview] = useState<Reviewed>();
  const [saved, setSaved] = useState<Saved>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const running = useRef(false);
  const [date, setDate] = useState(kind === "receipt" ? productCalendarDateUtc().toISOString().slice(0, 10) : "");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<RequestLine[]>([blank()]);
  const [text, setText] = useState(kind === start.kind ? start.text : "");
  const [order, setOrder] = useState("");
  const [warehouse, setWarehouse] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [interpreted, setInterpreted] = useState(false);
  const load = useCallback(async () => {
    if (kind === "request") {
      const result = await requestOptionsAction(identity, { companyId, projectId });
      return result.data ? { data: { nodes: result.data.nodes, orders: [] } } : result;
    }
    const result = await receiptOrdersAction(identity, { companyId, projectId });
    return result.data ? { data: { orders: result.data, nodes: [] } } : result;
  }, [identity, kind, projectId, companyId]);
  const { data, state } = useLoad<{ nodes: { id: string; name: string }[]; orders: NonNullable<Awaited<ReturnType<typeof receiptOrdersAction>>["data"]> }>(load, onDeny);
  const suggested = singleOrderNumber(text);
  const selected = data?.orders.find(row => order ? row.id === order : suggested && Number(row.code.slice(3)) === suggested);
  const change = () => { onDirty(true); setError(""); };
  const patch = (i: number, values: Partial<RequestLine>) => {
    change();
    setLines(previous => previous.map((line, index) => i === index ? { ...line, ...values } : line));
  };
  async function run<T extends object>(action: () => Promise<Result<T>>, success: (data: T) => void, writing = false) {
    if (running.current) return;
    running.current = true;
    setBusy(true); lock(true); setError("");
    try {
      const result = await action();
      if (result.error === undefined) success(result.data);
      else if (result.denied) deny(onDeny, result.error);
      else {
        setError(result.error);
        if (result.uncertain) setUncertain(true);
      }
    } catch {
      setError(writing ? "Se cortó la conexión. Reintentá con la misma confirmación para recuperar el resultado." : network);
      if (writing) setUncertain(true);
    } finally { setBusy(false); running.current = false; lock(false); }
  }
  function interpret() {
    if ((interpreted || lines.some(l => l.description || l.quantity || l.unit || l.wbsNodeId) || date || notes) &&
        !window.confirm("La lectura va a reemplazar los renglones, la fecha y las notas. ¿Querés continuar?")) return;
    void run<NonNullable<Awaited<ReturnType<typeof interpretRequestAction>>["data"]>>(() => interpretRequestAction(identity, { companyId, projectId }, text), proposal => {
      change(); setInterpreted(true);
      setDate(proposal.neededByDate ?? ""); setNotes(proposal.observations ?? "");
      setLines(proposal.lines.map(line => ({ ...blank(), description: line.description ?? "", quantity: line.quantity ?? "", unit: line.unit ?? "" })));
    });
  }
  function prepare() {
    const base = { companyId, projectId, date, notes };
    const draft: ProcurementChatDraft = kind === "request" ? { ...base, kind, lines } : {
      ...base, kind, purchaseOrderId: selected?.id ?? "", warehouseId: warehouse || null,
      lines: Object.entries(quantities).filter(([, qty]) => qty.trim()).map(([purchaseOrderLineId, quantity]) => ({ purchaseOrderLineId, quantity })),
    };
    if (!draft.lines.length) { setError("Ingresá al menos una cantidad recibida."); return; }
    if (draft.kind === "request" && draft.lines.some(l => !l.wbsNodeId)) { setError("Elegí la partida de cada renglón."); return; }
    void run<Reviewed>(() => reviewProcurementAction(identity, draft), result => { onDirty(true); setReview(result); });
  }
  if (!data) return state;
  if (saved) return <div className="space-y-3 rounded-lg border p-4">
    <p role="status" className="flex items-center gap-2 font-medium"><CheckCircle2 className="size-5 text-emerald-600" />
      {saved.code} {saved.status === "DRAFT" ? "en borrador" : "ya registrado"}</p>
    <p>{destination.company} · {destination.project}</p>
    <p className="text-muted-foreground">{kind === "request" ? "Podés revisar y enviar la solicitud desde su ficha." :
      "El stock se actualiza al confirmar la recepción desde su ficha."}</p>
    <Button asChild><Link href={saved.href} onClick={onNavigate}>Abrir {saved.code}</Link></Button>
  </div>;
  const alert = error && <p role="alert" className="rounded-lg border border-destructive/40 px-3 py-2 text-destructive">{error}</p>;
  if (review) return <div className="space-y-4">
    <ProcurementReview preview={review.preview} />
    {alert}
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={busy || uncertain} onClick={() => { setReview(undefined); setError(""); }}>Editar</Button>
      <Button className="min-h-11 flex-1" disabled={busy} onClick={() => void run<Saved>(() =>
        confirmProcurementAction(identity, { token: review.token, confirmed: true }),
        result => { setSaved(result); onDirty(false); }, true)}>
        {busy ? "Guardando…" : uncertain ? "Reintentar confirmación" : "Confirmar y guardar borrador"}
      </Button>
    </div>
  </div>;
  if (kind === "request" && !data.nodes.length) return <p role="status">Esta obra no tiene partidas disponibles para una solicitud.</p>;
  if (kind === "receipt" && !data.orders.length) return <p role="status">No hay órdenes pendientes de recibir en esta obra.</p>;
  return <form className="space-y-4" onSubmit={e => { e.preventDefault(); prepare(); }}>
    <div className="rounded-lg border bg-muted/30 px-3 py-2">
      <p className="break-words font-medium">{destination.company}</p>
      <p className="break-words text-muted-foreground">{destination.project}</p>
    </div>
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      {kind === "request" ? <>
        <label className="block space-y-1 font-medium">¿Qué necesitás comprar?
          <textarea value={text} onChange={e => { change(); setText(e.target.value); }} className={field} rows={3} maxLength={8000}
            placeholder="Necesito 20 bolsas de cemento y 3 m³ de arena para el 18/12/2026" />
        </label>
        <Button type="button" variant="outline" disabled={!text.trim() || busy} className="min-h-10 gap-2" onClick={interpret}>
          <Sparkles className="size-4" />Interpretar pedido</Button>
        <p className="text-xs text-muted-foreground">{interpreted ? "Verificá los datos propuestos y elegí la partida de cada renglón." :
          "Podés completar los renglones a mano. Solo se guardan los datos que confirmes."}</p>
      </> : <>
        {text && <p className="break-words text-muted-foreground">{text}</p>}
        <div className="space-y-1"><label htmlFor="purchase-chat-order" className="font-medium">Orden y proveedor</label>
          <SearchableCombobox id="purchase-chat-order" disabled={busy} value={selected?.id ?? ""} placeholder="Elegí una OC"
            options={data.orders.map(row => ({ value: row.id, label: row.code + " · " + row.supplierName + (row.draftId ? " · Con borrador" : "") }))}
            onValueChange={id => {
              if (id === selected?.id || ((warehouse || Object.values(quantities).some(Boolean)) && !window.confirm("Al cambiar de orden se reinician las cantidades y el depósito. ¿Querés continuar?"))) return;
              change(); setOrder(id); setWarehouse(""); setQuantities({});
            }} />
        </div>
      </>}
      {selected?.draftId ? <div className="space-y-2">
        <p>Ya hay una recepción en borrador para esta orden.</p>
        <Button asChild variant="outline"><Link href={"/proyectos/" + projectId + "/recepciones/" + selected.draftId} onClick={onNavigate}>
          Continuar recepción</Link></Button>
      </div> : (kind === "request" || selected) && <>
        <label className="block space-y-1 font-medium">{kind === "request" ? "Necesario para" : "Fecha de recepción"}
          <Input type="date" required value={date} onChange={e => { change(); setDate(e.target.value); }} /></label>
        {kind === "request" ? <>
          {lines.map((line, i) => <div key={i} className="space-y-2 rounded-xl border p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Renglón {i + 1}</span>
              {lines.length > 1 && <Button type="button" size="icon" variant="ghost" aria-label={"Quitar renglón " + (i + 1)}
                onClick={() => { change(); setLines(lines.filter((_, index) => index !== i)); }}><Trash2 className="size-4" /></Button>}
            </div>
            <Input value={line.description} required maxLength={500} placeholder="Descripción" aria-label={"Descripción " + (i + 1)}
              onChange={e => patch(i, { description: e.target.value })} />
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <label>Cantidad<Input inputMode="decimal" required placeholder="0" value={line.quantity} onChange={e => patch(i, { quantity: e.target.value })} /></label>
              <label>Unidad<Input value={line.unit} maxLength={40} placeholder="bolsas, m³…" onChange={e => patch(i, { unit: e.target.value })} /></label>
              <label className="col-span-2 sm:col-span-1">Tipo<select className={field} value={line.lineType}
                onChange={e => patch(i, { lineType: e.target.value as RequestLine["lineType"] })}>
                <option value="MATERIAL">Material</option><option value="SERVICE">Servicio</option><option value="OTHER">Otro</option>
              </select></label>
            </div>
            <SearchableCombobox aria-label={"Partida " + (i + 1)} value={line.wbsNodeId} placeholder="Elegí una partida"
              options={data.nodes.map(node => ({ value: node.id, label: node.name }))} disabled={busy}
              onValueChange={wbsNodeId => patch(i, { wbsNodeId })} />
          </div>)}
          <Button type="button" variant="outline" disabled={lines.length >= 30} onClick={() => {
            change(); setLines([...lines, blank()]);
          }}><Plus className="size-4" />Agregar renglón</Button>
        </> : selected && <ReceiptLines key={selected.id} identity={identity} companyId={companyId} projectId={projectId}
          orderId={selected.id} quantities={quantities} change={v => { change(); setQuantities(v); }}
          warehouse={warehouse} setWarehouse={v => { change(); setWarehouse(v); }} onDeny={onDeny} />}
        <label className="block space-y-1">Notas (opcional)
          <textarea value={notes} maxLength={2000} className={field} rows={2} onChange={e => { change(); setNotes(e.target.value); }} /></label>
        <Button className="min-h-11 w-full" type="submit" disabled={busy || (kind === "receipt" && !Object.values(quantities).some(Boolean))}>
          {busy ? "Preparando…" : "Revisar borrador"}
        </Button>
      </>}
    </fieldset>
    {alert}
  </form>;
}

function ReceiptLines({ identity, orderId, companyId, projectId, quantities, change, warehouse, setWarehouse, onDeny }: {
  identity: string; orderId: string; projectId: string; companyId: string; quantities: Record<string, string>;
  change: (values: Record<string, string>) => void; warehouse: string; setWarehouse: (value: string) => void; onDeny: () => void;
}) {
  const load = useCallback(() => receiptOptionsAction(identity, { companyId, projectId }, orderId), [identity, orderId, companyId, projectId]);
  const { data, state } = useLoad<NonNullable<Awaited<ReturnType<typeof receiptOptionsAction>>["data"]>>(load, onDeny);
  if (!data) return state;
  return <div className="space-y-3">
    {data.warehouses.length > 0 && <SearchableCombobox aria-label="Depósito" placeholder="Depósito (opcional)" value={warehouse}
      allowClear options={data.warehouses.map(w => ({ value: w.id, label: w.name }))} onValueChange={setWarehouse} />}
    {data.lines.some(line => line.product) && !warehouse && <p className="text-xs text-muted-foreground">Revisá el depósito antes de confirmar el ingreso de productos al stock.</p>}
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h3 className="font-semibold">Cantidades recibidas ahora</h3>
      <Button type="button" variant="outline" size="sm" onClick={() => change(Object.fromEntries(data.lines
        .filter(line => /[1-9]/.test(line.available)).map(line => [line.id, line.available.replace(".", ",")])))}>Completar pendientes</Button>
    </div>
    <p className="text-xs text-muted-foreground">Dejá en blanco los materiales que no llegaron.</p>
    <div className="divide-y rounded-lg border px-3">
      {data.lines.map(line => <label key={line.id} className="flex items-center gap-2 py-3">
        <span className="min-w-0 flex-1 break-words">{line.description}
          <span className="block text-xs text-muted-foreground">Pendiente {formatQtyFromString(line.available)} {line.unit} · Recibido {formatQtyFromString(line.received)}</span>
        </span>
        <Input inputMode="decimal" className="w-28" placeholder="Cantidad" value={quantities[line.id] ?? ""}
          onChange={e => change({ ...quantities, [line.id]: e.target.value })} />
      </label>)}
    </div>
  </div>;
}

export function ProcurementReview({ preview }: { preview: Reviewed["preview"] }) {
  return <section aria-label="Revisión del borrador" className="space-y-3">
    <h3 className="text-base font-semibold">Revisá la {names[preview.kind].toLowerCase()}</h3>
    <div className="space-y-1 break-words">
      <p>{preview.destination.company} · {preview.destination.project}</p>
      {preview.order && <p>{preview.order}</p>}
      {preview.warehouse && <p>{preview.warehouse}</p>}
      <p>{preview.kind === "request" ? "Necesario para" : "Fecha de recepción"} {preview.date.split("-").reverse().join("/")}</p>
    </div>
    <ul className="divide-y rounded-xl border px-3">
      {preview.lines.map((line, i) => <li key={i} className="flex flex-wrap items-start justify-between gap-2 py-3">
        <div className="min-w-0 flex-1 break-words"><p className="font-medium">{line.description}</p>
          <p className="text-xs text-muted-foreground">{line.item}</p></div>
        <span className="break-words font-medium tabular-nums">{line.quantity.replace(".", ",")} {line.unit}</span>
      </li>)}
    </ul>
    {preview.notes && <p className="whitespace-pre-wrap break-words">{preview.notes}</p>}
    <p className="text-sm text-muted-foreground">{preview.kind === "request"
      ? "Se guardará un borrador. El envío a Compras queda pendiente."
      : "El borrador reserva estas cantidades. El stock se actualiza al confirmar la recepción desde su ficha."}</p>
  </section>;
}
