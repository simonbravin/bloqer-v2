import type { Prisma } from "@bloqer/database";
import { findActiveCompanyInTenant } from "../company/company.service";
import { isCrossCompany } from "../company-scope";
import { canMutateJobsiteLogAsContributor } from "../jobsite-log/jobsite-log-access";
import { filterUserIdsByProjectAccess } from "../security/access";
import { assertTenantModuleEnabledWithGate, getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";

type ObservationScope = { projectId: string; companyId: string };

/** Check live account, role, membership and project assignment inside the mutation transaction. */
export async function requireObservationParticipants(
  tx: Prisma.TransactionClient,
  scope: ObservationScope,
  ctx: ServiceContext,
  permission: (roles: ServiceContext["roles"]) => boolean,
  assigneeUserId?: string,
) {
  assertTenantModuleEnabledWithGate(await getTenantModuleGate(ctx, tx), "JOBSITE_LOG");
  if (!permission(ctx.roles) || isCrossCompany(scope.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "Sin permiso para esta observación.");
  }
  if (!await findActiveCompanyInTenant(scope.companyId, ctx.tenantId, tx)) {
    throw new ServiceError("CONFLICT", "La empresa de la observación está inactiva.");
  }
  const candidates = assigneeUserId ? [ctx.actorUserId, assigneeUserId] : [ctx.actorUserId];
  const allowed = await filterUserIdsByProjectAccess(ctx.tenantId, scope.projectId, candidates,
    { companyId: scope.companyId, canView: permission }, tx);
  if (!allowed.includes(ctx.actorUserId)) throw new ServiceError("FORBIDDEN", "Sin permiso para esta observación.");
  if (assigneeUserId && !allowed.includes(assigneeUserId)) {
    throw new ServiceError("VALIDATION", "Elegí un responsable habilitado para esta obra y empresa.");
  }
}

type LockedObservation = Pick<Prisma.JobsiteObservationGetPayload<true>,
  "id" | "tenantId" | "companyId" | "projectId" | "assigneeUserId" | "resolutionNote" | "closedAt" | "closedByUserId">;

/** Project row comes first. Every write that can change the reviewed note or files takes this same observation lock. */
export async function lockObservation(
  tx: Prisma.TransactionClient,
  projectId: string,
  id: string,
  ctx: ServiceContext,
): Promise<LockedObservation> {
  const [row] = await tx.$queryRaw<LockedObservation[]>`
    SELECT o.id, o."tenantId", o."companyId", o."projectId", o."assigneeUserId",
           o."resolutionNote", o."closedAt", o."closedByUserId"
    FROM jobsite_observations o
    JOIN projects p ON p.id = o."projectId" AND p."tenantId" = o."tenantId"
      AND (p."companyId" IS NULL OR p."companyId" = o."companyId")
    WHERE o.id = ${id} AND o."projectId" = ${projectId} AND o."tenantId" = ${ctx.tenantId}
      AND (${ctx.companyId}::text IS NULL OR o."companyId" = ${ctx.companyId})
    FOR UPDATE OF o`;
  if (!row) throw new ServiceError("NOT_FOUND", "Observación no encontrada.");
  return row;
}

export function requireOpenObservationAssignee(observation: Pick<LockedObservation, "assigneeUserId" | "closedAt">, ctx: ServiceContext) {
  if (observation.assigneeUserId !== ctx.actorUserId) {
    throw new ServiceError("FORBIDDEN", "Solo el responsable puede aportar la resolución.");
  }
  if (observation.closedAt) throw new ServiceError("CONFLICT", "La observación ya está cerrada.");
}

export async function lockObservationForEvidence(
  tx: Prisma.TransactionClient,
  scope: ObservationScope & { id: string },
  ctx: ServiceContext,
) {
  const row = await lockObservation(tx, scope.projectId, scope.id, ctx);
  if (row.companyId !== scope.companyId) throw new ServiceError("NOT_FOUND", "Observación no encontrada.");
  await requireObservationParticipants(tx, row, ctx, canMutateJobsiteLogAsContributor);
  requireOpenObservationAssignee(row, ctx);
}
