import { SupplierInvoiceFiscalReference } from "@/features/ap/components/supplier-invoice-fiscal-reference";
import { SupplierInvoiceReplacementForm } from "@/features/ap/components/supplier-invoice-replacement-form";
import { formatDate } from "@/lib/format";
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
import { formatInvoiceLetterBadge, IIBB_PERCEPTION_LABEL_ES, can, fiscalDocumentKindLabel } from "@bloqer/domain";
import { DocumentClassBadge } from "@/features/finance/components/document-class-badge";
import { FiscalDocumentKindBadge } from "@/features/finance/components/fiscal-document-kind-badge";
import { EntityDocumentsPanel } from "@/features/documents";
import { getCurrentUser } from "@/lib/auth";
import { isStorageConfigured } from "@bloqer/config";
import { formatMoneyAmount, formatQtyFromString, formatRatePctFromString, formatUnitPriceFromString, isPositiveMoneyAmount } from "@/lib/format-money";
import { costCategoryLabelEs } from "@/lib/cost-category-colors";
import {
  getPayableBySupplierInvoiceId,
  getProjectOperationalMutationBlockReason,
  getProjectShellInfo,
  getPurchaseOrderCodeForApLink,
  getSupplierInvoiceById,
  getSupplierInvoicePurchaseOrderWarnings,
  listCreditDebitNotesForSupplierInvoice,
  listEntityDocuments,
  canRegisterApPayment,
  canRegularizeSupplierInvoice,
  canViewProcurementProjectArea,
  getTenantModuleGate,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import {
  issueSupplierInvoiceAction,
  cancelSupplierInvoiceAction,
  issueSupplierCreditNoteAction,
  issueSupplierDebitNoteAction,
  cancelSupplierCreditNoteAction,
} from "@/app/(app)/proyectos/[id]/facturas-proveedor/actions";
import { ConfirmActionButton } from "@/components/feedback/confirm-action-button";
import { ActionErrorBanner } from "@/components/feedback/action-error-banner";
import { Button } from "@/components/ui/button";
import { ReasonActionButton } from "@/components/feedback/reason-action-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ProcessStepper } from "@/components/ui/process-stepper";
import { supplierNoteDialogIdentity } from "@/features/ap/lib/supplier-invoice-draft-creation";
import { CreateFiscalNoteDialog } from "@/features/finance/components/create-fiscal-note-dialog";
import { RelatedFiscalNotesPanel } from "@/features/finance/components/related-fiscal-notes-panel";
import { compareDecimal } from "@bloqer/utils";
import { multiOrderPilotHref } from "@/app/(app)/ayuda/demo-factura-dos-ordenes/demo-environment";

interface PageProps {
  params: Promise<{ id: string; supplierInvoiceId: string }>;
  searchParams: Promise<{ actionError?: string }>;
}

export default async function SupplierInvoiceDetailPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id, supplierInvoiceId } = await params;
  const sp = await searchParams;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let invoice;
  let project;
  let payable = null;
  let warnings: string[] = [];
  let poCode: string | null = null;
  let relatedNotes: Awaited<ReturnType<typeof listCreditDebitNotesForSupplierInvoice>> = [];
  let referencedCode: string | null = null;
  let allocatedOrderIds: string[];
  let referencedCancelled = false;

  try {
    [invoice, project] = await Promise.all([
      getSupplierInvoiceById(supplierInvoiceId, ctx, id),
      getProjectShellInfo(id, ctx),
    ]);
    allocatedOrderIds = invoice.allocatedPurchaseOrderIds;
    payable = await getPayableBySupplierInvoiceId(supplierInvoiceId, ctx, id);
    if ((invoice.documentKind ?? "INVOICE") === "INVOICE") {
      relatedNotes = await listCreditDebitNotesForSupplierInvoice(supplierInvoiceId, ctx, id);
    }
    if (invoice.referencedSupplierInvoiceId) {
      const parent = await getSupplierInvoiceById(invoice.referencedSupplierInvoiceId, ctx, id);
      referencedCode = parent.code;
      referencedCancelled = parent.status === "CANCELLED";
      allocatedOrderIds = parent.allocatedPurchaseOrderIds;
    }
    if (invoice.purchaseOrderId) {
      warnings = await getSupplierInvoicePurchaseOrderWarnings(supplierInvoiceId, ctx);
      poCode = await getPurchaseOrderCodeForApLink(invoice.purchaseOrderId, ctx);
    }
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  if (invoice.projectId !== id) notFound();

  const invoiceAttachments = await listEntityDocuments("SUPPLIER_INVOICE", supplierInvoiceId, ctx, {
    projectId: id,
  });
  const storageConfigured = isStorageConfigured();
  const blockReason = getProjectOperationalMutationBlockReason(project.status);
  const hasApEditAccess = can(ctx.roles, "EDIT", "AP");
  const canEditAp = !blockReason && hasApEditAccess;
  const canUploadAttachments = hasApEditAccess && (project.status === "ACTIVE" || project.status === "DRAFT");

  const isDraft = invoice.status === "DRAFT";
  const isIssued = invoice.status === "ISSUED";
  const isCancelled = invoice.status === "CANCELLED";
  const kind = invoice.documentKind ?? "INVOICE";
  const isInvoice = kind === "INVOICE";
  const isCreditNote = kind === "CREDIT_NOTE";
  const isDebitNote = kind === "DEBIT_NOTE";
  const consolidated = allocatedOrderIds.length > 0;
  const cancelledConsolidatedOrigin = consolidated && referencedCancelled;
  const gate = await getTenantModuleGate(ctx);
  const canReadOrders = gate.isEnabled("PROCUREMENT") && canViewProcurementProjectArea(ctx.roles);
  const pilotHref = !referencedCancelled && canReadOrders ? multiOrderPilotHref(allocatedOrderIds, kind) : null;
  const version = invoice.updatedAt.toISOString();
  const orderByLine = new Map(invoice.orderShares.flatMap(origin => origin.invoiceLineIds.map(lineId => [lineId, origin] as const)));
  const openPayableBalance =
    payable != null && (() => {
      try {
        return compareDecimal(payable.balanceDue, "0") > 0;
      } catch {
        return false;
      }
    })();
  const canIssueNc =
    canEditAp && isIssued && isInvoice && !consolidated && payable != null && openPayableBalance;
  const canIssueNd = canEditAp && isIssued && isInvoice && !consolidated;
  const canPay =
    !blockReason &&
    gate.isEnabled("TREASURY") &&
    Boolean(payable) &&
    !isCreditNote &&
    canRegisterApPayment(current.tenantCtx.roles) &&
    (payable!.status === "OPEN" ||
      payable!.status === "PARTIAL" ||
      payable!.status === "OVERDUE");
  const showRelated =
    Boolean(invoice.purchaseOrderId && poCode) ||
    Boolean(invoice.subcontractCertificationId && invoice.subcontractId) ||
    Boolean(payable);

  const noteDialog = supplierNoteDialogIdentity(ctx, invoice.companyId, id, supplierInvoiceId);
  return (
    <PageShell variant="default" className="space-y-6" breadcrumbLabel={invoice.code}>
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
            {isDraft && (!consolidated || (isInvoice && gate.isEnabled("PROCUREMENT"))) && (
              <Button asChild variant="outline" size="sm">
                <Link href={`/proyectos/${id}/facturas-proveedor/${supplierInvoiceId}/editar`}>{consolidated ? "Editar reparto" : "Editar"}</Link>
              </Button>
            )}
            {pilotHref && ((isDraft && !isInvoice) || (isIssued && isInvoice)) && (
              <Button asChild variant="outline" size="sm">
                <Link href={pilotHref}>{isDraft ? "Editar en el piloto" : "Gestionar notas por renglón"}</Link>
              </Button>
            )}
            {isDraft && isInvoice && (!consolidated || gate.isEnabled("PROCUREMENT")) && (
              <ConfirmActionButton label="Emitir factura" title={`Emitir ${invoice.code}`} variant="default"
                description="Se emite el comprobante y se crea la cuenta por pagar. Este paso no registra un pago."
                confirmLabel="Emitir factura" action={issueSupplierInvoiceAction.bind(null, supplierInvoiceId, id, version)} />
            )}
            {isDraft && isCreditNote && !cancelledConsolidatedOrigin && (
              <ConfirmActionButton label="Emitir nota de crédito" title={`Emitir ${invoice.code}`} variant="default"
                description="Se aplica el crédito al saldo de la factura de referencia, sin movimiento de caja."
                confirmLabel="Emitir nota de crédito" action={issueSupplierCreditNoteAction.bind(null, supplierInvoiceId, id, version)} />
            )}
            {isDraft && isDebitNote && !cancelledConsolidatedOrigin && (
              <ConfirmActionButton label="Emitir nota de débito" title={`Emitir ${invoice.code}`} variant="default"
                description="Se emite la nota y se crea una cuenta por pagar adicional, sin movimiento de caja."
                confirmLabel="Emitir nota de débito" action={issueSupplierDebitNoteAction.bind(null, supplierInvoiceId, id, version)} />
            )}
            {canIssueNc ? (
              <CreateFiscalNoteDialog
                key={noteDialog.keyFor("CREDIT_NOTE")}
                kind="CREDIT_NOTE"
                parentInvoiceId={supplierInvoiceId}
                parentCode={invoice.code}
                currency={invoice.currency}
                openBalance={payable!.balanceDue}
                scope={{ type: "project-ap", projectId: id }}
                supplierActor={noteDialog.actor}
                supplierCompanyId={invoice.companyId}
              />
            ) : null}
            {canIssueNd ? (
              <CreateFiscalNoteDialog
                key={noteDialog.keyFor("DEBIT_NOTE")}
                kind="DEBIT_NOTE"
                parentInvoiceId={supplierInvoiceId}
                parentCode={invoice.code}
                currency={invoice.currency}
                scope={{ type: "project-ap", projectId: id }}
                supplierActor={noteDialog.actor}
                supplierCompanyId={invoice.companyId}
              />
            ) : null}
            {(isDraft || isIssued) && !isCancelled && (
              <ReasonActionButton label="Anular" title={`Anular ${invoice.code}`} confirmLabel="Anular comprobante"
                requiresReason={isIssued}
                description="La anulación conserva el documento y revierte su efecto financiero cuando los controles lo permiten."
                action={isCreditNote ? cancelSupplierCreditNoteAction.bind(null, supplierInvoiceId, id) : cancelSupplierInvoiceAction.bind(null, supplierInvoiceId, id)} />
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
            {invoice.status === "CANCELLED" ? "Comprobante anulado. Su efecto sobre la cuenta por pagar fue revertido."
              : isDraft && cancelledConsolidatedOrigin ? "La factura de referencia está anulada. Este borrador se puede anular."
              : isCreditNote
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
      {blockReason && <p className="text-sm text-muted-foreground">{blockReason}</p>}

      {(invoice.originalInvoice || invoice.replacementInvoice) && (
        <section aria-label="Regularización histórica" className="space-y-3 rounded-lg border bg-card p-4 text-sm">
          <h2 className="font-medium">Regularización histórica</h2>
          {invoice.originalInvoice && <div>
            <Link className="text-primary underline" href={`/proyectos/${id}/facturas-proveedor/${invoice.originalInvoice.id}`}>
              Factura original {invoice.originalInvoice.code}
            </Link>
            <p>Motivo de la corrección · {invoice.replacementReason}</p>
            <p>Documento de respaldo · {invoice.replacementEvidence}</p>
          </div>}
          {invoice.replacementInvoice && <div>
            <Link className="text-primary underline" href={`/proyectos/${id}/facturas-proveedor/${invoice.replacementInvoice.id}`}>
              Factura de reemplazo {invoice.replacementInvoice.code}
            </Link>
            <p>Motivo de la corrección · {invoice.replacementInvoice.reason}</p>
            <p>Documento de respaldo · {invoice.replacementInvoice.evidence}</p>
          </div>}
        </section>
      )}
      {!blockReason && isInvoice && (isIssued || (isCancelled && (payable || invoice.originalInvoice))) &&
        !invoice.subcontractCertificationId && !invoice.replacementInvoice && gate.isEnabled("PROCUREMENT") &&
        canRegularizeSupplierInvoice(ctx.roles) && <SupplierInvoiceReplacementForm projectId={id} originalId={supplierInvoiceId}
          expectedVersion={version} issued={isIssued} />}

      <RelatedFiscalNotesPanel
        notes={relatedNotes}
        hrefFor={(noteId) => `/proyectos/${id}/facturas-proveedor/${noteId}`}
      />

      {showRelated ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Relacionados</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {invoice.purchaseOrderId && poCode ? canReadOrders ? (
              <Button asChild variant="outline" size="sm">
                <Link href={`/proyectos/${id}/ordenes-compra/${invoice.purchaseOrderId}`}>
                  Ver OC {poCode}
                </Link>
              </Button>
            ) : <span className="self-center text-sm font-medium">{poCode}</span> : null}
            {invoice.subcontractCertificationId && invoice.subcontractId ? (
              <Button asChild variant="outline" size="sm">
                <Link
                  href={`/proyectos/${id}/subcontratos/${invoice.subcontractId}/certificaciones/${invoice.subcontractCertificationId}`}
                >
                  Ver {invoice.subcontractCertificationCode ?? "certificación SC"}
                </Link>
              </Button>
            ) : null}
            {payable ? (
              <Button asChild variant="outline" size="sm">
                <Link href={`/proyectos/${id}/cuentas-por-pagar/${payable.id}`}>Ver C×P</Link>
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {warnings.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/20 px-4 py-3 text-sm text-amber-900 dark:text-amber-200 space-y-1">
          <p className="font-medium">Advertencias de conciliación con la OC</p>
          <ul className="list-disc list-inside text-xs space-y-1">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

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
                  href={`/proyectos/${id}/facturas-proveedor/${invoice.referencedSupplierInvoiceId}`}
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
            <Link className="inline-flex min-h-9 items-center text-sm text-primary underline" href={supplierAccountHref(id, invoice)}>Ver cuenta corriente</Link>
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

        {invoice.orderShares.length > 0 && <section aria-label="Reparto por orden de compra" className="space-y-2">
          <h3 className="font-medium">Reparto por orden de compra</h3>
          <ul className="space-y-1 text-sm">
            {invoice.orderShares.map(row => <li key={row.purchaseOrderId} className="flex flex-wrap gap-x-4 gap-y-1">
              {canReadOrders ? <Link className="font-medium text-primary underline" href={`/proyectos/${id}/ordenes-compra/${row.purchaseOrderId}`}>{row.code}</Link> : <strong>{row.code}</strong>}
              <span>Neto {formatMoneyAmount(row.subtotal, invoice.currency)}</span>
              <span>Percepción {formatMoneyAmount(row.perceptionAmount, invoice.currency)}</span>
            </li>)}
          </ul>
        </section>}
        <TableScroll>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Descripción</TableHead>
                <TableHead>Tipo</TableHead>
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
                  <TableCell>{line.description}{orderByLine.has(line.id) &&
                    <span className="block text-xs text-muted-foreground">{orderByLine.get(line.id)?.code}</span>}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {costCategoryLabelEs(line.costType)}
                  </TableCell>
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
                <Link href={`/proyectos/${id}/cuentas-por-pagar/${payable.id}`}>
                  Ver C×P
                </Link>
              </Button>
              {canPay ? (
                <Button asChild size="sm">
                  <Link href={`/proyectos/${id}/cuentas-por-pagar/${payable.id}/pagar`}>
                    Registrar pago
                  </Link>
                </Button>
              ) : !blockReason && (payable.status === "OPEN" ||
                payable.status === "PARTIAL" ||
                payable.status === "OVERDUE") ? (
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
        scope={{ kind: "project", projectId: id }}
        linkedEntity={{ type: "SUPPLIER_INVOICE", id: supplierInvoiceId }}
        storageConfigured={storageConfigured}
        docs={invoiceAttachments}
        canEdit={canUploadAttachments}
      />
    </PageShell>
  );
}
