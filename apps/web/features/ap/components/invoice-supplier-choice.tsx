import type { InvoiceReadPreview } from "@bloqer/services";
import type { SupplierOption } from "./supplier-invoice-form";
import { invoiceSupplierChoice } from "../lib/supplier-invoice-document-prefill";

const basis = { tax: "CUIT", legal: "razón social", fantasy: "nombre de fantasía", similar: "nombre parecido" } as const;

export function InvoiceSupplierChoice({ preview, suppliers, selected, onSelect }: {
  preview: InvoiceReadPreview;
  suppliers: SupplierOption[];
  selected: string;
  onSelect?: (id: string) => void;
}) {
  if (!preview.canApply || preview.documentKind !== "INVOICE") return null;
  const { automatic, candidates, conflict } = invoiceSupplierChoice(preview, suppliers, selected);
  const chosen = candidates.find(option => option.id === selected);
  const needsChoice = !onSelect || !selected;
  const applied = onSelect && automatic?.id === selected;
  return <div className="min-w-0 space-y-1.5 text-sm [overflow-wrap:anywhere]">
    {onSelect && !applied && <p>Proveedor leído: <strong>{preview.supplierName || "Sin nombre"}</strong>
      {preview.supplierTaxId ? " · CUIT " + preview.supplierTaxId : ""}</p>}
    {conflict && <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
      El CUIT y el nombre no coinciden en el Directorio. Verificá el emisor en el original.
    </p>}
    {automatic && (!onSelect || applied) ? (
      <p role="status" className="text-sm text-emerald-800 dark:text-emerald-300">
        {onSelect ? "Seleccionado" : "Se completará"} por {basis[automatic.basis]} · <strong>{applied ? preview.supplierName || automatic.label : automatic.label}</strong>
        {applied && preview.supplierTaxId ? " · " + preview.supplierTaxId : ""}
      </p>
    ) : needsChoice && candidates.length ? <>
      <p className="text-muted-foreground">{onSelect
        ? "Confirmá el proveedor o buscalo en el Directorio."
        : "Al continuar, confirmá el proveedor sugerido o elegí otro del Directorio."}</p>
      {onSelect && candidates.map(candidate => (
        <button key={candidate.id} type="button" onClick={() => onSelect(candidate.id)}
          className="flex min-h-11 w-full flex-wrap items-center justify-between gap-1 rounded-md border bg-background px-3 py-2 text-left hover:bg-accent">
          <span className="min-w-0 flex-1 basis-40"><span className="block font-medium">{candidate.label}</span>
            <span className="text-xs text-muted-foreground">{basis[candidate.basis]}{candidate.taxEnding ? " · CUIT terminado en " + candidate.taxEnding : ""}</span>
          </span>
          <span className="text-sm font-medium text-primary">Confirmar</span>
        </button>
      ))}
    </> : !onSelect || !selected ? (
      <p className="text-muted-foreground">Elegí el proveedor manualmente. No hay una coincidencia segura.</p>
    ) : !chosen && candidates.length > 0 ? (
      <p role="status" className="text-muted-foreground">Elegiste otro contacto. Verificá que corresponda al emisor.</p>
    ) : null}
  </div>;
}
