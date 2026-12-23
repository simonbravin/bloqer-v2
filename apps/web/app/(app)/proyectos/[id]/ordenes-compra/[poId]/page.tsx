import { PurchaseOrderClosurePanel } from "@/features/procurement/components/purchase-order-closure-panel";
import { canViewApProjectArea, getPurchaseOrderClosureHistory } from "@bloqer/services";
import { purchaseEntryBlock } from "@/features/procurement/lib/purchase-entry-access";
import { IIBB_PERCEPTION_LABEL_ES } from "@bloqer/domain";
import { procurementDocumentReview } from "@bloqer/validators";
import { Suspense } from "react";
import { formatDbDate } from "@/lib/format";
import {
  formatMoneyAmount,
  formatQtyFromString,
  formatRatePctFromString,
  formatUnitPriceFromString,
  isPositiveMoneyAmount,
  isZeroRatePct,
} from "@/lib/format-money";
import { costCategoryLabelEs } from "@/lib/cost-category-colors";
import { ActionErrorBanner } from "@/components/feedback/action-error-banner";
import { redirectWithActionError } from "@/lib/procurement-action-redirect";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DataTableSection } from "@/components/ui/data-table-section";
import { TableScroll } from "@/components/ui/table-scroll";
import {
  CancelPurchaseOrderButton,
  PurchaseOrderStatusBadge,
  PurchaseReceiptListSection,
  PoBillingNextStepPanel,
  canRegisterApInvoice,
} from "@/features/procurement";
import { PurchaseOrderMobileFiche } from "@/features/procurement/components/purchase-order-mobile-fiche";
import { PurchaseOrderDocumentActions } from "@/features/procurement/components/purchase-order-document-actions";
import { PurchaseOrderNextStep } from "@/features/procurement/components/purchase-order-next-step";
import { ConfirmPurchaseOrderButton } from "@/features/procurement/components/confirm-purchase-order-button";
import { PurchaseOrderApprovalActions } from "@/features/procurement/components/purchase-order-approval-actions";
import { AuthorizeAndCommitPoButton } from "@/features/procurement/components/authorize-and-commit-po-button";
import { PurchaseOrderVarianceReadout } from "@/features/procurement/components/purchase-order-variance-readout";
import { PoLineBudgetRef } from "@/features/procurement/components/po-line-budget-ref";
import { SupplierInvoiceTable } from "@/features/ap";
import type { SupplierInvoiceListItem } from "@/features/ap";
import { receiptQuantitySummary } from "@/features/procurement/lib/receipt-quantities";
import { receiptReadFailure } from "@/features/procurement/components/receipt-read-failure";
import type { PurchaseReceiptListItem } from "@/features/procurement";
import { EntityDocumentsPanel } from "@/features/documents";
import { getCurrentUser } from "@/lib/auth";
import { isStorageConfigured } from "@bloqer/config";
import {
  canApprovePurchaseOrders,
  canAuthorizeAndCommitPo,
  getPurchaseOrderApprovalAvailability,
  willApproveAutoConfirmPo,
  canEditPurchaseOrders,
  canEditPurchaseReceipts,
  getCompanyProcurementSettingsForProject,
  getPurchaseOrderBillingSummary,
  getPurchaseOrderById,
  getProjectShellInfo,
  getTenantModuleGate,
  listEntityDocuments,
  listReceiptsByPurchaseOrder,
  listSupplierInvoicesByPurchaseOrder,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProcessStepper } from "@/components/ui/process-stepper";
import { ScrollToElement } from "@/components/navigation/scroll-to-element";
import { ProcurementAmberCallout } from "@/features/procurement/components/procurement-amber-callout";
import { procurementActionBtnClass, procurementAmberBannerClass } from "@/features/procurement/lib/procurement-ui";
import { purchaseOrderProcessSteps } from "@/features/procurement/lib/purchase-order-process-steps";
import {
  submitPurchaseOrderAction,
} from "@/app/(app)/proyectos/[id]/ordenes-compra/actions";
import { Button } from "@/components/ui/button";
import { ProcurementSubmitButton } from "@/features/procurement/components/procurement-submit-button";
import { varianceJustificationReasonEs } from "@bloqer/services/purchase-variance-pure";

interface PageProps {
  params: Promise<{ id: string; poId: string }>;
  searchParams: Promise<{ invoiceError?: string; actionError?: string; siguiente?: string }>;
}

export default async function OrdenCompraDetailPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id, poId } = await params;
  const sp = await searchParams;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let order, receipts, billing, linkedInvoices, project;
  let billingAvailable = true;
  let invoicesAvailable = true;
  let billingWarning = "La información de facturación y pagos no está disponible para tu acceso o configuración. No se puede comprobar el saldo de esta OC.";
  let invoicesWarning = "Los comprobantes vinculados no están disponibles para tu acceso o configuración.";
  try {
    [order, receipts, project] = await Promise.all([
      getPurchaseOrderById(poId, ctx),
      listReceiptsByPurchaseOrder(poId, ctx),
      getProjectShellInfo(id, ctx),
    ]);
  } catch (err) {
    if (err instanceof ServiceError && err.code === "NOT_FOUND") notFound();
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
    if (err instanceof ServiceError && err.code === "CONFLICT") return receiptReadFailure(err, id);
    throw err;
  }

  if (order.projectId !== id) notFound();
  const orderCtx = { ...ctx, companyId: order.companyId };
  const [procurementSettings, gate] = await Promise.all([
    getCompanyProcurementSettingsForProject(id, orderCtx),
    getTenantModuleGate(orderCtx),
  ]);
  const review = procurementDocumentReview(order);
  const orderSummary = `${order.supplierName} · ${order.currency} ${formatMoneyAmount(order.totalAmount)}`;

  // An unreadable AP source is unknown, never an empty billing result.
  billing = {
    currency: order.currency,
    receivedAmount: "0",
    invoicedAmount: "0",
    draftReservedAmount: "0",
    paidAmount: "0",
    allIssuedInvoicesSettled: false,
    allReceivedAmountIssued: false,
    allReceivedInvoiceLinesIssued: false,
    pendingToInvoice: "0",
    pendingInvoiceLineIds: [],
    hasReceivedQuantity: false,
    draftInvoiceCount: 0,
    unlinkedInvoiceCount: 0,
    openDraftInvoiceId: null,
    lineMatches: [],
    matchWarningCount: 0,
  };
  linkedInvoices = [] as Awaited<ReturnType<typeof listSupplierInvoicesByPurchaseOrder>>;
  try {
    billing = await getPurchaseOrderBillingSummary(poId, orderCtx, { includeDraftAction: true });
  } catch (err) {
    if (!(err instanceof ServiceError && ["FORBIDDEN", "VALIDATION", "CONFLICT"].includes(err.code))) throw err;
    billingAvailable = false;
    if (err.code !== "FORBIDDEN") billingWarning = err.message;
  }
  try {
    linkedInvoices = await listSupplierInvoicesByPurchaseOrder(poId, orderCtx);
  } catch (err) {
    if (!(err instanceof ServiceError && ["FORBIDDEN", "VALIDATION", "CONFLICT"].includes(err.code))) throw err;
    invoicesAvailable = false;
    if (err.code !== "FORBIDDEN") invoicesWarning = err.message;
  }

  const poAttachments = await listEntityDocuments("PURCHASE_ORDER", poId, orderCtx, { projectId: id });
  const storageConfigured = isStorageConfigured();
  const projectActive = project.status === "ACTIVE";
  const hasOrderEditRole = canEditPurchaseOrders(current.tenantCtx.roles);
  // Document uploads also support planning in draft projects.
  const canEditAttachments = (projectActive || project.status === "DRAFT") && hasOrderEditRole;

  const isDraft = order.status === "DRAFT";
  const isCancelled = order.status === "CANCELLED";
  const isSubmitted = order.status === "SUBMITTED";
  const isApproved = order.status === "APPROVED";
  const closureHistory = await getPurchaseOrderClosureHistory(poId, orderCtx);
  const isReceivable = !order.balanceClosure && ["CONFIRMED", "PARTIALLY_RECEIVED"].includes(order.status);
  // Match the selector and the deep link when a historical order has multiple drafts.
  const draftReceipt = receipts.filter((r) => r.status === "DRAFT")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))[0];
  const canReviewPo = projectActive && canApprovePurchaseOrders(current.tenantCtx.roles);
  // D-155 reuses the original approval policy even after the order is confirmed.
  // D-107 also evaluates this policy before a draft can commit on submission.
  const approvalAvailability = getPurchaseOrderApprovalAvailability(procurementSettings, { ...order, status: "SUBMITTED" }, ctx);
  const closureCandidate = projectActive && ctx.roles.some(r => r === "OWNER" || r === "ADMIN") &&
    (isReceivable || !!order.balanceClosure);
  const hasApAccess = gate.isEnabled("AP") && canViewApProjectArea(ctx.roles);
  const canManageClosure = closureCandidate && hasApAccess && approvalAvailability.canApprove;
  const canEditPo = projectActive && hasOrderEditRole;
  const editBlock = isDraft && canEditPo ? purchaseEntryBlock(gate) : null;
  const canReceive = projectActive && canEditPurchaseReceipts(current.tenantCtx.roles);
  const willAutoConfirm = approvalAvailability.canApprove && willApproveAutoConfirmPo(procurementSettings, order);
  const approvalReview = { ...review, willAutoConfirm };
  const showAuthorizeAndCommit =
    projectActive &&
    canAuthorizeAndCommitPo(procurementSettings, order, ctx) &&
    // Avoid dual CTAs on SUBMITTED when D-107 already turns Aprobar into commit.
    !(isSubmitted && willAutoConfirm);
  const canEditAp = projectActive && canRegisterApInvoice(current.tenantCtx.roles);
  const showBilling = ["CONFIRMED", "PARTIALLY_RECEIVED", "RECEIVED"].includes(order.status);
  const canInvoiceNow =
    showBilling &&
    !isCancelled &&
    billing.pendingInvoiceLineIds.length > 0;
  const highlightBilling = projectActive && canInvoiceNow && sp.siguiente === "facturar";
  const billingPanel =
    billingAvailable && showBilling && !isCancelled ? (
      <PoBillingNextStepPanel
        projectId={id}
        purchaseOrderId={poId}
        billing={billing}
        hasPendingLines={canInvoiceNow}
        projectActive={projectActive}
        canEditAp={canEditAp}
        errorReturnPath={`/proyectos/${id}/ordenes-compra/${poId}`}
        highlighted={highlightBilling}
      />
    ) : null;
  const showReceiptQty = showBilling;
  const showDiscountCol = order.lines.some((l) => !isZeroRatePct(l.discountPct));
  const linesNeedingJustification = order.lines
    .filter(
      (l) =>
        !l.varianceJustification?.trim() &&
        (l.varianceTier === "UNIT_MISMATCH" ||
          l.varianceTier === "NO_BUDGET_BASELINE" ||
          l.varianceTier === "NOTE_REQUIRED" ||
          l.varianceTier === "EXTRA_APPROVAL"),
    )
    .map((l) => `${l.description} (${varianceJustificationReasonEs(l.varianceTier)})`);
  const globalRefLines = order.lines.filter((l) => l.budgetRefKind === "GLOBAL_PARTIDA");
  const canCancel =
    !order.balanceClosure && !isCancelled && canEditPo && !["PARTIALLY_RECEIVED", "RECEIVED"].includes(order.status);
  const hasIssuedInvoice = isPositiveMoneyAmount(billing.invoicedAmount);
  const invoiceSettled = billingAvailable && billing.allReceivedInvoiceLinesIssued;
  // Services resolve outstanding payables, including credit-note settlement (D-112/D-115).
  const fullyPaid = billingAvailable && billing.allIssuedInvoicesSettled === true;
  const actionBtn = procurementActionBtnClass;

  const poPath = `/proyectos/${id}/ordenes-compra/${poId}`;

  const receiptItems: PurchaseReceiptListItem[] = receipts.map((r) => ({
    id: r.id,
    number: r.number,
    code: r.code,
    companyName: order.companyName,
    purchaseOrderCode: r.purchaseOrderCode,
    purchaseOrderId: r.purchaseOrderId,
    supplierName: r.supplierName,
    receiptDate: r.receiptDate,
    status: r.status,
    receivedByName: r.receivedByName,
    lineCount: r.lines.length,
    quantitySummary: receiptQuantitySummary(r.lines),
  }));

  const invoiceItems: SupplierInvoiceListItem[] = linkedInvoices.map((inv) => ({
    id: inv.id,
    code: inv.code,
    supplierName: inv.supplierName,
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    totalAmount: inv.totalAmount,
    currency: inv.currency,
    status: inv.status,
    invoiceLetter: inv.invoiceLetter,
    documentKind: inv.documentKind,
    classCode: inv.classCode,
    classLabel: inv.classLabel,
    classFamily: inv.classFamily,
  }));

  return (
    <PageShell variant="default" className="space-y-6" breadcrumbLabel={order.code}>
      <div className="flex min-w-0 flex-col gap-4 md:flex-row md:flex-wrap md:items-start md:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">
            {order.code}
            {order.companyName && <span className="block text-sm font-medium text-muted-foreground">{order.companyName}</span>}
          </h1>
          <PurchaseOrderStatusBadge status={order.status} />
        </div>
          <div key={`${poId}:${review.expectedUpdatedAt}:${willAutoConfirm}`} className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:justify-end">
            <PurchaseOrderDocumentActions projectId={id} purchaseOrderId={poId} code={order.code} />
            {hasOrderEditRole && <Button asChild variant="outline" className={actionBtn}><a href={`${poPath}/whatsapp`}>WhatsApp y seguimiento</a></Button>}
            {canEditPo && isSubmitted && <Button asChild variant="outline" className={actionBtn}><a href={`${poPath}/whatsapp/aprobacion`}>Avisar aprobación por WhatsApp</a></Button>}
            {isDraft && canEditPo && (
              <>
                {!editBlock && (
                  <Button asChild variant="outline" className={actionBtn}>
                    <Link href={`/proyectos/${id}/ordenes-compra/${poId}/editar`}>Editar</Link>
                  </Button>
                )}
                <form
                  className="w-full sm:w-auto"
                  action={async () => {
                    "use server";
                    const res = await submitPurchaseOrderAction(poId, id, approvalReview);
                    if ("error" in res) redirectWithActionError(poPath, res.error);
                    redirect(poPath);
                  }}
                >
                  <ProcurementSubmitButton
                    pendingLabel="Enviando…"
                    className={actionBtn}
                    variant={showAuthorizeAndCommit ? "outline" : "default"}
                  >
                    Enviar a aprobación
                  </ProcurementSubmitButton>
                </form>
                {showAuthorizeAndCommit ? (
                  <AuthorizeAndCommitPoButton
                    poId={poId}
                    projectId={id}
                    review={review}
                    orderSummary={orderSummary}
                    className={actionBtn}
                  />
                ) : null}
              </>
            )}
            {projectActive && isSubmitted && (approvalAvailability.canApprove || approvalAvailability.canReturn) && (
              <PurchaseOrderApprovalActions
                poId={poId}
                projectId={id}
                review={approvalReview}
                orderSummary={orderSummary}
                approveVariant={showAuthorizeAndCommit ? "outline" : "default"}
                canApprove={approvalAvailability.canApprove}
                canReturn={approvalAvailability.canReturn}
              />
            )}
            {isSubmitted && showAuthorizeAndCommit ? (
              <AuthorizeAndCommitPoButton poId={poId} projectId={id} review={review} orderSummary={orderSummary} className={actionBtn} />
            ) : null}
            {isApproved && canEditPo && (
              <ConfirmPurchaseOrderButton poId={poId} projectId={id} review={review} orderSummary={orderSummary} currency={order.currency} initialFxRate={order.fxRate} className={actionBtn} />
            )}
            {isReceivable && canReceive && (
              <Button asChild className={actionBtn} data-testid="po-register-receipt">
                <Link
                  href={
                    draftReceipt
                      ? `/proyectos/${id}/recepciones/${draftReceipt.id}`
                      : `/proyectos/${id}/ordenes-compra/${poId}/recepciones/nueva`
                  }
                >
                  {draftReceipt ? "Continuar recepción" : "Registrar recepción"}
                </Link>
              </Button>
            )}
            {canCancel && (
              <CancelPurchaseOrderButton poId={poId} projectId={id} review={review} orderSummary={orderSummary} className={actionBtn} />
            )}
          </div>
      </div>

      <p className="text-sm text-muted-foreground">
        Proveedor: <span className="font-medium text-foreground">{order.supplierName}</span>
        {order.purchaseRequestId ? (
          <>
            {" · "}
            <Link href={`/proyectos/${id}/solicitudes-compra/${order.purchaseRequestId}`} className="underline">
              Ver solicitud de origen
            </Link>
          </>
        ) : null}
      </p>

      {!order.balanceClosure && <ProcessStepper
        aria-label="Progreso de la orden de compra"
        steps={purchaseOrderProcessSteps({
          status: order.status,
          hasReceivedQuantity: billing.hasReceivedQuantity,
          invoiceSettled,
          hasIssuedInvoice,
          fullyPaid,
          approvedAt: order.approvedAt,
          confirmedAt: order.confirmedAt,
          // Returned-to-draft then cancelled: was past Borrador at least once.
          leftDraft: Boolean(order.returnedAt),
        }).filter((step) => billingAvailable || !["invoice", "pay"].includes(step.id))}
      />}

      {!projectActive && (
        <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">
          La obra no está activa. Podés consultar esta orden de compra.
        </p>
      )}
      {projectActive && !order.balanceClosure && <PurchaseOrderNextStep status={order.status} paymentSettled={fullyPaid && invoiceSettled} />}
      <PurchaseOrderClosurePanel order={order} history={closureHistory} canManage={canManageClosure} />
      {closureCandidate && !canManageClosure && (
        <p className={procurementAmberBannerClass} role="status">
          {!hasApAccess
            ? "Para cerrar o reabrir el saldo necesitás acceso a Cuentas por pagar."
            : approvalAvailability.approvalBlockedReason ?? "La política de aprobación impide cerrar o reabrir este saldo."}
        </p>
      )}

      <ActionErrorBanner message={sp.actionError} />
      <ActionErrorBanner message={sp.invoiceError} />
      {isDraft && canEditPo && willAutoConfirm && (
        <p className={procurementAmberBannerClass} role="status">
          Al enviar a aprobación, la política actual también confirma la orden y compromete el costo de {order.currency} {formatMoneyAmount(order.totalAmount)}.
        </p>
      )}
      {isSubmitted && canReviewPo && approvalAvailability.approvalBlockedReason ? (
        <p className={procurementAmberBannerClass} role="status">
          {approvalAvailability.approvalBlockedReason}
        </p>
      ) : null}
      {editBlock ? (
        <p role="status" className={procurementAmberBannerClass}>
          {editBlock}
          {linesNeedingJustification.length > 0 && ` Justificación pendiente en ${linesNeedingJustification.join("; ")}.`}
        </p>
      ) : isDraft && canEditPo && linesNeedingJustification.length > 0 ? (
        <ProcurementAmberCallout>
          <p>
            Justificación pendiente en{" "}
            {linesNeedingJustification.join("; ")}. Completá <strong>Justificación desvío</strong> en{" "}
            <Link href={`/proyectos/${id}/ordenes-compra/${poId}/editar`} className="underline">
              Editar
            </Link>
            .
          </p>
        </ProcurementAmberCallout>
      ) : isDraft && canEditPo && globalRefLines.length > 0 ? (
        <ProcurementAmberCallout>
          <p>
            {globalRefLines.length === 1 ? "La línea" : "Las líneas"}{" "}
            {globalRefLines.map((l) => l.description).join("; ")} no tienen $/u comparable: la
            partida está en <strong>global</strong>. No hay desvío unitario que justifique. Para ver
            un referencial, en{" "}
            <Link href={`/proyectos/${id}/ordenes-compra/${poId}/editar`} className="underline">
              Editar
            </Link>{" "}
            elegí un <strong>Insumo APU</strong>
            {globalRefLines[0]?.suggestedApu
              ? ` (p. ej. ${globalRefLines[0].suggestedApu.description})`
              : ""}
            .
          </p>
        </ProcurementAmberCallout>
      ) : null}

      {billingPanel}
      {!billingAvailable ? <p className={procurementAmberBannerClass} role="status">{billingWarning}</p> : null}
      {highlightBilling ? <ScrollToElement id="facturar" /> : null}

      <PurchaseOrderMobileFiche
        order={order}
        projectCode={project.code}
        projectName={project.name}
        documents={
          <EntityDocumentsPanel
            scope={{ kind: "project", projectId: id }}
            linkedEntity={{ type: "PURCHASE_ORDER", id: poId }}
            storageConfigured={storageConfigured}
            docs={poAttachments}
            canEdit={canEditAttachments}
          />
        }
      />

      <div className="hidden md:block rounded-lg border bg-card p-6 space-y-4">
        <div className="grid grid-cols-2 gap-4 text-sm [&>div]:min-w-0 [&_p]:break-words">
          <div>
            <p className="text-muted-foreground">Proveedor</p>
            <p className="font-medium">{order.supplierName}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Moneda</p>
            <p className="font-medium">{order.currency}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Fecha de emisión</p>
            <p className="font-medium">{formatDbDate(order.issueDate)}</p>
          </div>
          {order.expectedDeliveryDate && (
            <div>
              <p className="text-muted-foreground">Entrega esperada</p>
              <p className="font-medium">{formatDbDate(order.expectedDeliveryDate)}</p>
            </div>
          )}
        </div>

        <hr />

        <TableScroll stickyFirstColumn>
          <Table aria-label="Líneas de la orden de compra">
            <TableHeader>
              <TableRow>
                <TableHead className="w-56 min-w-56 max-w-56">Descripción</TableHead>
                <TableHead>EDT</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead className="text-right">Unidad</TableHead>
                <TableHead className="text-right">Cant.</TableHead>
                {showReceiptQty && (
                  <>
                    <TableHead className="text-right">Recibido</TableHead>
                    <TableHead className="text-right">Pendiente</TableHead>
                  </>
                )}
                <TableHead className="text-right">Precio unit.</TableHead>
                {showDiscountCol && <TableHead className="text-right">Desc. %</TableHead>}
                <TableHead className="text-right">Ref. presup.</TableHead>
                <TableHead>Desvío</TableHead>
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {order.lines.map((line) => (
                <TableRow key={line.id}>
                  <TableCell className="w-56 min-w-56 max-w-56 whitespace-normal break-words">{line.description}</TableCell>
                  <TableCell className="text-muted-foreground text-xs">
                    {line.wbsNodeCode ? `${line.wbsNodeCode} — ${line.wbsNodeName}` : "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {costCategoryLabelEs(line.costType)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{line.unit || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatQtyFromString(line.quantity)}</TableCell>
                  {showReceiptQty && (
                    <>
                      <TableCell className="text-right tabular-nums">
                        {formatQtyFromString(line.receivedQuantity)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatQtyFromString(line.remainingQuantity)}
                      </TableCell>
                    </>
                  )}
                  <TableCell className="text-right tabular-nums">
                    {formatUnitPriceFromString(line.unitPrice)}
                  </TableCell>
                  {showDiscountCol && (
                    <TableCell className="text-right tabular-nums">
                      {formatRatePctFromString(line.discountPct)}
                    </TableCell>
                  )}
                  <TableCell className="text-right text-muted-foreground">
                    <PoLineBudgetRef
                      unitCost={line.budgetUnitCostSnapshot}
                currency={line.budgetCurrency}
                      unit={line.budgetUnit}
                      refKind={line.budgetRefKind}
                      suggestedApu={line.suggestedApu}
                    />
                  </TableCell>
                  <TableCell>
                    <PurchaseOrderVarianceReadout
                      variancePct={line.variancePct}
              currencyComparable={line.currencyComparable}
                      varianceTier={line.varianceTier}
                      justification={line.varianceJustification}
                      refKind={line.budgetRefKind}
                    />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoneyAmount(line.lineTotal, order.currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>

        <div className="flex flex-wrap justify-end gap-x-8 gap-y-4 rounded-lg bg-muted/30 p-4 text-sm [&>div]:min-w-0 [&_p]:break-words">
          <div className="text-right">
            <p className="text-muted-foreground">Subtotal</p>
            <p className="tabular-nums">{formatMoneyAmount(order.subtotal, order.currency)}</p>
          </div>
          <div className="text-right">
            <p className="text-muted-foreground">IVA</p>
            <p className="tabular-nums">{formatMoneyAmount(order.taxAmount, order.currency)}</p>
          </div>
          <div className="text-right">
            <p className="text-muted-foreground">
              {IIBB_PERCEPTION_LABEL_ES} ({formatRatePctFromString(order.iibbPerceptionRate)}%)
            </p>
            <p className="tabular-nums">{formatMoneyAmount(order.iibbPerceptionAmount, order.currency)}</p>
          </div>
          <div className="text-right">
            <p className="font-semibold">Total</p>
            <p className="font-semibold tabular-nums">
              {formatMoneyAmount(order.totalAmount, order.currency)}
            </p>
          </div>
        </div>

        {order.notes && (
          <div>
            <p className="text-sm text-muted-foreground">Notas</p>
            <p className="text-sm">{order.notes}</p>
          </div>
        )}
      </div>

      <DataTableSection
        title="Recepciones"
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href={`/proyectos/${id}/recepciones`}>Ver todas las recepciones</Link>
          </Button>
        }
      >
        <Suspense fallback={null}>
          <PurchaseReceiptListSection receipts={receiptItems} projectId={id} />
        </Suspense>
      </DataTableSection>

      {invoicesAvailable ? <DataTableSection title="Facturas vinculadas">
        <SupplierInvoiceTable
          invoices={invoiceItems}
          hrefPrefix={hasApAccess ? `/proyectos/${id}/facturas-proveedor` : null}
        />
      </DataTableSection> : null}
      {!invoicesAvailable ? <p className={procurementAmberBannerClass} role="status">{invoicesWarning}</p> : null}

      <div className="hidden md:block">
        <EntityDocumentsPanel
          scope={{ kind: "project", projectId: id }}
          linkedEntity={{ type: "PURCHASE_ORDER", id: poId }}
          storageConfigured={storageConfigured}
          docs={poAttachments}
          canEdit={canEditAttachments}
        />
      </div>
    </PageShell>
  );
}
