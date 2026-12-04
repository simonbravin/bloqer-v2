import { createHash } from "node:crypto";
import { prisma, type Prisma } from "@bloqer/database";
import { createJobsiteObservationSchema, INLINE_DOCUMENT_PREVIEW_MIME_TYPES, type CreateJobsiteObservationInput } from "@bloqer/validators";
import { log } from "../audit/audit.service";
import { resolveDefaultCompanyIdForTenant } from "../company/company.service";
import { isCrossCompany } from "../company-scope";
import { canMutateJobsiteLogAsContributor, canSuperviseJobsiteLog, canViewJobsiteLogArea } from "../jobsite-log/jobsite-log-access";
import { lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { requireProjectAccess } from "../security/access";
import { assertJobsiteLogTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { ServiceError, type ServiceContext } from "../types";
import { lockObservation, requireObservationParticipants, requireOpenObservationAssignee } from "./observation-access";

const transactionOptions = { maxWait: 10_000, timeout: 30_000 };
const personSelect = { select: { user: { select: { name: true, email: true } } } } as const;
const listSelect = {
  id: true, description: true, createdAt: true, closedAt: true, assigneeUserId: true, assignee: personSelect,
} as const;
type ListRow = Prisma.JobsiteObservationGetPayload<{ select: typeof listSelect }>;
type Scope = { id: string; tenantId: string; companyId: string; projectId: string };
type Person = { user: { name: string | null; email: string } };

function personName(person: Person) {
  return person.user.name?.trim() || person.user.email;
}

function listRow(row: ListRow) {
  return {
    id: row.id, description: row.description, assigneeUserId: row.assigneeUserId,
    assigneeName: personName(row.assignee), createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
  };
}

async function readableProject(projectId: string, ctx: ServiceContext) {
  await assertJobsiteLogTenantModule(ctx);
  if (!canViewJobsiteLogArea(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permiso para ver observaciones de obra.");
  return requireProjectAccess(projectId, ctx);
}

export async function listJobsiteObservations(projectId: string, ctx: ServiceContext) {
  const project = await readableProject(projectId, ctx);
  const rows = await prisma.jobsiteObservation.findMany({
    where: { tenantId: ctx.tenantId, projectId, companyId: project.companyId ?? ctx.companyId ?? undefined },
    select: listSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return rows.map(listRow);
}

function evidenceFiles(db: Prisma.TransactionClient, scope: Scope) {
  return db.documentAttachment.findMany({
    where: {
      tenantId: scope.tenantId, companyId: scope.companyId, projectId: scope.projectId,
      linkedEntityType: "JOBSITE_OBSERVATION", linkedEntityId: scope.id,
      status: "ACTIVE", storageProvider: "R2", sizeBytes: { gt: 0 },
      mimeType: { in: [...INLINE_DOCUMENT_PREVIEW_MIME_TYPES] },
      storageKey: { startsWith: `${scope.tenantId}/${scope.projectId}/` },
      OR: [{ folderId: null }, { folder: { tenantId: scope.tenantId, projectId: scope.projectId } }],
    },
    select: { id: true, originalFileName: true, mimeType: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

function reviewToken(id: string, note: string | null, files: { id: string }[]) {
  return createHash("sha256").update(JSON.stringify([id, note, files.map(file => file.id)])).digest("hex");
}

function requireCurrentReview(current: string, expected: string) {
  if (current !== expected) {
    throw new ServiceError("CONFLICT", "La evidencia cambió. Actualizá la ficha y revisá la resolución antes de continuar.");
  }
}

export async function getJobsiteObservation(projectId: string, id: string, ctx: ServiceContext) {
  const project = await readableProject(projectId, ctx);
  const row = await prisma.jobsiteObservation.findFirst({
    where: { id, tenantId: ctx.tenantId, projectId, companyId: project.companyId ?? ctx.companyId ?? undefined },
    select: {
      ...listSelect, tenantId: true, projectId: true, companyId: true, resolutionNote: true,
      creator: personSelect, closer: personSelect,
    },
  });
  if (!row) throw new ServiceError("NOT_FOUND", "Observación no encontrada.");
  const files = await evidenceFiles(prisma, row);
  const editable = row.closedAt === null && project.status === "ACTIVE";
  return {
    ...listRow(row), projectId, createdByName: personName(row.creator),
    closedByName: row.closer ? personName(row.closer) : null, resolutionNote: row.resolutionNote,
    files, reviewToken: reviewToken(id, row.resolutionNote, files),
    canEditEvidence: editable && row.assigneeUserId === ctx.actorUserId && canMutateJobsiteLogAsContributor(ctx.roles),
    canClose: editable && canSuperviseJobsiteLog(ctx.roles),
  };
}

export async function createJobsiteObservation(raw: CreateJobsiteObservationInput, ctx: ServiceContext) {
  const parsed = createJobsiteObservationSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("VALIDATION", parsed.error.issues[0]?.message ?? "Revisá los datos de la observación.");
  const { id, projectId, description, assigneeUserId } = parsed.data;
  await readableProject(projectId, ctx);

  return prisma.$transaction(async tx => {
    const project = await lockProjectForOperationalMutation(tx, projectId, ctx);
    const companyId = await resolveDefaultCompanyIdForTenant(ctx.tenantId, project.companyId ?? ctx.companyId, tx);
    if (!companyId || isCrossCompany(companyId, ctx)) throw new ServiceError("FORBIDDEN", "No se pudo determinar la empresa de la observación.");
    const scope = { companyId, projectId };
    // A replay after a lost response requires a currently authorized author.
    const recorded = await tx.jobsiteObservation.findFirst({ where: { id, tenantId: ctx.tenantId, ...scope } });
    await requireObservationParticipants(tx, scope, ctx, canMutateJobsiteLogAsContributor, recorded ? undefined : assigneeUserId);
    if (recorded) {
      if (recorded.createdByUserId !== ctx.actorUserId || recorded.assigneeUserId !== assigneeUserId || recorded.description !== description) {
        throw new ServiceError("CONFLICT", "El identificador de registro ya fue utilizado.");
      }
      return { id };
    }

    // The project lock serializes retries here. A colliding ID from another project must not reveal its row.
    const inserted = await tx.jobsiteObservation.createMany({
      data: [{ id, tenantId: ctx.tenantId, ...scope, description, assigneeUserId, createdByUserId: ctx.actorUserId }],
      skipDuplicates: true,
    });
    if (inserted.count !== 1) throw new ServiceError("CONFLICT", "El identificador de registro ya fue utilizado.");
    await log({
      ...scope, tenantId: ctx.tenantId, actorUserId: ctx.actorUserId, entityId: id,
      entityType: "JobsiteObservation", action: "jobsite_observation.created", after: { assigneeUserId },
    }, tx);
    return { id };
  }, transactionOptions);
}

export async function saveJobsiteObservationNote(
  projectId: string, id: string, note: string | null, expectedReview: string, ctx: ServiceContext,
) {
  if (note !== null && typeof note !== "string") throw new ServiceError("VALIDATION", "La nota de resolución debe ser texto.");
  const normalized = note?.trim() || null;
  await readableProject(projectId, ctx);
  return prisma.$transaction(async tx => {
    await lockProjectForOperationalMutation(tx, projectId, ctx);
    const row = await lockObservation(tx, projectId, id, ctx);
    await requireObservationParticipants(tx, row, ctx, canMutateJobsiteLogAsContributor);
    requireOpenObservationAssignee(row, ctx);
    if (row.resolutionNote === normalized) return { id };
    const files = await evidenceFiles(tx, row);
    requireCurrentReview(reviewToken(id, row.resolutionNote, files), expectedReview);
    await tx.jobsiteObservation.update({ where: { id }, data: { resolutionNote: normalized } });
    await log({
      projectId, companyId: row.companyId, tenantId: ctx.tenantId, actorUserId: ctx.actorUserId, entityId: id,
      entityType: "JobsiteObservation", action: "jobsite_observation.note_saved",
    }, tx);
    return { id };
  }, transactionOptions);
}

export async function closeJobsiteObservation(
  projectId: string, id: string, expectedReview: string, ctx: ServiceContext,
) {
  await readableProject(projectId, ctx);
  return prisma.$transaction(async tx => {
    await lockProjectForOperationalMutation(tx, projectId, ctx);
    const row = await lockObservation(tx, projectId, id, ctx);
    await requireObservationParticipants(tx, row, ctx, canSuperviseJobsiteLog);
    const files = await evidenceFiles(tx, row);
    if (!files.length) throw new ServiceError("VALIDATION", "Para cerrar hace falta al menos una foto o un PDF confirmado.");
    requireCurrentReview(reviewToken(id, row.resolutionNote, files), expectedReview);
    if (row.closedAt) {
      if (row.closedByUserId === ctx.actorUserId) return { id };
      throw new ServiceError("CONFLICT", "La observación ya fue cerrada. Actualizá la ficha.");
    }
    await tx.jobsiteObservation.update({ where: { id }, data: { closedAt: new Date(), closedByUserId: ctx.actorUserId } });
    await log({
      projectId, companyId: row.companyId, tenantId: ctx.tenantId, actorUserId: ctx.actorUserId, entityId: id,
      entityType: "JobsiteObservation", action: "jobsite_observation.closed",
      after: { reviewToken: expectedReview, documentIds: files.map(file => file.id) },
    }, tx);
    return { id };
  }, transactionOptions);
}
