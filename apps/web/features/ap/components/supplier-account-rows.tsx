import { ArrowUpRight, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { getSupplierAccount } from "@bloqer/services";
import { formatGroupedDecimal } from "@bloqer/utils";
import { Button } from "@/components/ui/button";
import { formatMoneyAmount } from "@/lib/format-money";
import { advanceDetailHref, apBase, supplierAccountHref } from "../lib/supplier-account-links";

type Statement = Awaited<ReturnType<typeof getSupplierAccount>>;
const date = (day: string) => day.split("-").reverse().join("/");
const openLink =
  "inline-flex min-h-11 items-center gap-1 rounded font-medium text-primary hover:underline focus-visible:ring-2 md:min-h-9";
const amountStyle = "tabular-nums [overflow-wrap:anywhere]";
const muted = "text-xs text-muted-foreground [overflow-wrap:anywhere]";
const row = "grid min-w-0 items-center gap-3 px-4 py-3 text-sm sm:px-5";
const header = "hidden items-center gap-3 bg-muted/40 px-5 py-2.5 text-xs font-medium text-muted-foreground lg:grid";
const accountCols = "lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_1rem]";
const openCols = "lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_9.5rem]";
const historyCols = "lg:grid-cols-[6rem_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_8.25rem]";

export function SupplierAccounts({ data, projectId, site }: { data: Statement; projectId?: string; site?: string }) {
  return (
    <div className="divide-y overflow-hidden rounded-xl border bg-card">
      <div aria-hidden className={`${header} ${accountCols}`}>
        <span>Proveedor y empresa</span>
        <span className="text-right">Saldo a pagar</span>
        <span className="text-right">Vencido</span>
        <span className="text-right">Anticipo disponible</span>
        <span />
      </div>
      {data.accounts.map((a) => {
        const href = supplierAccountHref(projectId, a) + (site ? "&obra=" + encodeURIComponent(site) : "");
        return (
          <Link
            key={href}
            href={href}
            prefetch={false}
            className={`${row} ${accountCols} grid-cols-2 hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`}
          >
            <span className="col-span-2 min-w-0 [overflow-wrap:anywhere] lg:col-span-1">
              <span className="flex items-center justify-between gap-2 font-semibold">
                {a.name}
                <ChevronRight className="size-4 shrink-0 lg:hidden" aria-hidden />
              </span>
              <span className={muted}>
                {a.company} · {a.currency}
              </span>
            </span>
            <span className={`${amountStyle} col-span-2 font-semibold lg:col-span-1 lg:text-right`}>
              <span className={`${muted} block font-normal lg:sr-only`}>Saldo a pagar</span>
              {formatMoneyAmount(a.balance, a.currency)}
            </span>
            <span className={`${amountStyle} lg:text-right ${a.overdueCount ? "text-destructive" : ""}`}>
              <span className={`${muted} block lg:sr-only`}>Vencido</span>
              {formatMoneyAmount(a.overdue, a.currency)}
            </span>
            <span className={`${amountStyle} lg:text-right`}>
              <span className={`${muted} block lg:sr-only`}>Anticipo disponible</span>
              {formatMoneyAmount(a.available, a.currency)}
            </span>
            <ChevronRight className="hidden size-4 text-muted-foreground lg:block" aria-hidden />
          </Link>
        );
      })}
    </div>
  );
}

const kinds = {
  INVOICE: "Factura",
  DEBIT_NOTE: "Nota de débito",
  CREDIT_NOTE: "Nota de crédito",
  PAYMENT: "Pago",
  ADVANCE: "Anticipo entregado",
  APPLICATION: "Anticipo aplicado",
  REFUND: "Devolución de anticipo",
};

export function SupplierAccountRows({ data }: { data: Statement }) {
  if (!data.selected) return null;
  const currency = data.selected.currency;
  const money = (amount: string) => formatMoneyAmount(amount, currency);

  if (!data.total)
    return (
      <p role="status" className="px-5 py-8 text-center text-sm text-muted-foreground">
        {data.view === "open"
          ? "No hay comprobantes pendientes de pago."
          : data.view === "advances"
            ? "No hay anticipos para esta cuenta."
            : "No hay movimientos en el período elegido."}
      </p>
    );

  if (data.view === "movements")
    return (
      <>
        <div className={`${header} ${historyCols}`} aria-hidden>
          <span>Fecha</span>
          <span>Movimiento</span>
          <span>Obra</span>
          <span className="text-right">Importe</span>
          <span className="text-right">Origen</span>
        </div>
        {data.history.map((item) => {
          const base = apBase(item.projectId);
          const href = item.paymentId
            ? `${base}/${item.projectId ? "pagos" : "pagos-proveedor"}/${item.paymentId}`
            : item.advanceId && item.projectId
              ? advanceDetailHref(item.projectId, item.advanceId)
              : `${base}/facturas-proveedor/${item.invoiceId}`;
          return (
            <article key={item.kind + item.id} className={`${row} ${historyCols} grid-cols-2`}>
              <span className={muted}>{date(item.date)}</span>
              <div className="col-span-2 row-start-2 lg:col-span-1 lg:row-auto">
                <span className="font-medium">{kinds[item.kind]}</span>
                {item.cancelled && (
                  <span className="ml-2 rounded bg-muted px-2 py-1 text-xs">
                    {item.kind === "APPLICATION" ? "Revertida" : "Anulado"}
                  </span>
                )}
                <div className={muted}>{item.code}</div>
              </div>
              <span className={`${muted} col-start-2 row-start-1 text-right lg:col-auto lg:row-auto lg:text-left`}>
                {item.project ?? "Sin obra"}
              </span>
              <div
                className={`${amountStyle} font-medium lg:text-right ${item.cancelled ? "text-muted-foreground line-through" : ""}`}
              >
                {money(item.amount)}
                {currency !== "ARS" && item.fxRate && (
                  <p className={muted}>TC {formatGroupedDecimal(item.fxRate, 6)}</p>
                )}
              </div>
              <div className="flex flex-wrap justify-end gap-x-2">
                <Link href={href} prefetch={false} className={openLink}>
                  {item.paymentId
                    ? "Ver pago"
                    : item.advanceId
                      ? "Ver anticipo"
                      : item.kind === "INVOICE"
                        ? "Ver factura"
                        : "Ver nota"}
                  <ArrowUpRight aria-hidden className="size-3.5" />
                </Link>
                {item.invoiceId && (item.paymentId || item.advanceId) && (
                  <Link prefetch={false} href={`${base}/facturas-proveedor/${item.invoiceId}`} className={openLink}>
                    Ver comprobante
                  </Link>
                )}
              </div>
            </article>
          );
        })}
      </>
    );

  if (data.view === "advances")
    return (
      <>
        {data.advances.map((a) => (
          <article key={a.id} className={`${row} lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)_auto]`}>
            <div>
              <span className="font-medium">
                {a.orderId ? (
                  <Link className="hover:underline" href={`/proyectos/${a.projectId}/ordenes-compra/${a.orderId}`}>
                    {a.order}
                  </Link>
                ) : (
                  a.order
                )}
              </span>
              <p className={muted}>
                {date(a.date)} · {a.project}
              </p>
            </div>
            <div className={amountStyle}>
              Entregado {money(a.amount)}
              <p className={muted}>
                Aplicado {money(a.applied)} · Devuelto {money(a.refunded)}
              </p>
            </div>
            <div className={`${amountStyle} font-medium lg:text-right`}>
              {a.cancelled ? "Anulado" : <>Disponible {money(a.available)}</>}
            </div>
            <Link href={advanceDetailHref(a.projectId, a.id)} className={openLink}>
              Ver anticipo
              <ArrowUpRight aria-hidden className="size-3.5" />
            </Link>
          </article>
        ))}
      </>
    );

  return (
    <>
      <div aria-hidden className={`${header} ${openCols}`}>
        <span>Comprobante</span>
        <span>Vencimiento</span>
        <span className="text-right">Original</span>
        <span className="text-right">Saldo a pagar</span>
        <span />
      </div>
      {data.open.map((debt) => {
        const base = apBase(debt.projectId);
        const payable = `${base}/cuentas-por-pagar/${debt.id}`;
        return (
          <article key={debt.id} className="px-4 py-3 sm:px-5">
            <div className={`grid grid-cols-2 items-center gap-3 text-sm ${openCols}`}>
              <div className="min-w-0">
                <Link
                  className="font-semibold text-primary hover:underline"
                  href={`${base}/facturas-proveedor/${debt.invoiceId}`}
                  prefetch={false}
                >
                  {debt.code}
                </Link>
                <p className={muted}>{debt.project ?? "Sin obra"}</p>
              </div>
              <div
                className={`text-right lg:text-left ${debt.status === "OVERDUE" ? "font-medium text-destructive" : ""}`}
              >
                <span className="block text-xs">{debt.status === "OVERDUE" ? "Vencida" : "Vence"}</span>
                {date(debt.due)}
              </div>
              <div className={`${amountStyle} text-muted-foreground lg:text-right`}>
                <span className="block text-xs lg:sr-only">Original</span>
                {money(debt.original)}
              </div>
              <div className={`${amountStyle} text-right font-semibold`}>
                <span className="block text-xs font-normal text-muted-foreground lg:sr-only">Saldo a pagar</span>
                {money(debt.balance)}
              </div>
              <div className="col-span-2 flex justify-end gap-3 lg:col-span-1">
                <Link className={openLink} href={payable} prefetch={false}>
                  Ver cuenta
                </Link>
                {debt.canPay && (
                  <Button asChild size="sm" className="min-h-11 md:min-h-9">
                    <Link href={payable + "/pagar"} prefetch={false}>
                      Pagar
                    </Link>
                  </Button>
                )}
              </div>
            </div>
            <details className="mt-1 text-sm">
              <summary className="w-fit cursor-pointer py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
                Cómo se compone el saldo
              </summary>
              <div className="flex flex-wrap gap-x-5 gap-y-2 rounded-lg bg-muted/50 p-3 text-xs tabular-nums">
                <span>Emisión {date(debt.issue)}</span>
                <span>Pagos {money(debt.paid)}</span>
                <span>Notas de crédito {money(debt.credited)}</span>
                <span>Anticipos aplicados {money(debt.applied)}</span>
                {debt.orders.map((oc) =>
                  oc.id ? (
                    <Link key={oc.id} href={`${base}/ordenes-compra/${oc.id}`} className="underline">
                      {oc.code}
                    </Link>
                  ) : (
                    <span key={oc.code}>{oc.code}</span>
                  ),
                )}
              </div>
            </details>
          </article>
        );
      })}
    </>
  );
}
