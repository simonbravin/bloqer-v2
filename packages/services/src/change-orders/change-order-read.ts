import { prisma, type Prisma } from "@bloqer/database";
import { serializeMoney } from "@bloqer/utils";
import { contractStatusAt, effectiveTerms, legalToday } from "../contracts/contract-terms";
import { requireProjectAccess } from "../security/access";
import { ServiceError, type ServiceContext } from "../types";
import {
  changeAccess,
  changeDraftAccess,
  requireChangeRead,
  requireChangeWrite,
  type ChangeAccess,
  type ChangeDraftOrigin,
  type ChangeRecord,
  type ChangeScope,
} from "./change-order-access";
import { availableCostItems, displayChangeLine, orderVersion } from "./change-order-estimate";

const formalRfi = ["SUBMITTED", "ANSWERED", "CLOSED"] as const;
function displayOrder(row: ChangeRecord) {
  return {
    id: row.id,
    description: row.description,
    status: row.status,
    requiresAddendum: row.requiresAddendum,
    currency: row.currency,
    estimatedCostDelta: serializeMoney(row.estimatedCostDelta.toFixed()),
    createdAt: row.createdAt.toISOString(),
  };
}
export async function activeChangeContracts(db: Prisma.TransactionClient, scope: ChangeScope, id?: string) {
  const [tenant, rows] = await Promise.all([
    db.tenant.findUniqueOrThrow({ where: { id: scope.tenantId }, select: { timezone: true } }),
    db.contract.findMany({
      where: { ...scope, type: "CLIENT", status: "ACTIVE", ...(id ? { id } : {}) },
      include: {
        client: { select: { legalName: true } },
        addenda: { where: { status: "SIGNED" }, orderBy: [{ effectiveDate: "asc" }, { signedSequence: "asc" }] },
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    }),
  ]);
  const today = legalToday(tenant.timezone);
  return rows
    .filter((row) => contractStatusAt(row, effectiveTerms(row, row.addenda, today), today) === "ACTIVE")
    .map((contract) => ({ id: contract.id, clientName: contract.client.legalName, currency: contract.currency }));
}

export async function getChangeOrderOptions(projectId: string, ctx: ServiceContext, origin?: ChangeDraftOrigin) {
  await requireProjectAccess(projectId, ctx);
  const access = await changeDraftAccess(prisma, projectId, ctx, origin);
  const scope = requireChangeWrite(access);
  const [items, contracts, rfis] = await Promise.all([
    access.budget ? availableCostItems(prisma, scope) : [],
    access.contracts ? activeChangeContracts(prisma, scope) : [],
    access.rfis
      ? prisma.rfi.findMany({
          where: { ...scope, status: { in: [...formalRfi] } },
          select: { id: true, subject: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        })
      : [],
  ]);
  return {
    canCreate: access.budget && access.rfis,
    canViewRfis: access.rfis,
    canViewContracts: access.contracts,
    items,
    contracts,
    rfis,
    currencies: [...new Set(items.map((item) => item.currency))],
  };
}

export async function getProjectChangeOrders(projectId: string, ctx: ServiceContext) {
  await requireProjectAccess(projectId, ctx);
  const access = await changeAccess(prisma, projectId, ctx);
  requireChangeRead(access);
  const rows = await prisma.changeOrder.findMany({
    where: { tenantId: ctx.tenantId, projectId, companyId: access.companyId ?? undefined },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return {
    rows: rows.map(displayOrder),
    canCreate: Boolean(access.companyId && access.active && access.prepare && access.budget && access.rfis),
  };
}

export function changeActions(
  row: ChangeRecord,
  access: ChangeAccess,
  involved: boolean,
  linked: boolean,
  contractActive: boolean,
  formalOrigin: boolean,
) {
  const prepare = access.active && access.prepare;
  const decision = prepare && access.admin && !involved;
  const submitted = row.status === "SUBMITTED",
    approved = row.status === "APPROVED";
  const canUseSources = (!row.sourceRfiId || access.rfis) && (!row.contractId || access.contracts);
  return {
    canEdit: prepare && access.budget && canUseSources && row.status === "DRAFT",
    canSubmit: prepare && access.budget && canUseSources && formalOrigin && row.status === "DRAFT",
    canApprove: decision && submitted && access.budget && canUseSources,
    canReject: decision && submitted,
    canRevise: prepare && row.status === "REJECTED",
    canCancel: prepare && (row.status === "DRAFT" || approved),
    canApply: prepare && approved && (!row.requiresAddendum || (access.contracts && linked)),
    canCreateAddendum:
      prepare &&
      access.legalPrepare &&
      row.requiresAddendum &&
      (approved || row.status === "APPLIED") &&
      contractActive,
  };
}

export async function getProjectChangeOrder(projectId: string, id: string, ctx: ServiceContext) {
  await requireProjectAccess(projectId, ctx);
  return prisma.$transaction(
    async (tx) => {
      const projectAccess = await changeAccess(tx, projectId, ctx);
      requireChangeRead(projectAccess);
      const row = await tx.changeOrder.findFirst({
        where: { id, tenantId: ctx.tenantId, projectId, companyId: projectAccess.companyId ?? undefined },
        include: { lines: { orderBy: { position: "asc" } } },
      });
      if (!row) throw new ServiceError("NOT_FOUND", "Orden de cambio no encontrada.");
      const access = projectAccess.companyId === row.companyId ? projectAccess : await changeAccess(tx, projectId, ctx, row.companyId);
      const scope = { tenantId: row.tenantId, companyId: row.companyId, projectId };
      const [sourceRfi, contract, addenda, events, active] = await Promise.all([
        access.rfis && row.sourceRfiId
          ? tx.rfi.findFirst({
              where: { ...scope, id: row.sourceRfiId },
              select: { id: true, subject: true, status: true },
            })
          : null,
        access.contracts && row.contractId
          ? tx.contract.findFirst({
              where: { ...scope, id: row.contractId, type: "CLIENT" },
              select: {
                id: true,
                currency: true,
                client: { select: { legalName: true } },
              },
            })
          : null,
        access.contracts && row.contractId
          ? tx.addendum.findMany({
              where: { ...scope, sourceChangeOrderId: id, contractId: row.contractId },
              select: { id: true, status: true },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            })
          : [],
        tx.auditLog.findMany({
          where: { ...scope, entityType: "ChangeOrder", entityId: id },
          select: {
            action: true,
            actorUserId: true,
            after: true,
            createdAt: true,
            actor: { select: { name: true, email: true } },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
        access.legalPrepare &&
        row.contractId &&
        row.requiresAddendum &&
        (row.status === "APPROVED" || row.status === "APPLIED")
          ? activeChangeContracts(tx, scope, row.contractId)
          : [],
      ]);
      const involved =
        row.createdByUserId === ctx.actorUserId ||
        events.some((e) => e.action === "change_order.updated" && e.actorUserId === ctx.actorUserId);
      const formalOrigin = Boolean(sourceRfi && sourceRfi.status !== "DRAFT" && sourceRfi.status !== "CANCELLED");
      const submissionBlockReason =
        row.status !== "DRAFT" || formalOrigin
          ? null
          : !access.rfis
            ? "Necesitás acceso a la consulta técnica de respaldo."
            : sourceRfi
              ? "La consulta de origen ya no está vigente. Creá un nuevo borrador desde una consulta formal."
              : "Elegí una consulta técnica enviada, respondida o cerrada antes de enviar la orden.";
      return {
        ...displayOrder(row),
        version: orderVersion(row, row.lines),
        sourceRfi,
        contract: contract
          ? { id: contract.id, currency: contract.currency, clientName: contract.client.legalName }
          : null,
        lines: row.lines.map(displayChangeLine),
        addenda,
        submissionBlockReason,
        ...changeActions(
          row,
          access,
          involved,
          addenda.some((a) => a.status !== "CANCELLED"),
          active.length > 0,
          formalOrigin,
        ),
        history: events.map((event) => ({
          action: event.action,
          actorName: event.actor?.name || event.actor?.email || null,
          createdAt: event.createdAt.toISOString(),
          reason:
            event.after &&
            typeof event.after === "object" &&
            !Array.isArray(event.after) &&
            typeof event.after.reason === "string"
              ? event.after.reason
              : null,
        })),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
