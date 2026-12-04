import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageListHeader } from "@/components/ui/page-list-header";
import { formatMoneyAmount, formatQtyDisplay, formatRatePctWithSymbol } from "@/lib/format-money";
import { multiOrderPilotCases } from "@bloqer/database/multi-order-pilot-fixture";
import { calculateDemoAllocation, readPilot } from "./actions";
import { PartialCreditForm } from "./partial-credit-form";
import { PriceDebitForm } from "./price-debit-form";
import { PerceptionAllocationForm } from "./perception-allocation-form";

export const metadata = { title: "Una factura para dos órdenes · Ayuda" };
export const dynamic = "force-dynamic";

function MoneyRows({ rows, className = "" }: { rows: [string, string][]; className?: string }) {
  return (
    <dl className={`space-y-2 text-sm ${className}`}>
      {rows.map(([label, amount]) => (
        <div key={label} className="flex items-baseline justify-between gap-3">
          <dt>{label}</dt><dd className="text-right tabular-nums">{formatMoneyAmount(amount, "ARS")}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function MultiOrderInvoiceDemoPage({ searchParams }: { searchParams: Promise<{ caso?: string }> }) {
  const { caso } = await searchParams;
  const pilotCase = multiOrderPilotCases.find(key => key === (caso ?? "demo"));
  if (!pilotCase) notFound();
  const { orders: demoOrders, invoice } = await calculateDemoAllocation();
  const pilot = await readPilot(pilotCase);
  const saved = pilot?.invoice;
  const orders = demoOrders.map((order, i) => ({ ...order, code: pilot?.coverage[i]?.orderCode ?? order.code }));
  const projectPath = pilot ? `/proyectos/${pilot.projectId}` : "";

  return (
    <PageShell breadcrumbLabel="Una factura para dos órdenes" className="space-y-6">
      <div>
        <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
          <Link href="/ayuda"><ArrowLeft aria-hidden />Volver a Ayuda</Link>
        </Button>
        <PageListHeader
          title="Una factura para dos órdenes"
          subtitle={pilot ? "Guardá el reparto de percepción, emití la factura y comprobá su saldo en la base de prueba." : "Simulación con datos de prueba en pesos argentinos. Distribuí la percepción entre dos entregas parciales."}
        />
      </div>

      {pilot && pilotCase === "demo" && <Link className="text-sm text-primary underline" href="?caso=anulacion">Abrir copia para probar la anulación</Link>}
      {pilot && pilotCase.startsWith("anulacion") && (
        <section aria-labelledby="cancellation-case-heading" className="space-y-2">
          <h2 id="cancellation-case-heading" className="text-lg font-semibold">Copia para probar la anulación</h2>
          <p className="text-sm">Abrí cada comprobante para anularlo con motivo. Después podés preparar otra factura con las entregas de estas dos órdenes.</p>
          <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-primary underline">
            {saved && <li><Link href={`${projectPath}/facturas-proveedor/${saved.id}`}>Abrir factura {saved.code}</Link></li>}
            {[pilot.credit, pilot.debit].map(note => note && <li key={note.id}><Link href={`${projectPath}/facturas-proveedor/${note.id}`}>Abrir {note.code}</Link></li>)}
            {pilot.canPay && saved?.paymentIds.map(id => <li key={id}><Link href={`${projectPath}/pagos/${id}`}>Abrir pago confirmado</Link></li>)}
          </ul>
        </section>
      )}
      {pilot && pilot.cancelled.length > 0 && <ul aria-label="Facturas anteriores" className="space-y-1 text-sm text-primary underline">
        {pilot.cancelled.map(row => <li key={row.id}><Link href={`${projectPath}/facturas-proveedor/${row.id}`}>Ver factura anulada {row.code}</Link></li>)}
      </ul>}

      <section aria-labelledby="demo-deliveries-heading" className="space-y-3">
        <h2 id="demo-deliveries-heading" className="text-lg font-semibold">Órdenes y recepciones parciales</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {orders.map((order, i) => (
            <Card key={order.orderId} role="group" aria-labelledby={`heading-${order.orderId}`} className="min-w-0 space-y-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 id={`heading-${order.orderId}`} className="font-semibold">{order.code}</h3>
                {pilot && <Link className="text-sm text-primary underline" href={`/proyectos/${pilot.projectId}/ordenes-compra/${pilot.coverage[i]!.orderId}`}>
                  Ver {pilot.coverage[i]!.orderCode}
                </Link>}
              </div>
              <dl className="grid grid-cols-3 gap-2 rounded-lg bg-muted/60 p-3">
                {[
                  ["Pedido", pilot?.coverage[i]?.ordered ?? order.orderedQuantity],
                  ["Recibido", pilot?.coverage[i]?.received ?? order.receivedQuantity],
                  ["Facturado", pilot?.coverage[i]?.billed ?? order.invoicedQuantity],
                ].map(([label, quantity]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-1 font-medium tabular-nums">{formatQtyDisplay(quantity)} un</dd>
                  </div>
                ))}
              </dl>
              <MoneyRows rows={[
                ["Precio unitario neto", order.unitPrice], ["Neto del renglón", order.subtotal],
                [`IVA (${formatRatePctWithSymbol(order.taxRate)})`, order.tax], ["Total con IVA", order.goodsTotal],
                ...(pilot ? [["Reservado en borrador", pilot.coverage[i]!.reserved], ["Disponible para facturar con IVA", pilot.coverage[i]!.available], ["Facturación emitida con IVA", pilot.coverage[i]!.goodsIssued], ["Crédito aplicado a esta OC", pilot.coverage[i]!.credited]] as [string, string][] : []),
              ]} />
            </Card>
          ))}
        </div>
      </section>

      <section aria-labelledby="demo-invoice-heading" className="space-y-3">
        <h2 id="demo-invoice-heading" className="text-lg font-semibold">Factura y cuenta por pagar</h2>
        {pilot && <p className="text-sm" data-testid="pilot-invoice" data-id={saved?.id}>
          {saved ? `${saved.code} · ${saved.status === "DRAFT" ? "Borrador guardado" : "Emitida"}` : "Factura por preparar"}
        </p>}
        <Card className="grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
          <MoneyRows rows={[["Neto", invoice.subtotal], ["IVA", invoice.tax], ["Percepción IIBB", invoice.perception]]} />
          <MoneyRows className="border-t pt-4 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0 [&_dd]:font-semibold" rows={[
            ["Total de la factura", saved?.total ?? invoice.total], [pilot ? "Pago registrado" : "Pago parcial único", pilot ? saved?.paid ?? "0.00" : invoice.payment],
            ...(saved ? [["Crédito aplicado a la factura", saved.credited]] as [string, string][] : []),
            ["Saldo de la cuenta por pagar", pilot ? saved?.balance ?? "0.00" : invoice.balance],
          ]} />
        </Card>
        {pilot && saved?.payableId && <Link className="text-sm text-primary underline" href={`/proyectos/${pilot.projectId}/cuentas-por-pagar/${saved.payableId}`}>Ver cuenta por pagar de la factura</Link>}
      </section>

      {pilot && <p className="text-sm" data-testid="pilot-ledger"><strong>Movimientos de la factura{saved ? ` ${saved.code}` : ""}</strong> ·
        Cuentas por pagar {saved?.payableId ? 1 : 0} · Pagos {saved?.paymentCount ?? 0}
        {pilot.canViewTreasury && <> · Egresos {saved?.outflowCount ?? 0} · Total egresado {formatMoneyAmount(saved?.outflow ?? "0.00", "ARS")}</>}
      </p>}
      <PerceptionAllocationForm key={`${pilotCase}-${saved?.id ?? "nueva"}-${saved?.version ?? ""}`} orders={orders} perception={invoice.perception} pilot={pilot} pilotCase={pilotCase} />
      {pilot && saved?.status === "ISSUED" &&
        <PartialCreditForm key={`${saved.id}-${pilot.credit?.version ?? "nueva-nota"}`} invoice={saved} credit={pilot.credit} canSave={pilot.canSave} pilotCase={pilotCase} />}
      {pilot && saved?.status === "ISSUED" && saved.sources[1] &&
        <PriceDebitForm key={`${saved.id}-${pilot.debit?.version ?? "nueva-nd"}`} invoiceId={saved.id} projectId={pilot.projectId}
          source={saved.sources[1]} debit={pilot.debit} canSave={pilot.canSave} pilotCase={pilotCase} />}
    </PageShell>
  );
}
