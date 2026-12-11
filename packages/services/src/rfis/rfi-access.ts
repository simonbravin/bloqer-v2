import { prisma, type Prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { findActiveCompanyInTenant } from "../company/company.service";
import { isCrossCompany } from "../company-scope";
import { filterUserIdsByProjectAccess, requireProjectAccess } from "../security/access";
import { assertTenantModuleEnabled, assertTenantModuleEnabledWithGate, getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";

type Roles = ServiceContext["roles"];
type Actor = Pick<ServiceContext, "actorUserId" | "roles">;
type ParticipantRow = Pick<Prisma.RfiGetPayload<true>, "status" | "raisedByUserId" | "raisedToUserId">;
export type RfiScope = { tenantId: string; companyId: string; projectId: string };

export const canViewRfi = (roles: Roles) => can(roles, "VIEW", "RFIS");
export const canEditRfi = (roles: Roles) => can(roles, "EDIT", "RFIS");
export const canSuperviseRfi = (roles: Roles) =>
  can(roles, "APPROVE", "RFIS") || (canEditRfi(roles) && can(roles, "EDIT", "PROJECTS"));

export function rfiActions(row: ParticipantRow, ctx: Actor) {
  const supervisor = canSuperviseRfi(ctx.roles);
  const author = row.raisedByUserId === ctx.actorUserId && canEditRfi(ctx.roles);
  const recipient = row.raisedToUserId === ctx.actorUserId && canEditRfi(ctx.roles);
  const draft = row.status === "DRAFT";
  const submitted = row.status === "SUBMITTED";
  return {
    canEditDraft: draft && (author || supervisor),
    canSubmit: draft && (author || supervisor),
    canAnswer: submitted && (recipient || (!row.raisedToUserId && supervisor)),
    canClose: (submitted || row.status === "ANSWERED") && supervisor,
    canCancel: (draft || submitted) && (author || supervisor),
    canAttach: (draft && (author || supervisor)) || (submitted && (author || recipient || supervisor)),
  };
}

export function canAttachRfi(row: ParticipantRow, ctx: Actor) {
  return rfiActions(row, ctx).canAttach;
}

export async function readableRfiProject(projectId: string, ctx: ServiceContext) {
  await assertTenantModuleEnabled(ctx, "RFIS");
  if (!canViewRfi(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permiso para ver consultas técnicas.");
  const [project, allowed, member] = await Promise.all([
    requireProjectAccess(projectId, ctx),
    filterUserIdsByProjectAccess(ctx.tenantId, projectId, [ctx.actorUserId]),
    prisma.userMembership.findUnique({
      where: { userId_tenantId: { userId: ctx.actorUserId, tenantId: ctx.tenantId } },
      select: { roles: true, companyId: true },
    }),
  ]);
  if (!allowed.length || !member || !canViewRfi(member.roles) || isCrossCompany(member.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "Sin permiso vigente para ver consultas técnicas de esta obra.");
  }
  return { ...project, rfiCompanyId: project.companyId ?? ctx.companyId ?? member.companyId, liveRoles: member.roles };
}

export async function requireRfiPermission(
  tx: Prisma.TransactionClient, scope: RfiScope, ctx: ServiceContext, permission: (roles: Roles) => boolean,
) {
  assertTenantModuleEnabledWithGate(await getTenantModuleGate(ctx, tx), "RFIS");
  if (!permission(ctx.roles) || scope.tenantId !== ctx.tenantId || isCrossCompany(scope.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "Sin permiso para esta operación en la consulta técnica.");
  }
  if (!await findActiveCompanyInTenant(scope.companyId, ctx.tenantId, tx)) {
    throw new ServiceError("CONFLICT", "La empresa de la consulta está inactiva.");
  }
  const actors = await filterUserIdsByProjectAccess(ctx.tenantId, scope.projectId, [ctx.actorUserId],
    { companyId: scope.companyId, canView: permission }, tx);
  if (!actors.length) throw new ServiceError("FORBIDDEN", "Sin permiso vigente para esta consulta técnica.");
}

/** Caller holds the project lock. Keep the same scope when the classifier runs after uploading bytes. */
export async function lockRfi(tx: Prisma.TransactionClient, projectId: string, id: string, ctx: ServiceContext) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT r.id FROM rfis r
    JOIN projects p ON p.id = r."projectId" AND p."tenantId" = r."tenantId" AND (p."companyId" IS NULL OR p."companyId" = r."companyId")
    WHERE r.id = ${id} AND r."projectId" = ${projectId} AND r."tenantId" = ${ctx.tenantId}
      AND (${ctx.companyId}::text IS NULL OR r."companyId" = ${ctx.companyId}) FOR UPDATE OF r`;
  if (!rows.length) throw new ServiceError("NOT_FOUND", "Consulta técnica no encontrada.");
  return tx.rfi.findUniqueOrThrow({ where: { id } });
}

export async function lockRfiForAttachment(
  tx: Prisma.TransactionClient, scope: { id: string; projectId: string; companyId: string }, ctx: ServiceContext,
) {
  const row = await lockRfi(tx, scope.projectId, scope.id, ctx);
  if (row.companyId !== scope.companyId) throw new ServiceError("NOT_FOUND", "Consulta técnica no encontrada.");
  await requireRfiPermission(tx, row, ctx, roles => canAttachRfi(row, { actorUserId: ctx.actorUserId, roles }));
}

export async function rfiRecipientOptions(
  db: Prisma.TransactionClient, scope: RfiScope, ctx: ServiceContext, filter?: { userId?: string | null; contactId?: string | null },
) {
  const gate = await getTenantModuleGate(ctx, db);
  const contactWhere: Prisma.ContactWhereInput = { tenantId: scope.tenantId, status: "ACTIVE" };
  const actorHasDirectory = gate.isEnabled("DIRECTORY") && can(ctx.roles, "VIEW", "DIRECTORY");
  const canReadDirectory = actorHasDirectory && (await filterUserIdsByProjectAccess(
    scope.tenantId, scope.projectId, [ctx.actorUserId], { companyId: scope.companyId, canView: roles => can(roles, "VIEW", "DIRECTORY") }, db)).length > 0;
  if (!canReadDirectory) {
    contactWhere.projects = { some: { id: scope.projectId, tenantId: scope.tenantId } };
  }
  const [members, contacts] = await Promise.all([
    filter?.contactId ? [] : db.userMembership.findMany({
      where: { tenantId: scope.tenantId, status: "ACTIVE", user: { status: "ACTIVE" },
        ...(filter?.userId ? { userId: filter.userId } : {}) },
      select: { user: { select: { id: true, name: true, email: true } } },
      orderBy: [{ user: { name: "asc" } }, { user: { email: "asc" } }],
    }),
    filter?.userId ? [] : db.contact.findMany({
      where: { ...contactWhere, ...(filter?.contactId ? { id: filter.contactId } : {}) },
      select: { id: true, legalName: true }, orderBy: [{ legalName: "asc" }, { id: "asc" }],
    }),
  ]);
  const allowed = new Set(await filterUserIdsByProjectAccess(scope.tenantId, scope.projectId, members.map(m => m.user.id),
    { companyId: scope.companyId, canView: canEditRfi }, db));
  return [
    ...members.filter(m => allowed.has(m.user.id)).map(({ user }) => ({ kind: "USER" as const, id: user.id, label: user.name?.trim() || user.email })),
    ...contacts.map(contact => ({ kind: "CONTACT" as const, id: contact.id, label: contact.legalName })),
  ];
}
