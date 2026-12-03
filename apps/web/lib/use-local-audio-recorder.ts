"use client";

import { useCallback, useRef, useState } from "react";

export const LOCAL_AUDIO_MAX_BYTES = 3 * 1024 * 1024;

type Options = {
  generation: { current: number };
  busyRef: { current: boolean };
  markBusy(value: boolean): void;
  onStart(): void;
  onFile(file: File): void;
  onError(message: string): void;
  subject: "pedido" | "relato";
};

/** Local capture only. The caller shares its cancellation token, stops on unmount,
 * and decides separately when to send the resulting file for transcription. */
export function useLocalAudioRecorder({ generation, busyRef, markBusy, onStart, onFile, onError, subject }: Options) {
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopRecording = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (recorder.current?.state === "recording") recorder.current.stop();
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }, []);

  async function startRecording() {
    if (busyRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      onError(`Este navegador no permite grabar. Elegí un archivo o escribí el ${subject}.`); return;
    }
    const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((mime) => MediaRecorder.isTypeSupported(mime));
    if (!mimeType) { onError(`No hay un formato de grabación compatible. Elegí un archivo o escribí el ${subject}.`); return; }
    onStart();
    const token = ++generation.current;
    markBusy(true);
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (generation.current !== token) { media.getTracks().forEach((track) => track.stop()); return; }
      stream.current = media;
      const current = new MediaRecorder(media, { mimeType });
      recorder.current = current;
      // A late event from a cancelled recorder must never stop a newer stream.
      function stopThisRecording() {
        if (recorder.current === current) stopRecording();
        else {
          if (current.state === "recording") current.stop();
          media.getTracks().forEach((track) => track.stop());
        }
      }
      const chunks: BlobPart[] = [];
      let size = 0;
      current.ondataavailable = (event) => {
        size += event.data.size;
        if (size <= LOCAL_AUDIO_MAX_BYTES) chunks.push(event.data);
        else stopThisRecording();
      };
      current.onstop = () => {
        stopThisRecording();
        if (generation.current !== token) return;
        setRecording(false); markBusy(false);
        if (size > LOCAL_AUDIO_MAX_BYTES || !size) { onError(`La grabación está vacía o supera 3 MiB. Volvé a grabar un ${subject} más corto.`); return; }
        const type = mimeType.split(";")[0]!;
        onFile(new File(chunks, `${subject}.${type === "audio/mp4" ? "mp4" : "webm"}`, { type }));
      };
      current.onerror = () => {
        if (generation.current === token) {
          generation.current += 1;
          setRecording(false); markBusy(false);
          onError(`No se pudo grabar. Podés elegir un archivo o escribir el ${subject}.`);
        }
        stopThisRecording();
      };
      current.start(1000); setRecording(true);
      timer.current = setTimeout(stopRecording, 60_000);
    } catch {
      if (generation.current === token) { stopRecording(); markBusy(false); onError(`No se pudo acceder al micrófono. Podés elegir un archivo o escribir el ${subject}.`); }
    }
  }

  // The caller invalidates generation before cancelling, so onstop cannot keep a discarded file.
  function cancelRecording() { stopRecording(); setRecording(false); }

  return { recording, startRecording, stopRecording, cancelRecording };
}
