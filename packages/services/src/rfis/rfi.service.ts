import { prisma, type Prisma } from "@bloqer/database";
import { productCalendarDateUtc, resolveDisplayTimeZone } from "@bloqer/utils";
import {
  createProjectRfiSchema, rfiDraftSchema, rfiTransitionSchema,
  type CreateProjectRfiInput, type RfiDraftInput, type RfiTransitionInput,
} from "@bloqer/validators";
import { log } from "../audit/audit.service";
import { resolveDefaultCompanyIdForTenant } from "../company/company.service";
import { isCrossCompany } from "../company-scope";
import { lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { filterUserIdsByProjectAccess } from "../security/access";
import { assertTenantModuleEnabledWithGate, getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import {
  canEditRfi, canSuperviseRfi, lockRfi, readableRfiProject, requireRfiPermission,
  rfiActions, rfiRecipientOptions, type RfiScope,
} from "./rfi-access";
import { rfiFingerprint, rfiVersion, type RfiRecord } from "./rfi-read";
export { getProjectRfi, getProjectRfiWorkspace } from "./rfi-read";

const txOptions = { maxWait: 10_000, timeout: 30_000 };
type Db = Prisma.TransactionClient;
type Draft = ReturnType<typeof rfiDraftSchema.parse>;

function draftFingerprint(draft: Pick<RfiRecord, "subject" | "description" | "priority" | "raisedToUserId" | "raisedToContactId">) {
  return rfiFingerprint([draft.subject, draft.description, draft.priority, draft.raisedToUserId, draft.raisedToContactId]);
}

async function checkRecipient(tx: Db, scope: RfiScope, draft: Pick<Draft, "raisedToUserId" | "raisedToContactId">, ctx: ServiceContext) {
  const eligible = await rfiRecipientOptions(tx, scope, ctx, { userId: draft.raisedToUserId, contactId: draft.raisedToContactId });
  if (!eligible.length) throw new ServiceError("VALIDATION", "El destinatario ya no está disponible para esta obra.");
}

function audit(tx: Db, row: RfiScope & { id: string }, ctx: ServiceContext, action: string,
  after: Prisma.InputJsonObject, before?: Prisma.InputJsonObject) {
  return log({ tenantId: row.tenantId, projectId: row.projectId, companyId: row.companyId,
    actorUserId: ctx.actorUserId, entityType: "Rfi", entityId: row.id, action, after, before }, tx);
}

function replay(tx: Db, scope: RfiScope & { id: string }, ctx: ServiceContext, action: string, signature: string) {
  return tx.auditLog.findFirst({
    where: { tenantId: ctx.tenantId, companyId: scope.companyId, projectId: scope.projectId, actorUserId: ctx.actorUserId,
      entityId: scope.id, entityType: "Rfi", action, after: { path: ["requestHash"], equals: signature } },
    select: { id: true },
  });
}

export function rfiDueDate(days: number, timeZone: string, now = new Date()): Date {
  if (!Number.isSafeInteger(days) || days < 0) throw new ServiceError("VALIDATION", "Ingresá un número entero de días igual o mayor a cero.");
  const due = productCalendarDateUtc(now, resolveDisplayTimeZone(timeZone));
  due.setUTCDate(due.getUTCDate() + days);
  if (!Number.isFinite(due.getTime()) || due.getUTCFullYear() > 9999) {
    throw new ServiceError("VALIDATION", "El plazo debe dar una fecha de vencimiento válida.");
  }
  return due;
}

export async function setProjectRfiResponseDays(projectId: string, days: number, ctx: ServiceContext, expectedDays: number | null) {
  await readableRfiProject(projectId, ctx);
  if (!canSuperviseRfi(ctx.roles)) throw new ServiceError("FORBIDDEN", "Solo la jefatura puede configurar el plazo.");
  return prisma.$transaction(async tx => {
    await lockProjectForOperationalMutation(tx, projectId, ctx);
    const project = await tx.project.findFirstOrThrow({ where: { id: projectId, tenantId: ctx.tenantId },
      select: { companyId: true, rfiResponseDays: true, tenant: { select: { timezone: true } } } });
    if (isCrossCompany(project.companyId, ctx)) throw new ServiceError("FORBIDDEN", "La obra pertenece a otra empresa.");
    // The response period belongs to the whole project, including a project shared between companies.
    assertTenantModuleEnabledWithGate(await getTenantModuleGate(ctx, tx), "RFIS");
    const [member, allowed] = await Promise.all([
      tx.userMembership.findUnique({ where: { userId_tenantId: { userId: ctx.actorUserId, tenantId: ctx.tenantId } }, select: { roles: true } }),
      filterUserIdsByProjectAccess(ctx.tenantId, projectId, [ctx.actorUserId], undefined, tx),
    ]);
    if (!allowed.length || !member || !canSuperviseRfi(member.roles)) throw new ServiceError("FORBIDDEN", "Solo la jefatura puede configurar el plazo.");
    rfiDueDate(days, project.tenant.timezone);
    if (project.rfiResponseDays === days) return;
    if (project.rfiResponseDays !== expectedDays) throw new ServiceError("CONFLICT", "El plazo cambió. Actualizá la obra antes de guardar.");
    await tx.project.update({ where: { id: projectId }, data: { rfiResponseDays: days } });
    await log({ tenantId: ctx.tenantId, projectId, companyId: project.companyId, actorUserId: ctx.actorUserId,
      entityId: projectId, entityType: "Project", action: "project.rfi_response_days_updated",
      before: { responseDays: project.rfiResponseDays }, after: { responseDays: days } }, tx);
  }, txOptions);
}

export async function createProjectRfi(raw: CreateProjectRfiInput, ctx: ServiceContext) {
  const parsed = createProjectRfiSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("VALIDATION", parsed.error.issues[0]?.message ?? "Revisá la consulta.");
  const { id, projectId, ...draft } = parsed.data;
  const { rfiCompanyId } = await readableRfiProject(projectId, ctx);
  return prisma.$transaction(async tx => {
    const project = await lockProjectForOperationalMutation(tx, projectId, ctx);
    const companyId = await resolveDefaultCompanyIdForTenant(ctx.tenantId, project.companyId ?? rfiCompanyId, tx);
    if (!companyId) throw new ServiceError("VALIDATION", "No se pudo determinar la empresa de esta consulta.");
    const scope = { tenantId: ctx.tenantId, companyId, projectId };
    await requireRfiPermission(tx, scope, ctx, canEditRfi);
    const signature = draftFingerprint(draft);
    if (await replay(tx, { id, ...scope }, ctx, "rfi.created", signature)) return { id };
    await checkRecipient(tx, scope, draft, ctx);
    const inserted = await tx.rfi.createMany({ data: [{ id, ...scope, ...draft, raisedByUserId: ctx.actorUserId }], skipDuplicates: true });
    if (inserted.count !== 1) throw new ServiceError("CONFLICT", "El identificador de registro ya pertenece a otra consulta.");
    await audit(tx, { ...scope, id }, ctx, "rfi.created", { status: "DRAFT", requestHash: signature });
    return { id };
  }, txOptions);
}

export async function updateProjectRfiDraft(
  projectId: string, id: string, raw: RfiDraftInput, expectedVersion: string, ctx: ServiceContext,
) {
  const parsed = rfiDraftSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("VALIDATION", parsed.error.issues[0]?.message ?? "Revisá la consulta.");
  await readableRfiProject(projectId, ctx);
  return prisma.$transaction(async tx => {
    await lockProjectForOperationalMutation(tx, projectId, ctx);
    const row = await lockRfi(tx, projectId, id, ctx);
    await requireRfiPermission(tx, row, ctx, roles => rfiActions({ ...row, status: "DRAFT" }, { ...ctx, roles }).canEditDraft);
    const signature = rfiFingerprint([expectedVersion, draftFingerprint(parsed.data)]);
    if (await replay(tx, row, ctx, "rfi.updated", signature)) return { id };
    if (row.status !== "DRAFT") throw new ServiceError("CONFLICT", "Solo se puede editar un borrador.");
    if (rfiVersion(row) !== expectedVersion) throw new ServiceError("CONFLICT", "La consulta cambió. Actualizá la ficha antes de guardar.");
    await checkRecipient(tx, row, parsed.data, ctx);
    if (draftFingerprint(row) === draftFingerprint(parsed.data)) return { id };
    await tx.rfi.update({ where: { id }, data: parsed.data });
    await audit(tx, row, ctx, "rfi.updated", { status: "DRAFT", requestHash: signature });
    return { id };
  }, txOptions);
}

const transitions = {
  submit: { from: "DRAFT", permission: "canSubmit", status: "SUBMITTED", event: "rfi.submitted" },
  answer: { from: "SUBMITTED", permission: "canAnswer", status: "ANSWERED", event: "rfi.answered" },
  close: { from: "ANSWERED", permission: "canClose", status: "CLOSED", event: "rfi.closed" },
  cancel: { from: "DRAFT", permission: "canCancel", status: "CANCELLED", event: "rfi.cancelled" },
} as const;

async function transitionContent(tx: Db, row: RfiRecord, input: ReturnType<typeof rfiTransitionSchema.parse>, ctx: ServiceContext) {
  const data: Prisma.RfiUpdateInput = { status: transitions[input.action].status };
  let responseDays: number | null = null;
  if ((input.response && input.action !== "answer") || (input.reason && input.action !== "close")) {
    throw new ServiceError("VALIDATION", "La respuesta o el motivo no corresponden a esta operación.");
  }
  switch (input.action) {
    case "submit": {
      await checkRecipient(tx, row, row, ctx);
      const project = await tx.project.findUniqueOrThrow({ where: { id: row.projectId }, select: {
        rfiResponseDays: true, tenant: { select: { timezone: true } },
      } });
      responseDays = project.rfiResponseDays;
      if (responseDays === null) throw new ServiceError("CONFLICT", "El jefe debe configurar el plazo de respuesta antes de enviar.");
      data.dueDate = rfiDueDate(responseDays, project.tenant.timezone);
      break;
    }
    case "answer":
      if (!input.response) throw new ServiceError("VALIDATION", "Escribí la respuesta recibida.");
      data.response = input.response;
      break;
    case "close":
      if (row.status === "SUBMITTED" && !input.reason) throw new ServiceError("VALIDATION", "Explicá el motivo del cierre sin respuesta.");
      if (row.status === "ANSWERED" && input.reason) throw new ServiceError("VALIDATION", "Esta consulta ya tiene una respuesta registrada.");
      data.closureWithoutResponseReason = input.reason;
      break;
  }
  return { data, responseDays };
}

export async function transitionProjectRfi(projectId: string, id: string, raw: RfiTransitionInput, ctx: ServiceContext) {
  const parsed = rfiTransitionSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("VALIDATION", parsed.error.issues[0]?.message ?? "Operación inválida.");
  const input = parsed.data;
  const step = transitions[input.action];
  await readableRfiProject(projectId, ctx);
  return prisma.$transaction(async tx => {
    await lockProjectForOperationalMutation(tx, projectId, ctx);
    const row = await lockRfi(tx, projectId, id, ctx);
    // A replay must still come from a current participant with permission for the original action.
    await requireRfiPermission(tx, row, ctx, roles => rfiActions({ ...row, status: step.from }, { ...ctx, roles })[step.permission]);
    const signature = rfiFingerprint([input.action, input.expectedVersion, input.response, input.reason]);
    if (await replay(tx, row, ctx, step.event, signature)) return { id };
    if (!rfiActions(row, ctx)[step.permission] || rfiVersion(row) !== input.expectedVersion) {
      throw new ServiceError("CONFLICT", "La consulta cambió. Actualizá la ficha antes de continuar.");
    }
    const { data, responseDays } = await transitionContent(tx, row, input, ctx);
    const saved = await tx.rfi.update({ where: { id }, data, select: { dueDate: true } });
    await audit(tx, row, ctx, step.event, {
      status: step.status, requestHash: signature, ...(input.action === "submit" ? {
        responseDays, dueDate: saved.dueDate!.toISOString().slice(0, 10),
      } : {}),
    }, { status: row.status });
    return { id };
  }, txOptions);
}
