import { redirect } from "next/navigation";
import { can } from "@bloqer/domain";
import { ProjectForm } from "@/features/projects";
import { getCurrentUser } from "@/lib/auth";
import { getTenantModuleGate, listProjectCreationClients } from "@bloqer/services";
import { createProjectAction } from "../actions";
import { PageShell } from "@/components/layout/page-shell";
import { PageListHeader } from "@/components/ui/page-list-header";

export default async function NuevoProyectoPage() {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  if (!can(ctx.roles, "EDIT", "PROJECTS")) redirect("/proyectos");
  const gate = await getTenantModuleGate(ctx);
  if (!gate.isEnabled("PROJECTS")) redirect("/dashboard");

  const clients = await listProjectCreationClients(ctx);

  return (
    <PageShell variant="default" className="space-y-6">
      <PageListHeader title="Nuevo proyecto" subtitle="Alta de obra" />

      <div className="rounded-xl border bg-card p-6 shadow-sm">
        <ProjectForm
          clients={clients}
          canEditDirectory={gate.isEnabled("DIRECTORY") && can(ctx.roles, "EDIT", "DIRECTORY")}
          onSubmit={createProjectAction}
        />
      </div>
    </PageShell>
  );
}
