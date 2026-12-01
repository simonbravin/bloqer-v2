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
import { TableScroll } from "@/components/ui/table-scroll";
import { PurchaseRequestStatusBadge } from "@/features/procurement/components/purchase-request-status-badge";
import { PurchaseOrderStatusBadge } from "@/features/procurement/components/purchase-order-status-badge";
import { PurchaseOrderNextStep } from "@/features/procurement/components/purchase-order-next-step";
import {
  ProcurementQuotesSection,
} from "@/features/procurement/components/procurement-quotes-section";
import { PurchaseRequestAwardMatrix } from "@/features/procurement/components/purchase-request-award-matrix";
import type { SupplierOption } from "@/features/procurement";
import { getCurrentUser } from "@/lib/auth";
import { formatDate, formatDbDate } from "@/lib/format";
import { formatQtyFromString } from "@/lib/format-money";
import { PoLineBudgetRef } from "@/features/procurement/components/po-line-budget-ref";
import {
  submitPurchaseRequestAction,
  cancelPurchaseRequestAction,
} from "../actions";
import {
  canEditPurchaseRequests,
  canManageProcurementQuotes,
  getPurchaseRequestById,
  getPurchaseRequestPoLinks,
  listEntityDocuments,
  listProcurementQuotesDetailedForRequest,
  listAllContacts,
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

  let quotes;
  let linkedOrders: Array<{
    id: string;
    code: string;
    status: string;
    projectId: string;
    selectedProcurementQuoteId: string | null;
    balanceClosed: boolean;
  }> = [];
  let hasAnyPo;
  let awardedLineCount = 0;
  let totalLineCount = 0;
  try {
    const [quoteRows, poLinks] = await Promise.all([
      listProcurementQuotesDetailedForRequest(prId, ctx),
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
  const canEditPr = canEditPurchaseRequests(current.tenantCtx.roles);
  const canQuote = canManageProcurementQuotes(current.tenantCtx.roles);
  const supplierLinksEnabled = supplierQuoteLinksEnabled() && canQuote;
  const supplierInvitations = supplierLinksEnabled ? await listSupplierQuoteInvitations(prId, ctx) : [];
  const frozenQuoteIds = [
    ...new Set(
      linkedOrders
        .map((o) => o.selectedProcurementQuoteId)
        .filter((qid): qid is string => Boolean(qid)),
    ),
  ];

  let suppliers: SupplierOption[] = [];
  if (canQuote && pr.status === "SUBMITTED") {
    const suppliersResult = await listAllContacts(
      { role: "SUPPLIER", status: "ACTIVE" },
      ctx,
    );
    suppliers = suppliersResult.map(toContactPickerOption);
  }

  const isDraft = pr.status === "DRAFT";
  const canReturnToDraft =
    canEditPr &&
    pr.status === "SUBMITTED" &&
    quotes.length === 0 &&
    linkedOrders.length === 0 &&
    awardedLineCount === 0;
  const showQuotes = quotes.length > 0 || ["SUBMITTED", "QUOTE_SELECTED", "COMPLETED"].includes(pr.status);
  const storageConfigured = isStorageConfigured();
  const prAttachments = await listEntityDocuments("PURCHASE_REQUEST", prId, ctx, { projectId: id });
  const canEditAttachments =
    canEditPurchaseRequests(current.tenantCtx.roles) ||
    canManageProcurementQuotes(current.tenantCtx.roles);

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
    <PageShell variant="default" className="space-y-6" breadcrumbLabel={pr.code}>
      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="flex items-center gap-4 flex-wrap">
          <h1 className="text-2xl font-bold tracking-tight">{pr.code}</h1>
          <PurchaseRequestStatusBadge status={pr.status} />
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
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
                  const res = await submitPurchaseRequestAction(prId, id);
                  if ("error" in res) redirectWithActionError(prPath, res.error);
                  redirect(prPath);
                }}
              >
                <ProcurementSubmitButton pendingLabel="Enviando…" className={procurementActionBtnClass} data-testid="purchase-request-submit">
                  Enviar solicitud
                </ProcurementSubmitButton>
              </form>
            </>
          )}
          {canReturnToDraft && (
            <PurchaseRequestReturnActions prId={prId} projectId={id} />
          )}
          {pr.status !== "CANCELLED" &&
            pr.status !== "COMPLETED" &&
            canEditPr &&
            linkedOrders.length === 0 && (
            <form
              action={async () => {
                "use server";
                const res = await cancelPurchaseRequestAction(prId, id);
                if ("error" in res) redirectWithActionError(prPath, res.error);
                redirect(prPath);
              }}
            >
              <ProcurementSubmitButton pendingLabel="Anulando…" variant="destructive" className={procurementActionBtnClass}>
                Anular
              </ProcurementSubmitButton>
            </form>
          )}
        </div>
      </div>

      <ProcessStepper
        aria-label="Progreso de la solicitud de compra"
        steps={purchaseRequestProcessSteps({
          status: pr.status,
          submittedAt: pr.submittedAt,
          quoteCount: quotes.length,
          hasLinkedPo: hasAnyPo,
          awardedLineCount,
          totalLineCount,
        })}
      />

      <ActionErrorBanner message={sp.actionError} />

      {isDraft && pr.returnReason ? (
        <p className={procurementAmberBannerClass}>
          Devuelta a borrador: {pr.returnReason}
        </p>
      ) : null}

      {linkedOrders.length > 0 && (
        <div className="rounded-lg border bg-muted/30 px-4 py-3 text-sm space-y-1">
          <p className="text-muted-foreground">
            Cobertura: {awardedLineCount}/{totalLineCount || pr.lines.length} ítems adjudicados
          </p>
          <ul className="space-y-3">
            {linkedOrders.map((po) => (
              <li key={po.id}>
                <span className="text-muted-foreground">OC: </span>
                <Link
                  href={`/proyectos/${id}/ordenes-compra/${po.id}`}
                  className="font-medium hover:underline"
                >
                  {po.code}
                </Link>
                {" "}<PurchaseOrderStatusBadge status={po.status} />
                {po.balanceClosed ? <p className="mt-1 font-medium">Saldo cerrado: no se espera el remanente. La adjudicación se conserva; si hace falta reemplazar la compra, creá una nueva SC u OC directa con los controles habituales.</p> : <PurchaseOrderNextStep status={po.status} />}
              </li>
            ))}
          </ul>
        </div>
      )}

      {pr.status === "SUBMITTED" ? (
        <p className="text-sm text-muted-foreground">
          Enviada a Compras: no significa que una OC esté pendiente de aprobación.{" "}
          {quotes.length === 0
            ? "Compras debe cargar las cotizaciones para comparar y adjudicar."
            : "Compará las ofertas y adjudicá solo los ítems que correspondan; los demás pueden quedar pendientes."}
        </p>
      ) : null}

      {pr.status === "COMPLETED" ? (
        <p className="text-sm text-muted-foreground">
          Solicitud completada: las OC de sus ítems están confirmadas. Revisá en cada OC las recepciones,
          facturas y pagos; este estado no acredita que la compra esté pagada.
        </p>
      ) : null}

      {showQuotes ? (
        <details className="rounded-lg border px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">Si la compra ya se realizó o la oferta venció</summary>
          <p className="mt-2 text-muted-foreground">
            Para una compra nueva, pedí al proveedor condiciones y vigencia reales. Si ya compraron o pagaron,
            reuní factura, remito y comprobante de pago y revisá los registros existentes antes de crear otros.
            No cambies fechas solo para superar un bloqueo.
          </p>
          <Link href="/ayuda/revisar-compra-realizada-o-cotizacion-vencida" className="mt-2 inline-block underline">
            Ver qué revisar antes de continuar
          </Link>
        </details>
      ) : null}

      {supplierLinksEnabled && (pr.status === "SUBMITTED" || supplierInvitations.length > 0) && <SupplierQuoteInvitationsPanel projectId={id} requestId={prId} suppliers={suppliers} invitations={supplierInvitations} allowCreate={pr.status === "SUBMITTED"} />}
      <PurchaseRequestDetailMobileSections
        pr={pr}
        projectId={id}
        canAward={canQuote && ["SUBMITTED", "QUOTE_SELECTED"].includes(pr.status)}
        quotes={quotes.map((q) => ({
          id: q.id,
          supplierName: q.supplierName,
          status: q.status,
          totalAmount: q.totalAmount,
          currency: q.currency,
          leadTimeDays: q.leadTimeDays,
          validUntil: q.validUntil,
          iibbPerceptionAmount: q.iibbPerceptionAmount,
          lines: q.lines,
        }))}
        documents={
          <EntityDocumentsPanel
            scope={{ kind: "project", projectId: id }}
            linkedEntity={{ type: "PURCHASE_REQUEST", id: prId }}
            storageConfigured={storageConfigured}
            docs={prAttachments}
            canEdit={canEditAttachments}
          />
        }
      />

      <div className="hidden md:block rounded-lg border bg-card p-6 space-y-4 text-sm">
        <div className="grid gap-4 sm:grid-cols-2 [&>div]:min-w-0 [&>div]:break-words">
          <p>
            <span className="text-muted-foreground">Solicitante: </span>
            <span className="font-medium">{pr.requestedByName ?? "—"}</span>
          </p>
          {pr.submittedAt ? (
            <p>
              <span className="text-muted-foreground">Enviada: </span>
              {formatDate(pr.submittedAt)}
            </p>
          ) : null}
          <p>
            <span className="text-muted-foreground">Creada: </span>
            {formatDate(pr.createdAt)}
          </p>
        </div>
        {pr.neededByDate && (
          <p>
            <span className="text-muted-foreground">Necesaria para: </span>
            {formatDbDate(pr.neededByDate)}
          </p>
        )}
        {pr.notes && (
          <p>
            <span className="text-muted-foreground">Notas: </span>
            {pr.notes}
          </p>
        )}

        <TableScroll>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Descripción</TableHead>
                <TableHead>Partida EDT</TableHead>
                <TableHead className="text-right">Cant.</TableHead>
                <TableHead className="text-right">Unidad</TableHead>
                <TableHead className="text-right">Ref. presup.</TableHead>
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
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    <PoLineBudgetRef unitCost={line.budgetUnitCostSnapshot} currency={line.budgetCurrency} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>
      </div>

      {showQuotes && (
        <>
          {canQuote && pr.status === "SUBMITTED" ? (
            <PurchaseRequestAwardMatrix
              projectId={id}
              purchaseRequestId={prId}
              prLines={pr.lines}
              quotes={quotes}
              canAward={canQuote}
            />
          ) : null}

          <ProcurementQuotesSection
            projectId={id}
            purchaseRequestId={prId}
            prLines={pr.lines}
            suppliers={suppliers}
            quotes={quotes}
            canQuote={canQuote && ["SUBMITTED", "QUOTE_SELECTED"].includes(pr.status)}
            allowCreateQuotes={pr.status === "SUBMITTED"}
            frozenQuoteIds={frozenQuoteIds}
          />

          {quotes.length > 0 && (
            <div className="space-y-4">
              <h3 className="text-sm font-medium">Adjuntos por cotización</h3>
              {quoteAttachments.map((qa) => (
                <div key={qa.quoteId} className="rounded-lg border p-4 space-y-2">
                  <p className="text-sm font-medium">{qa.supplierName}</p>
                  <EntityDocumentsPanel
                    scope={{ kind: "project", projectId: id }}
                    linkedEntity={{ type: "PROCUREMENT_QUOTE", id: qa.quoteId }}
                    storageConfigured={storageConfigured}
                    docs={pr.status === "COMPLETED"
                      ? qa.docs.map((doc) => ({ ...doc, canMutate: false, canDelete: false }))
                      : qa.docs}
                    canEdit={canQuote && pr.status !== "COMPLETED"}
                  />
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <div className="hidden md:block">
      <EntityDocumentsPanel
        scope={{ kind: "project", projectId: id }}
        linkedEntity={{ type: "PURCHASE_REQUEST", id: prId }}
        storageConfigured={storageConfigured}
        docs={prAttachments}
        canEdit={canEditAttachments}
      />
      </div>
    </PageShell>
  );
}
