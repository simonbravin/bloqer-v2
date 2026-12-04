import type { DocumentIntakeView } from "@bloqer/services";
import { intakeCurrency, intakeDocumentKind, intakeHasOrderAllocations } from "@bloqer/validators";
import { fiscalDocumentKindLabel } from "@bloqer/domain";

const costLabels = { MATERIAL: "Materiales", LABOR: "Mano de obra", EQUIPMENT: "Equipos", SUBCONTRACT: "Subcontratos", OTHER: "Otros" };

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
  return <div className="min-w-0 space-y-1">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="whitespace-pre-wrap break-words text-sm">{value || "Sin completar"}</dd>
  </div>;
}

/** Shows entered values, including incomplete ones; it does not calculate a financial result. */
export function DocumentIntakeSummary({ item }: { item: DocumentIntakeView }) {
  const { review, reviewLabels } = item;
  if (item.resultInvoiceId || !review) return <p className="rounded-lg border p-4 text-sm text-muted-foreground">
    {item.resultInvoiceId ? item.resultKind === "CREDIT_NOTE" || item.resultKind === "DEBIT_NOTE"
      ? "El borrador ya fue creado. Consultá la nota existente para ver sus datos."
      : "El borrador ya fue creado. Consultá la factura existente para ver sus datos." : "Todavía no se guardó una revisión."}
  </p>;
  const { invoice, fiscalReference } = review;
  const currency = intakeCurrency(review);
  const correction = review.version === 3 ? review.consolidatedNote : null;
  return <section aria-label="Revisión guardada (solo lectura)" className="min-w-0 space-y-5 rounded-lg border p-4">
    <div className="space-y-1">
      <h2 className="font-semibold">Revisión guardada (solo lectura)</h2>
      <p className="text-sm text-muted-foreground">Datos ingresados, pendientes de validación al crear el borrador. Esta revisión todavía no es una factura.</p>
      {item.discardedAt ? <p className="text-sm">Ingreso descartado. Se conserva la última revisión guardada.</p> : null}
    </div>
    <dl className="grid gap-4 sm:grid-cols-2">
      <Detail label="Proveedor o empleado" value={reviewLabels.supplierName ?? (invoice.supplierContactId ? "Contacto no disponible" : null)} />
      <Detail label="Letra del comprobante" value={invoice.invoiceLetter ? `${fiscalDocumentKindLabel(intakeDocumentKind(review))} ${invoice.invoiceLetter}` : null} />
      <Detail label="Fecha de emisión" value={invoice.issueDate} />
      <Detail label="Vencimiento" value={invoice.dueDate} />
      <Detail label="Moneda" value={currency} />
      {review.version === 3 && currency !== "ARS" ? <Detail label="Tipo de cambio manual" value={review.fxRate} /> : null}
      {review.version === 3 && review.documentKind !== "INVOICE" ? <Detail label="Factura de origen" value={reviewLabels.parent?.code ?? (review.parentInvoiceId ? "Factura no disponible" : null)} /> : null}
      {correction ? <><Detail label="Renglón de la factura" value={reviewLabels.parent?.lines.find(row => row.id === correction.sourceInvoiceLineId)?.description} />
        {intakeDocumentKind(review) === "CREDIT_NOTE" ? <><Detail label="Cantidad a acreditar" value={correction.quantity} />
          <Detail label="Percepción a acreditar" value={correction.perception} /></> : <Detail label="Diferencia de precio neto por unidad" value={correction.unitPriceDifference} />}</> : null}
      <Detail label="Los precios incluyen IVA" value={invoice.pricesIncludeTax ? "Sí" : "No"} />
      <Detail label="Percepción IIBB (%)" value={invoice.iibbPerceptionRate} />
      {intakeHasOrderAllocations(review) ? review.orderAllocations.map(row => <Detail key={row.purchaseOrderId}
        label={`Percepción de ${reviewLabels.orderCodes[row.purchaseOrderId] ?? "orden no disponible"} (${currency})`} value={row.perceptionAmount} />) :
        item.projectId ? <Detail label="Orden de compra" value={reviewLabels.purchaseOrderCode ?? (invoice.purchaseOrderId ? "Orden no disponible" : "Sin OC")} /> : null}
    </dl>
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">Renglones guardados</h3>
      {invoice.lines.length ? <ol className="space-y-3">{invoice.lines.map((line, index) => <li key={index} className="min-w-0 rounded-md border p-3">
        <h4 className="mb-3 text-sm font-medium">Renglón {index + 1}</h4>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="sm:col-span-2 lg:col-span-3"><Detail label="Descripción" value={line.description} /></div>
          <Detail label="Cantidad" value={line.quantity} />
          <Detail label={`Precio unitario (${currency})`} value={line.unitPrice} />
          <Detail label="IVA (%)" value={line.taxRate} />
          <Detail label="Descuento (%)" value={line.discountPct} />
          {item.projectId ? <>
            {intakeHasOrderAllocations(review) ? <Detail label="Orden de origen" value={"purchaseOrderId" in line && typeof line.purchaseOrderId === "string" ? reviewLabels.orderCodes[line.purchaseOrderId] ?? "Orden no disponible" : null} /> : null}
            <Detail label="Partida EDT" value={line.wbsNodeId ? reviewLabels.wbsNames[line.wbsNodeId] ?? "Partida no disponible" : null} />
            <Detail label="Tipo de costo" value={line.costType ? costLabels[line.costType] : null} />
          </> : null}
        </dl>
      </li>)}</ol> : <p className="text-sm text-muted-foreground">Sin renglones guardados.</p>}
    </div>
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">Referencia del comprobante del proveedor</h3>
      <dl className="grid gap-4 sm:grid-cols-2">
        <Detail label="Referencia literal" value={fiscalReference.text} />
        <Detail label="CUIT del emisor" value={fiscalReference.issuerCuit} />
        <Detail label="Punto de venta" value={fiscalReference.pointOfSale} />
        <Detail label="Número del comprobante" value={fiscalReference.voucherNumber} />
        <Detail label="Referencia revisada" value={fiscalReference.confirmed ? "Sí, marcada por quien guardó la revisión" : "No"} />
      </dl>
      <p className="text-xs text-muted-foreground">La marca de revisión no es una validación fiscal oficial.</p>
    </div>
    <dl><Detail label="Notas" value={invoice.notes} /></dl>
  </section>;
}
