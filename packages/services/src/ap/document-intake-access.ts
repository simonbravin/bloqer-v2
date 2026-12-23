import type { DocumentIntakeItem, Prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { getSoleActiveCompanyIdForTenant } from "../company/company.service";
import { isCrossCompany } from "../company-scope";
import { canViewProcurementProjectArea } from "../procurement/procurement-access";
import { getProjectOperationalMutationBlockReason } from "../project/project-operational-guard";
import { requireProjectInTenant } from "../project/require-project-in-tenant";
import { filterUserIdsByProjectAccess } from "../security/access";
import { assertTenantModuleEnabledWithGate, getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { canMutateApForScope, canViewApProjectArea, canViewCompanyAp } from "./ap-access";

/** Server-side values from the verified chat reading, before deriving the effective company. */
export type IntakeChatContext = { activeCompanyId: string | null; fiscalId: string | null };
export type IntakeAccess = "VIEW" | "EDIT" | "EDIT_REVIEW";

type Scope = Pick<DocumentIntakeItem, "tenantId" | "companyId" | "projectId">;
const denied = () => new ServiceError("FORBIDDEN", "Cambió el acceso a la carga de facturas. Volvé a abrirla.");

async function currentActor(tx: Prisma.TransactionClient, ctx: ServiceContext) {
  const { tenantId, companyId } = ctx;
  if (!tenantId || !ctx.actorUserId || !companyId) throw denied();
  const [member, company, gate] = await Promise.all([
    tx.userMembership.findFirst({
      where: { tenantId, userId: ctx.actorUserId, status: "ACTIVE", user: { status: "ACTIVE" }, tenant: { status: "ACTIVE" } },
      select: { companyId: true, roles: true },
    }),
    tx.company.findFirst({ where: { id: companyId, tenantId, status: "ACTIVE" }, select: { fiscalId: true } }),
    getTenantModuleGate(ctx, tx),
  ]);
  assertTenantModuleEnabledWithGate(gate, "AP");
  if (!member || !company || !canViewApProjectArea(member.roles)) throw denied();
  const activeCompanyId = member.companyId ?? await getSoleActiveCompanyIdForTenant(tenantId, tx);
  return { actor: { ...ctx, roles: member.roles }, activeCompanyId, company, gate };
}

/** The company inbox can include project-only readers. Apply the AP scope per row. */
export async function intakeInboxContext(tx: Prisma.TransactionClient, ctx: ServiceContext) {
  const { actor, activeCompanyId } = await currentActor(tx, ctx);
  if (activeCompanyId !== ctx.companyId) throw denied();
  return actor;
}

/** Rebuild authority after the locks. Ordinary recovery only requires AP read access.
 * The chat and personal WhatsApp flows retain their additional editing and identity checks. */
export async function intakeContext(
  tx: Prisma.TransactionClient, scope: Scope, ctx: ServiceContext, access: IntakeAccess, chat?: IntakeChatContext,
): Promise<ServiceContext> {
  const { tenantId, companyId, projectId } = scope;
  if (tenantId !== ctx.tenantId || companyId !== ctx.companyId) throw denied();
  const [{ actor, activeCompanyId, company, gate }, project, allowed] = await Promise.all([
    currentActor(tx, ctx),
    projectId ? requireProjectInTenant(projectId, tenantId, tx) : null,
    filterUserIdsByProjectAccess(tenantId, projectId, [ctx.actorUserId], undefined, tx),
  ]);
  // D-092 allows only a private project to supply the company when there is no active anchor.
  if ((activeCompanyId ?? project?.companyId) !== companyId || (project && isCrossCompany(project.companyId, actor)) ||
      !allowed.includes(ctx.actorUserId) || (!project && !canViewCompanyAp(actor.roles))) throw denied();
  if (access !== "VIEW" || chat) {
    if (!canMutateApForScope(actor.roles, projectId)) throw denied();
    const reason = project && getProjectOperationalMutationBlockReason(project.status);
    if (reason) throw chat ? denied() : new ServiceError("CONFLICT", reason);
  }
  // Guide §12.3: keeping the original is independent of editing the invoice fields.
  if (access === "EDIT_REVIEW" || chat) {
    if (!gate.isEnabled("DIRECTORY") || !can(actor.roles, "VIEW", "DIRECTORY") ||
        (project && (!gate.isEnabled("PROCUREMENT") || !canViewProcurementProjectArea(actor.roles)))) throw denied();
  }
  // All review channels need the same worksite sources. Do not prevent
  // authorized users from recovering an original or a completed result.
  if (project && access === "EDIT_REVIEW" &&
      (!gate.isEnabled("PROJECTS") || !gate.isEnabled("BUDGETS") || !can(actor.roles, "VIEW", "PROJECTS"))) throw denied();
  if (chat && (activeCompanyId !== chat.activeCompanyId || company.fiscalId !== chat.fiscalId ||
      (project && (!gate.isEnabled("PROJECTS") || !can(actor.roles, "VIEW", "PROJECTS"))))) throw denied();
  return actor;
}

export function intakeMutationContext(tx: Prisma.TransactionClient, scope: Scope, ctx: ServiceContext, chat?: IntakeChatContext) {
  return intakeContext(tx, scope, ctx, "EDIT", chat);
}
