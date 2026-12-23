"use client";

import { useState } from "react";
import { ChevronRight, FileLock2, Trash2 } from "lucide-react";
import type { InvoiceCopy } from "../lib/invoice-device-vault";

function caption(copy: InvoiceCopy) {
  if (copy.delivery.kind === "attachment") return "Factura creada · Falta verificar el adjunto";
  if (copy.delivery.kind === "uncertain") return copy.delivery.attempt
    ? "Guardado sin confirmar · Comprobá el resultado"
    : "Guardado sin confirmar · Revisá desde el chat";
  return copy.example ? "Ejemplo local" : "Original sin cargar";
}

export function InvoiceDeviceList({ copies, busy, onRestore, onDiscard }: {
  copies: InvoiceCopy[];
  busy: boolean;
  onRestore: (copy: InvoiceCopy) => void;
  onDiscard: (copy: InvoiceCopy) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!copies.length) return null;
  return <section aria-label="Comprobantes en este dispositivo" className="mb-4 overflow-hidden rounded-lg border bg-muted/20">
    <div className="flex items-center gap-2 border-b px-3 py-2 text-sm font-medium">
      <FileLock2 aria-hidden className="size-4 shrink-0 text-sky-700 dark:text-sky-300" />
      En este dispositivo ({copies.length})
    </div>
    <ul className="divide-y">
      {copies.slice(0, expanded ? copies.length : 3).map(copy => <li key={copy.id} className="flex items-center gap-1 px-2">
        <button type="button" disabled={busy} onClick={() => onRestore(copy)}
          className="flex min-h-14 min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-1 py-2 text-left text-sm hover:bg-muted">
          <span className="min-w-0">
            <span className="block truncate font-medium">{copy.name}</span>
            <span className="block text-xs text-muted-foreground">{new Date(copy.captured).toLocaleDateString("es-AR")} · {caption(copy)}</span>
          </span>
          <span className="flex shrink-0 items-center text-sm font-medium text-primary">
            {copy.delivery.kind === "pending" ? "Retomar" : "Revisar"}<ChevronRight aria-hidden className="size-4"/>
          </span>
        </button>
        <button type="button" disabled={busy} className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
          aria-label={"Eliminar copia de " + copy.name} onClick={() => {
            if (window.confirm("¿Eliminar esta copia del dispositivo? Las facturas ya guardadas en Bloqer se conservan.")) onDiscard(copy);
          }}><Trash2 className="size-4" aria-hidden /></button>
      </li>)}
    </ul>
    {copies.length > 3 && <button type="button" className="min-h-11 w-full border-t text-sm font-medium" onClick={() => setExpanded(!expanded)}>
      {expanded ? "Ver menos" : "Ver los " + copies.length + " comprobantes"}</button>}
  </section>;
}
