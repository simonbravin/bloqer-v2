import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableScroll } from "@/components/ui/table-scroll";
import { PurchaseRequestStatusBadge } from "@/features/procurement/components/purchase-request-status-badge";
import { PurchaseOrderStatusBadge } from "@/features/procurement/components/purchase-order-status-badge";
import { PurchaseOrderNextStep } from "@/features/procurement/components/purchase-order-next-step";
import { AwardedOrders, PurchaseRequestAwardScope } from "@/features/procurement/components/purchase-request-award-feedback";
import { ProcurementQuotesSection } from "@/features/procurement/components/procurement-quotes-section";
import { can } from "@bloqer/domain";
import { productCalendarDateUtc } from "@bloqer/utils";
import { procurementDocumentReview } from "@bloqer/validators";
import type { SupplierOption } from "@/features/procurement";
import { getCurrentUser } from "@/lib/auth";
import { formatDate, formatDbDate } from "@/lib/format";
import { formatMoneyAmount, formatQtyFromString } from "@/lib/format-money";
import { PoLineBudgetRef } from "@/features/procurement/components/po-line-budget-ref";
import { submitPurchaseRequestAction, cancelPurchaseRequestAction } from "../actions";
import {
  canEditPurchaseRequests,
  canManageProcurementQuotes,
  canViewProcurementProjectArea,
  getCompanyProcurementSettings,
  getProjectShellInfo,
  getTenantModuleGate,
  getPurchaseRequestById,
  getPurchaseRequestPoLinks,
  listEntityDocuments,
  listProcurementQuotesDetailedForRequest,
  listProcurementSuppliers,
  ServiceError,
} from "@bloqer/services";
import { PurchaseRequestDetailMobileSections } from "@/features/procurement/components/purchase-request-detail-mobile-sections";
import { PurchaseRequestReturnActions } from "@/features/procurement/components/purchase-request-return-actions";
import { procurementActionBtnClass, procurementAmberBannerClass } from "@/features/procurement/lib/procurement-ui";
import { ActionErrorBanner } from "@/components/feedback/action-error-banner";
import { redirectWithActionError } from "@/lib/procurement-action-redirect";
import { PageShell } from "@/components/layout/page-shell";
import { toContactPickerOption } from "@/lib/searchable-options";
import { Button } from "@/components/ui/button";
import { ProcurementSubmitButton } from "@/features/procurement/components/procurement-submit-button";
import { EntityDocumentsPanel } from "@/features/documents";
import { ProcessStepper } from "@/components/ui/process-stepper";
import { purchaseRequestProcessSteps } from "@/features/procurement/lib/purchase-request-process-steps";
import { purchaseRequestWbsLabel } from "@/features/procurement/lib/purchase-request-wbs-label";
import { isStorageConfigured, supplierQuoteLinksEnabled } from "@bloqer/config";
import { listSupplierQuoteInvitations } from "@bloqer/services";
import { SupplierQuoteInvitationsPanel } from "@/features/procurement/components/supplier-quote-invitations-panel";

interface PageProps {
  params: Promise<{ id: string; prId: string }>;
  searchParams: Promise<{ actionError?: string }>;
}

export default async function SolicitudCompraDetailPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id, prId } = await params;
  const sp = await searchParams;
  const prPath = `/proyectos/${id}/solicitudes-compra/${prId}`;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let pr;
  try {
    pr = await getPurchaseRequestById(prId, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  if (pr.projectId !== id) notFound();

  const project = await getProjectShellInfo(id, ctx);
  const active = project.status === "ACTIVE";
  const canEditPr = active && canEditPurchaseRequests(ctx.roles);
  const canOpenOrder = canViewProcurementProjectArea(ctx.roles);
  const managesQuotes = canOpenOrder && canManageProcurementQuotes(ctx.roles);
  const canQuote = active && managesQuotes && pr.status === "SUBMITTED";
  let quotes;
  let linkedOrders: Awaited<ReturnType<typeof getPurchaseRequestPoLinks>>["activeOrders"] = [];
  let hasAnyPo;
  let awardedLineCount = 0;
  let totalLineCount = 0;
  try {
    const [quoteRows, poLinks] = await Promise.all([
      canOpenOrder ? listProcurementQuotesDetailedForRequest(prId, ctx) : [],
      getPurchaseRequestPoLinks(prId, ctx),
    ]);
    quotes = quoteRows;
    linkedOrders = poLinks.activeOrders;
    hasAnyPo = poLinks.hasAny;
    awardedLineCount = poLinks.awardedLineCount;
    totalLineCount = poLinks.totalLineCount;
  } catch (err) {
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
    throw err;
  }
  const supplierLinksEnabled = supplierQuoteLinksEnabled() && managesQuotes;
  const supplierInvitations = supplierLinksEnabled ? await listSupplierQuoteInvitations(prId, ctx) : [];
  const frozenQuoteIds = [
    ...new Set(linkedOrders.map((o) => o.selectedProcurementQuoteId).filter((qid): qid is string => Boolean(qid))),
  ];

  let suppliers: SupplierOption[] = [];
  const takenSuppliers = new Set<string>();
  let activeOffers = 0;
  const visibleQuotes = quotes.map(({ supplierContactId, ...quote }) => {
    if (["DRAFT", "RECEIVED", "SELECTED"].includes(quote.status)) {
      activeOffers++;
      takenSuppliers.add(supplierContactId);
    }
    return quote;
  });
  let canCreateSupplier = false;
  let minQuotesRequired = 0;
  let maxReached = false;
  if (canQuote) {
    const [suppliersResult, policy, gate] = await Promise.all([
      listProcurementSuppliers(id, { ...ctx, companyId: pr.companyId }),
      getCompanyProcurementSettings(pr.companyId, ctx),
      getTenantModuleGate(ctx),
    ]);
    canCreateSupplier = gate.isEnabled("DIRECTORY") && can(ctx.roles, "EDIT", "DIRECTORY");
    suppliers = suppliersResult.filter((s) => !takenSuppliers.has(s.id)).map(toContactPickerOption);
    minQuotesRequired = policy.minQuotesRequired;
    maxReached = activeOffers >= policy.maxQuotesAllowed;
  }

  const isDraft = pr.status === "DRAFT";
  const review = procurementDocumentReview(pr);
  const canReturnToDraft =
    canEditPr &&
    pr.status === "SUBMITTED" &&
    !pr.hasQuoteHistory &&
    quotes.length === 0 &&
    linkedOrders.length === 0 &&
    awardedLineCount === 0;
  const onlyDrafts = linkedOrders.length > 1 && linkedOrders.every(order => order.status === "DRAFT");
  const showQuotes = canOpenOrder && (quotes.length > 0 || ["SUBMITTED", "QUOTE_SELECTED", "COMPLETED"].includes(pr.status));
  const storageConfigured = isStorageConfigured();
  const prAttachments = await listEntityDocuments("PURCHASE_REQUEST", prId, ctx, { projectId: id });
  const canAttach = active || project.status === "DRAFT";
  const canEditAttachments = canAttach && (canEditPurchaseRequests(ctx.roles) || managesQuotes);
  const canEditQuoteAttachments = canAttach && managesQuotes && pr.status !== "COMPLETED";

  const quoteAttachments = showQuotes
    ? await Promise.all(
        quotes.map(async (q) => ({
          quoteId: q.id,
          supplierName: q.supplierName,
          docs: await listEntityDocuments("PROCUREMENT_QUOTE", q.id, ctx, { projectId: id }),
        })),
      )
    : [];

  return (
    <PurchaseRequestAwardScope key={`${ctx.tenantId}:${ctx.actorUserId}:${pr.companyId}:${id}:${prId}:${canOpenOrder}`}>
    <PageShell variant="default" className="space-y-4" breadcrumbLabel={pr.code}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 flex-wrap">
          <h1 className="text-2xl font-bold tracking-tight">{pr.code}</h1>
          <PurchaseRequestStatusBadge status={pr.status} />
          <span className="break-words text-sm text-muted-foreground">
            {[pr.companyName, project.name].filter(Boolean).join(" · ")}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {isDraft && canEditPr && (
            <>
              <Button asChild variant="outline" className={procurementActionBtnClass}>
                <Link href={`${prPath}/editar`} data-testid="purchase-request-edit-link">
                  Editar
                </Link>
              </Button>
              <form
                action={async () => {
                  "use server";
                  const res = await submitPurchaseRequestAction(prId, id, review);
                  if ("error" in res) redirectWithActionError(prPath, res.error);
                  redirect(prPath);
                }}
              >
                <ProcurementSubmitButton
                  pendingLabel="Enviando…"
                  className={procurementActionBtnClass}
                  data-testid="purchase-request-submit"
                >
                  Enviar solicitud
                </ProcurementSubmitButton>
              </form>
            </>
          )}
          {canReturnToDraft && <PurchaseRequestReturnActions key={review.expectedUpdatedAt} prId={prId} projectId={id} review={review} />}
          {pr.status !== "CANCELLED" && pr.status !== "COMPLETED" && canEditPr && linkedOrders.length === 0 && (
            <form
              action={async () => {
                "use server";
                const res = await cancelPurchaseRequestAction(prId, id, review);
                if ("error" in res) redirectWithActionError(prPath, res.error);
                redirect(prPath);
              }}
            >
              <ProcurementSubmitButton
                pendingLabel="Anulando…"
                variant="outline"
                className={`${procurementActionBtnClass} text-destructive`}
              >
                Anular
              </ProcurementSubmitButton>
            </form>
          )}
        </div>
      </div>

      <ProcessStepper
        aria-label="Progreso de la solicitud de compra"
        compactMobile
        steps={purchaseRequestProcessSteps({
          status: pr.status,
          submittedAt: pr.submittedAt,
          quoteCount: canOpenOrder ? quotes.length : Number(pr.hasQuoteHistory),
          hasLinkedPo: hasAnyPo,
          awardedLineCount,
          totalLineCount,
        })}
      />

      <ActionErrorBanner message={sp.actionError} />
      {!active && <p className="text-sm text-muted-foreground">Obra inactiva · Solicitud disponible para consulta.</p>}

      {isDraft && pr.returnReason ? (
        <p className={procurementAmberBannerClass}>Devuelta a borrador: {pr.returnReason}</p>
      ) : null}

      {linkedOrders.length > 0 && (
        <div className="rounded-lg border bg-muted/30 px-4 py-3 text-sm space-y-1">
          <p className="text-muted-foreground">
            Cobertura: {awardedLineCount}/{totalLineCount || pr.lines.length} ítems adjudicados
          </p>
          <AwardedOrders
            orderIds={canOpenOrder ? linkedOrders.map(order => order.id) : []}
            remaining={Math.max(0, (totalLineCount || pr.lines.length) - awardedLineCount)}
          >
            {linkedOrders.map((po) => {
              const assigned = pr.lines.filter((line) => line.awardedPurchaseOrderId === po.id);
              return (
                <li key={po.id} className="space-y-1 py-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 md:gap-2">
                    {canOpenOrder ? (
                      <Link
                        href={`/proyectos/${id}/ordenes-compra/${po.id}`}
                        className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 md:min-h-0"
                      >
                        {po.code}
                      </Link>
                    ) : (
                      <span className="font-medium">{po.code}</span>
                    )}
                    <PurchaseOrderStatusBadge status={po.status} />
                    {canOpenOrder && po.supplierName && (
                      <span className="min-w-0 font-medium [overflow-wrap:anywhere] max-md:order-last max-md:basis-full">{po.supplierName}</span>
                    )}
                    {canOpenOrder && po.totalAmount && po.currency && (
                      <span className="ml-auto min-w-0 text-right font-semibold tabular-nums [overflow-wrap:anywhere] max-[360px]:text-xs">
                        {formatMoneyAmount(po.totalAmount, po.currency)} {po.currency}
                      </span>
                    )}
                  </div>
                  {assigned.length > 0 && (
                    <p className="break-words text-sm text-muted-foreground">{assigned.map((item) => item.description).join(" · ")}</p>
                  )}
                  {po.balanceClosed ? (
                    <p className="mt-1 font-medium">
                      Saldo cerrado: no se espera el remanente. La adjudicación se conserva.
                      {active && canOpenOrder && " Si hace falta reemplazar la compra, creá una nueva SC u OC directa con los controles habituales."}
                    </p>
                  ) : active && canOpenOrder && !onlyDrafts ? (
                    <PurchaseOrderNextStep status={po.status} />
                  ) : null}
                </li>
              );
            })}
          </AwardedOrders>
          {active && canOpenOrder && onlyDrafts && (
            <p className="border-t pt-2 text-muted-foreground">Abrí cada orden y revisá sus justificativos antes de enviarla a aprobación.</p>
          )}
        </div>
      )}

      {pr.status === "SUBMITTED" && !canQuote && active && (
        <p className="text-sm text-muted-foreground">
          Enviada a Compras para cotizar. La aprobación se gestiona en cada orden.
        </p>
      )}
      {pr.status === "COMPLETED" && (
        <p className="text-sm text-muted-foreground">
          Las OC están confirmadas.{canOpenOrder && " Consultá las recepciones, facturas y pagos en cada orden."}
        </p>
      )}

      <details className="min-w-0 rounded-xl border bg-card p-4 text-sm" open={isDraft || !quotes.length}>
        <summary className="cursor-pointer">
          <span className="font-semibold">
            Pedido · {pr.lines.length} {pr.lines.length === 1 ? "ítem" : "ítems"}
          </span>
          {pr.neededByDate && (
            <span className="ml-3 text-muted-foreground">Para el {formatDbDate(pr.neededByDate)}</span>
          )}
          {pr.requestedByName && <span className="ml-3 text-muted-foreground">{pr.requestedByName}</span>}
          {pr.notes && <span className="ml-3 text-muted-foreground">Con notas</span>}
        </summary>
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>Creada el {formatDate(pr.createdAt)}</span>
            {pr.submittedAt && <span>Enviada a Compras el {formatDate(pr.submittedAt)}</span>}
          </div>
          {pr.notes && <p className="whitespace-pre-wrap break-words">{pr.notes}</p>}
          <PurchaseRequestDetailMobileSections pr={pr} canViewPrices={canOpenOrder} />
          <div className="hidden md:block">
            <TableScroll>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Descripción</TableHead>
                    <TableHead>Partida EDT</TableHead>
                    <TableHead className="text-right">Cant.</TableHead>
                    <TableHead className="text-right">Unidad</TableHead>
                    {canOpenOrder && <TableHead className="text-right">Ref. presup.</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pr.lines.map((line) => (
                    <TableRow key={line.id}>
                      <TableCell>
                        {line.description}
                        {line.awardedPurchaseOrderId ? (
                          <span className="ml-2 text-xs text-muted-foreground">(adjudicado)</span>
                        ) : null}
                      </TableCell>
                      <TableCell>{purchaseRequestWbsLabel(line) ?? "Sin partida registrada"}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatQtyFromString(line.quantity)}</TableCell>
                      <TableCell className="text-right">{line.unit}</TableCell>
                      {canOpenOrder && (
                        <TableCell className="text-right tabular-nums text-muted-foreground">
                          <PoLineBudgetRef
                            unitCost={isDraft ? (line.apuUnitCost ?? line.budgetUnitCostSnapshot) : line.budgetUnitCostSnapshot}
                            currency={line.budgetCurrency}
                          />
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableScroll>
          </div>
        </div>
      </details>

      {supplierLinksEnabled && (pr.status === "SUBMITTED" || supplierInvitations.length > 0) && (
        <details className="rounded-lg border p-4" open={supplierInvitations.length > 0}>
          <summary className="cursor-pointer text-sm font-medium">
            Enlaces a proveedores ({supplierInvitations.length})
          </summary>
          <div className="mt-3">
            <SupplierQuoteInvitationsPanel
              projectId={id}
              requestId={prId}
              suppliers={suppliers}
              invitations={supplierInvitations}
              allowCreate={canQuote && !maxReached}
            />
          </div>
        </details>
      )}
      {showQuotes && (
        <>
          <ProcurementQuotesSection
            key={`${pr.companyId}:${id}:${prId}:${ctx.actorUserId}`}
            projectId={id}
            purchaseRequestId={prId}
            prLines={pr.lines}
            suppliers={suppliers}
            quotes={visibleQuotes}
            canCreateSupplier={canCreateSupplier}
            canQuote={canQuote}
            allowCreateQuotes={pr.status === "SUBMITTED"}
            frozenQuoteIds={frozenQuoteIds}
            minQuotesRequired={minQuotesRequired}
            maxReached={maxReached}
            today={productCalendarDateUtc().toISOString().slice(0, 10)}
          />
          {quotes.length > 0 && (
            <details className="rounded-lg border p-4">
              <summary className="cursor-pointer text-sm font-medium">
                Adjuntos por cotización ({quoteAttachments.reduce((sum, qa) => sum + qa.docs.length, 0)})
              </summary>
              <div className="mt-3 space-y-3">
                {quoteAttachments.map((qa) => (
                  <div key={qa.quoteId} className="rounded-lg border p-4 space-y-2">
                    <p className="text-sm font-medium">{qa.supplierName}</p>
                    <EntityDocumentsPanel
                      scope={{ kind: "project", projectId: id }}
                      linkedEntity={{ type: "PROCUREMENT_QUOTE", id: qa.quoteId }}
                      storageConfigured={storageConfigured}
                      docs={
                        !canEditQuoteAttachments
                          ? qa.docs.map((doc) => ({ ...doc, canMutate: false, canDelete: false }))
                          : qa.docs
                      }
                      canEdit={canEditQuoteAttachments}
                    />
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      )}
      <details className="rounded-lg border p-4" open={isDraft && prAttachments.length > 0}>
        <summary className="cursor-pointer text-sm font-medium">
          Archivos de la solicitud ({prAttachments.length})
        </summary>
        <div className="mt-3">
          <EntityDocumentsPanel
            scope={{ kind: "project", projectId: id }}
            linkedEntity={{ type: "PURCHASE_REQUEST", id: prId }}
            storageConfigured={storageConfigured}
            docs={canAttach ? prAttachments : prAttachments.map((doc) => ({ ...doc, canMutate: false, canDelete: false }))}
            canEdit={canEditAttachments}
          />
        </div>
      </details>
      {showQuotes ? (
        <details className="rounded-lg border px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">Oferta vencida, compra ya pagada o unidad incorrecta</summary>
          <p className="mt-2 text-muted-foreground">
            Si todavía falta comprar, pedí la oferta vigente. Si ya pagaron, buscá la factura y el pago original. Si la
            unidad cotizada es incorrecta, revisá las OC vinculadas antes de pedir el material de nuevo.
          </p>
          <Link href="/ayuda/revisar-compra-realizada-o-cotizacion-vencida" className="mt-2 inline-block underline">
            Consultar el procedimiento de Compras
          </Link>
        </details>
      ) : null}
    </PageShell>
    </PurchaseRequestAwardScope>
  );
}
