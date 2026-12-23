import { isWhatsAppInvoiceIntakeEnabled } from "@bloqer/config";
import { prisma, whatsappRepository as repo, type WhatsAppDb, type WhatsAppInvoiceReceipt } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { getSoleActiveCompanyIdForTenant } from "../company/company.service";
import { canViewProcurementProjectArea } from "../procurement/procurement-access";
import { hasTenantWideProjectAccess } from "../security/access";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { canMutateApForScope } from "./ap-access";
import { intakeMutationContext } from "./document-intake-access";
import { duplicateInvoiceOriginal } from "./invoice-original";

type Holder = Pick<WhatsAppInvoiceReceipt, "tenantId" | "companyId" | "userId" | "connectionId" | "linkId">;
export const unavailableReceipt = () => new ServiceError("NOT_FOUND", "El comprobante no está disponible para esta cuenta.");

export async function invoiceAuthority(db: WhatsAppDb, holder: Holder, session?: ServiceContext) {
  const { tenantId, companyId, userId, connectionId, linkId } = holder;
  if (!isWhatsAppInvoiceIntakeEnabled() || (session && (session.tenantId !== tenantId ||
      session.actorUserId !== userId || (session.companyId && session.companyId !== companyId)))) return null;
  const [link, member, company] = await Promise.all([
    db.whatsAppUserLink.findFirst({ where: { id: linkId, tenantId, companyId, connectionId, userId,
      revokedAt: null, request: { status: "APPROVED" }, connection: { status: "ACTIVE" } }, select: { id: true } }),
    repo.membership(userId, tenantId, db), repo.company(holder, db),
  ]);
  if (!link || !member || !company || !can(member.roles, "EDIT", "AP") || !can(member.roles, "VIEW", "DIRECTORY")) return null;
  const activeCompanyId = member.companyId ?? await getSoleActiveCompanyIdForTenant(tenantId, db);
  if (activeCompanyId && activeCompanyId !== companyId) return null;
  const ctx: ServiceContext = { ...session, tenantId, companyId, actorUserId: userId, roles: member.roles };
  const gate = await getTenantModuleGate(ctx, db);
  if (!gate.isEnabled("AP") || !gate.isEnabled("DIRECTORY")) return null;
  return { ctx, gate, companyName: company.legalName?.trim() || company.name,
    chat: { activeCompanyId, fiscalId: company.fiscalId } };
}

// Unassigned originals require at least one real destination. Shared projects and corporate
// expenses need a membership anchor. Never infer one from a caption or an arbitrary active site.
export async function receiptDestinations(db: WhatsAppDb, holder: Holder, session?: ServiceContext) {
  const authority = await invoiceAuthority(db, holder, session);
  if (!authority) return null;
  const { ctx, gate, chat } = authority;
  const { tenantId, companyId, userId } = holder;
  const choices: { projectId: string | null; name: string }[] = [];
  if (gate.isEnabled("PROJECTS") && gate.isEnabled("PROCUREMENT") && can(ctx.roles, "VIEW", "PROJECTS") &&
      canViewProcurementProjectArea(ctx.roles)) {
    const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { projectAccessMode: true } });
    const scoped = tenant.projectAccessMode === "MEMBERSHIP_SCOPED" && !hasTenantWideProjectAccess(ctx.roles);
    const rows = await db.project.findMany({ where: { tenantId, status: "ACTIVE",
      OR: [{ companyId }, ...(chat.activeCompanyId ? [{ companyId: null }] : [])],
      ...(scoped ? { memberships: { some: { tenantId, userId } } } : {}) },
      select: { id: true, name: true, code: true }, orderBy: [{ name: "asc" }, { code: "asc" }] });
    for (const row of rows) choices.push({ projectId: row.id, name: row.name + " · " + row.code });
  }
  if (chat.activeCompanyId && canMutateApForScope(ctx.roles, null)) choices.push({ projectId: null, name: "Sin obra" });
  return choices.length ? { ...authority, choices } : null;
}

type Bound = { id: string; tenantId: string; companyId: string; projectId: string | null; createdBy: string; declaredSourceSha256: string | null };
export async function requireReceiptAccess(db: WhatsAppDb, row: WhatsAppInvoiceReceipt, item: Bound, ctx: ServiceContext) {
  if (row.intakeId !== item.id || row.tenantId !== item.tenantId || row.companyId !== item.companyId ||
      row.projectId !== item.projectId || row.userId !== item.createdBy || !row.storedAt || row.discardedAt ||
      row.sha256 !== item.declaredSourceSha256) throw unavailableReceipt();
  const authority = await invoiceAuthority(db, row, ctx);
  if (!authority) throw unavailableReceipt();
  await intakeMutationContext(db, item, authority.ctx, authority.chat);
  return authority;
}

/** Scoped, opaque conflict for a different message, including an original already invoiced via D-154. */
export async function checkReceiptDuplicate(db: WhatsAppDb, scope: Pick<Bound, "tenantId" | "companyId" | "projectId">, sha256: string) {
  const { tenantId, companyId, projectId } = scope;
  const where = { tenantId, companyId, projectId };
  const [previous, attachment, manual] = await Promise.all([
    db.documentIntakeItem.findFirst({ where: { ...where, declaredSourceSha256: sha256, resultInvoiceId: { not: null } }, select: { id: true } }),
    db.documentAttachment.findFirst({ where: { ...where, linkedEntityType: "SUPPLIER_INVOICE", contentSha256: sha256,
      status: { in: ["ACTIVE", "ARCHIVED"] } }, select: { id: true } }),
    // A manual invoice may be committed while the upload response is still
    // missing. The original intent covers that gap. The attachment itself
    // only receives a verified digest after reading the stored bytes.
    db.auditLog.findFirst({ where: { ...where, entityType: "SupplierInvoice",
      action: { in: ["supplier_invoice.created", "supplier_invoice.registered_expense"] },
      after: { path: ["sourceSha256"], equals: sha256 } }, select: { id: true } }),
  ]);
  if (previous || attachment || manual) throw duplicateInvoiceOriginal();
}

/** Resolve only a personal WhatsApp intake. A global session never supplies a company ID. */
export async function documentIntakeSession(id: string, ctx: ServiceContext) {
  if (typeof id !== "string" || !id) throw unavailableReceipt();
  if (!isWhatsAppInvoiceIntakeEnabled()) return { ctx, destination: null };
  const row = await prisma.whatsAppInvoiceReceipt.findFirst({ where: { tenantId: ctx.tenantId, intakeId: id, userId: ctx.actorUserId,
    ...(ctx.companyId ? { companyId: ctx.companyId } : {}) }, include: { intake: true, project: { select: { name: true, code: true } } } });
  if (!row?.intake) return { ctx, destination: null };
  const auth = await requireReceiptAccess(prisma, row, row.intake, ctx);
  return { ctx: auth.ctx, destination: { companyName: auth.companyName,
    projectName: row.project ? row.project.name + " · " + row.project.code : "Sin obra" } };
}
