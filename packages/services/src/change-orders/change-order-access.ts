import type { Prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { findActiveCompanyInTenant, getSoleActiveCompanyIdForTenant } from "../company/company.service";
import { isCrossCompany } from "../company-scope";
import { canPrepareContract } from "../contracts/contract-access";
import { requireProjectInTenant } from "../project/require-project-in-tenant";
import { filterUserIdsByProjectAccess } from "../security/access";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";

export type ChangeScope = { tenantId: string; companyId: string; projectId: string };
export type ChangeRecord = Prisma.ChangeOrderGetPayload<true>;
export type ChangeLine = Prisma.ChangeOrderLineGetPayload<true>;
type Db = Prisma.TransactionClient;

export async function changeAccess(db: Db, projectId: string, ctx: ServiceContext, recordCompanyId?: string) {
  const [project, gate, member, allowed] = await Promise.all([
    requireProjectInTenant(projectId, ctx.tenantId, db),
    getTenantModuleGate(ctx, db),
    db.userMembership.findUnique({
      where: { userId_tenantId: { userId: ctx.actorUserId, tenantId: ctx.tenantId } },
      select: { companyId: true, roles: true },
    }),
    filterUserIdsByProjectAccess(ctx.tenantId, projectId, [ctx.actorUserId], undefined, db),
  ]);
  const anchoredCompany = project.companyId ?? ctx.companyId ?? member?.companyId ?? null;
  const scopeMatches =
    !isCrossCompany(project.companyId, ctx) &&
    !isCrossCompany(member?.companyId ?? null, ctx) &&
    !(recordCompanyId && anchoredCompany && recordCompanyId !== anchoredCompany);
  const candidate = recordCompanyId ?? anchoredCompany;
  const companyId = candidate
    ? await findActiveCompanyInTenant(candidate, ctx.tenantId, db)
    : await getSoleActiveCompanyIdForTenant(ctx.tenantId, db);
  const actor = Boolean(allowed.length && scopeMatches && member && (!candidate || companyId === candidate));
  const roles = member?.roles ?? [];
  const isAdministrator = (current: ServiceContext["roles"]) => current.includes("ADMIN") || current.includes("OWNER");
  function has(
    module: "CHANGE_ORDERS" | "BUDGETS" | "WBS" | "CONTRACTS" | "RFIS",
    level: "VIEW" | "EDIT" | "APPROVE" = "VIEW",
  ) {
    return actor && gate.isEnabled(module) && can(ctx.roles, level, module) && can(roles, level, module);
  }
  return {
    tenantId: ctx.tenantId,
    companyId,
    projectId,
    active: project.status === "ACTIVE",
    view: has("CHANGE_ORDERS"),
    prepare: has("CHANGE_ORDERS", "EDIT"),
    admin: isAdministrator(ctx.roles) && isAdministrator(roles) && has("CHANGE_ORDERS", "APPROVE"),
    budget: has("BUDGETS") && has("WBS"),
    rfis: has("RFIS"),
    contracts: has("CONTRACTS"),
    legalPrepare: has("CONTRACTS", "EDIT") && canPrepareContract(ctx.roles) && canPrepareContract(roles),
  };
}
export type ChangeAccess = Awaited<ReturnType<typeof changeAccess>>;
export type ChangeDraftOrigin = { sourceRfiId: string } | { changeOrderId: string };

/** In a shared project, a global actor may have no default company. Only a stored
 * source in this project can disambiguate the scope. Recheck it inside the write transaction. */
export async function changeDraftAccess(db: Db, projectId: string, ctx: ServiceContext, origin?: ChangeDraftOrigin) {
  const access = await changeAccess(db, projectId, ctx);
  if (!origin || access.companyId || !access.prepare || !access.view || !access.active) return access;
  const where = { tenantId: ctx.tenantId, projectId };
  if ("sourceRfiId" in origin && !access.rfis) {
    throw new ServiceError("FORBIDDEN", "Sin permiso para usar la consulta técnica de origen.");
  }
  const source = "sourceRfiId" in origin
    ? await db.rfi.findFirst({ where: { ...where, id: origin.sourceRfiId }, select: { companyId: true } })
    : await db.changeOrder.findFirst({ where: { ...where, id: origin.changeOrderId }, select: { companyId: true } });
  if (!source) throw new ServiceError("NOT_FOUND", "No se encontró el expediente de origen en esta obra.");
  return changeAccess(db, projectId, ctx, source.companyId);
}

export function requireChangeRead(access: ChangeAccess) {
  if (!access.view) throw new ServiceError("FORBIDDEN", "Sin permiso para ver las órdenes de cambio de esta obra.");
}
export function requireChangeWrite(access: ChangeAccess) {
  requireChangeRead(access);
  if (!access.prepare) throw new ServiceError("FORBIDDEN", "Sin permiso para tramitar órdenes de cambio.");
  if (!access.active || !access.companyId)
    throw new ServiceError("CONFLICT", "Esta operación requiere una obra activa con una empresa identificada.");
  return { tenantId: access.tenantId, projectId: access.projectId, companyId: access.companyId };
}
export function assertChangeScope(row: ChangeRecord, scope: ChangeScope) {
  if (row.tenantId !== scope.tenantId || row.projectId !== scope.projectId || row.companyId !== scope.companyId) {
    throw new ServiceError("NOT_FOUND", "La orden de cambio no pertenece a este expediente.");
  }
}
/** The project is locked first by all writers, including RFI and the contract/addendum services. */
export async function lockChangeOrder(tx: Db, projectId: string, id: string, ctx: ServiceContext) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT co.id FROM change_orders co
    JOIN projects p ON p.id=co."projectId" AND p."tenantId"=co."tenantId" AND (p."companyId" IS NULL OR p."companyId"=co."companyId")
    WHERE co.id=${id} AND co."tenantId"=${ctx.tenantId} AND co."projectId"=${projectId}
    AND (${ctx.companyId}::text IS NULL OR co."companyId"=${ctx.companyId}) FOR UPDATE OF co`;
  if (!rows.length) throw new ServiceError("NOT_FOUND", "Orden de cambio no encontrada en esta obra.");
  return tx.changeOrder.findUniqueOrThrow({ where: { id } });
}
export async function authorizeAddendumChangeOrder(
  tx: Db,
  contract: ChangeScope & { id: string },
  id: string,
  ctx: ServiceContext,
) {
  const access = await changeAccess(tx, contract.projectId, ctx, contract.companyId);
  requireChangeWrite(access);
  if (!access.legalPrepare) throw new ServiceError("FORBIDDEN", "Sin permiso para preparar esta adenda.");
  const row = await lockChangeOrder(tx, contract.projectId, id, ctx);
  assertChangeScope(row, contract);
  if (row.contractId !== contract.id || !row.requiresAddendum) {
    throw new ServiceError("CONFLICT", "Elegí una orden de cambio contractual aprobada del mismo contrato.");
  }
  return row;
}

export async function changeOrdersForRfi(
  db: Db,
  rfi: ChangeScope & { id: string; status: string },
  ctx: ServiceContext,
) {
  const access = await changeAccess(db, rfi.projectId, ctx, rfi.companyId);
  const canSee = access.view && access.rfis;
  const changeOrders = canSee
    ? await db.changeOrder.findMany({
        where: { tenantId: rfi.tenantId, companyId: rfi.companyId, projectId: rfi.projectId, sourceRfiId: rfi.id },
        select: { id: true, description: true, status: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      })
    : [];
  const formal = ["SUBMITTED", "ANSWERED", "CLOSED"].includes(rfi.status);
  return { changeOrders, canCreateChangeOrder: canSee && access.prepare && access.active && access.budget && formal };
}
