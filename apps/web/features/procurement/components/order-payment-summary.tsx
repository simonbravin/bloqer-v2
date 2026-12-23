import Link from "next/link";
import type { PurchaseOrderBillingSummary } from "@bloqer/services";
import { formatMoneyAmount, isPositiveMoneyAmount } from "@/lib/format-money";

/** Used in the invoice form too. Opening the common payable must preserve the current draft. */
export function OrderPaymentSummary({ billing, projectId }: {
  billing: PurchaseOrderBillingSummary;
  projectId: string;
}) {
  if (!billing.hasIssuedConsolidatedInvoice) {
    return <span>Pagado total {formatMoneyAmount(billing.paidAmount, billing.currency)}</span>;
  }

  return <span>
    {isPositiveMoneyAmount(billing.paidAmount) && (
      <>Pagado sólo en esta OC {formatMoneyAmount(billing.paidAmount, billing.currency)} · </>
    )}
    Los pagos de facturas compartidas se registran en la cuenta por pagar de cada factura.
    {billing.sharedPayables?.map(({ payableId, invoiceCode }) => (
      <Link key={payableId} href={`/proyectos/${projectId}/cuentas-por-pagar/${payableId}`}
        className="ml-2 inline-block text-primary underline underline-offset-2" target="_blank" rel="noopener noreferrer">
        Ver C×P de {invoiceCode}<span className="sr-only"> en otra pestaña</span>
      </Link>
    ))}
  </span>;
}
