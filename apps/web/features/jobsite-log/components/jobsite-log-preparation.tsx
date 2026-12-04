"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Mic, Square, Paperclip } from "lucide-react";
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
  onApply: (proposal: JobsiteLogProposal, sourcePhoto: File | null) => boolean;
  text: string;
  onTranscript: (text: string) => boolean;
  onSourcePhoto: (photo: File | null) => void;
  onPendingChange?: (pending: boolean) => void;
};

export function JobsiteLogPreparation({ projectId, text, onTranscript, onApply, onSourcePhoto, onPendingChange }: Props) {
  const id = useId();
  const quota = useAiQuotaCooldown();
  const [file, setFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [transcribed, setTranscribed] = useState(false);
  const [overflow, setOverflow] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<{ proposal: JobsiteLogProposal; source: "text" | "photo"; narrative: string; editNotes: boolean } | null>(null);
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
  const currentText = useRef(text);
  currentText.current = text;
  const proposal = prepared?.proposal;
  useEffect(() => {
    setPrepared(previous => previous?.source === "text" && previous.narrative !== text ? null : previous);
  }, [text]);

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
    generation.current += 1; request.current?.abort(); stopRecording(); if (busyRef.current) pendingCallback.current?.(false);
  }, [stopRecording]);
  useEffect(() => {
    if (!file) { setFileUrl(null); return; }
    const url = URL.createObjectURL(file); setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function replaceFile(next: File | null) {
    setFile(next);
    onSourcePhoto(next?.type.startsWith("image/") ? next : null);
    setError(null);
    setTranscribed(false);
    setOverflow(null);
    if (prepared?.source === "photo" || next?.type.startsWith("image/")) {
      setPrepared(null);
      setReviewed(false);
    }
  }

  function chooseFile(next: File) {
    const mime = next.type.split(";")[0]?.trim().toLowerCase() ?? "";
    if (!next.size || next.size > 3 * 1024 * 1024 || !acceptedFileTypes.includes(mime)) {
      setError("Elegí audio WebM/MP4/WAV o foto JPEG/PNG/WebP de hasta 3 MiB."); return;
    }
    cancelRequest(); replaceFile(next);
  }

  function insertTranscript(transcript: string) {
    if (onTranscript(transcript)) {
      setTranscribed(true);
      setOverflow(null);
      setError(null);
    } else {
      setOverflow(transcript);
      setError("El texto supera el espacio disponible en Notas generales. Acortalo para agregarlo.");
    }
  }

  async function run(kind: "text" | "audio" | "photo") {
    if (busyRef.current || quota.isBlocked()) return;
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
        insertTranscript(data.transcript);
      } else if (kind !== "audio" && data?.proposal) {
        if (kind === "text" && currentText.current !== text) return;
        setPrepared({ proposal: data.proposal, source: kind, narrative: text, editNotes: kind === "photo" && !jobsiteLogNotesFit(data.proposal.generalNotes) });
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
    <section className="space-y-3 border-b pb-4" aria-label="Dictado del parte">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant={recording ? "destructive" : "default"} disabled={busy && !recording}
          onClick={() => recording ? stopRecording() : void startRecording()}>
          {recording ? <Square aria-hidden="true" /> : <Mic aria-hidden="true" />}
          {recording ? "Detener grabación" : "Grabar relato"}
        </Button>
        <Button type="button" variant="outline" disabled={!file || busy || quota.blocked || (!isPhoto && (transcribed || overflow !== null))}
          onClick={() => void run(isPhoto ? "photo" : "audio")}>{isPhoto ? "Leer foto" : "Transcribir audio"}</Button>
        <label className="relative inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-within:ring-2 focus-within:ring-ring">
          <Paperclip className="size-4" aria-hidden="true" /> Elegir audio o foto
          <Input className="sr-only" type="file" aria-label="Elegir audio o foto" accept={acceptedFileTypes.join(",")} disabled={busy}
            onChange={(event) => { const next = event.target.files?.[0]; if (next) chooseFile(next); event.target.value = ""; }} />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">Grabá hasta 60 segundos. Al transcribir, el audio se envía a la IA y el texto se agrega a Notas generales.</p>
      {file && <div className="space-y-2">
        {fileUrl && (isPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element -- temporary local preview
          <img src={fileUrl} alt="Foto original para revisar las anotaciones" className="max-h-48 w-full rounded-md object-contain" />
        ) : <audio ref={player} controls={!recording} src={fileUrl} className="w-full" aria-label="Escuchar relato" />)}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="break-all">{file.name}</span>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => replaceFile(null)}>Quitar archivo</Button>
        </div>
      </div>}
      {transcribed && <p role="status" className="text-sm">Transcripción agregada a Notas generales.</p>}
      {busy && <div className="flex flex-wrap items-center gap-3">
        <p role="status" className="text-sm">{recording ? "Grabando relato…" : "Procesando…"}</p>
        <Button type="button" variant="outline" size="sm" onClick={cancelRequest}>Cancelar preparación</Button>
      </div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {overflow !== null && <div className="space-y-2">
        <Label htmlFor={id + "-overflow"}>Transcripción para acortar</Label>
        <AutoGrowTextarea id={id + "-overflow"} value={overflow} onChange={event => setOverflow(event.target.value)} />
        <Button type="button" variant="outline" disabled={busy || !overflow.trim()} onClick={() => insertTranscript(overflow)}>Agregar a Notas generales</Button>
      </div>}
      {text.trim() && <Button type="button" variant="outline" size="sm" disabled={quota.blocked || busy}
        onClick={() => void run("text")}>Preparar propuesta</Button>}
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
        </div> : prepared?.source === "photo" && proposal.generalNotes && <p className="whitespace-pre-wrap break-words text-sm">{proposal.generalNotes}</p>}
        <p className="text-sm text-muted-foreground">Se completan los campos pendientes del encabezado. Conservás los datos que ingresaste a mano.</p>
        {!hasContent && <p className="text-sm">No se identificaron datos explícitos. Podés continuar manualmente.</p>}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={reviewed} disabled={busy || !hasContent || notesTooLong} onChange={(event) => setReviewed(event.target.checked)} />Revisé la propuesta con el relato o la foto original.</label>
        <Button type="button" disabled={busy || !reviewed || !hasContent || notesTooLong} onClick={() => {
          if (onApply(proposal, prepared?.source === "photo" ? sourcePhoto : null)) {
            setPrepared(null);
            setReviewed(false);
            setError(null);
          } else {
            setPrepared(prepared && { ...prepared, editNotes: true });
            setReviewed(false);
            setError("Acortá las notas propuestas para agregarlas a las notas existentes.");
          }
        }}>Usar propuesta</Button>
      </div>}
    </section>
  );
}
