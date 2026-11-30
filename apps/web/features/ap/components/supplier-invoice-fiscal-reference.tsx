import type { SupplierInvoiceView } from "@bloqer/services";

export function SupplierInvoiceFiscalReference({ invoice }: { invoice: SupplierInvoiceView }) {
  if (!invoice.fiscalReferenceText && !invoice.fiscalIssuerCuit && !invoice.fiscalPointOfSale && !invoice.fiscalVoucherNumber) return null;
  return <section className="space-y-2 rounded-lg border bg-card p-4 text-sm">
    <h2 className="font-semibold">Referencia del comprobante del proveedor</h2>
    {invoice.fiscalReferenceText ? <p className="break-words">{invoice.fiscalReferenceText}</p> : null}
    <dl className="grid gap-3 sm:grid-cols-3">{[["CUIT del emisor", invoice.fiscalIssuerCuit], ["Punto de venta", invoice.fiscalPointOfSale], ["Número del proveedor", invoice.fiscalVoucherNumber]].map(([label, value]) =>
      <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="break-all">{value ?? "Sin completar"}</dd></div>)}</dl>
    <p className="text-xs text-muted-foreground">{invoice.fiscalReferenceReviewedAt ? "Referencia revisada por una persona; no constituye validación fiscal oficial." : "Referencia sin confirmar; no participa de la comprobación de coincidencias."} El número interno sigue siendo {invoice.code}.</p>
  </section>;
}
