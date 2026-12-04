"use client";

import { useCallback, useEffect, useState, type ComponentProps } from "react";
import { richNoteToPlainText } from "@bloqer/utils";
import { Button } from "@/components/ui/button";
import { AutoGrowTextarea } from "@/components/ui/auto-grow-textarea";
import { jobsiteLogNotesFit } from "../lib/jobsite-log-proposal";
import { activeJobsiteDraft, forgetJobsiteDrafts, isolateJobsiteTab, jobsiteLogoutChannel } from "@/lib/jobsite-draft-session";
import { readJobsiteDraft, writeJobsiteDraft, type JobsiteLogDraftValues, type JobsiteLogFormDraft, type JobsiteLogTabDraft } from "../lib/jobsite-log-tab-draft";
import { JobsiteLogCreateComposer } from "./jobsite-log-create-composer";
import { JobsiteLogForm } from "./jobsite-log-form";
import { describeJobsiteIssue } from "./jobsite-log-issue-badge";

type FormProps = ComponentProps<typeof JobsiteLogForm>;
type Props = { draftScope: string } & (
  | ({ mode: "edit"; defaultValues: JobsiteLogDraftValues } & FormProps)
  | ({ mode?: "create" } & ComponentProps<typeof JobsiteLogCreateComposer>)
);

const labels = {
  logDate: "Fecha", title: "Título", workFront: "Frente", shift: "Turno", weather: "Clima", generalNotes: "Notas generales",
  progress: "Avance de obra", labor: "Mano de obra", materials: "Materiales", issues: "Incidencias",
};
type DraftField = keyof typeof labels;

function fieldText(field: DraftField, values: JobsiteLogDraftValues, props: FormProps) {
  function name(options: { id: string; name: string }[], id: string | undefined) {
    if (!id || id === "__none__") return "";
    return options.find(item => item.id === id)?.name ?? "Referencia sin acceso actual";
  }
  const wbs = [...props.wbsOptions, ...(props.existingWbsOptions ?? [])];
  switch (field) {
    case "generalNotes": return richNoteToPlainText(values.generalNotes);
    case "progress": return values.progress.map(row => [name(wbs, row.wbsNodeId), row.description, row.quantityCompleted, row.physicalPct && row.physicalPct + "%", row.notes].filter(Boolean).join(" · ")).join("\n");
    case "materials": return values.materials.map(row => [name(props.productOptions, row.productId), name(props.warehouseOptions, row.warehouseId), name(wbs, row.wbsNodeId), row.description, row.quantity, row.notes].filter(Boolean).join(" · ")).join("\n");
    case "labor": return values.labor.map(row => [
      name(props.contactOptions.map(item => ({ id: item.id, name: item.fantasyName || item.legalName })), row.contactId),
      name(props.subcontractOptions.map(item => ({ id: item.id, name: item.code })), row.subcontractId),
      row.crewDescription, row.workersCount && row.workersCount + " personas", row.hoursWorked && row.hoursWorked + " h", row.notes,
    ].filter(Boolean).join(" · ")).join("\n");
    case "issues": return values.issues.map(row => [row.description, ...describeJobsiteIssue(row), row.notes].filter(Boolean).join(" · ")).join("\n");
    default: return values[field];
  }
}

function DraftComparison({ draft, current, form, onContinue }: {
  draft: JobsiteLogFormDraft; current: JobsiteLogDraftValues; form: FormProps;
  onContinue: (next: JobsiteLogFormDraft | null) => void;
}) {
  const [selected, setSelected] = useState<DraftField[]>([]);
  const differences = (Object.keys(labels) as DraftField[]).filter(field => JSON.stringify(draft.values[field]) !== JSON.stringify(current[field]));
  return <section className="space-y-4" aria-label="Comparar versiones del parte">
    <h2 className="font-semibold">El parte cambió en la obra</h2>
    <p>Revisá las diferencias. Marcá los campos que querés recuperar de esta pestaña. Los demás conservarán la versión de la obra.</p>
    {differences.map(field => <div key={field} className="space-y-2 rounded-md border p-3">
      <h3 className="font-medium">{labels[field]}</h3>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="font-medium">Guardado en la obra</dt><dd className="whitespace-pre-wrap break-words">{fieldText(field, current, form) || "Sin datos"}</dd></div>
        <div><dt className="font-medium">En esta pestaña</dt><dd className="whitespace-pre-wrap break-words">{fieldText(field, draft.values, form) || "Sin datos"}</dd></div>
      </dl>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selected.includes(field)} onChange={event => {
        const checked = event.currentTarget.checked;
        setSelected(previous => checked ? [...previous, field] : previous.filter(item => item !== field));
      }} />Usar mi copia de {labels[field].toLocaleLowerCase("es-AR")}</label>
    </div>)}
    <Button type="button" onClick={() => {
      if (!selected.length) { onContinue(null); return; }
      const recovered = Object.fromEntries(selected.map(field => [field, draft.values[field]]));
      onContinue({ stage: "form", key: draft.key, values: { ...current, ...recovered } });
    }}>Continuar con los campos elegidos</Button>
  </section>;
}

export function RecoverableJobsiteLog({ draftScope, ...props }: Props) {
  const [session, setSession] = useState<{ restore: boolean; draft: JobsiteLogTabDraft | null } | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const [offline, setOffline] = useState(false);
  const projectId = props.projectId;
  useEffect(() => {
    const updateConnection = () => setOffline(!navigator.onLine);
    updateConnection();
    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/parte-sin-conexion-sw.js", {
        scope: `/proyectos/${encodeURIComponent(projectId)}/libro-obra`,
      }).catch(() => { /* The mounted form can still recover its copy online. */ });
    }
    return () => {
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
    };
  }, [projectId]);
  useEffect(() => {
    let draft: JobsiteLogTabDraft | null = null;
    try {
      isolateJobsiteTab();
      draft = readJobsiteDraft(window.sessionStorage, draftScope);
      window.sessionStorage.setItem(activeJobsiteDraft, draftScope);
      window.history.replaceState({ ...window.history.state, jobsiteDraft: draftScope }, "");
    } catch { setStorageFailed(true); }
    setSession({ restore: Boolean(draft), draft });
    let channel: BroadcastChannel | null = null;
    try { channel = new BroadcastChannel(jobsiteLogoutChannel); } catch { /* Some browsers restrict cross-tab messages. */ }
    if (channel) channel.onmessage = event => {
      if (event.data !== "logout") return;
      forgetJobsiteDrafts();
      window.location.replace("/login");
    };
    return () => {
      channel?.close();
      try {
        if (window.sessionStorage.getItem(activeJobsiteDraft) === draftScope) window.sessionStorage.removeItem(activeJobsiteDraft);
      } catch { /* storage unavailable */ }
    };
  }, [draftScope]);
  const save = useCallback((draft: JobsiteLogTabDraft) => {
    try { writeJobsiteDraft(window.sessionStorage, draftScope, draft); setStorageFailed(false); return true; }
    catch { setStorageFailed(true); return false; }
  }, [draftScope]);
  const clear = useCallback(() => {
    try { window.sessionStorage.removeItem(draftScope); setStorageFailed(false); }
    catch { setStorageFailed(true); }
  }, [draftScope]);
  if (!session) return <p role="status">Cargando parte…</p>;
  const { draft } = session;
  if (session.restore && draft) {
    if (props.mode === "edit" && draft.stage === "form" && draft.values.reviewedVersion !== props.defaultValues.reviewedVersion) {
      return <DraftComparison key={props.defaultValues.reviewedVersion} draft={draft} current={props.defaultValues} form={props} onContinue={next => {
        if (next) save(next); else clear();
        setSession({ restore: false, draft: next });
      }} />;
    }
    const legacyNotesTooLong = draft.stage === "narrative" && !jobsiteLogNotesFit(draft.text);
    const pending = draft.stage === "form" && Boolean(draft.sent);
    return <section className="space-y-3 rounded-md border p-4" aria-label="Recuperar parte">
      <p className="font-medium">{pending ? "Hay un guardado por confirmar" : "Hay una copia del parte en esta pestaña"}</p>
      <p className="text-sm">{pending ? "Recuperá el envío original para saber si ya se guardó en la obra." : "Podés retomar lo que estabas cargando en esta obra."}</p>
      {draft.stage === "narrative" && <label className="block space-y-1 text-sm">
        <span>Relato recuperado para Notas generales</span>
        <AutoGrowTextarea value={draft.text} onChange={event => setSession({
          restore: true, draft: { stage: "narrative", text: event.target.value },
        })} />
        {legacyNotesTooLong && <span role="alert">Acortá el relato para que entre en Notas generales.</span>}
      </label>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={legacyNotesTooLong} onClick={() => setSession({ restore: false, draft })}>Recuperar borrador</Button>
        {!pending && <Button type="button" variant="outline" onClick={() => { clear(); setSession({ restore: false, draft: null }); }}>Descartar copia</Button>}
      </div>
    </section>;
  }
  const recovery = { scope: draftScope, restored: draft, save, clear };
  return <div className="space-y-4">
    {storageFailed && <p role="alert">El navegador no pudo actualizar la copia de esta pestaña. Mantenela abierta hasta guardar el parte en la obra.</p>}
    {offline && <p role="status">Estás sin conexión. Podés seguir editando en esta pestaña y guardar en la obra cuando vuelva la señal.</p>}
    {props.mode === "edit" ? <JobsiteLogForm {...props} recovery={recovery} /> : <JobsiteLogCreateComposer {...props} recovery={recovery} />}
  </div>;
}
