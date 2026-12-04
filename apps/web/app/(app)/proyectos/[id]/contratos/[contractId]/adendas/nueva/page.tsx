import { notFound } from "next/navigation";
import { getProjectContract } from "@bloqer/services";
import { isUuid } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Card, CardContent } from "@/components/ui/card";
import { ContractDraftForm } from "@/features/contracts/components/contract-draft-form";
import { contractContext, contractReference, handleContractPageError } from "@/features/contracts/lib/contract-view";
import { createAddendumAction } from "../../../actions";

export default async function NewAddendumPage({ params }: { params: Promise<{ id: string; contractId: string }> }) {
  const { id, contractId } = await params;
  if (!isUuid(id) || !isUuid(contractId)) notFound();
  const ctx = await contractContext();
  const contract = await getProjectContract(id, contractId, ctx).catch(handleContractPageError);
  if (!contract.canCreateAddendum) notFound();
  const title = `Contrato ${contractReference(contractId)}`;
  return <PageShell breadcrumbLabel="Preparar adenda" breadcrumbSegmentLabels={{ [contractId]: title }}>
    <ProjectPageHeader title="Preparar adenda" subtitle={`${title} · ${contract.clientName}`} />
    <Card className="max-w-3xl"><CardContent className="p-4 sm:p-6">
      <ContractDraftForm kind="addendum" projectId={id} contractId={contractId} currency={contract.currency}
        saveAction={createAddendumAction.bind(null, id, contractId)} />
    </CardContent></Card>
  </PageShell>;
}
