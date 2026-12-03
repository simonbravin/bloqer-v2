import { notFound } from "next/navigation";
import { getProjectRfi, getProjectRfiWorkspace } from "@bloqer/services";
import { isUuid } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Card, CardContent } from "@/components/ui/card";
import { RfiDraftForm } from "@/features/rfis/components/rfi-draft-form";
import { handleRfiPageError, rfiContext } from "@/features/rfis/lib/rfi-view";
import { updateRfiAction } from "../../actions";

export default async function EditRfiPage({ params }: { params: Promise<{ id: string; rfiId: string }> }) {
  const { id, rfiId } = await params;
  if (!isUuid(id) || !isUuid(rfiId)) notFound();
  const ctx = await rfiContext();
  const rfi = await getProjectRfi(id, rfiId, ctx).catch(handleRfiPageError);
  if (!rfi.canEditDraft) notFound();
  const { recipients } = await getProjectRfiWorkspace(id, ctx, { includeRecipients: true, includeRows: false }).catch(handleRfiPageError);
  return <PageShell breadcrumbLabel="Editar borrador" breadcrumbSegmentLabels={{ [rfi.id]: rfi.subject }}>
    <ProjectPageHeader title="Editar borrador" subtitle={rfi.subject} />
    <Card className="max-w-3xl"><CardContent className="p-4 sm:p-6">
      <RfiDraftForm projectId={id} recipients={recipients}
        existing={{ id: rfi.id, subject: rfi.subject, description: rfi.description, priority: rfi.priority, version: rfi.version,
          recipient: rfi.raisedToUserId ? `USER:${rfi.raisedToUserId}` : `CONTACT:${rfi.raisedToContactId}` }}
        saveAction={updateRfiAction.bind(null, id, rfiId)} />
    </CardContent></Card>
  </PageShell>;
}
