import Link from "next/link";
import { notFound } from "next/navigation";
import { getProjectShellInfo, listObservationAssignees } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ObservationRegistrationForm } from "@/features/jobsite-observations/components/observation-registration-form";
import { observationContext, handleObservationPageError } from "@/features/jobsite-observations/lib/observation-page-access";
import { isProjectIdSegment } from "@/lib/project-route";
import { registerObservationAction } from "../actions";

export default async function NewObservationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isProjectIdSegment(id)) notFound();
  const ctx = await observationContext();
  const [assignees, project] = await Promise.all([
    listObservationAssignees(id, ctx), getProjectShellInfo(id, ctx),
  ]).catch(handleObservationPageError);

  return (
    <PageShell breadcrumbLabel="Nueva observación">
      <ProjectPageHeader title="Nueva observación" actions={
        <Button asChild variant="outline" className="min-h-11"><Link href={`/proyectos/${id}/observaciones`}>Volver a observaciones</Link></Button>
      } />
      <Card className="max-w-3xl"><CardContent className="p-4 sm:p-6">
        {project.status === "ACTIVE" ? (
          <ObservationRegistrationForm projectId={id} assignees={assignees} registerAction={registerObservationAction.bind(null, id)} />
        ) : <p className="text-sm text-muted-foreground">Solo se pueden registrar observaciones en una obra activa.</p>}
      </CardContent></Card>
    </PageShell>
  );
}
