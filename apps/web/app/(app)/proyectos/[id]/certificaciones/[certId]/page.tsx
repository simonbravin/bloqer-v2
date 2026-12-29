import { formatDate } from "@/lib/format";
import { formatMoneyAmount, isPositiveMoneyAmount } from "@/lib/format-money";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  CertificationStatusBadge,
  CertificationHeaderDialog,
  DeleteCertificationDraftDialog,
  CertificationMeasurementWorksheet,
  CertificationFlowTrail,
  CertificationTotalsPanel,
} from "@/features/certifications";
import { ContractMeasurementSheet } from "@/features/certifications/components/contract-measurement-sheet";
import { ContractMeasurementSnapshot } from "@/features/certifications/components/contract-measurement-snapshot";
import { EntityDocumentsPanel } from "@/features/documents";
import { getCurrentUser } from "@/lib/auth";
import { can } from "@bloqer/domain";
import { isStorageConfigured } from "@bloqer/config";
import {
  getCertificationById,
  getActiveInvoiceForCertification,
  getCertificationMeasurementSheet,
  contractCertificateAiAvailable,
  getContractMeasurementSheet,
  listCertificationCollectionAccounts,
  listEntityDocuments,
  getTenantModuleGate,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import {
  issueCertificationAction,
  approveCertificationAction,
  rejectCertificationAction,
  cancelCertificationAction,
  deleteCertificationDraftAction,
  saveCertificationMeasurementAction,
  saveContractMeasurementAction,
  listMeasurementBlocksAction,
  reviewContractMeasurementAction,
  previewContractCertificateAction,
  updateCertificationAction,
} from "../actions";
import { previewCertificateAiAction } from "../certificate-ai-actions";
import { Button } from "@/components/ui/button";

interface PageProps {
  params: Promise<{ id: string; certId: string }>;
  searchParams: Promise<{ editar?: string }>;
}

function toDateInput(d: Date | string) {
  return new Date(d).toISOString().split("T")[0] ?? "";
}

export default async function CertificacionDetailPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id: projectId, certId } = await params;
  const { editar } = await searchParams;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };
  const moduleGate = await getTenantModuleGate(ctx);
  const canViewContract = moduleGate.isEnabled("CONTRACTS") && can(ctx.roles, "VIEW", "CONTRACTS");

  let cert;
  let existingInvoice: Awaited<ReturnType<typeof getActiveInvoiceForCertification>> = null;
  let measurementSheet: Awaited<ReturnType<typeof getCertificationMeasurementSheet>> | null = null;
  let contractSheet: Awaited<ReturnType<typeof getContractMeasurementSheet>> | null = null;
  let collectionAccounts: Awaited<ReturnType<typeof listCertificationCollectionAccounts>> = [];
  try {
    cert = await getCertificationById(certId, ctx);
    if (cert.projectId !== projectId) notFound();
    [existingInvoice, measurementSheet, contractSheet, collectionAccounts] = await Promise.all([
      getActiveInvoiceForCertification(certId, ctx),
      cert.contractSheetId ? null : getCertificationMeasurementSheet(certId, ctx),
      cert.contractSheetId && cert.status === "DRAFT" && canViewContract
        ? getContractMeasurementSheet(certId, ctx)
        : null,
      listCertificationCollectionAccounts(certId, ctx),
    ]);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) {
      notFound();
    }
    throw err;
  }

  const certAttachments = await listEntityDocuments("CERTIFICATION", certId, ctx, { projectId });
  const storageConfigured = isStorageConfigured();
  const canEditCert =
    can(current.tenantCtx.roles, "EDIT", "CERTIFICATIONS") &&
    (!cert.contractSheetId || cert.status !== "DRAFT" || canViewContract);
  const canApproveCert = can(current.tenantCtx.roles, "APPROVE", "CERTIFICATIONS");
  const blocked = cert.draftControls?.blocked === true;
  const deletion = cert.draftControls?.deletion;
  const canEditAttachments = canEditCert && !blocked;
  const canEditAr = moduleGate.isEnabled("AR") && can(current.tenantCtx.roles, "EDIT", "AR");
  const canViewAr = moduleGate.isEnabled("AR") && can(current.tenantCtx.roles, "VIEW", "AR");

  const editable = canEditCert && cert.status === "DRAFT" && !blocked;
  const pendingInvoice = cert.status === "APPROVED" && !existingInvoice;
  const billable = pendingInvoice && isPositiveMoneyAmount(cert.totalAmount);
  const invoiceDraft = existingInvoice?.status === "DRAFT";
  const invoiceIssued = existingInvoice?.status === "ISSUED";
  const balance = canViewAr ? existingInvoice?.invoiceBalance : null;

  return (
    <PageShell variant="default" className="space-y-4" breadcrumbLabel={cert.code}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">{cert.code}</h1>
            <CertificationStatusBadge status={cert.status} />
          </div>
          <p className="text-xs text-muted-foreground">
            Período medido · {formatDate(cert.periodStart)}
            {" — "}
            {formatDate(cert.periodEnd)}
            {cert.issueDate && (
              <span className="block sm:inline">
                <span className="hidden sm:inline"> · </span>Emisión {formatDate(cert.issueDate)}
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {deletion && !deletion.reason && (
            <DeleteCertificationDraftDialog
              code={cert.code}
              notes={cert.notes}
              internalNotes={cert.internalNotes}
              hasNotes={deletion.hasNotes}
              onDelete={deleteCertificationDraftAction.bind(
                null,
                projectId,
                cert.id,
                cert.updatedAt.toISOString(),
              )}
            />
          )}
          {editable && (
            <CertificationHeaderDialog
              certId={certId}
              projectId={projectId}
              periodLocked={!!cert.contractSheetId && cert.lines.length > 0}
              defaultOpen={editar === "1"}
              defaults={{
                periodStart: toDateInput(cert.periodStart),
                periodEnd: toDateInput(cert.periodEnd),
                notes: cert.notes ?? "",
                internalNotes: cert.internalNotes ?? "",
              }}
              onSubmit={updateCertificationAction.bind(null, certId, projectId, cert.updatedAt.toISOString())}
            />
          )}
          {canEditAr && billable && (
            <Button size="sm" asChild>
              <Link href={`/proyectos/${projectId}/facturas/nueva?certificationId=${certId}`}>
                Crear borrador de factura
              </Link>
            </Button>
          )}
          {canEditAr && cert.status === "APPROVED" && invoiceDraft && existingInvoice && (
            <Button size="sm" asChild>
              <Link href={`/proyectos/${projectId}/facturas/${existingInvoice.id}`}>
                Emitir factura ({existingInvoice.code})
              </Link>
            </Button>
          )}
          {cert.status === "APPROVED" && invoiceIssued && existingInvoice && (
            <>
              <Button variant="outline" size="sm" asChild>
                <Link href={`/proyectos/${projectId}/facturas/${existingInvoice.id}`}>
                  Ver factura ({existingInvoice.code})
                </Link>
              </Button>
              {canEditAr && existingInvoice.canCollect && existingInvoice.receivableId ? (
                <Button size="sm" asChild>
                  <Link
                    href={`/proyectos/${projectId}/cuentas-por-cobrar/${existingInvoice.receivableId}/cobrar`}
                  >
                    Registrar cobranza
                  </Link>
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>

      {canViewAr && billable && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950 dark:border-blue-900 dark:bg-blue-950/20 dark:text-blue-100">
          <p className="font-medium">Certificación aprobada pendiente de facturación</p>
          <p className="mt-1 text-xs">
            Al emitir la factura se abre la cuenta por cobrar. El dinero ingresa en la cuenta de
            tesorería cuando registrás el cobro.
          </p>
        </div>
      )}

      {cert.status === "APPROVED" && invoiceDraft && existingInvoice && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-100">
          <p className="font-medium">Factura en borrador ({existingInvoice.code})</p>
          <p className="mt-1 text-xs">
            Todavía no hay CxC. Usá <strong>Emitir factura</strong> arriba para abrir la cuenta por
            cobrar. La certificación no mueve tesorería.
          </p>
        </div>
      )}

      {canViewAr && cert.status === "APPROVED" && invoiceIssued && existingInvoice && (
        <div className="rounded-lg border bg-card px-4 py-3 text-sm">
          <p className="font-medium">
            Factura emitida ({existingInvoice.code}) · {existingInvoice.currency}
          </p>
          {balance ? (
            <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
              {[
                { label: "Facturado", amount: balance.originalAmount },
                { label: "Cobrado", amount: balance.paidAmount },
                { label: "Notas de crédito", amount: balance.creditedAmount },
                { label: "Saldo de la factura", amount: balance.balanceDue },
              ].map(
                ({ label, amount }) =>
                  amount != null && (
                    <div key={label} className="min-w-0">
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="break-words font-semibold tabular-nums">
                        {formatMoneyAmount(amount, existingInvoice.currency)}
                      </dd>
                    </div>
                  ),
              )}
            </dl>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              Saldo no disponible. Revisá la cuenta por cobrar vinculada.
            </p>
          )}
        </div>
      )}

      {blocked && (
        <div role="status" className="rounded-lg border bg-muted/30 p-4 text-sm">
          Antes de medir o emitir, revisá los borradores y la modalidad en{" "}
          <Link className="font-medium underline" href={`/proyectos/${projectId}/certificaciones`}>
            Certificaciones de cliente
          </Link>
          .{deletion?.reason && <p className="mt-1">{deletion.reason}</p>}
        </div>
      )}
      {canViewAr && pendingInvoice && !billable ? (
        <p className="rounded-lg border bg-card px-4 py-3 text-sm">
          Certificación aprobada sin importe para facturar. La medición se conserva.
        </p>
      ) : (
        <CertificationFlowTrail
          projectId={projectId}
          status={cert.status}
          hasLines={cert.lines.length > 0}
          currency={cert.currency}
          moneyVisible={canViewAr}
          invoice={existingInvoice}
          collections={collectionAccounts}
        />
      )}

      <div className="flex flex-col gap-4">
        <div className="w-full">
          <CertificationTotalsPanel
            status={cert.status}
            defaultIssueDate={cert.defaultIssueDate}
            expectedRevision={editable ? cert.updatedAt.toISOString() : undefined}
            currency={cert.currency}
            totalAmount={cert.totalAmount}
            canEdit={canEditCert}
            canIssue={!blocked}
            canApprove={canApproveCert}
            onIssue={issueCertificationAction.bind(null, certId, projectId)}
            onApprove={approveCertificationAction.bind(null, certId, projectId)}
            onReject={rejectCertificationAction.bind(null, certId, projectId)}
            onCancel={cancelCertificationAction.bind(null, certId, projectId)}
          />
        </div>
        <div className="min-w-0">
          {contractSheet ? (
            <ContractMeasurementSheet
              sheet={contractSheet}
              editable={editable}
              saveAction={saveContractMeasurementAction.bind(null, projectId)}
              blocksAction={listMeasurementBlocksAction.bind(null, projectId, certId)}
              reviewAction={reviewContractMeasurementAction.bind(null, projectId, certId)}
              certificateAction={previewContractCertificateAction.bind(null, projectId, certId)}
              certificateAiAction={
                editable && contractCertificateAiAvailable()
                  ? previewCertificateAiAction.bind(null, projectId, certId)
                  : undefined
              }
            />
          ) : cert.contractSheetId ? (
            <ContractMeasurementSnapshot
              lines={cert.lines}
              currency={cert.currency}
              restricted={cert.status === "DRAFT"}
            />
          ) : measurementSheet ? (
            <CertificationMeasurementWorksheet
              sheet={measurementSheet}
              editable={editable}
              onSave={saveCertificationMeasurementAction.bind(null, projectId)}
            />
          ) : null}
        </div>
      </div>

      <EntityDocumentsPanel
        scope={{ kind: "project", projectId }}
        linkedEntity={{ type: "CERTIFICATION", id: certId }}
        storageConfigured={storageConfigured}
        docs={certAttachments}
        canEdit={canEditAttachments}
      />
    </PageShell>
  );
}
