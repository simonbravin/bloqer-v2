import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { can } from "@bloqer/domain";
import { projectStatusSchema } from "@bloqer/validators";
import { Button } from "@/components/ui/button";
import { ProjectListSection, ProjectFilters, ProjectListExportButton } from "@/features/projects";
import { getCurrentUser } from "@/lib/auth";
import { canonicalListHref, readListRouteQuery, type ListRouteParams } from "@/lib/list-route-query";
import { listProjects, ServiceError } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { PageListHeader } from "@/components/ui/page-list-header";
import { ListSectionSkeleton } from "@/components/ui/list-section-skeleton";

interface PageProps {
  searchParams: Promise<ListRouteParams>;
}

const PAGE_SIZE = 20;

export default async function ProyectosPage({ searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const query = readListRouteQuery(await searchParams, PAGE_SIZE);
  const { page, search, params } = query;
  const parsedStatus = projectStatusSchema.safeParse(params.get("status"));
  const status = parsedStatus.success ? parsedStatus.data : undefined;

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };
  const canCreate = can(ctx.roles, "EDIT", "PROJECTS");

  let result = { data: [] as Awaited<ReturnType<typeof listProjects>>["data"], total: 0 };
  try {
    result = await listProjects({ status, search, page, pageSize: PAGE_SIZE }, ctx);
  } catch (err) {
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
    throw err;
  }
  const canonical = canonicalListHref("/proyectos", query, PAGE_SIZE, result.total);
  if (canonical) redirect(canonical);

  return (
    <PageShell variant="default" className="space-y-6">
      <PageListHeader
        title="Proyectos"
        subtitle={`${result.total} ${result.total === 1 ? "proyecto" : "proyectos"}`}
        actions={
          <>
            <ProjectListExportButton projects={result.data} />
            {canCreate ? <Button asChild>
              <Link href="/proyectos/nuevo">+ Nuevo proyecto</Link>
            </Button> : null}
          </>
        }
      />

      <Suspense fallback={<ListSectionSkeleton variant="cards" className="md:grid-cols-2 xl:grid-cols-2" />}>
        <ProjectFilters page={page} pageSize={PAGE_SIZE} total={result.total}>
          <ProjectListSection projects={result.data} canCreate={canCreate} />
        </ProjectFilters>
      </Suspense>
    </PageShell>
  );
}
