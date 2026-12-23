import { ArrowUpRight, ChevronDown, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { getProjectProcurementFollowUp, ProcurementFollowUpRow } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatMoneyAmount, formatQtyFromString, isPositiveMoneyAmount } from "@/lib/format-money";
import { procurementActionBtnClass } from "../lib/procurement-ui";
import { ProcurementAmberCallout } from "./procurement-amber-callout";
import { ProcurementDashboardPanel } from "./procurement-dashboard-panel";
import { PurchaseOrderStatusBadge } from "./purchase-order-status-badge";

const columns = "lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.2fr)] lg:items-center lg:gap-3 lg:pr-32";
const linkStyle = "inline-flex min-h-11 max-w-full items-center gap-1 rounded hover:underline focus-visible:ring-2 focus-visible:ring-ring lg:min-h-9 [@media(pointer:coarse)]:min-h-11";
const warning = "text-amber-800 dark:text-amber-300";
const complete = "text-emerald-700 dark:text-emerald-300";

function OrderRow({ base, row, canReceive }: { base: string; row: ProcurementFollowUpRow; canReceive: boolean }) {
  const { billing, balanceClosed, code, companyName } = row;
  const orderLabel = companyName ? `${code} · ${companyName}` : code;
  const href = `${base}/ordenes-compra/${row.id}`;
  const review = `${href}?siguiente=facturar#facturar`;
  const draft = row.canViewInvoice === true && billing?.openDraftInvoiceId
    ? `${base}/facturas-proveedor/${billing.openDraftInvoiceId}` : null;
  const received = row.status === "RECEIVED";
  const offerReceipt = canReceive && !balanceClosed && (row.status === "CONFIRMED" || row.status === "PARTIALLY_RECEIVED");
  const amountCovered = billing?.hasReceivedQuantity && billing.allReceivedAmountIssued;
  const reviewQuantities = amountCovered && billing.hasUnlinkedIssuedInvoice === true;
  const covered = amountCovered && !reviewQuantities && billing.allReceivedInvoiceLinesIssued;
  const reviewAmount = billing?.pendingInvoiceLineIds?.length === 0 && isPositiveMoneyAmount(billing.pendingToInvoice);
  const hasWarnings = billing && (billing.matchWarningCount > 0 || billing.unlinkedInvoiceCount > 0);
  const receiptLabel = balanceClosed ? "Saldo cerrado" : received ? "Completa" : row.status === "PARTIALLY_RECEIVED" ? "Parcial" : "Pendiente";
  const billingLabel = !billing?.hasReceivedQuantity ? "Sin recepción" :
    reviewQuantities ? "Importe cubierto · Revisar cantidades" : covered ? "Cubierta" :
    reviewAmount && billing.allReceivedInvoiceLinesIssued ? "Cantidades cubiertas · Revisar importe" : "Por facturar";
  const singleDraft = draft && billing?.draftInvoiceCount === 1 ? draft : null;
  const choices = row.canViewInvoice && billing && billing.draftInvoiceCount > 1 ? billing.draftInvoices ?? [] : [];
  return (
    <article aria-label={`Seguimiento ${orderLabel}`} className="relative min-w-0 border-t px-4 py-2 text-sm hover:bg-muted/20 sm:px-5">
      <div className={columns}>
        <h3 className="min-w-0 pr-24 lg:pr-0">
          <Link href={href} aria-label={`Abrir ${orderLabel} · ${row.supplierName}`} prefetch={false}
            className="flex min-h-11 min-w-0 flex-col justify-center rounded focus-visible:ring-2 focus-visible:ring-ring">
            <span className="inline-flex items-center gap-1 text-xs font-medium tabular-nums text-muted-foreground">{code} <ArrowUpRight aria-hidden className="size-3.5" /></span>
            <span className="font-medium [overflow-wrap:anywhere] hover:underline">{row.supplierName}</span>
            {companyName && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Empresa · {companyName}</span>}
          </Link>
        </h3>
        <div className="flex min-w-0 items-center justify-between min-h-11 gap-2 lg:justify-start">
          <span className="text-xs text-muted-foreground lg:sr-only">Recepción</span>
          {offerReceipt ? <Link href={`${href}/recepciones/nueva`} prefetch={false} className={`${linkStyle} font-medium text-primary`}
            aria-label={`Recibir ${orderLabel} · ${row.supplierName}`}>Recibir{row.status === "PARTIALLY_RECEIVED" ? " saldo" : ""}<ArrowUpRight className="size-4" aria-hidden /></Link> :
          <span className={`inline-flex items-center gap-2 font-medium ${balanceClosed ? "text-muted-foreground" : received ? complete : warning}`}>
            <span aria-hidden className="size-1.5 rounded-full bg-current" />{receiptLabel}
          </span>}
        </div>
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2 lg:justify-start">
            <span className="text-xs text-muted-foreground lg:sr-only">Facturación</span>
            {billing ? (
              <Link href={singleDraft || review} prefetch={false}
                className={`${linkStyle} font-medium ${billing.draftInvoiceCount ? "text-sky-700 dark:text-sky-300" : covered ? complete : billing.hasReceivedQuantity ? warning : "text-muted-foreground"}`}>
                {billing.draftInvoiceCount > 0
                  ? singleDraft ? "Abrir borrador" : `${billing.draftInvoiceCount} ${billing.draftInvoiceCount === 1 ? "borrador" : "borradores"}`
                  : billingLabel}
                <span className="sr-only">{singleDraft ? ` de ${orderLabel}` : ` · Revisar facturación de ${orderLabel}`}</span>
                <ArrowUpRight aria-hidden className="size-3.5 shrink-0" />
              </Link>
            ) : <span className="py-1 text-xs text-muted-foreground">{row.billingNotice}</span>}
          </div>
          {hasWarnings && (
            <p className={`flex items-center gap-1 pb-1 text-xs font-medium ${warning}`}>
              <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
              {reviewQuantities && billing.draftInvoiceCount > 0 ? billingLabel : "Revisar documentos"}
            </p>
          )}
        </div>
      </div>
      {billing && (
        <details className="group min-w-0">
          <summary aria-label={`Detalle de ${orderLabel} · Ver cantidades e importes`} title={`Ver cantidades e importes · ${billing.currency}`}
            className="absolute right-3 top-2 flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:right-4 [&::-webkit-details-marker]:hidden">
            Detalle <ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
          </summary>
          <div className="my-2 min-w-0 space-y-3 rounded-lg border bg-muted/30 p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <PurchaseOrderStatusBadge status={row.status} />
              <p>{balanceClosed ? "Saldo cerrado. No se espera el remanente. Se conservan lo recibido y las obligaciones." : received ? "Recepción completa registrada." : "Queda entrega pendiente. Revisá las recepciones en la OC."}</p>
            </div>
            <p>{!billing.hasReceivedQuantity ? "Sin cantidades recibidas para comprobar cobertura." :
              reviewQuantities ? "Las facturas emitidas cubren el importe de lo recibido. Falta verificar las cantidades por ítem. No equivale a pago." :
              covered ? "Lo recibido tiene cobertura de facturas emitidas. No equivale a pago." :
              reviewAmount ? "Las cantidades recibidas ya están en facturas o borradores. Revisá los precios y descuentos antes de continuar." :
              "Lo recibido aún no tiene cobertura completa de facturas emitidas."}
              {billing.draftInvoiceCount > 0 && ` Hay ${billing.draftInvoiceCount} ${billing.draftInvoiceCount === 1 ? "borrador" : "borradores"} por completar o emitir.`}
            </p>
            {hasWarnings && (
              <ProcurementAmberCallout>
                {billing.matchWarningCount > 0 && <p>Avisos de cantidad entre OC, recepción y factura ({billing.matchWarningCount}). Estos avisos no bloquean emitir.</p>}
                {billing.unlinkedInvoiceCount > 0 && <p>Facturas con ítems sin vínculo a las líneas de la OC ({billing.unlinkedInvoiceCount}). Sus importes cuentan, pero no se puede comprobar toda la cobertura por cantidad.</p>}
              </ProcurementAmberCallout>
            )}
            <p className="text-xs font-semibold">Importes en {billing.currency} · Neto + IVA, sin percepciones</p>
            <dl className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
              {([
                ["Recibido", billing.receivedAmount], ["Facturas emitidas", billing.invoicedAmount],
                ["Reservado en borradores", billing.draftReservedAmount], [reviewAmount ? "Diferencia de importe" : "Pendiente sin reservar", billing.pendingToInvoice],
              ] as const).map(([label, amount]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="break-words font-medium tabular-nums">{formatMoneyAmount(amount, billing.currency)}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">
              Reservar en borrador no equivale a emitir. Las cantidades incluyen borradores y facturas emitidas por ítem, sin sumar unidades diferentes.
              Las notas de crédito y débito no agregan cobertura física.
            </p>
            <Table aria-label={`Cantidades de ${orderLabel}`}>
              <TableHeader>
                <TableRow>
                  <TableHead>Ítem</TableHead>
                  <TableHead className="text-right">Pedido original</TableHead>
                  {balanceClosed && <TableHead className="text-right">Desistido</TableHead>}
                  <TableHead className="text-right">Recibido</TableHead>
                  <TableHead className="text-right">En facturas y borradores</TableHead>
                  <TableHead>Revisión</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {billing.lineMatches.map((line) => (
                  <TableRow key={line.poLineId}>
                    <TableCell className="min-w-40 max-w-64 whitespace-normal break-words">
                      {line.description}
                      <span className="block text-xs text-muted-foreground">Unidad: {row.lineUnits[line.poLineId] || "No informada"}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatQtyFromString(line.orderQty)}</TableCell>
                    {balanceClosed && <TableCell className="text-right tabular-nums">{formatQtyFromString(row.closedQuantities?.[line.poLineId] ?? "0")}</TableCell>}
                    <TableCell className="text-right tabular-nums">{formatQtyFromString(line.receivedQty)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatQtyFromString(line.invoicedQty)}</TableCell>
                    <TableCell className="min-w-48 max-w-80 whitespace-normal">{line.message ?? "Sin aviso de exceso de cantidad."}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" className={procurementActionBtnClass}>
                <Link href={review} aria-label={`Revisar facturación de ${orderLabel}`}>Revisar facturación</Link>
              </Button>
              {choices.map(item => (
                <Button key={item.id} asChild variant="outline" className={procurementActionBtnClass}>
                  <Link href={`${base}/facturas-proveedor/${item.id}`}>Abrir {item.code}{item.consolidated && " · Varias órdenes"}</Link>
                </Button>
              ))}
            </div>
          </div>
        </details>
      )}
    </article>
  );
}

export function ProcurementFollowUpPanel({ projectId, data, awaitingReceipt = false }: {
  projectId: string;
  data: Awaited<ReturnType<typeof getProjectProcurementFollowUp>>;
  awaitingReceipt?: boolean;
}) {
  const base = `/proyectos/${projectId}`;
  return (
    <ProcurementDashboardPanel base={`${base}/compras`} view={awaitingReceipt ? "por-recibir" : undefined} data={data}
      description={awaitingReceipt ? "Confirmadas o parciales con saldo abierto." : "Confirmadas, parciales y recibidas. La cobertura de lo recibido no acredita pago."}
      empty={awaitingReceipt ? "No hay órdenes por recibir." : "Todavía no hay órdenes confirmadas para revisar."}>
      <div aria-hidden className="hidden border-t bg-muted/40 px-5 py-2 text-xs font-medium text-muted-foreground lg:block">
        <div className={columns}>
          <span>Orden y proveedor</span><span>Recepción</span><span>Facturación</span>
        </div>
      </div>
      {data.rows.map((row) => <OrderRow key={row.id} row={row} base={base} canReceive={data.canReceive} />)}
    </ProcurementDashboardPanel>
  );
}
