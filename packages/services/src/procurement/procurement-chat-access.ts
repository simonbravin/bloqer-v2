import { isProcurementChatEnabled } from "@bloqer/ai/env";
import { prisma, type Prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { getSoleActiveCompanyIdForTenant } from "../company/company.service";
import { hasTenantWideProjectAccess } from "../security/access";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { canEditPurchaseReceipts, canEditPurchaseRequests, canUseProcurementInventory, canViewProcurementProjectArea, canViewPurchaseRequests } from "./procurement-access";

type Db = Prisma.TransactionClient;
export type ProcurementOperation = "request" | "receipt";
type Capability = ProcurementOperation | "viewRequests" | "viewOrders";
export const procurementDenied = () => new ServiceError("FORBIDDEN", "Revisá la empresa, la obra y tus permisos de Compras.");

/** Only report the missing prerequisite after authorizing the actor and destination. */
export class ProcurementBudgetsDisabledError extends ServiceError {
  constructor() {
    super("FORBIDDEN", "Presupuestos está desactivado. Pedile al administrador que lo active para cargar solicitudes de compra.");
  }
}

export function procurementCapabilities(roles: ServiceContext["roles"], budgetsEnabled = true) {
  const viewRequests = canViewPurchaseRequests(roles);
  const viewOrders = canViewProcurementProjectArea(roles);
  return { viewRequests, viewOrders, request: budgetsEnabled && viewRequests && canEditPurchaseRequests(roles),
    receipt: viewOrders && canEditPurchaseReceipts(roles) };
}

// Rebuild the identity from the membership after waits. Project mode comes from this same
// transaction, not a cached session, the conversation or a company supplied by the model.
async function currentActor(session: ServiceContext, capability: Capability, db: Db) {
  const { tenantId, actorUserId } = session;
  const [member, gate] = await Promise.all([
    db.userMembership.findFirst({ where: { tenantId, userId: actorUserId, status: "ACTIVE",
      user: { status: "ACTIVE" }, tenant: { status: "ACTIVE" } },
      select: { roles: true, companyId: true, tenant: { select: { projectAccessMode: true } } } }),
    getTenantModuleGate(session, db),
  ]);
  if (!member || !gate.isEnabled("PROJECTS") || !gate.isEnabled("PROCUREMENT") ||
      !can(member.roles, "VIEW", "PROJECTS") || !procurementCapabilities(member.roles)[capability] ||
      [...member.roles].sort().join() !== [...session.roles].sort().join()) throw procurementDenied();
  const active = member.companyId ?? await getSoleActiveCompanyIdForTenant(tenantId, db);
  if (active !== session.companyId) throw procurementDenied();
  const restricted = member.tenant.projectAccessMode === "MEMBERSHIP_SCOPED" && !hasTenantWideProjectAccess(member.roles);
  const projects: Prisma.ProjectWhereInput = { tenantId,
    ...(active ? { OR: [{ companyId: active }, { companyId: null }] } : { companyId: { not: null } }),
    ...(restricted ? { memberships: { some: { tenantId, userId: actorUserId } } } : {}) };
  return { active, projects, gate };
}

export async function procurementDestinations(session: ServiceContext, kind: ProcurementOperation, currentProjectId?: string) {
  const { active, projects, gate } = await currentActor(session, kind, prisma);
  const [rows, companies] = await Promise.all([
    prisma.project.findMany({ where: { ...projects, status: "ACTIVE", ...(currentProjectId ? { id: currentProjectId } : {}) },
      select: { id: true, name: true, code: true, companyId: true }, orderBy: [{ name: "asc" }, { code: "asc" }] }),
    prisma.company.findMany({ where: { tenantId: session.tenantId, status: "ACTIVE", ...(active ? { id: active } : {}) },
      select: { id: true, name: true, legalName: true } }),
  ]);
  const names = new Map(companies.map(c => [c.id, c.legalName?.trim() || c.name]));
  const choices = rows.flatMap(row => {
    const companyId = active ?? row.companyId;
    const company = companyId && names.get(companyId);
    return company && companyId ? [{ companyId, company, projectId: row.id, project: row.name + " · " + row.code }] : [];
  });
  if (kind === "request" && !gate.isEnabled("BUDGETS")) {
    if (!choices.length) throw procurementDenied();
    throw new ProcurementBudgetsDisabledError();
  }
  return choices;
}

export type ProcurementDestination = Awaited<ReturnType<typeof procurementDestinations>>[number];

export async function procurementChatContext(session: ServiceContext, projectId: string, capability: Capability, db: Db = prisma,
  expected?: { companyId: string; company?: string; project?: string }) {
  const { active, projects, gate } = await currentActor(session, capability, db);
  const writing = capability === "request" || capability === "receipt";
  const row = await db.project.findFirst({ where: { ...projects, id: projectId, ...(writing ? { status: "ACTIVE" } : {}) },
    select: { name: true, code: true, companyId: true } });
  const companyId = active ?? row?.companyId;
  if (!row || !companyId || (expected && companyId !== expected.companyId)) throw procurementDenied();
  const company = await db.company.findFirst({ where: { id: companyId, tenantId: session.tenantId, status: "ACTIVE" },
    select: { name: true, legalName: true } });
  if (!company) throw procurementDenied();
  const destination = { projectId, companyId, company: company.legalName?.trim() || company.name, project: row.name + " · " + row.code };
  if ((expected?.company !== undefined && expected.company !== destination.company) ||
      (expected?.project !== undefined && expected.project !== destination.project)) throw procurementDenied();
  if (capability === "request" && !gate.isEnabled("BUDGETS")) throw new ProcurementBudgetsDisabledError();
  return { ctx: { ...session, companyId }, gate, destination };
}

export type ProcurementChatGuard = {
  session: ServiceContext; destination: ProcurementDestination; key: string; expires: number;
  orderUpdatedAt?: string; warehouseId?: string | null;
};

export async function checkProcurementGuard(db: Db, guard: ProcurementChatGuard, kind: ProcurementOperation,
  ctx: ServiceContext, projectId: string, companyId: string) {
  if (!isProcurementChatEnabled()) throw procurementDenied();
  if (guard.expires <= Date.now()) throw new ServiceError("CONFLICT", "Venció la revisión. Volvé a revisar el borrador.");
  const { session, destination } = guard;
  if (ctx.tenantId !== session.tenantId || ctx.actorUserId !== session.actorUserId ||
      destination.projectId !== projectId || destination.companyId !== companyId) throw procurementDenied();
  const fresh = await procurementChatContext(session, projectId, kind, db, destination);
  if (guard.warehouseId && !canUseProcurementInventory(fresh.ctx.roles, fresh.gate)) throw procurementDenied();
  return fresh;
}

/** Legacy detail calls may have only the order UUID. Resolve the project privately, then
 * apply the same fresh membership and company checks as a numbered lookup. */
export async function orderProjectForChat(id: string, session: ServiceContext) {
  const row = await prisma.purchaseOrder.findFirst({ where: { id, tenantId: session.tenantId,
    ...(session.companyId ? { companyId: session.companyId } : {}) }, select: { projectId: true } });
  if (!row) throw procurementDenied();
  return row.projectId;
}
