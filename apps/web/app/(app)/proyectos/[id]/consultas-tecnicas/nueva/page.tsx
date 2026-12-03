import { notFound } from "next/navigation";
import { getProjectRfiWorkspace } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Card, CardContent } from "@/components/ui/card";
import { RfiDraftForm } from "@/features/rfis/components/rfi-draft-form";
import { handleRfiPageError, rfiContext } from "@/features/rfis/lib/rfi-view";
import { isProjectIdSegment } from "@/lib/project-route";
import { createRfiAction } from "../actions";

export default async function NewRfiPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isProjectIdSegment(id)) notFound();
  const ctx = await rfiContext();
  const { recipients, canCreate } = await getProjectRfiWorkspace(id, ctx, { includeRecipients: true, includeRows: false }).catch(handleRfiPageError);
  if (!canCreate) notFound();
  return <PageShell breadcrumbLabel="Nueva consulta">
    <ProjectPageHeader title="Nueva consulta técnica" />
    <Card className="max-w-3xl"><CardContent className="p-4 sm:p-6">
      <RfiDraftForm projectId={id} recipients={recipients} saveAction={createRfiAction.bind(null, id)} />
    </CardContent></Card>
  </PageShell>;
}
