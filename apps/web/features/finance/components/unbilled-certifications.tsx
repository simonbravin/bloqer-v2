import Link from "next/link";
import type { UnbilledCertificationProjection } from "@bloqer/services";
import { formatDbDate } from "@/lib/format";
import { formatMoneyDisplay } from "@/lib/format-money";

type Props = {
  projection: UnbilledCertificationProjection | null;
  showProject?: boolean;
};

/** Amounts are a current billing queue, never a dated cash-flow bucket. */
export function UnbilledCertifications({ projection, showProject = false }: Props) {
  const title = "Certificado por facturar";
  if (!projection || !projection.items.length) {
    return (
      <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{title} · </span>
        {projection
          ? "No hay certificaciones aprobadas pendientes de facturación."
          : "Información no disponible. Revisá los permisos y los datos de las obras."}
      </p>
    );
  }
  return (
    <section aria-label={title} className="min-w-0 rounded-lg border bg-card text-sm">
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3 p-4">
        <div className="min-w-0 flex-1 basis-72 space-y-1">
          <h3 className="text-base font-semibold">{title}</h3>
          <p className="max-w-2xl text-muted-foreground">
            Certificaciones aprobadas sin factura emitida, incluidas las que tienen factura en
            borrador. Se muestran todos los períodos pendientes a hoy, fuera del saldo proyectado y
            de las cuentas por cobrar.
          </p>
        </div>
        <dl className="flex min-w-0 flex-wrap gap-x-6 gap-y-2">
          {projection.currencies.map(({ currency, count, amount }) => (
            <div key={currency} className="min-w-0 sm:text-right">
              <dt className="text-xs text-muted-foreground">
                {currency} · {count} {count === 1 ? "certificación" : "certificaciones"}
              </dt>
              <dd className="break-words text-lg font-semibold tabular-nums">
                {formatMoneyDisplay(amount, currency)}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <details className="border-t">
        <summary className="cursor-pointer px-4 py-3 font-medium text-primary hover:underline">
          Ver pendientes de facturación ({projection.items.length})
        </summary>
        <ul className="max-h-96 divide-y overflow-y-auto border-t">
          {projection.items.map((item) => {
            const project = `/proyectos/${item.projectId}`;
            const certificate = `${project}/certificaciones/${item.certificationId}`;
            return (
              <li
                key={item.certificationId}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3"
              >
                <div className="min-w-0 flex-1 basis-52">
                  <Link
                    href={certificate}
                    className="inline-block break-words py-1 font-medium text-primary hover:underline"
                  >
                    {showProject && <>{item.projectName} · </>}
                    {item.code}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    Cierre {formatDbDate(item.periodEnd)}
                    {item.issueDate && <> · Emisión {formatDbDate(item.issueDate)}</>}
                  </p>
                </div>
                <div className="min-w-0 sm:text-right">
                  <p className="break-words font-semibold tabular-nums">
                    {formatMoneyDisplay(item.amount, item.currency)} {item.currency}
                  </p>
                  {item.draftInvoiceId ? (
                    <Link
                      href={`${project}/facturas/${item.draftInvoiceId}`}
                      aria-label={`Ver factura en borrador de ${item.code} · ${item.projectName}`}
                      className="inline-block py-1 text-xs text-primary underline underline-offset-2"
                    >
                      Ver factura en borrador
                    </Link>
                  ) : (
                    <p className="py-1 text-xs text-muted-foreground">Sin factura</p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </details>
    </section>
  );
}
