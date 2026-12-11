import { createHash } from "node:crypto";
import { prisma, type Prisma } from "@bloqer/database";
import { resolveDisplayTimeZone, toIsoDateInTimeZone } from "@bloqer/utils";
import { resolveActiveCompanyId } from "../company/company.service";
import { changeOrdersForRfi } from "../change-orders/change-order-access";
import { ServiceError, type ServiceContext } from "../types";
import { canEditRfi, canSuperviseRfi, readableRfiProject, rfiActions, rfiRecipientOptions } from "./rfi-access";

const member = { select: { user: { select: { name: true, email: true } } } } as const;
const listSelect = {
  id: true, subject: true, status: true, dueDate: true, createdAt: true, raisedByUserId: true, raisedToUserId: true,
  raisedBy: member, raisedToUser: member, raisedToContact: { select: { legalName: true } },
} as const;
type ListRow = Prisma.RfiGetPayload<{ select: typeof listSelect }>;
export type RfiRecord = Prisma.RfiGetPayload<true>;

function personName(person: { name: string | null; email: string }) {
  return person.name?.trim() || person.email;
}

export function rfiFingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function rfiVersion(row: RfiRecord) {
  return rfiFingerprint([row.id, row.status, row.subject, row.description, row.priority, row.raisedToUserId,
    row.raisedToContactId, row.dueDate?.toISOString(), row.response, row.closureWithoutResponseReason]);
}

function displayRow(row: ListRow, today: string) {
  const dueDate = row.dueDate?.toISOString().slice(0, 10) ?? null;
  return {
    id: row.id, subject: row.subject, status: row.status, createdAt: row.createdAt.toISOString(), dueDate,
    isOverdue: row.status === "SUBMITTED" && dueDate !== null && dueDate < today,
    raisedByUserId: row.raisedByUserId, raisedByName: personName(row.raisedBy.user), raisedToUserId: row.raisedToUserId,
    raisedToName: row.raisedToUser ? personName(row.raisedToUser.user) : row.raisedToContact!.legalName,
  };
}

export async function getProjectRfiWorkspace(
  projectId: string, ctx: ServiceContext, options: { includeRecipients?: boolean; includeRows?: boolean } = {},
) {
  const project = await readableRfiProject(projectId, ctx);
  const [settings, companyId, rows] = await Promise.all([
    prisma.project.findFirstOrThrow({ where: { id: projectId, tenantId: ctx.tenantId },
      select: { rfiResponseDays: true, tenant: { select: { timezone: true } } } }),
    resolveActiveCompanyId(ctx, project.rfiCompanyId),
    options.includeRows === false ? [] : prisma.rfi.findMany({ where: { tenantId: ctx.tenantId, projectId, companyId: project.rfiCompanyId ?? undefined },
      select: listSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
  ]);
  const today = toIsoDateInTimeZone(new Date(), resolveDisplayTimeZone(settings.tenant.timezone));
  const canCreate = companyId !== null && project.status === "ACTIVE" && canEditRfi(ctx.roles) && canEditRfi(project.liveRoles);
  return {
    rows: rows.map(row => displayRow(row, today)), responseDays: settings.rfiResponseDays,
    canCreate, canConfigure: project.status === "ACTIVE" && canSuperviseRfi(ctx.roles) && canSuperviseRfi(project.liveRoles),
    recipients: options.includeRecipients && canCreate && companyId
      ? await rfiRecipientOptions(prisma, { tenantId: ctx.tenantId, projectId, companyId }, ctx) : [],
  };
}

export async function getProjectRfi(projectId: string, id: string, ctx: ServiceContext, options: { includeRecipients?: boolean } = {}) {
  const project = await readableRfiProject(projectId, ctx);
  const row = await prisma.rfi.findFirst({
    where: { id, projectId, tenantId: ctx.tenantId, companyId: project.rfiCompanyId ?? undefined },
    include: {
      raisedBy: member, raisedToUser: member, raisedToContact: { select: { legalName: true } },
      project: { select: { rfiResponseDays: true } }, tenant: { select: { timezone: true } }, company: { select: { status: true } },
    },
  });
  if (!row) throw new ServiceError("NOT_FOUND", "Consulta técnica no encontrada.");
  const events = await prisma.auditLog.findMany({
    where: { tenantId: ctx.tenantId, companyId: row.companyId, projectId, entityId: id, entityType: "Rfi" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: {
      action: true, createdAt: true, after: true, actor: { select: { name: true, email: true } },
    },
  });
  const submitted = events.find(event => event.action === "rfi.submitted")?.after;
  const committedDays = submitted && typeof submitted === "object" && !Array.isArray(submitted)
    && typeof submitted.responseDays === "number" ? submitted.responseDays : null;
  const actions = rfiActions(row, ctx);
  const current = rfiActions(row, { actorUserId: ctx.actorUserId, roles: project.liveRoles });
  for (const key of Object.keys(actions) as (keyof typeof actions)[]) {
    actions[key] = project.status === "ACTIVE" && row.company.status === "ACTIVE" && actions[key] && current[key];
  }
  const [linkedOrders, recipients] = await Promise.all([
    changeOrdersForRfi(prisma, row, ctx),
    options.includeRecipients && actions.canEditDraft ? rfiRecipientOptions(prisma, row, ctx) : [],
  ]);
  return {
    ...displayRow(row, toIsoDateInTimeZone(new Date(), resolveDisplayTimeZone(row.tenant.timezone))),
    projectId, description: row.description, priority: row.priority, response: row.response, raisedToContactId: row.raisedToContactId,
    closureWithoutResponseReason: row.closureWithoutResponseReason, responseDays: row.status === "DRAFT" ? row.project.rfiResponseDays : committedDays,
    version: rfiVersion(row), recipients, ...actions, ...linkedOrders,
    history: events.map(event => ({ action: event.action, createdAt: event.createdAt.toISOString(), actorName: event.actor ? personName(event.actor) : null })),
  };
}
