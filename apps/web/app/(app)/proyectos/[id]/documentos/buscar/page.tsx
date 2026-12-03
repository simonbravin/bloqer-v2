import { notFound, redirect } from "next/navigation";
import { canViewProjectDocuments, requireProjectAccess, ServiceError } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { ProjectDocumentSearch } from "@/features/documents/components/project-document-search";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export default async function DocumentSearchPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  const { id } = await params;
  if (!canViewProjectDocuments(ctx.roles)) notFound();
  try { await requireProjectAccess(id, ctx); }
  catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  return <PageShell variant="default" className="space-y-6" breadcrumbLabel="Buscar en documentos">
    <ProjectPageHeader title="Buscar en documentos" subtitle="Consultá los PDF incluidos en esta obra y abrí el pasaje en su versión de origen." />
    <ProjectDocumentSearch key={JSON.stringify([ctx.actorUserId, ctx.tenantId, ctx.companyId, id])} projectId={id} />
  </PageShell>;
}
