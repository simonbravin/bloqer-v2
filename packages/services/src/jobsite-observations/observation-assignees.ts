import { prisma } from "@bloqer/database";
import { resolveActiveCompanyId } from "../company/company.service";
import { canMutateJobsiteLogAsContributor } from "../jobsite-log/jobsite-log-access";
import { requireProjectAccess, filterUserIdsByProjectAccess } from "../security/access";
import { assertJobsiteLogTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { ServiceError, type ServiceContext } from "../types";

export async function listObservationAssignees(projectId: string, ctx: ServiceContext) {
  if (!canMutateJobsiteLogAsContributor(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permiso para asignar observaciones.");
  }
  await assertJobsiteLogTenantModule(ctx);
  const project = await requireProjectAccess(projectId, ctx);
  const companyId = await resolveActiveCompanyId(ctx, project.companyId);
  if (!companyId || project.status !== "ACTIVE") return [];

  const members = await prisma.userMembership.findMany({
    where: { tenantId: ctx.tenantId, status: "ACTIVE", user: { status: "ACTIVE" } },
    select: { user: { select: { id: true, name: true, email: true } } },
    orderBy: [{ user: { name: "asc" } }, { user: { email: "asc" } }],
  });
  const allowed = new Set(await filterUserIdsByProjectAccess(ctx.tenantId, projectId,
    members.map(({ user }) => user.id), { companyId, canView: canMutateJobsiteLogAsContributor }));
  return members.filter(({ user }) => allowed.has(user.id))
    .map(({ user }) => ({ id: user.id, label: user.name?.trim() || user.email }));
}
