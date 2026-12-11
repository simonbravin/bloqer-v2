import Link from "next/link";
import { notFound } from "next/navigation";
import { getProjectChangeOrder, getProjectContract } from "@bloqer/services";
import { isUuid } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Card, CardContent } from "@/components/ui/card";
import { ContractDraftForm } from "@/features/contracts/components/contract-draft-form";
import { contractContext, contractReference, handleContractPageError } from "@/features/contracts/lib/contract-view";
import { createAddendumAction } from "../../../actions";

export default async function NewAddendumPage({ params, searchParams }: {
  params: Promise<{ id: string; contractId: string }>; searchParams: Promise<{ ordenCambio?: string }>;
}) {
  const { id, contractId } = await params;
  const { ordenCambio } = await searchParams;
  if (!isUuid(id) || !isUuid(contractId) || (ordenCambio !== undefined && !isUuid(ordenCambio))) notFound();
  const ctx = await contractContext();
  const contract = await getProjectContract(id, contractId, ctx).catch(handleContractPageError);
  if (!contract.canCreateAddendum) notFound();
  const source = ordenCambio ? await getProjectChangeOrder(id, ordenCambio, ctx).catch(handleContractPageError) : null;
  if (source && (!source.canCreateAddendum || source.contract?.id !== contract.id)) notFound();
  const sourcePath = source ? `/proyectos/${id}/ordenes-cambio/${source.id}` : undefined;
  const title = `Contrato ${contractReference(contractId)}`;
  return <PageShell breadcrumbLabel="Preparar adenda" breadcrumbSegmentLabels={{ [contractId]: title }}>
    <ProjectPageHeader title="Preparar adenda" subtitle={`${title} · ${contract.clientName}`} />
    {source && sourcePath && <section aria-label="Orden de cambio de origen" className="max-w-3xl space-y-1 rounded-xl border bg-card p-4 sm:px-6">
      <h2 className="font-semibold">Orden de cambio de origen</h2>
      <Link href={sourcePath} className="inline-flex min-h-11 max-w-full items-center text-primary underline underline-offset-4">
        <span className="break-words">{source.description}</span></Link>
      <p className="text-sm text-muted-foreground">Ingresá la variación pactada con el cliente en la moneda del contrato.</p>
    </section>}
    <Card className="max-w-3xl"><CardContent className="p-4 sm:p-6">
      <ContractDraftForm key={id + "/" + contractId + "/" + (source?.id ?? "")} kind="addendum" projectId={id} contractId={contractId} currency={contract.currency}
        returnPath={sourcePath} saveAction={createAddendumAction.bind(null, id, contractId, source?.id ?? null)} />
    </CardContent></Card>
  </PageShell>;
}
