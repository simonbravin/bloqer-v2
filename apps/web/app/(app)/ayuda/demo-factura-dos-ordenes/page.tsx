import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageListHeader } from "@/components/ui/page-list-header";
import { formatMoneyAmount, formatQtyDisplay, formatRatePctWithSymbol } from "@/lib/format-money";
import { calculateDemoAllocation } from "./actions";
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

export default async function MultiOrderInvoiceDemoPage() {
  const { orders, invoice } = await calculateDemoAllocation();

  return (
    <PageShell breadcrumbLabel="Una factura para dos órdenes" className="space-y-6">
      <div>
        <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
          <Link href="/ayuda"><ArrowLeft aria-hidden />Volver a Ayuda</Link>
        </Button>
        <PageListHeader
          title="Una factura para dos órdenes"
          subtitle="Simulación con datos de prueba en pesos argentinos. Distribuí la percepción entre dos entregas parciales. El ejercicio se reinicia al volver a abrirlo."
        />
      </div>

      <section aria-labelledby="demo-deliveries-heading" className="space-y-3">
        <h2 id="demo-deliveries-heading" className="text-lg font-semibold">Órdenes y recepciones parciales</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {orders.map((order) => (
            <Card key={order.orderId} role="group" aria-labelledby={`heading-${order.orderId}`} className="min-w-0 space-y-4 p-4 sm:p-5">
              <h3 id={`heading-${order.orderId}`} className="font-semibold">{order.code}</h3>
              <dl className="grid grid-cols-3 gap-2 rounded-lg bg-muted/60 p-3">
                {[
                  ["Pedido", order.orderedQuantity],
                  ["Recibido", order.receivedQuantity],
                  ["Facturado", order.invoicedQuantity],
                ].map(([label, quantity]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-1 font-medium tabular-nums">{formatQtyDisplay(quantity)} un</dd>
                  </div>
                ))}
              </dl>
              <MoneyRows rows={[
                ["Precio unitario neto", order.unitPrice], ["Neto facturado", order.subtotal],
                [`IVA (${formatRatePctWithSymbol(order.taxRate)})`, order.tax], ["Total con IVA", order.goodsTotal],
              ]} />
            </Card>
          ))}
        </div>
      </section>

      <section aria-labelledby="demo-invoice-heading" className="space-y-3">
        <h2 id="demo-invoice-heading" className="text-lg font-semibold">Factura y cuenta por pagar</h2>
        <Card className="grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
          <MoneyRows rows={[["Neto", invoice.subtotal], ["IVA", invoice.tax], ["Percepción IIBB", invoice.perception]]} />
          <MoneyRows className="border-t pt-4 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0 [&_dd]:font-semibold" rows={[
            ["Total de la factura", invoice.total], ["Pago parcial único", invoice.payment],
            ["Saldo de la cuenta por pagar", invoice.balance],
          ]} />
        </Card>
      </section>

      <PerceptionAllocationForm orders={orders} perception={invoice.perception} />
    </PageShell>
  );
}
