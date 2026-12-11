import { prisma, type Prisma } from "@bloqer/database";
import {
  createProjectChangeOrderSchema,
  transitionProjectChangeOrderSchema,
  updateProjectChangeOrderSchema,
  type CreateProjectChangeOrderInput,
  type TransitionProjectChangeOrderInput,
  type UpdateProjectChangeOrderInput,
} from "@bloqer/validators";
import { log } from "../audit/audit.service";
import { hashRequest } from "../contracts/contract-terms";
import { lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { requireProjectAccess } from "../security/access";
import { ServiceError, type ServiceContext } from "../types";
import {
  changeAccess,
  changeDraftAccess,
  lockChangeOrder,
  requireChangeWrite,
  type ChangeAccess,
  type ChangeLine,
  type ChangeScope,
} from "./change-order-access";
import { displayChangeLine, estimateChangeLines, orderVersion } from "./change-order-estimate";
import { activeChangeContracts, changeActions } from "./change-order-read";

export { getChangeOrderOptions, getProjectChangeOrder, getProjectChangeOrders } from "./change-order-read";
type Db = Prisma.TransactionClient;
type Proposal = Omit<ReturnType<typeof createProjectChangeOrderSchema.parse>, "id" | "projectId">;
function parse<T>(
  result: { success: true; data: T } | { success: false; error: { issues: { message: string }[] } },
): T {
  if (!result.success)
    throw new ServiceError("VALIDATION", result.error.issues[0]?.message ?? "Revisá los datos de la orden.");
  return result.data;
}
function sameVersion(actual: string, expected: string) {
  if (actual !== expected)
    throw new ServiceError("CONFLICT", "La orden cambió. Actualizá la ficha antes de continuar.");
}
function audit(
  tx: Db,
  scope: ChangeScope,
  id: string,
  action: string,
  ctx: ServiceContext,
  requestHash: string,
  after: Prisma.InputJsonObject,
  before?: Prisma.InputJsonObject,
) {
  return log(
    {
      ...scope,
      entityType: "ChangeOrder",
      entityId: id,
      action,
      actorUserId: ctx.actorUserId,
      after: { ...after, requestHash },
      before,
    },
    tx,
  );
}
function replay(
  tx: Db,
  scope: ChangeScope,
  entityId: string,
  action: string,
  ctx: ServiceContext,
  requestHash: string,
) {
  return tx.auditLog.findFirst({
    where: {
      ...scope,
      entityId,
      entityType: "ChangeOrder",
      action,
      actorUserId: ctx.actorUserId,
      after: { path: ["requestHash"], equals: requestHash },
    },
    select: { id: true },
  });
}
function withProject<T>(projectId: string, ctx: ServiceContext, operation: (tx: Db) => Promise<T>) {
  return requireProjectAccess(projectId, ctx).then(() =>
    prisma.$transaction(
      async (tx) => {
        await lockProjectForOperationalMutation(tx, projectId, ctx);
        return operation(tx);
      },
      { maxWait: 10_000, timeout: 30_000 },
    ),
  );
}

async function validateProposal(
  tx: Db,
  scope: ChangeScope,
  access: ChangeAccess,
  proposal: Proposal,
  existingSourceRfiId?: string | null,
) {
  if (!access.budget) throw new ServiceError("FORBIDDEN", "Sin permiso vigente para elegir partidas de la obra.");
  if (proposal.sourceRfiId) {
    if (!access.rfis) throw new ServiceError("FORBIDDEN", "Sin permiso para usar la consulta técnica de origen.");
    const rfi = await tx.rfi.findFirst({
      where: {
        ...scope,
        id: proposal.sourceRfiId,
        ...(proposal.sourceRfiId === existingSourceRfiId
          ? {}
          : { status: { in: ["SUBMITTED", "ANSWERED", "CLOSED"] } }),
      },
      select: { id: true },
    });
    if (!rfi) throw new ServiceError("VALIDATION", "Elegí una consulta formal de la misma obra y empresa.");
  }
  if (proposal.contractId) {
    if (!access.contracts) throw new ServiceError("FORBIDDEN", "Sin permiso para usar el contrato de cliente.");
    if (!(await activeChangeContracts(tx, scope, proposal.contractId)).length)
      throw new ServiceError("VALIDATION", "Elegí un contrato de cliente vigente de la misma obra y empresa.");
  }
  return estimateChangeLines(tx, scope, proposal.lines, proposal.currency);
}
function savedTerms(
  row: {
    description: string;
    currency: string;
    requiresAddendum: boolean;
    sourceRfiId: string | null;
    contractId: string | null;
  },
  lines: ChangeLine[],
) {
  return {
    description: row.description,
    currency: row.currency,
    requiresAddendum: row.requiresAddendum,
    sourceRfiId: row.sourceRfiId,
    contractId: row.contractId,
    lines: lines.map((line) => ({
      costItemId: line.costItemId,
      quantityDelta: line.quantityDelta.toFixed(4),
      estimatedUnitCost: line.estimatedUnitCost.toFixed(4),
    })),
  };
}
function snapshotHash(
  lines: ReadonlyArray<{
    costItemId: string;
    wbsCode: string;
    wbsName: string;
    unit: string;
    baseQuantity: string;
    quantityDelta: string;
    estimatedUnitCost: string;
    estimatedCostDelta: string;
  }>,
) {
  return hashRequest(
    lines.map((line) => [
      line.costItemId,
      line.wbsCode,
      line.wbsName,
      line.unit,
      line.baseQuantity,
      line.quantityDelta,
      line.estimatedUnitCost,
      line.estimatedCostDelta,
    ]),
  );
}
const linesFor = (tx: Db, scope: ChangeScope, id: string) =>
  tx.changeOrderLine.findMany({ where: { ...scope, changeOrderId: id }, orderBy: { position: "asc" } });

export async function createProjectChangeOrder(raw: CreateProjectChangeOrderInput, ctx: ServiceContext) {
  const { id, projectId, ...proposal } = parse(createProjectChangeOrderSchema.safeParse(raw));
  return withProject(projectId, ctx, async (tx) => {
    const access = await changeDraftAccess(tx, projectId, ctx,
      proposal.sourceRfiId ? { sourceRfiId: proposal.sourceRfiId } : undefined);
    const scope = requireChangeWrite(access);
    if (!access.budget || (proposal.sourceRfiId && !access.rfis) || (proposal.contractId && !access.contracts)) {
      throw new ServiceError("FORBIDDEN", "Sin permiso para usar el respaldo o las partidas de esta orden.");
    }
    const signature = hashRequest(proposal);
    if (await replay(tx, scope, id, "change_order.created", ctx, signature)) return { id };
    const estimate = await validateProposal(tx, scope, access, proposal);
    const { lines, ...terms } = proposal;
    const inserted = await tx.changeOrder.createMany({
      skipDuplicates: true,
      data: [{ ...scope, ...terms, id, createdByUserId: ctx.actorUserId, estimatedCostDelta: estimate.total }],
    });
    if (!inserted.count) throw new ServiceError("CONFLICT", "El identificador ya pertenece a otra orden de cambio.");
    await tx.changeOrderLine.createMany({
      data: estimate.rows.map((line) => ({ ...scope, ...line, changeOrderId: id })),
    });
    await audit(tx, scope, id, "change_order.created", ctx, signature, {
      ...terms,
      status: "DRAFT",
      estimatedCostDelta: estimate.total,
      lineCount: lines.length,
    });
    return { id };
  });
}

export async function updateProjectChangeOrder(
  projectId: string,
  id: string,
  raw: UpdateProjectChangeOrderInput,
  ctx: ServiceContext,
) {
  const { expectedVersion, ...proposal } = parse(updateProjectChangeOrderSchema.safeParse(raw));
  return withProject(projectId, ctx, async (tx) => {
    const row = await lockChangeOrder(tx, projectId, id, ctx);
    const access = await changeAccess(tx, projectId, ctx, row.companyId);
    const scope = requireChangeWrite(access);
    if ((row.sourceRfiId && !access.rfis) || (row.contractId && !access.contracts)) {
      throw new ServiceError(
        "FORBIDDEN",
        "La orden conserva un vínculo que no podés editar con tus permisos actuales.",
      );
    }
    const signature = hashRequest([expectedVersion, proposal]);
    if (await replay(tx, scope, id, "change_order.updated", ctx, signature)) return { id };
    if (row.sourceRfiId) {
      if (proposal.sourceRfiId && proposal.sourceRfiId !== row.sourceRfiId)
        throw new ServiceError("CONFLICT", "La consulta de origen de esta orden se conserva.");
      proposal.sourceRfiId = row.sourceRfiId;
    }
    if (row.status !== "DRAFT") throw new ServiceError("CONFLICT", "Sólo se edita una orden en borrador.");
    const existing = await linesFor(tx, scope, id);
    sameVersion(orderVersion(row, existing), expectedVersion);
    const estimate = await validateProposal(tx, scope, access, proposal, row.sourceRfiId);
    const old = savedTerms(row, existing);
    const unchanged =
      old.description === proposal.description &&
      old.currency === proposal.currency &&
      old.requiresAddendum === proposal.requiresAddendum &&
      old.sourceRfiId === proposal.sourceRfiId &&
      old.contractId === proposal.contractId &&
      snapshotHash(existing.map(displayChangeLine)) === snapshotHash(estimate.rows);
    if (unchanged) return { id };
    const { lines, ...terms } = proposal;
    await tx.changeOrderLine.deleteMany({ where: { ...scope, changeOrderId: id } });
    await tx.changeOrderLine.createMany({
      data: estimate.rows.map((line) => ({ ...scope, ...line, changeOrderId: id })),
    });
    await tx.changeOrder.update({ where: { id }, data: { ...terms, estimatedCostDelta: estimate.total } });
    await audit(
      tx,
      scope,
      id,
      "change_order.updated",
      ctx,
      signature,
      { ...terms, estimatedCostDelta: estimate.total, lineCount: lines.length },
      {
        description: row.description,
        estimatedCostDelta: row.estimatedCostDelta.toFixed(2),
        currency: row.currency,
        requiresAddendum: row.requiresAddendum,
      },
    );
    return { id };
  });
}

const steps = {
  submit: { flag: "canSubmit", status: "SUBMITTED", event: "change_order.submitted" },
  approve: { flag: "canApprove", status: "APPROVED", event: "change_order.approved" },
  reject: { flag: "canReject", status: "REJECTED", event: "change_order.rejected" },
  revise: { flag: "canRevise", status: "DRAFT", event: "change_order.revised" },
  apply: { flag: "canApply", status: "APPLIED", event: "change_order.applied" },
  cancel: { flag: "canCancel", status: "CANCELLED", event: "change_order.cancelled" },
} as const;

export async function transitionProjectChangeOrder(
  projectId: string,
  id: string,
  raw: TransitionProjectChangeOrderInput,
  ctx: ServiceContext,
) {
  const input = parse(transitionProjectChangeOrderSchema.safeParse(raw));
  const step = steps[input.action];
  return withProject(projectId, ctx, async (tx) => {
    const row = await lockChangeOrder(tx, projectId, id, ctx);
    const access = await changeAccess(tx, projectId, ctx, row.companyId);
    const scope = requireChangeWrite(access);
    const decision = input.action === "approve" || input.action === "reject";
    if (decision && !access.admin) throw new ServiceError("FORBIDDEN", "La decisión corresponde a Administración o al Propietario.");
    const signature = hashRequest(input);
    if (await replay(tx, scope, id, step.event, ctx, signature)) return { id };
    const edited =
      decision &&
      (await tx.auditLog.findFirst({
        where: {
          ...scope,
          entityType: "ChangeOrder",
          entityId: id,
          action: "change_order.updated",
          actorUserId: ctx.actorUserId,
        },
        select: { id: true },
      }));
    const involved = row.createdByUserId === ctx.actorUserId || Boolean(edited);
    if (decision && involved) {
      throw new ServiceError(
        "FORBIDDEN",
        "La decisión corresponde a un aprobador habilitado que no preparó ni editó esta orden.",
      );
    }
    const lines = await linesFor(tx, scope, id);
    sameVersion(orderVersion(row, lines), input.expectedVersion);
    const linked = await tx.addendum.findFirst({
      where: { ...scope, sourceChangeOrderId: id, status: { not: "CANCELLED" } },
      select: { id: true },
    });
    const formalOrigin =
      input.action !== "submit" ||
      Boolean(
        access.rfis &&
        row.sourceRfiId &&
        (await tx.rfi.findFirst({
          where: { ...scope, id: row.sourceRfiId, status: { in: ["SUBMITTED", "ANSWERED", "CLOSED"] } },
          select: { id: true },
        })),
      );
    if (!formalOrigin)
      throw new ServiceError(
        "CONFLICT",
        "Para enviar la orden se requiere una consulta técnica enviada, respondida o cerrada y accesible de la misma obra.",
      );
    if (!changeActions(row, access, involved, Boolean(linked), false, formalOrigin)[step.flag]) {
      throw new ServiceError(
        "CONFLICT",
        input.action === "apply" && row.status === "APPROVED" && row.requiresAddendum
          ? "Iniciá una adenda en el contrato de esta orden antes de cerrar el trámite operativo."
          : "Esta acción no está disponible en el estado actual.",
      );
    }
    if (input.action === "submit" || input.action === "approve") {
      const checked = await validateProposal(tx, scope, access, savedTerms(row, lines), row.sourceRfiId);
      if (snapshotHash(checked.rows) !== snapshotHash(lines.map(displayChangeLine))) {
        throw new ServiceError(
          "CONFLICT",
          "Cambió la base de una partida. Revisá las cantidades y guardá el borrador antes de aprobar.",
        );
      }
    }
    await tx.changeOrder.update({ where: { id }, data: { status: step.status } });
    await audit(
      tx,
      scope,
      id,
      step.event,
      ctx,
      signature,
      {
        status: step.status,
        reason: "reason" in input ? (input.reason ?? null) : null,
        currency: row.currency,
        estimatedCostDelta: row.estimatedCostDelta.toFixed(2),
      },
      { status: row.status },
    );
    return { id };
  });
}
