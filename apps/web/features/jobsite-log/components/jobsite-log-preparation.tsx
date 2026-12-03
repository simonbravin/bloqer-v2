"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { JobsiteLogProposal } from "@bloqer/ai";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AutoGrowTextarea } from "@/components/ui/auto-grow-textarea";
import { useAiQuotaCooldown } from "@/lib/use-ai-quota-cooldown";
import { useLocalAudioRecorder } from "@/lib/use-local-audio-recorder";
import { jobsiteLogNotesFit } from "../lib/jobsite-log-proposal";

const acceptedFileTypes = ["audio/webm", "audio/mp4", "audio/x-m4a", "audio/wav", "audio/x-wav", "image/jpeg", "image/png", "image/webp"];
const maxNarrativeLength = 8000;

type Props = {
  projectId: string;
  onApply: (proposal: JobsiteLogProposal, sourcePhoto: File | null) => void;
  onManual: (sourcePhoto: File | null, narrative: string) => void;
  initialNarrative?: string;
  onNarrativeChange?: (text: string) => void;
  assistanceAvailable?: boolean;
  onPendingChange?: (pending: boolean) => void;
};

export function JobsiteLogPreparation({ projectId, onApply, onManual, onPendingChange, initialNarrative = "", onNarrativeChange, assistanceAvailable = true }: Props) {
  const id = useId();
  const quota = useAiQuotaCooldown();
  const [file, setFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [text, setText] = useState(initialNarrative);
  const [audioReview, setAudioReview] = useState<{ transcript?: string } | null>(null);
  const [prepared, setPrepared] = useState<{ proposal: JobsiteLogProposal; source: "text" | "photo"; editNotes: boolean } | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const generation = useRef(0);
  const busyRef = useRef(false);
  const pendingCallback = useRef(onPendingChange);
  pendingCallback.current = onPendingChange;
  const isPhoto = Boolean(file?.type.startsWith("image/"));
  const sourcePhoto = isPhoto ? file : null;
  const newTranscript = audioReview?.transcript;
  const proposal = prepared?.proposal;

  function markBusy(value: boolean) {
    busyRef.current = value; setBusy(value); pendingCallback.current?.(value);
  }
  const { recording, startRecording, stopRecording, cancelRecording } = useLocalAudioRecorder({
    generation, busyRef, markBusy, onStart: () => { player.current?.pause(); setError(null); },
    onFile: replaceFile, onError: setError, subject: "relato",
    keepPreviousOnInterruption: Boolean(file),
  });
  function cancelRequest() {
    generation.current += 1; request.current?.abort(); request.current = null; cancelRecording(); markBusy(false);
  }
  useEffect(() => () => {
    generation.current += 1; request.current?.abort(); stopRecording(); pendingCallback.current?.(false);
  }, [stopRecording]);
  useEffect(() => {
    if (!file) { setFileUrl(null); return; }
    const url = URL.createObjectURL(file); setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function replaceFile(next: File | null) {
    const hasNewAudio = next?.type.startsWith("audio/");
    setFile(next); setError(null);
    if (prepared?.source === "photo" || next?.type.startsWith("image/")) {
      setPrepared(null); setReviewed(false);
    }
    setAudioReview(hasNewAudio && text.trim() ? {} : null);
  }

  function chooseFile(next: File) {
    const mime = next.type.split(";")[0]?.trim().toLowerCase() ?? "";
    if (!next.size || next.size > 3 * 1024 * 1024 || !acceptedFileTypes.includes(mime)) {
      setError("Elegí audio WebM/MP4/WAV o foto JPEG/PNG/WebP de hasta 3 MiB."); return;
    }
    cancelRequest(); replaceFile(next);
  }

  function updateNarrative(value: string) {
    setText(value); setPrepared(null); setReviewed(false); setError(null);
    onNarrativeChange?.(value);
  }

  async function run(kind: "text" | "audio" | "photo") {
    if (!assistanceAvailable || busyRef.current || quota.isBlocked()) return;
    const current = ++generation.current;
    const controller = new AbortController(); request.current = controller;
    markBusy(true); setError(null);
    try {
      let body: BodyInit;
      let headers: HeadersInit | undefined;
      if (kind === "text") {
        body = JSON.stringify({ projectId, text }); headers = { "Content-Type": "application/json" };
      } else {
        if (!file) throw new Error("Elegí un archivo.");
        const form = new FormData(); form.set("file", file); form.set("projectId", projectId); form.set("kind", kind); body = form;
      }
      const response = await fetch("/api/ai/jobsite-log-preview", { method: "POST", credentials: "same-origin", body, headers, signal: controller.signal })
        .catch(() => { throw new Error("No se pudo conectar. Podés reintentar o continuar manualmente con tu relato."); });
      const data = await response.json().catch(() => null) as { error?: string; transcript?: string; proposal?: JobsiteLogProposal } | null;
      if (current !== generation.current || controller.signal.aborted) return;
      if (!response.ok) throw new Error(quota.onResponse(response, data?.error ?? "No se pudo preparar el parte. Podés reintentar o continuar manualmente."));
      if (kind === "audio" && typeof data?.transcript === "string" && data.transcript.trim()) {
        if (text.trim() && text !== data.transcript) {
          setAudioReview({ transcript: data.transcript });
        } else {
          if (!text.trim()) updateNarrative(data.transcript);
          setAudioReview(null);
        }
      } else if (kind !== "audio" && data?.proposal) {
        setPrepared({ proposal: data.proposal, source: kind, editNotes: !jobsiteLogNotesFit(data.proposal.generalNotes) });
        setReviewed(false);
      } else {
        throw new Error("La respuesta quedó incompleta. Podés reintentar o continuar manualmente.");
      }
    } catch (caught) {
      if (current === generation.current && !controller.signal.aborted) {
        setError(caught instanceof Error ? caught.message : "No se pudo preparar el parte.");
      }
    } finally {
      if (current === generation.current) { request.current = null; markBusy(false); }
    }
  }

  const hasContent = proposal && Object.values(proposal).some((value) => Boolean(value));
  const notesTooLong = prepared?.editNotes && !jobsiteLogNotesFit(prepared.proposal.generalNotes);
  return (
    <section className="space-y-4 rounded-lg border p-4" aria-label="Preparar parte">
      <div className="space-y-1">
        <h2 className="font-semibold">Preparar parte</h2>
        <p className="text-sm text-muted-foreground">Escribí el relato, grabá o elegí un audio, o leé una foto de anotaciones. Revisá la propuesta antes de completar el formulario.</p>
      </div>
      <div className="space-y-2">
        <Button type="button" variant="outline" disabled={busy && !recording} onClick={() => recording ? stopRecording() : void startRecording()}>{recording ? "Detener grabación" : "Grabar relato"}</Button>
        <p className="text-sm text-muted-foreground">Hasta 60 segundos y 3 MiB. Podés escuchar la grabación antes de elegir Transcribir audio. Sólo al transcribir se envía al proveedor de IA configurado.</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-file`}>Audio o foto de anotaciones (hasta 3 MiB)</Label>
        <Input id={`${id}-file`} type="file" accept={acceptedFileTypes.join(",")} disabled={busy}
          onChange={(event) => { const next = event.target.files?.[0]; if (next) chooseFile(next); event.target.value = ""; }} />
        {file && <p className="break-words text-sm">{file.name}</p>}
        {fileUrl && (isPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element -- temporary local evidence, never a remote URL
          <img src={fileUrl} alt="Foto original para revisar las anotaciones" className="max-h-80 w-full rounded-md object-contain" />
        ) : <audio ref={player} controls={!recording} src={fileUrl} className="w-full" aria-label="Escuchar relato" />)}
        {file && <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={!assistanceAvailable || quota.blocked || busy} onClick={() => void run(isPhoto ? "photo" : "audio")}>{isPhoto ? "Leer foto" : "Transcribir audio"}</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => { cancelRequest(); replaceFile(null); }}>Quitar archivo</Button>
        </div>}
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-text`}>Relato del día (revisá la transcripción si usaste audio)</Label>
        <AutoGrowTextarea id={`${id}-text`} maxLength={maxNarrativeLength} value={text} disabled={busy} onChange={(event) => {
          cancelRequest(); updateNarrative(event.target.value);
        }} />
        {audioReview && <section aria-labelledby={`${id}-transcript`} className="space-y-2 rounded-md border p-3">
          <h3 id={`${id}-transcript`} className="text-sm font-medium" aria-live="polite">{newTranscript ? "Nueva transcripción" : "Elegí qué relato usar"}</h3>
          {newTranscript ? <p className="whitespace-pre-wrap break-words text-sm">{newTranscript}</p> :
            <p className="text-sm">El texto escrito se conserva. Podés mantenerlo o transcribir el audio seleccionado para compararlos.</p>}
          <div className="flex flex-wrap gap-2">
            {newTranscript && <Button type="button" variant="outline" disabled={busy} onClick={() => {
              updateNarrative(newTranscript); setAudioReview(null);
            }}>Reemplazar mi relato</Button>}
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setAudioReview(null)}>Conservar mi relato</Button>
          </div>
        </section>}
        <Button type="button" disabled={!assistanceAvailable || quota.blocked || busy || !text.trim() || audioReview !== null} onClick={() => void run("text")}>Preparar propuesta</Button>
        {!assistanceAvailable && <p className="text-sm text-muted-foreground">Podés revisar el relato recuperado y continuar manualmente.</p>}
      </div>
      {busy && <div className="flex flex-wrap items-center gap-3"><p role="status" className="text-sm">{recording ? "Grabando relato…" : "Preparando…"}</p><Button type="button" variant="outline" onClick={cancelRequest}>Cancelar preparación</Button></div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {proposal && <div className="space-y-3 rounded-md bg-muted/40 p-3">
        <h3 className="font-medium">Propuesta para revisar</h3>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          {([["Fecha", proposal.logDate], ["Título", proposal.title], ["Frente", proposal.workFront], ["Turno", proposal.shift], ["Clima", proposal.weather]] as const).map(([label, value]) => (
            <div key={label}><dt className="font-medium">{label}</dt><dd className="whitespace-pre-wrap break-words">{value ?? "Completar en el formulario"}</dd></div>
          ))}
        </dl>
        {prepared?.editNotes ? <div className="space-y-2">
          <Label htmlFor={`${id}-notes`}>Notas generales propuestas</Label>
          <AutoGrowTextarea id={`${id}-notes`} maxLength={maxNarrativeLength} value={proposal.generalNotes ?? ""} disabled={busy}
            aria-describedby={notesTooLong ? `${id}-notes-limit` : undefined}
            onChange={(event) => {
              const notes = event.target.value;
              setPrepared({ ...prepared, proposal: { ...proposal, generalNotes: notes.trim() ? notes : null } });
              setReviewed(false);
            }} />
          {notesTooLong && <p id={`${id}-notes-limit`} className="text-sm text-destructive">Acortá las notas propuestas para que entren en el parte.</p>}
        </div> : <p className="whitespace-pre-wrap break-words text-sm">{proposal.generalNotes ?? "Sin notas identificadas. Completalas en el formulario."}</p>}
        <p className="text-sm text-muted-foreground">La foto sólo aporta texto legible. Completá manualmente avances, cuadrillas, materiales e incidencias; no se crean movimientos ni se aprueba el parte.</p>
        {!hasContent && <p className="text-sm">No se identificaron datos explícitos. Podés continuar manualmente.</p>}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={reviewed} disabled={busy || !hasContent || notesTooLong} onChange={(event) => setReviewed(event.target.checked)} />Revisé la propuesta con el relato o la foto original.</label>
        <Button type="button" disabled={busy || audioReview !== null || !reviewed || !hasContent || notesTooLong} onClick={() => { cancelRequest(); onApply(proposal, sourcePhoto); }}>Usar propuesta</Button>
      </div>}
      <p className="text-sm text-muted-foreground">La propuesta y el audio son temporales. La foto original quedará disponible para adjuntarla por separado. El parte se guarda sólo al elegir Crear parte en el formulario.</p>
      <Button type="button" variant="outline" onClick={() => {
        if (!jobsiteLogNotesFit(text)) {
          setError("Acortá el relato para que entre en las notas generales. Tu texto se conserva acá.");
          return;
        }
        cancelRequest(); onManual(sourcePhoto, text);
      }}>Continuar manualmente</Button>
    </section>
  );
}
