import { notFound } from "next/navigation";
import { getProjectContracts } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Card, CardContent } from "@/components/ui/card";
import { ContractDraftForm } from "@/features/contracts/components/contract-draft-form";
import { contractContext, handleContractPageError } from "@/features/contracts/lib/contract-view";
import { isProjectIdSegment } from "@/lib/project-route";
import { createContractAction } from "../actions";

export default async function NewContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isProjectIdSegment(id)) notFound();
  const ctx = await contractContext();
  const workspace = await getProjectContracts(id, ctx).catch(handleContractPageError);
  if (!workspace.canCreate) notFound();
  return <PageShell breadcrumbLabel="Nuevo contrato">
    <ProjectPageHeader title="Nuevo contrato" />
    <Card className="max-w-3xl"><CardContent className="p-4 sm:p-6">
      <ContractDraftForm kind="contract" projectId={id} clientName={workspace.clientName} currencies={workspace.currencies}
        saveAction={createContractAction.bind(null, id)} />
    </CardContent></Card>
  </PageShell>;
}
