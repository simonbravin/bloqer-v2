import { Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { canMutateJobsiteLogAsContributor, getProjectShellInfo, listJobsiteObservations } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ListEmptyState } from "@/components/ui/list-empty-state";
import { handleObservationPageError, observationContext } from "@/features/jobsite-observations/lib/observation-page-access";
import { formatDateTime } from "@/lib/format";
import { isProjectIdSegment } from "@/lib/project-route";

export default async function ObservationsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isProjectIdSegment(id)) notFound();
  const ctx = await observationContext();
  const [observations, project] = await Promise.all([
    listJobsiteObservations(id, ctx), getProjectShellInfo(id, ctx),
  ]).catch(handleObservationPageError);
  const base = `/proyectos/${id}/observaciones`;
  const canCreate = project.status === "ACTIVE" && canMutateJobsiteLogAsContributor(ctx.roles);

  return (
    <PageShell>
      <ProjectPageHeader title="Observaciones" actions={canCreate && (
        <Button asChild className="min-h-11">
          <Link href={`${base}/nueva`}><Plus aria-hidden />Nueva observación</Link>
        </Button>
      )} />
      {observations.length ? (
        <ul aria-label="Observaciones de la obra" className="divide-y overflow-hidden rounded-xl border bg-card">
          {observations.map(observation => (
            <li key={observation.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-6">
              <div className="min-w-0 flex-1 basis-52">
                <Link href={`${base}/${observation.id}`}
                  className="inline-flex min-h-11 max-w-full items-center rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="line-clamp-2 break-words">{observation.description}</span>
                </Link>
                <p className="break-words text-sm text-muted-foreground">Responsable · {observation.assigneeName}</p>
                <time className="text-xs text-muted-foreground" dateTime={observation.createdAt}>{formatDateTime(observation.createdAt)}</time>
              </div>
              <Badge className="mt-2" variant={observation.closedAt ? "secondary" : "outline"}>{observation.closedAt ? "Cerrada" : "Abierta"}</Badge>
            </li>
          ))}
        </ul>
      ) : <ListEmptyState title="Todavía no hay observaciones en esta obra." />}
    </PageShell>
  );
}
