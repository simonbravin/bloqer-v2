import Link from "next/link";
import type { getSupplierAdvanceStatement } from "@bloqer/services";
import { formatGroupedDecimal } from "@bloqer/utils";
import { Pagination } from "@/components/ui/pagination";
import { SupplierAdvanceForm } from "./supplier-advance-form";

type Statement = Awaited<ReturnType<typeof getSupplierAdvanceStatement>>;
const money = (value: string) => formatGroupedDecimal(value, 2);
const date = (value: string) => value.split("-").reverse().join("/");

export function SupplierAdvanceStatement({ statement, canOperate, today }: { statement: Statement; canOperate: boolean; today: string }) {
  return <div className="space-y-5">
    {statement.totals.length > 0 && <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <caption className="mb-2 text-left font-semibold">Saldo por proveedor y moneda</caption>
      <thead><tr>{["Empresa", "Proveedor", "Moneda", "Entregado", "Aplicado", "Devuelto", "Disponible"].map(h => <th className="p-2" key={h}>{h}</th>)}</tr></thead>
      <tbody>{statement.totals.map(t => <tr key={`${t.companyId}/${t.supplierContactId}/${t.currency}`} className="border-t">
        {[t.company, t.supplier, t.currency, money(t.amount), money(t.applied), money(t.refunded), money(t.available)].map((v,i) => <td key={i} className="p-2">{v}</td>)}
      </tr>)}</tbody></table></div>}
    {statement.count === 0 && <p className="text-sm text-muted-foreground">No hay anticipos registrados para esta selección.</p>}
    {statement.rows.map(row => <article key={row.id} id={row.id} className="space-y-3 rounded-lg border p-4">
      <h2 className="font-semibold">{row.order} · {row.supplier}</h2>
      <p className="text-sm">{row.project} · {date(row.date)} · {row.cancelled ? "Anulado" : `Disponible ${row.currency} ${money(row.available)}`}</p>
      <p className="text-sm">Entregado {money(row.amount)} · Aplicado {money(row.applied)} · Devuelto {money(row.refunded)} {row.currency}</p>
      {row.applications.map(a => <p className="text-sm" key={a.id}><Link className="underline" href={`/proyectos/${row.projectId}/facturas-proveedor/${a.invoiceId}`}>{a.invoiceCode}</Link>
        {" · "}{a.reversed ? "Aplicación revertida" : "Anticipo aplicado"} {row.currency} {money(a.amount)}</p>)}
      {canOperate && !row.cancelled && row.available !== "0.00" && <details><summary className="cursor-pointer text-sm font-medium">Devolver saldo</summary>
        <SupplierAdvanceForm projectId={row.projectId} options={{ kind: "refund", advanceId: row.id, currency: row.currency, available: row.available }} today={today}/></details>}
      {row.movements.length > 0 && <details><summary className="cursor-pointer text-sm">Movimientos de tesorería</summary><ul className="space-y-2 py-2 text-sm">
        {row.movements.map(m => <li key={m.id}>{date(m.date)} · {m.description} · {row.currency} {money(m.amount)}
          {m.status === "CANCELLED" ? " · Anulado" : m.status === "RECONCILED" ? " · Conciliado" :
          canOperate && <details><summary className="cursor-pointer underline">Corregir movimiento</summary>
            <SupplierAdvanceForm projectId={row.projectId} today={today} options={{ kind: "reverse", advanceId: row.id, movementId: m.id }}/></details>}</li>)}
      </ul></details>}
    </article>)}
    <Pagination page={statement.page} pageSize={statement.pageSize} total={statement.count} />
  </div>;
}
