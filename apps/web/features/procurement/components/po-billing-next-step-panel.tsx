import Link from "next/link";
import { redirect } from "next/navigation";
import { can } from "@bloqer/domain";
import { Button } from "@/components/ui/button";
import { createSupplierInvoiceFromPurchaseOrderAction } from "@/app/(app)/proyectos/[id]/facturas-proveedor/actions";
import type { PurchaseOrderBillingSummary } from "@bloqer/services";
import { formatMoneyAmount, isPositiveMoneyAmount } from "@/lib/format-money";
import { OrderPaymentSummary } from "./order-payment-summary";
import { ProcurementAmberCallout } from "./procurement-amber-callout";
import { procurementActionBtnClass } from "../lib/procurement-ui";

type Props = {
  projectId: string;
  purchaseOrderId: string;
  purchaseReceiptId?: string;
  billing: PurchaseOrderBillingSummary;
  hasPendingLines: boolean;
  projectActive: boolean;
  canEditAp: boolean;
  /** Ruta a la que volver si falla la creación del borrador (sin reintentar en cada refresh). */
  errorReturnPath: string;
  /** Highlight as the immediate next step (e.g. from Pendientes ?siguiente=facturar). */
  highlighted?: boolean;
};

export function PoBillingNextStepPanel({
  projectId,
  purchaseOrderId,
  purchaseReceiptId,
  billing,
  hasPendingLines,
  projectActive,
  canEditAp,
  errorReturnPath,
  highlighted = false,
}: Props) {
  const pending = isPositiveMoneyAmount(billing.pendingToInvoice);
  const hasAmountDifference = pending && billing.pendingInvoiceLineIds?.length === 0;
  const automaticDraft = billing.automaticDraft;
  const multiple = billing.draftInvoiceCount > 1;
  const draftId = multiple ? null : automaticDraft?.id ?? billing.openDraftInvoiceId;
  const draftHref = draftId
    ? `/proyectos/${projectId}/facturas-proveedor/${draftId}`
    : null;
  const expectedAutoDraftId = automaticDraft?.id ?? null;

  return (
    <div
      id="facturar"
      tabIndex={-1}
      className={
        highlighted
          ? "scroll-mt-24 rounded-lg border bg-muted/30 p-4 space-y-3 ring-2 ring-primary transition-shadow outline-none"
          : "scroll-mt-24 rounded-lg border bg-muted/30 p-4 space-y-3 outline-none"
      }
    >
      <div className="text-sm space-y-1">
        <p className="font-medium">Facturación de la OC · {billing.currency}</p>
        {billing.hasReceivedQuantity ? (
          <p className="text-muted-foreground text-xs">
            Recibido neto + IVA: {formatMoneyAmount(billing.receivedAmount, billing.currency)} · Facturado neto + IVA (emitido):{" "}
            {formatMoneyAmount(billing.invoicedAmount, billing.currency)}
            {billing.draftInvoiceCount > 0
              ? ` · ${billing.draftInvoiceCount} borrador(es) neto + IVA (${formatMoneyAmount(billing.draftReservedAmount, billing.currency)})`
              : null}
            {pending
              ? hasAmountDifference
                ? ` · Diferencia de importe neto + IVA ${formatMoneyAmount(billing.pendingToInvoice, billing.currency)} · Revisá precios y descuentos. Las cantidades ya están en facturas o borradores.`
                : ` · Pendiente de facturar neto + IVA: ${formatMoneyAmount(billing.pendingToInvoice, billing.currency)}`
              : null}
            {" · "}<OrderPaymentSummary projectId={projectId} billing={billing} />
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">
            Sin cantidades recibidas.{projectActive && " Confirmá una recepción antes de registrar la factura del proveedor."}
          </p>
        )}
        {billing.hasReceivedQuantity ? <p className="text-xs text-muted-foreground">
          Recibido, facturado y pendiente se muestran sin percepciones. Los pagos pueden incluirlas. Revisá la cuenta por pagar para conocer el saldo.
        </p> : null}
        {billing.unlinkedInvoiceCount > 0 ? (
          <ProcurementAmberCallout inset>
            <p className="text-xs text-amber-900 dark:text-amber-100">
              Hay {billing.unlinkedInvoiceCount} factura(s) con líneas sin vínculo a un ítem de esta OC.
              Sus importes están incluidos, pero esas cantidades no se concilian por línea.
              Revisá los comprobantes antes de registrar o actualizar otra factura.
            </p>
          </ProcurementAmberCallout>
        ) : null}
        {billing.matchWarningCount > 0 ? (
          <ProcurementAmberCallout inset>
            <p className="text-xs font-medium text-amber-900 dark:text-amber-100">
              Matching 3 vías: {billing.matchWarningCount} aviso(s) (no bloquea emitir)
            </p>
            <ul className="text-xs text-amber-900/90 dark:text-amber-100/90 list-disc pl-4 space-y-0.5">
              {billing.lineMatches
                .filter((l) => l.message)
                .slice(0, 5)
                .map((l) => (
                  <li key={l.poLineId}>{l.message}</li>
                ))}
            </ul>
          </ProcurementAmberCallout>
        ) : null}
        {projectActive && purchaseReceiptId && hasPendingLines && automaticDraft && !automaticDraft.hasSavedEdits && canEditAp && (
          <p className="text-xs text-muted-foreground">Actualizar borrador toma lo recibido pendiente de toda la OC, incluidas las entregas anteriores.</p>
        )}
        {!projectActive || !canEditAp ? null : hasPendingLines && automaticDraft?.hasSavedEdits ? (
          <p className="text-xs text-muted-foreground">
            El borrador automático tiene cambios guardados. {multiple
              ? "Elegí el comprobante marcado como Automático para revisar las cantidades pendientes."
              : "Abrí Completar factura para revisar las cantidades pendientes."}
          </p>
        ) : hasPendingLines && billing.draftInvoiceCount > 0 && !automaticDraft && canEditAp ? (
          <p className="text-xs text-muted-foreground">
            Registrar el saldo pendiente crea otro borrador y conserva las cantidades ya reservadas.
          </p>
        ) : hasPendingLines ? (
          <p className="text-xs text-muted-foreground">
            La recepción no genera deuda automáticamente. Registrá la factura del proveedor y
            emitila para crear la cuenta por pagar
            {draftHref ? " (o completá el borrador abierto)." : "."}
          </p>
        ) : billing.draftInvoiceCount > 0 ? (
          <p className="text-xs text-muted-foreground">
            {multiple ? "Elegí qué borrador revisar antes de emitir." : "Completá y emití el borrador para crear la cuenta por pagar."}
          </p>
        ) : null}
      </div>

      {!projectActive ? null : canEditAp ? (
        <div className="flex flex-wrap items-center gap-2">
          {multiple && billing.draftInvoices?.map(item => (
            <Button key={item.id} asChild variant="outline" className={procurementActionBtnClass}>
              <Link href={`/proyectos/${projectId}/facturas-proveedor/${item.id}`}>
                Abrir {item.code}{item.consolidated ? " · Varias órdenes" : item.id === automaticDraft?.id ? " · Automático" : ""}
              </Link>
            </Button>
          ))}
          {draftHref ? (
            <Button asChild className={procurementActionBtnClass}>
              <Link href={draftHref}>Completar factura</Link>
            </Button>
          ) : null}
          {hasPendingLines && !automaticDraft?.hasSavedEdits ? (
            <form
              action={async () => {
                "use server";
                const res = await createSupplierInvoiceFromPurchaseOrderAction(projectId, {
                  purchaseOrderId,
                  purchaseReceiptId: purchaseReceiptId ?? null,
                  basis: "received",
                  expectedAutoDraftId,
                });
                if ("error" in res) {
                  const errQuery = new URLSearchParams({ invoiceError: res.error });
                  redirect(`${errorReturnPath}?${errQuery.toString()}`);
                }
                redirect(`/proyectos/${projectId}/facturas-proveedor/${res.id}`);
              }}
            >
              <Button
                type="submit"
                variant={billing.draftInvoiceCount ? "outline" : "default"}
                className={billing.draftInvoiceCount ? undefined : procurementActionBtnClass}
              >
                {automaticDraft ? "Actualizar borrador" : billing.draftInvoiceCount > 0 ? "Registrar saldo pendiente" : "Registrar factura"}
              </Button>
            </form>
          ) : null}
        </div>
      ) : hasPendingLines ? (
        <p className="text-xs text-muted-foreground">
          Pedile a Finanzas que registre la factura del proveedor vinculada a esta OC.
        </p>
      ) : billing.draftInvoiceCount > 0 ? (
        <p className="text-xs text-muted-foreground">
          {multiple ? "Pedile a Finanzas que revise los borradores vinculados." : "Pedile a Finanzas que complete y emita el borrador de factura."}
        </p>
      ) : null}
    </div>
  );
}

export function canRegisterApInvoice(roles: Parameters<typeof can>[0]): boolean {
  return can(roles, "EDIT", "AP");
}
