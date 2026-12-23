"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Download, WifiOff } from "lucide-react";

type CopyCheck = "idle" | "download" | "checking" | "verified" | "different" | "error";

/** Only a file explicitly reselected from the device can confirm the download.
 * Never treat clicking a link, a matching name or a matching size as a saved copy. */
async function sameContent(source: File, copy: File) {
  if (!source.size || source.size !== copy.size) return false;
  const chunkSize = 256 * 1024;
  for (let offset = 0; offset < source.size; offset += chunkSize) {
    const [a, b] = await Promise.all([source, copy].map(async file =>
      new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer())));
    if (!a || !b || a.length !== b.length || !a.length || a.some((value, i) => value !== b[i])) return false;
  }
  return true;
}

export function InvoiceOfflineCopy({ file, originalUrl, disconnected = true }: {
  file: File | null; originalUrl: string | null; disconnected?: boolean;
}) {
  const [check, setCheck] = useState<{ file: File; status: CopyCheck } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const current = useRef(0);
  const status = check?.file === file ? check?.status ?? "idle" : "idle";
  const verified = status === "verified";

  async function verify(copy: File) {
    if (!file) return;
    const ticket = ++current.current;
    setCheck({ file, status: "checking" });
    try {
      const matches = await sameContent(file, copy);
      if (current.current === ticket) setCheck({ file, status: matches ? "verified" : "different" });
    } catch {
      if (current.current === ticket) setCheck({ file, status: "error" });
    }
  }

  return (
    <div className={verified
      ? "rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-100"
      : "rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"}>
      <div role="status">
        <p className="flex items-center gap-2 font-medium">
          {verified ? <CheckCircle2 className="size-4 shrink-0" aria-hidden /> : <WifiOff className="size-4 shrink-0" aria-hidden />}
          {disconnected ? "Sin conexión" : "Sin copia automática"}{verified ? " · Copia verificada" : file ? " · Guardá el original antes de cerrar" : ""}
        </p>
        <p className="mt-1 text-xs leading-5">{!file
          ? "La carga queda en esta pestaña. Si la cerrás, perdés los datos que escribiste. Guardá una foto del comprobante en la galería del celular."
          : verified
            ? "La copia coincide con el original. Al volver la señal, abrí Nueva factura en la misma empresa y obra y elegí esa copia. Los datos del formulario se pierden al cerrar."
            : status === "download"
              ? "Buscá el archivo en Descargas o Archivos. Para comprobarlo, elegí la copia guardada. El original sigue en esta pestaña."
              : status === "checking" ? "Comparando la copia con el original en este dispositivo…"
              : status === "different" ? "La copia es distinta. Conservamos el original en esta pestaña. Volvé a descargarlo antes de cerrar."
              : status === "error" ? "No pudimos abrir la copia. Mantené la ventana abierta y volvé a intentarlo."
              : "El archivo queda en esta pestaña. Descargalo en tu dispositivo o comprobá que ya esté guardado. Evitá equipos compartidos."}</p>
      </div>
      {file && originalUrl && !verified && <div className="flex flex-wrap items-center gap-x-5">
        <a className="inline-flex min-h-11 items-center gap-2 text-sm font-medium underline underline-offset-4"
          href={originalUrl} download={file.name} onClick={() => { current.current++; setCheck({ file, status: "download" }); }}>
          <Download aria-hidden className="size-4"/>Descargar copia
        </a>
        <button type="button" className="min-h-11 text-sm font-medium underline underline-offset-4"
          disabled={status === "checking"} onClick={() => picker.current?.click()}>Comprobar copia</button>
        <input hidden ref={picker} type="file" aria-label="Elegir copia guardada" onChange={event => {
          const copy = event.target.files?.[0];
          event.target.value = "";
          if (copy) void verify(copy);
        }} />
      </div>}
    </div>
  );
}
