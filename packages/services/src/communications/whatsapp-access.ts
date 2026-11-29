import { whatsappRepository as repo, type WhatsAppDb, type WhatsAppScope } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { hasTenantWideProjectAccess } from "../security/access";
import { ServiceError, type ServiceContext } from "../types";

export async function whatsappScope(ctx: ServiceContext): Promise<WhatsAppScope> {
  let companyId = ctx.companyId;
  if (!companyId) { const rows = await repo.soleCompany(ctx.tenantId); if (rows.length === 1) companyId = rows[0]!.id; }
  if (!companyId) throw new ServiceError("CONFLICT", "Elegí una empresa activa para gestionar WhatsApp.");
  return { tenantId: ctx.tenantId, companyId };
}
export async function assertWhatsAppActor(ctx: ServiceContext, scope: WhatsAppScope, db?: WhatsAppDb, admin = false) {
  const member = await repo.membership(ctx.actorUserId, scope.tenantId, db);
  if (ctx.tenantId !== scope.tenantId || (ctx.companyId && ctx.companyId !== scope.companyId)
    || !member || (member.companyId && member.companyId !== scope.companyId) || !await repo.company(scope, db)) {
    throw new ServiceError("FORBIDDEN", "No tenés acceso vigente a esta empresa.");
  }
  if (admin && !member.roles.some(role => role === "OWNER" || role === "ADMIN")) throw new ServiceError("FORBIDDEN", "Solo Propietario o Administrador puede gestionar WhatsApp.");
  return { ...ctx, ...scope, roles: member.roles };
}
export async function assertWhatsAppProject(ctx: ServiceContext, scope: WhatsAppScope, projectId: string, db: WhatsAppDb, approval = false) {
  const current = await assertWhatsAppActor(ctx, scope, db);
  const data = await repo.authority(scope, current.actorUserId, projectId, db);
  if (!data.project || !data.tenant
    || (data.tenant.projectAccessMode === "MEMBERSHIP_SCOPED" && !hasTenantWideProjectAccess(current.roles) && !data.member)
    || data.modules.some(row => row.moduleKey === "PROCUREMENT" && !row.isEnabled)
    || !can(current.roles, approval ? "APPROVE" : "EDIT", "PURCHASE_ORDERS")) throw new ServiceError("FORBIDDEN", "Sin permiso vigente para esta orden de compra.");
  return current;
}
