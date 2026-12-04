import Link from "next/link";
import { notFound } from "next/navigation";
import { resolveAuditActionLabel } from "@bloqer/domain";
import { getProjectContract } from "@bloqer/services";
import { isUuid } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DetailField, DetailFieldGrid } from "@/components/ui/detail-field-grid";
import { ContractAttachments } from "@/features/contracts/components/contract-attachments";
import { ContractDraftForm } from "@/features/contracts/components/contract-draft-form";
import { ContractTransitionActions, type ContractTransition } from "@/features/contracts/components/contract-transition";
import { addendumStatusLabels, contractContext, contractReference, contractStatusLabels, handleContractPageError } from "@/features/contracts/lib/contract-view";
import { documentDownloadHref } from "@/features/documents/lib/document-file-utils";
import { formatDateTime, formatDbDate } from "@/lib/format";
import { formatMoneyDisplay, formatSignedMoneyAmount } from "@/lib/format-money";
import { activateContractAction, changeAddendumAction, editAddendumAction } from "../actions";

type Contract = Awaited<ReturnType<typeof getProjectContract>>;
type Addendum = Contract["addenda"][number];

function OriginalLink({ doc, label }: { doc: { id: string; fileName: string }; label: string }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-2">
    <Button asChild variant="outline" className="min-h-11"><a href={documentDownloadHref(doc.id, "inline")}
      target="_blank" rel="noopener noreferrer">{label}</a></Button>
    <span className="min-w-0 break-all text-sm text-muted-foreground">{doc.fileName}</span>
  </div>;
}

function availableActions(item: Addendum): ContractTransition[] {
  const actions: ContractTransition[] = [];
  if (item.canSubmit) actions.push("submit");
  if (item.canApprove) actions.push("approve");
  if (item.canReturn) actions.push("return");
  if (item.canSign) actions.push("sign");
  if (item.canCancel) actions.push("cancel");
  return actions;
}

export default async function ProjectContractDetail({ params }: { params: Promise<{ id: string; contractId: string }> }) {
  const { id: projectId, contractId } = await params;
  if (!isUuid(projectId) || !isUuid(contractId)) notFound();
  const ctx = await contractContext();
  const contract = await getProjectContract(projectId, contractId, ctx).catch(handleContractPageError);
  const base = `/proyectos/${projectId}/contratos`;
  const title = `Contrato ${contractReference(contractId)}`;
  const money = (amount: string | null) => formatMoneyDisplay(amount, contract.currency);
  return <PageShell breadcrumbLabel={title}>
    <ProjectPageHeader title={title} subtitle={<div className="flex flex-wrap items-center gap-2">
      <Badge role="status" variant="secondary">{contractStatusLabels[contract.status]}</Badge>
      <span>{contract.clientName} · {contract.currency}</span>
    </div>} actions={<Button asChild variant="outline" className="min-h-11"><Link href={base}>Volver a contratos</Link></Button>} />

    <section aria-label="Condiciones contractuales" className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <h2 className="text-lg font-semibold">Condiciones contractuales</h2>
      <DetailFieldGrid>
        <DetailField label="Monto original">{money(contract.baseAmount)}</DetailField>
        {contract.status !== "DRAFT" && <DetailField label="Monto vigente">{money(contract.currentAmount)}</DetailField>}
        <DetailField label="Fecha de fin original">{formatDbDate(contract.endDate)}</DetailField>
        {contract.status !== "DRAFT" && <DetailField label="Fecha de fin vigente">{formatDbDate(contract.currentEndDate)}</DetailField>}
      </DetailFieldGrid>
      <p className="text-sm text-muted-foreground">El presupuesto de la obra se gestiona por separado.</p>
    </section>

    <section aria-label="Contrato original" className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <h2 className="text-lg font-semibold">Contrato original</h2>
      <DetailFieldGrid><DetailField label="Fecha de inicio">{formatDbDate(contract.startDate)}</DetailField></DetailFieldGrid>
      {contract.original && <OriginalLink doc={contract.original} label="Abrir PDF del contrato" />}
      {contract.status === "DRAFT" && contract.canViewOriginals && <ContractAttachments projectId={projectId} contractId={contractId} ctx={ctx} canEdit={contract.canAttach} />}
      {contract.canActivate && <ContractTransitionActions version={contract.version} actions={["activate"]} originals={contract.availableOriginals}
        saveAction={activateContractAction.bind(null, projectId, contractId)} />}
    </section>

    <section aria-label="Adendas" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Adendas</h2>
        {contract.canCreateAddendum && <Button asChild className="min-h-11"><Link href={`${base}/${contractId}/adendas/nueva`}>Preparar adenda</Link></Button>}
      </div>
      {!contract.addenda.length && <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Este contrato todavía no tiene adendas.</p>}
      {contract.addenda.map(item => {
        const itemTitle = `Adenda ${contractReference(item.id)}`;
        const actions = availableActions(item);
        return <article key={item.id} id={`adenda-${item.id}`} aria-label={itemTitle}
          className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-6">
          <header className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{itemTitle}</h3>
            <Badge role="status" variant="secondary">{addendumStatusLabels[item.status]}</Badge></header>
          <DetailFieldGrid>
            {item.sourceChangeOrderId && <DetailField label="Orden de cambio de origen" fullWidth>
              <Link className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
                href={`/proyectos/${projectId}/ordenes-cambio/${item.sourceChangeOrderId}`}>Orden de cambio {contractReference(item.sourceChangeOrderId)}</Link>
            </DetailField>}
            <DetailField label="Motivo de la adenda" fullWidth><span className="whitespace-pre-wrap">{item.reason}</span></DetailField>
            <DetailField label="Vigencia pactada">{formatDbDate(item.effectiveDate)}</DetailField>
            <DetailField label="Variación del monto">{formatSignedMoneyAmount(item.amountDelta)} {contract.currency}</DetailField>
          </DetailFieldGrid>
          <div className="space-y-3 border-t pt-3">
            <h4 className="text-sm font-semibold">{item.status === "SIGNED" ? "Condiciones firmadas" : "Condiciones propuestas"}</h4>
            <DetailFieldGrid>
              <DetailField label="Monto anterior">{money(item.beforeAmount)}</DetailField>
              <DetailField label="Monto resultante">{money(item.afterAmount)}</DetailField>
              <DetailField label="Fin anterior">{formatDbDate(item.beforeEndDate)}</DetailField>
              <DetailField label="Fin resultante">{formatDbDate(item.afterEndDate)}</DetailField>
            </DetailFieldGrid>
          </div>
          {item.status === "APPROVED" && <p className="text-sm text-muted-foreground">La aprobación interna ya está registrada. Falta registrar la firma para aplicar las condiciones desde la vigencia pactada.</p>}
          {item.signatureConflict && <p role="alert" className="text-sm text-destructive">{item.signatureConflict}</p>}
          {item.original && <OriginalLink doc={item.original} label="Abrir PDF de la adenda" />}
          {item.status === "APPROVED" && contract.canViewOriginals && <ContractAttachments projectId={projectId} contractId={contractId} addendumId={item.id} ctx={ctx} canEdit={item.canAttach} />}
          {item.canEdit && <details className="rounded-md border p-3"><summary className="cursor-pointer py-1 font-medium">Editar borrador</summary>
            <div className="mt-4 max-w-2xl"><ContractDraftForm kind="addendum" projectId={projectId} currency={contract.currency} contractId={contractId}
              existing={{ reason: item.reason, amountDelta: item.amountDelta, effectiveDate: item.effectiveDate,
                newEndDate: item.newEndDate, version: item.version }} saveAction={editAddendumAction.bind(null, projectId, contractId, item.id, item.sourceChangeOrderId)} /></div></details>}
          {actions.length > 0 && <ContractTransitionActions actions={actions} originals={item.availableOriginals} version={item.version}
            saveAction={changeAddendumAction.bind(null, projectId, contractId, item.id, item.sourceChangeOrderId)} />}
        </article>;
      })}
    </section>

    <section aria-label="Historial contractual" className="space-y-3 rounded-xl border bg-card p-4 sm:p-6">
      <h2 className="text-lg font-semibold">Historial contractual</h2>
      <ol className="divide-y">{contract.history.map((event, index) => <li key={`${event.createdAt}-${index}`} className="space-y-1 py-2 text-sm">
        <p className="font-medium">{resolveAuditActionLabel(event.action)}</p>
        <p className="break-words text-muted-foreground">{event.actorName ?? "Sistema"} · <time dateTime={event.createdAt}>{formatDateTime(event.createdAt)}</time></p>
        {event.reason && <p className="whitespace-pre-wrap break-words">{event.reason}</p>}
      </li>)}</ol>
    </section>
  </PageShell>;
}
