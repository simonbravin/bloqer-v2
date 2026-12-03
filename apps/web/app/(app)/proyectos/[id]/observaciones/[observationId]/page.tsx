import Link from "next/link";
import { notFound } from "next/navigation";
import { getJobsiteObservation } from "@bloqer/services";
import { isUuid } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DetailField, DetailFieldGrid } from "@/components/ui/detail-field-grid";
import { ObservationEvidence } from "@/features/jobsite-observations/components/observation-evidence";
import { ObservationFileUpload } from "@/features/jobsite-observations/components/observation-file-upload";
import { ObservationClose, ObservationNoteForm } from "@/features/jobsite-observations/components/observation-resolution-actions";
import { handleObservationPageError, observationContext } from "@/features/jobsite-observations/lib/observation-page-access";
import { formatDateTime } from "@/lib/format";
import { closeObservationAction, saveObservationNoteAction } from "../actions";

export default async function ObservationPage({ params }: { params: Promise<{ id: string; observationId: string }> }) {
  const { id: projectId, observationId } = await params;
  if (!isUuid(projectId) || !isUuid(observationId)) notFound();
  const ctx = await observationContext();
  const observation = await getJobsiteObservation(projectId, observationId, ctx).catch(handleObservationPageError);
  const { files, resolutionNote, reviewToken } = observation;

  return (
    <PageShell breadcrumbLabel="Detalle de observación">
      <ProjectPageHeader title="Observación de obra" actions={
        <Button asChild variant="outline" className="min-h-11"><Link href={`/proyectos/${projectId}/observaciones`}>Volver a observaciones</Link></Button>
      } />
      <Card><CardContent className="space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="min-w-0 flex-1 basis-56 whitespace-pre-wrap break-words text-lg font-medium">{observation.description}</p>
          <Badge role="status" aria-atomic="true" variant={observation.closedAt ? "secondary" : "outline"}>
            {observation.closedAt ? "Cerrada" : "Abierta"}
          </Badge>
        </div>
        <DetailFieldGrid columns={3}>
          <DetailField label="Responsable">{observation.assigneeName}</DetailField>
          <DetailField label="Registrada por">{observation.createdByName}<span className="block text-sm font-normal text-muted-foreground">{formatDateTime(observation.createdAt)}</span></DetailField>
          {observation.closedAt && <DetailField label="Cerrada por">{observation.closedByName}<span className="block text-sm font-normal text-muted-foreground">{formatDateTime(observation.closedAt)}</span></DetailField>}
        </DetailFieldGrid>
      </CardContent></Card>
      <Card><CardContent className="space-y-5 p-4 sm:p-6">
        <ObservationEvidence note={observation.canEditEvidence ? null : resolutionNote} files={files} />
        {observation.canEditEvidence && <div className="max-w-2xl space-y-5">
          <ObservationFileUpload projectId={projectId} observationId={observationId} />
          <ObservationNoteForm note={resolutionNote} reviewToken={reviewToken}
            saveAction={saveObservationNoteAction.bind(null, projectId, observationId)} />
        </div>}
        {observation.canClose && <ObservationClose reviewToken={reviewToken} files={files}
          closeAction={closeObservationAction.bind(null, projectId, observationId)} />}
      </CardContent></Card>
    </PageShell>
  );
}
