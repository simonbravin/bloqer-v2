import { Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getProjectContracts } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ListEmptyState } from "@/components/ui/list-empty-state";
import { contractContext, contractReference, contractStatusLabels, handleContractPageError } from "@/features/contracts/lib/contract-view";
import { formatDbDate } from "@/lib/format";
import { formatMoneyAmount } from "@/lib/format-money";
import { isProjectIdSegment } from "@/lib/project-route";

export default async function ContractsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isProjectIdSegment(id)) notFound();
  const ctx = await contractContext();
  const { rows, canCreate } = await getProjectContracts(id, ctx).catch(handleContractPageError);
  const base = `/proyectos/${id}/contratos`;
  return <PageShell>
    <ProjectPageHeader title="Contratos" actions={canCreate && <Button asChild className="min-h-11">
      <Link href={base + "/nuevo"}><Plus aria-hidden />Nuevo contrato</Link></Button>} />
    {rows.length === 0 ? <ListEmptyState title="Todavía no hay contratos registrados en esta obra." /> :
      <ul className="divide-y rounded-xl border bg-card">{rows.map(row => <li key={row.id} className="flex flex-wrap items-start justify-between gap-3 p-4 sm:px-6">
        <div className="min-w-0 flex-1 basis-52"><Link href={`${base}/${row.id}`}
          className="inline-flex min-h-11 items-center break-words font-medium text-primary hover:underline">Contrato {contractReference(row.id)}</Link>
          <p className="break-words text-sm text-muted-foreground">{row.clientName}</p></div>
        <div className="space-y-1 text-sm"><Badge variant="secondary">{contractStatusLabels[row.status]}</Badge>
          <p>{formatMoneyAmount(row.currentAmount, row.currency)} · {row.currency}</p>
          <p className="text-muted-foreground">Fin {formatDbDate(row.currentEndDate)}</p>
        </div>
      </li>)}</ul>}
  </PageShell>;
}
