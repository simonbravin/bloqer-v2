import { SupplierInvoiceFiscalReference } from "@/features/ap/components/supplier-invoice-fiscal-reference";
import { formatDate } from "@/lib/format";
import { formatMoneyAmount, formatQtyFromString, formatRatePctFromString, formatUnitPriceFromString, isPositiveMoneyAmount } from "@/lib/format-money";
import Link from "next/link";
import { supplierAccountHref } from "@/features/ap/lib/supplier-account-links";
import { notFound, redirect } from "next/navigation";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroll } from "@/components/ui/table-scroll";
import { PayableStatusBadge, SupplierInvoiceStatusBadge, supplierInvoiceProcessSteps } from "@/features/ap";
import { formatInvoiceLetterBadge, IIBB_PERCEPTION_LABEL_ES, fiscalDocumentKindLabel } from "@bloqer/domain";
import { DocumentClassBadge } from "@/features/finance/components/document-class-badge";
import { FiscalDocumentKindBadge } from "@/features/finance/components/fiscal-document-kind-badge";
import { EntityDocumentsPanel } from "@/features/documents";
import { ActionErrorBanner } from "@/components/feedback/action-error-banner";
import { getCurrentUser } from "@/lib/auth";
import { isStorageConfigured } from "@bloqer/config";
import {
  getCompanySupplierInvoiceById,
  getPayableBySupplierInvoiceId,
  listCreditDebitNotesForSupplierInvoice,
  listEntityDocuments,
  canRegisterApPayment,
  getTenantModuleGate,
  ServiceError,
  canEditCompanyAp,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import {
  issueCompanySupplierInvoiceAction,
  cancelCompanySupplierInvoiceAction,
  issueCompanySupplierCreditNoteAction,
  issueCompanySupplierDebitNoteAction,
  cancelCompanySupplierCreditNoteAction,
} from "@/app/(app)/finanzas/facturas-proveedor/actions";
import { ConfirmActionButton } from "@/components/feedback/confirm-action-button";
import { Button } from "@/components/ui/button";
import { ReasonActionButton } from "@/components/feedback/reason-action-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ProcessStepper } from "@/components/ui/process-stepper";
import { supplierNoteDialogIdentity } from "@/features/ap/lib/supplier-invoice-draft-creation";
import { CreateFiscalNoteDialog } from "@/features/finance/components/create-fiscal-note-dialog";
import { RelatedFiscalNotesPanel } from "@/features/finance/components/related-fiscal-notes-panel";
import { compareDecimal } from "@bloqer/utils";

interface PageProps {
  params: Promise<{ invoiceId: string }>;
  searchParams: Promise<{ actionError?: string }>;
}

export default async function FinanzasFacturaProveedorDetailPage({
  params,
  searchParams,
}: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { invoiceId } = await params;
  const sp = await searchParams;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let invoice;
  let relatedNotes: Awaited<ReturnType<typeof listCreditDebitNotesForSupplierInvoice>> = [];
  let referencedCode: string | null = null;
  try {
    invoice = await getCompanySupplierInvoiceById(invoiceId, ctx);
    if ((invoice.documentKind ?? "INVOICE") === "INVOICE") {
      relatedNotes = await listCreditDebitNotesForSupplierInvoice(invoiceId, ctx, null);
    }
    if (invoice.referencedSupplierInvoiceId) {
      const parent = await getCompanySupplierInvoiceById(
        invoice.referencedSupplierInvoiceId,
        ctx,
      );
      referencedCode = parent.code;
    }
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN"))
      notFound();
    throw err;
  }

  let payable = null;
  try {
    payable = await getPayableBySupplierInvoiceId(invoiceId, ctx);
  } catch (err) {
    // Missing payable returns null (not NOT_FOUND). FORBIDDEN must not soft-fail the stepper.
    if (err instanceof ServiceError && err.code === "FORBIDDEN") notFound();
    throw err;
  }

  const invoiceAttachments = await listEntityDocuments("SUPPLIER_INVOICE", invoiceId, ctx, {});
  const storageConfigured = isStorageConfigured();
  const canEditAp = canEditCompanyAp(current.tenantCtx.roles);
  const canEditAttachments = canEditAp;

  const isDraft = invoice.status === "DRAFT";
  const isIssued = invoice.status === "ISSUED";
  const isCancelled = invoice.status === "CANCELLED";
  const kind = invoice.documentKind ?? "INVOICE";
  const isInvoice = kind === "INVOICE";
  const isCreditNote = kind === "CREDIT_NOTE";
  const isDebitNote = kind === "DEBIT_NOTE";
  const openPayableBalance =
    payable != null && (() => {
      try {
        return compareDecimal(payable.balanceDue, "0") > 0;
      } catch {
        return false;
      }
    })();
  const canIssueNc =
    canEditAp && isIssued && isInvoice && payable != null && openPayableBalance;
  const canIssueNd = canEditAp && isIssued && isInvoice;
  const canPay =
    (await getTenantModuleGate(ctx)).isEnabled("TREASURY") &&
    Boolean(payable) &&
    !isCreditNote &&
    canRegisterApPayment(current.tenantCtx.roles) &&
    (payable!.status === "OPEN" ||
      payable!.status === "PARTIAL" ||
      payable!.status === "OVERDUE");

  const noteDialog = supplierNoteDialogIdentity(ctx, invoice.companyId, null, invoiceId);
  return (
    <PageShell variant="detail" className="space-y-6" breadcrumbLabel={invoice.code}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">{invoice.code}</h1>
          {!ctx.companyId && invoice.companyName && (
            <span className="break-words text-sm font-medium text-muted-foreground">{invoice.companyName}</span>
          )}
          <SupplierInvoiceStatusBadge status={invoice.status} />
          <FiscalDocumentKindBadge documentKind={kind} />
          {formatInvoiceLetterBadge(invoice.invoiceLetter) ? (
            <span className="rounded-md border px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {formatInvoiceLetterBadge(invoice.invoiceLetter)}
            </span>
          ) : null}
          {invoice.classLabel ? (
            <DocumentClassBadge
              classLabel={invoice.classLabel}
              classFamily={invoice.classFamily}
            />
          ) : null}
        </div>

        {canEditAp ? (
          <div className="flex flex-wrap items-center gap-2">
            {isDraft && (isInvoice || isCreditNote || isDebitNote) && (
              <>
                <Button asChild variant="outline" size="sm">
                  <Link href={`/finanzas/facturas-proveedor/${invoiceId}/editar`}>Editar</Link>
                </Button>
                {isInvoice ? (
                  <ConfirmActionButton label="Emitir factura" title={`Emitir ${invoice.code}`} variant="default"
                    description="Se emite el comprobante y se crea la cuenta por pagar. Este paso no registra un pago."
                    confirmLabel="Emitir factura" action={issueCompanySupplierInvoiceAction.bind(null, invoiceId, invoice.updatedAt.toISOString())} />
                ) : null}
              </>
            )}
            {isDraft && isCreditNote && (
              <ConfirmActionButton label="Emitir nota de crédito" title={`Emitir ${invoice.code}`} variant="default"
                description="Se aplica el crédito al saldo de la factura de referencia, sin movimiento de caja."
                confirmLabel="Emitir nota de crédito" action={issueCompanySupplierCreditNoteAction.bind(null, invoiceId, invoice.updatedAt.toISOString())} />
            )}
            {isDraft && isDebitNote && (
              <ConfirmActionButton label="Emitir nota de débito" title={`Emitir ${invoice.code}`} variant="default"
                description="Se emite la nota y se crea una cuenta por pagar adicional, sin movimiento de caja."
                confirmLabel="Emitir nota de débito" action={issueCompanySupplierDebitNoteAction.bind(null, invoiceId, invoice.updatedAt.toISOString())} />
            )}
            {canIssueNc ? (
              <CreateFiscalNoteDialog
                key={noteDialog.keyFor("CREDIT_NOTE")}
                kind="CREDIT_NOTE"
                parentInvoiceId={invoiceId}
                parentCode={invoice.code}
                currency={invoice.currency}
                openBalance={payable!.balanceDue}
                scope={{ type: "company-ap" }}
                supplierActor={noteDialog.actor}
                supplierCompanyId={invoice.companyId}
              />
            ) : null}
            {canIssueNd ? (
              <CreateFiscalNoteDialog
                key={noteDialog.keyFor("DEBIT_NOTE")}
                kind="DEBIT_NOTE"
                parentInvoiceId={invoiceId}
                parentCode={invoice.code}
                currency={invoice.currency}
                scope={{ type: "company-ap" }}
                supplierActor={noteDialog.actor}
                supplierCompanyId={invoice.companyId}
              />
            ) : null}
            {(isDraft || isIssued) && !isCancelled && (
              <ReasonActionButton label="Anular" title={`Anular ${invoice.code}`} confirmLabel="Anular comprobante"
                requiresReason={isIssued}
                description="La anulación conserva el documento y revierte su efecto financiero cuando los controles lo permiten."
                action={isCreditNote ? cancelCompanySupplierCreditNoteAction.bind(null, invoiceId) : cancelCompanySupplierInvoiceAction.bind(null, invoiceId)} />
            )}
          </div>
        ) : null}
      </div>

      {isInvoice ? (
        <ProcessStepper
          aria-label="Progreso de la factura de proveedor"
          steps={supplierInvoiceProcessSteps({
            status: invoice.status,
            payableStatus: payable?.status ?? null,
            hasPayable: payable != null,
          })}
        />
      ) : (
        <div className="rounded-lg border bg-muted/30 px-4 py-3 text-sm">
          <p className="font-medium">{fiscalDocumentKindLabel(kind)}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {invoice.status === "CANCELLED" ? "Comprobante anulado. Su efecto sobre la cuenta por pagar fue revertido." : isCreditNote
              ? invoice.status === "DRAFT"
                ? "Al emitir, reduce el saldo de la factura de referencia sin egreso de caja."
                : "Aplicada a la CxP de la factura de referencia (sin pago)."
              : invoice.status === "DRAFT"
                ? "Al emitir abre una CxP nueva (aumenta lo adeudado al proveedor)."
                : "Comprobante que incrementa la cuenta por pagar."}
          </p>
        </div>
      )}

      <ActionErrorBanner message={sp.actionError} />

      <RelatedFiscalNotesPanel
        notes={relatedNotes}
        hrefFor={(noteId) => `/finanzas/facturas-proveedor/${noteId}`}
      />

      <div className="rounded-lg border bg-card p-6 space-y-4">
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-muted-foreground">Tipo de documento</p>
            <p className="font-medium">{fiscalDocumentKindLabel(kind)}</p>
          </div>
          {invoice.referencedSupplierInvoiceId ? (
            <div>
              <p className="text-muted-foreground">Factura de referencia</p>
              <p className="font-medium">
                <Link
                  href={`/finanzas/facturas-proveedor/${invoice.referencedSupplierInvoiceId}`}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {referencedCode ?? "Ver factura"}
                </Link>
              </p>
            </div>
          ) : null}
          <div>
            <p className="text-muted-foreground">Proveedor</p>
            <p className="font-medium">{invoice.supplierName}</p>
            <Link className="inline-flex min-h-9 items-center text-sm text-primary underline" href={supplierAccountHref(null, invoice)}>Ver cuenta corriente</Link>
          </div>
          <div>
            <p className="text-muted-foreground">Moneda</p>
            <p className="font-medium">{invoice.currency}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Fecha de emisión</p>
            <p className="font-medium">{formatDate(invoice.issueDate)}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Fecha de vencimiento</p>
            <p className="font-medium">{formatDate(invoice.dueDate)}</p>
          </div>
        </div>

        <hr />

        <TableScroll>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Descripción</TableHead>
                <TableHead className="text-right">Cantidad</TableHead>
                <TableHead className="text-right">Precio</TableHead>
                <TableHead className="text-right">Desc. %</TableHead>
                <TableHead className="text-right">IVA %</TableHead>
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoice.lines.map((line) => (
                <TableRow key={line.id}>
                  <TableCell>{line.description}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatQtyFromString(line.quantity)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatUnitPriceFromString(line.unitPrice)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRatePctFromString(line.discountPct)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRatePctFromString(line.taxRate)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoneyAmount(line.lineTotal)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>

        <div className="flex justify-end gap-8 text-sm">
          <div className="text-right">
            <p className="text-muted-foreground">Subtotal</p>
            <p className="tabular-nums">{formatMoneyAmount(invoice.subtotal)}</p>
          </div>
          <div className="text-right">
            <p className="text-muted-foreground">IVA</p>
            <p className="tabular-nums">{formatMoneyAmount(invoice.taxAmount)}</p>
          </div>
          <div className="text-right">
            <p className="text-muted-foreground">
              {IIBB_PERCEPTION_LABEL_ES} ({formatRatePctFromString(invoice.iibbPerceptionRate)}%)
            </p>
            <p className="tabular-nums">{formatMoneyAmount(invoice.iibbPerceptionAmount)}</p>
          </div>
          <div className="text-right">
            <p className="font-semibold">Total</p>
            <p className="font-semibold tabular-nums">
              {formatMoneyAmount(invoice.totalAmount, invoice.currency)}
            </p>
          </div>
        </div>

        {invoice.notes && (
          <div>
            <p className="text-sm text-muted-foreground">Notas</p>
            <p className="text-sm">{invoice.notes}</p>
          </div>
        )}
      </div>

      {payable ? (
        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">Cuenta por pagar</CardTitle>
            <PayableStatusBadge status={payable.status} />
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm">
              Saldo pendiente:{" "}
              <span className="font-semibold tabular-nums">
                {formatMoneyAmount(payable.balanceDue, payable.currency)}
              </span>
              {isPositiveMoneyAmount(payable.advanceAppliedAmount)
                ? ` · Anticipo aplicado: ${formatMoneyAmount(payable.advanceAppliedAmount, payable.currency)}`
                : null}
              {Number(payable.creditedAmount) > 0
                ? ` · Créditos NC: ${formatMoneyAmount(payable.creditedAmount, payable.currency)}`
                : null}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <Link href={`/finanzas/cuentas-por-pagar/${payable.id}`}>Ver C×P</Link>
              </Button>
              {canPay ? (
                <Button asChild size="sm">
                  <Link href={`/finanzas/cuentas-por-pagar/${payable.id}/pagar`}>
                    Registrar pago
                  </Link>
                </Button>
              ) : payable.status === "OPEN" ||
                payable.status === "PARTIAL" ||
                payable.status === "OVERDUE" ? (
                <p className="text-xs text-muted-foreground w-full">
                  Finanzas o tesorería registra el pago y elige la cuenta bancaria.
                </p>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <SupplierInvoiceFiscalReference invoice={invoice} />
      <EntityDocumentsPanel
        scope={{
          kind: "company-finanzas",
          afterUploadPath: `/finanzas/facturas-proveedor/${invoiceId}`,
        }}
        linkedEntity={{ type: "SUPPLIER_INVOICE", id: invoiceId }}
        storageConfigured={storageConfigured}
        docs={invoiceAttachments}
        canEdit={canEditAttachments}
      />
    </PageShell>
  );
}
