import Link from "next/link";
import type { previewDocumentIntakeMatches } from "@bloqer/services";

type Props = {
  result: Awaited<ReturnType<typeof previewDocumentIntakeMatches>>;
  hrefFor: (invoiceId: string, projectId: string | null) => string;
  onNavigate?: () => void;
};

export function DocumentIntakeMatches({ result, hrefFor, onNavigate }: Props) {
  const { matches, scopeNotice, referenceChecked, sameFile, issuerMismatch } = result;
  const attention = sameFile || issuerMismatch || matches.length > 0;
  return <section aria-label="Coincidencias" aria-live="polite"
    className={`space-y-2 rounded-lg border p-3 text-sm${attention ? " border-amber-400" : ""}`}>
    <p className="text-muted-foreground">{scopeNotice}</p>
    {!referenceChecked ? <p>La referencia está incompleta o sin confirmar. No se pudo comprobar la coincidencia fiscal.</p>
      : !matches.length ? <p>No se encontraron coincidencias en las referencias disponibles.</p> : null}
    {sameFile && <p>Ya se cargó este mismo archivo.</p>}
    {issuerMismatch && <p>El CUIT del original difiere del contacto seleccionado. Revisá el proveedor.</p>}
    {matches.map(match => {
      const prefix = match.documentKind === "CREDIT_NOTE" ? "NC" : match.documentKind === "DEBIT_NOTE" ? "ND" : "FP";
      return <p key={match.id}>
        {match.status === "CANCELLED" ? "Antecedente anulado" : "Posible duplicado"} ·{" "}
        <Link className="text-primary underline" href={hrefFor(match.id, match.projectId)} onNavigate={onNavigate}>
          {prefix}-{String(match.number).padStart(5, "0")}
        </Link>
      </p>;
    })}
    <p className="text-xs text-muted-foreground">Estos avisos no bloquean el alta ni fusionan facturas.</p>
  </section>;
}
