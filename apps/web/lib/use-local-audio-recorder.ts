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
  keepPreviousOnInterruption: boolean;
  subject: "pedido" | "relato";
};

/** Local capture only. The caller shares its cancellation token, stops on unmount,
 * and decides separately when to send the resulting file for transcription. */
export function useLocalAudioRecorder({ generation, busyRef, markBusy, onStart, onFile, onError, keepPreviousOnInterruption, subject }: Options) {
  const [recording, setRecording] = useState(false);
  const activeStop = useRef<(() => void) | null>(null);
  const stopRecording = useCallback(() => activeStop.current?.(), []);

  async function startRecording() {
    if (busyRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
      onError(`Este navegador no permite grabar. Elegí un archivo o escribí el ${subject}.`); return;
    }
    const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((mime) => MediaRecorder.isTypeSupported(mime));
    if (!mimeType) { onError(`No hay un formato de grabación compatible. Elegí un archivo o escribí el ${subject}.`); return; }
    onStart();
    const token = ++generation.current;
    markBusy(true);
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      if (generation.current === token) {
        markBusy(false);
        onError(`No se pudo acceder al micrófono. Podés elegir un archivo o escribir el ${subject}.`);
      }
      return;
    }
    const releaseTracks = () => media.getTracks().forEach((track) => track.stop());
    if (generation.current !== token) { releaseTracks(); return; }

    try {
      const current = new MediaRecorder(media, { mimeType });
      let timer: ReturnType<typeof setTimeout> | null = null;
      let stopRequested = false;
      function stopThisRecording() {
        if (stopRequested) return;
        stopRequested = true;
        if (timer !== null) clearTimeout(timer);
        if (activeStop.current === stopThisRecording) activeStop.current = null;
        if (current.state !== "inactive") current.stop();
        releaseTracks();
      }
      const chunks: BlobPart[] = [];
      let size = 0;
      current.ondataavailable = (event) => {
        if (generation.current !== token) return;
        size += event.data.size;
        if (size <= LOCAL_AUDIO_MAX_BYTES) chunks.push(event.data);
        else stopThisRecording();
      };
      current.onstop = () => {
        // The browser also fires stop when the microphone track ends on its own.
        const interrupted = !stopRequested;
        stopThisRecording();
        if (generation.current !== token) return;
        setRecording(false); markBusy(false);
        if (interrupted && keepPreviousOnInterruption) {
          onError("Se interrumpió el micrófono. El material anterior sigue disponible. Podés volver a grabar.");
          return;
        }
        if (!size && interrupted) {
          onError(`Se interrumpió el micrófono antes de obtener audio. Volvé a grabar o escribí el ${subject}.`);
          return;
        }
        if (size > LOCAL_AUDIO_MAX_BYTES || !size) { onError(`La grabación está vacía o supera 3 MiB. Volvé a grabar un ${subject} más corto.`); return; }
        const type = mimeType.split(";")[0]!;
        onFile(new File(chunks, `${subject}.${type === "audio/mp4" ? "mp4" : "webm"}`, { type }));
        if (interrupted) onError("Se interrumpió el micrófono. Escuchá el audio parcial antes de transcribir o volvé a grabar.");
      };
      current.onerror = () => {
        if (generation.current === token) {
          generation.current += 1;
          setRecording(false); markBusy(false);
          onError(`No se pudo grabar. Podés elegir un archivo o escribir el ${subject}.`);
        }
        stopThisRecording();
      };
      current.start(1000);
      activeStop.current = stopThisRecording;
      timer = setTimeout(stopThisRecording, 60_000);
      setRecording(true);
    } catch {
      releaseTracks(); markBusy(false);
      onError(`No se pudo iniciar la grabación. Podés elegir un archivo o escribir el ${subject}.`);
    }
  }

  // The caller invalidates generation before cancelling, so onstop cannot keep a discarded file.
  function cancelRecording() { stopRecording(); setRecording(false); }

  return { recording, startRecording, stopRecording, cancelRecording };
}
