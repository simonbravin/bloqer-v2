import Link from "next/link";
import type { getSupplierAdvanceStatement } from "@bloqer/services";
import { formatGroupedDecimal } from "@bloqer/utils";
import { Pagination } from "@/components/ui/pagination";
import { supplierAccountHref } from "../lib/supplier-account-links";
import type { AdvanceActor } from "../lib/supplier-advance-attempt";
import { SupplierAdvanceForm } from "./supplier-advance-form";

type Statement = Awaited<ReturnType<typeof getSupplierAdvanceStatement>>;
const money = (value: string) => formatGroupedDecimal(value, 2);
const date = (value: string) => value.split("-").reverse().join("/");

export function SupplierAdvanceStatement({
  statement,
  canOperate,
  today,
  actor,
  focused,
}: {
  focused?: boolean;
  actor?: AdvanceActor;
  statement: Statement;
  canOperate: boolean;
  today: string;
}) {
  const projectId = actor?.projectId;
  return (
    <div className="space-y-5">
      {!focused && statement.totals.length > 0 && (
        <>
          <div className="space-y-2 lg:hidden">
            <h2 className="font-semibold">Saldo por proveedor y moneda</h2>
            {statement.totals.map((total) => (
              <Link
                key={supplierAccountHref(projectId, total)}
                href={supplierAccountHref(projectId, total)}
                className="block min-w-0 space-y-1 rounded-lg border bg-card p-4 text-sm [overflow-wrap:anywhere]"
              >
                <p className="font-semibold">{total.supplier}</p>
                <p className="text-xs text-muted-foreground">{total.company}</p>
                <p className="font-semibold tabular-nums">
                  Disponible {total.currency} {money(total.available)}
                </p>
                <p className="text-xs">
                  Entregado {money(total.amount)} · Aplicado {money(total.applied)} · Devuelto {money(total.refunded)}
                </p>
                <span className="inline-block pt-1 underline">Ver cuenta corriente</span>
              </Link>
            ))}
          </div>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full text-left text-sm">
              <caption className="mb-2 text-left font-semibold">Saldo por proveedor y moneda</caption>
              <thead>
                <tr>
                  {["Empresa", "Proveedor", "Moneda", "Entregado", "Aplicado", "Devuelto", "Disponible"].map((h) => (
                    <th className="p-2" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {statement.totals.map((t) => (
                  <tr key={`${t.companyId}/${t.supplierContactId}/${t.currency}`} className="border-t">
                    {[
                      t.company,
                      t.supplier,
                      t.currency,
                      money(t.amount),
                      money(t.applied),
                      money(t.refunded),
                      money(t.available),
                    ].map((v, i) => (
                      <td key={i} className="p-2">
                        {i === 1 ? (
                          <Link className="underline" href={supplierAccountHref(projectId, t)}>
                            {v}
                          </Link>
                        ) : (
                          v
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {statement.count === 0 && (
        <p className="text-sm text-muted-foreground">No hay anticipos registrados para esta selección.</p>
      )}
      {statement.rows.map((row) => (
        <article
          key={row.id}
          id={row.id}
          className="min-w-0 scroll-mt-20 space-y-3 rounded-lg border bg-card p-4 [overflow-wrap:anywhere]"
        >
          <h2 className="font-semibold">
            {row.order} · {row.supplier}
          </h2>
          <p className="text-sm">
            {row.company} · {row.project} · {date(row.date)} ·{" "}
            {row.cancelled ? "Anulado" : `Disponible ${row.currency} ${money(row.available)}`}
          </p>
          <p className="text-sm">
            Entregado {money(row.amount)} · Aplicado {money(row.applied)} · Devuelto {money(row.refunded)}{" "}
            {row.currency}
          </p>
          <Link
            className="inline-flex min-h-10 items-center text-sm underline"
            href={supplierAccountHref(row.projectId, row)}
          >
            Ver cuenta de la obra
          </Link>
          {row.applications.map((a) => (
            <p className="text-sm" key={a.id}>
              <Link className="underline" href={`/proyectos/${row.projectId}/facturas-proveedor/${a.invoiceId}`}>
                {a.invoiceCode}
              </Link>
              {" · "}
              {a.reversed ? "Aplicación revertida" : "Anticipo aplicado"} {row.currency} {money(a.amount)}
            </p>
          ))}
          {canOperate && actor && actor.projectId === row.projectId && !row.cancelled && (
            <SupplierAdvanceForm
              actor={actor}
              options={{ kind: "refund", companyId: row.companyId, advanceId: row.id, currency: row.currency, available: row.available }}
              today={today}
            />
          )}
          {row.movements.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm">Movimientos de tesorería</summary>
              <ul className="space-y-2 py-2 text-sm">
                {row.movements.map((m) => (
                  <li key={m.id}>
                    {date(m.date)} · {m.description} · {row.currency} {money(m.amount)}
                    {m.status === "CANCELLED"
                      ? " · Anulado"
                      : m.status === "RECONCILED"
                        ? " · Conciliado"
                        : canOperate && actor && actor.projectId === row.projectId && (
                            <details>
                              <summary className="cursor-pointer underline">Corregir movimiento</summary>
                              <SupplierAdvanceForm
                                actor={actor}
                                today={today}
                                options={{ kind: "reverse", companyId: row.companyId, advanceId: row.id, movementId: m.id }}
                              />
                            </details>
                          )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </article>
      ))}
      <Pagination page={statement.page} pageSize={statement.pageSize} total={statement.count} />
    </div>
  );
}
