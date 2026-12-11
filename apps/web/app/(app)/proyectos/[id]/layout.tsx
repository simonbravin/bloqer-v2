import { notFound, redirect } from "next/navigation";
import { getProjectShellInfo, getTenantModuleGate, ServiceError } from "@bloqer/services";
import { buildProjectWorkspaceNavigation } from "@bloqer/services/project-workspace-nav";
import { ProjectWorkspaceSubnav } from "@/components/layout/project-workspace-subnav";
import { getCurrentUser } from "@/lib/auth";

interface LayoutProps {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}

export default async function ProjectScopedLayout({ children, params }: LayoutProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id } = await params;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  try {
    const [project, gate] = await Promise.all([getProjectShellInfo(id, ctx), getTenantModuleGate(ctx)]);
    const groups = buildProjectWorkspaceNavigation(id, gate, ctx.roles, project.status);
    return <ProjectWorkspaceSubnav groups={groups}>{children}</ProjectWorkspaceSubnav>;
  } catch (err) {
    if (err instanceof ServiceError && err.code === "NOT_FOUND") notFound();
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
    throw err;
  }
}
