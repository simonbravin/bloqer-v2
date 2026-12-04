import { prisma, type Prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { findActiveCompanyInTenant } from "../company/company.service";
import { isCrossCompany } from "../company-scope";
import { filterUserIdsByProjectAccess, requireProjectAccess } from "../security/access";
import { assertTenantModuleEnabledWithGate, getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { legalDate, legalToday } from "./contract-terms";

export type ContractScope = { tenantId: string; companyId: string; projectId: string };
export type LegalDocumentType = "CONTRACT" | "ADDENDUM";
export type ContractRow = Prisma.ContractGetPayload<true>;
export type AddendumRow = Prisma.AddendumGetPayload<true>;
type Roles = ServiceContext["roles"];
type Db = Prisma.TransactionClient;

export const canViewContract = (roles: Roles) => can(roles, "VIEW", "CONTRACTS");
export const canApproveContract = (roles: Roles) =>
  roles.some(role => role === "ADMIN" || role === "OWNER") && can(roles, "APPROVE", "CONTRACTS");
export const canPrepareContract = (roles: Roles) =>
  canApproveContract(roles) || (roles.includes("PROJECT_MANAGER") && can(roles, "EDIT", "CONTRACTS"));

export const canUploadContractDocument = (type: LegalDocumentType, roles: Roles) =>
  type === "CONTRACT" ? canPrepareContract(roles) : canApproveContract(roles);

export async function readableContractProject(projectId: string, ctx: ServiceContext) {
  const project = await requireProjectAccess(projectId, ctx);
  assertTenantModuleEnabledWithGate(await getTenantModuleGate(ctx, prisma), "CONTRACTS");
  const [allowed, member] = await Promise.all([
    filterUserIdsByProjectAccess(ctx.tenantId, projectId, [ctx.actorUserId]),
    prisma.userMembership.findUnique({ where: { userId_tenantId: { userId: ctx.actorUserId, tenantId: ctx.tenantId } },
      select: { roles: true, companyId: true } }),
  ]);
  if (!canViewContract(ctx.roles) || !allowed.length || !member || !canViewContract(member.roles)
    || isCrossCompany(member.companyId, ctx)) throw new ServiceError("FORBIDDEN", "Sin permiso para ver contratos de esta obra.");
  return { ...project, contractCompanyId: project.companyId ?? ctx.companyId ?? member.companyId, liveRoles: member.roles };
}

export async function requireContractPermission(tx: Db, scope: ContractScope, ctx: ServiceContext, permission: (roles: Roles) => boolean) {
  assertTenantModuleEnabledWithGate(await getTenantModuleGate(ctx, tx), "CONTRACTS");
  if (ctx.tenantId !== scope.tenantId || isCrossCompany(scope.companyId, ctx) || !permission(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permiso para esta operación contractual.");
  }
  if (!await findActiveCompanyInTenant(scope.companyId, scope.tenantId, tx)) throw new ServiceError("CONFLICT", "La empresa del contrato está inactiva.");
  const allowed = await filterUserIdsByProjectAccess(scope.tenantId, scope.projectId, [ctx.actorUserId],
    { companyId: scope.companyId, canView: permission }, tx);
  if (!allowed.length) throw new ServiceError("FORBIDDEN", "Sin permiso vigente para esta operación contractual.");
}

/** Caller holds the project lock. All legal-document writers use project → contract → addendum → document. */
export async function lockContract(tx: Db, projectId: string, id: string, ctx: ServiceContext) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT c.id FROM contracts c
    JOIN projects p ON p.id = c."projectId" AND p."tenantId" = c."tenantId" AND (p."companyId" IS NULL OR p."companyId" = c."companyId")
    WHERE c.id = ${id} AND c.type = 'CLIENT' AND c."tenantId" = ${ctx.tenantId} AND c."projectId" = ${projectId}
      AND (${ctx.companyId}::text IS NULL OR c."companyId" = ${ctx.companyId}) FOR UPDATE OF c`;
  if (!rows.length) throw new ServiceError("NOT_FOUND", "Contrato de cliente no encontrado.");
  return tx.contract.findUniqueOrThrow({ where: { id } });
}

export async function lockAddendum(tx: Db, contract: ContractRow, id: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM addenda WHERE id = ${id} AND "contractId" = ${contract.id}
    AND "tenantId" = ${contract.tenantId} AND "companyId" = ${contract.companyId} AND "projectId" = ${contract.projectId} FOR UPDATE`;
  if (!rows.length) throw new ServiceError("NOT_FOUND", "Adenda no encontrada en el contrato.");
  return tx.addendum.findUniqueOrThrow({ where: { id } });
}

export async function lockContractForAttachment(
  tx: Db, scope: { id: string; projectId: string; companyId: string; type: LegalDocumentType }, ctx: ServiceContext,
) {
  const relation = scope.type === "ADDENDUM" ? await tx.addendum.findFirst({
    where: { id: scope.id, projectId: scope.projectId, companyId: scope.companyId, tenantId: ctx.tenantId },
    select: { contractId: true },
  }) : null;
  if (scope.type === "ADDENDUM" && !relation) throw new ServiceError("NOT_FOUND", "Adenda no encontrada.");
  const contract = await lockContract(tx, scope.projectId, relation?.contractId ?? scope.id, ctx);
  if (contract.companyId !== scope.companyId) throw new ServiceError("NOT_FOUND", "Contrato no encontrado.");
  await requireContractPermission(tx, contract, ctx, roles => canUploadContractDocument(scope.type, roles));
  const addendum = relation ? await lockAddendum(tx, contract, scope.id) : null;
  if (addendum ? contract.status !== "ACTIVE" || addendum.status !== "APPROVED" : contract.status !== "DRAFT") {
    throw new ServiceError("CONFLICT", addendum ? "Sólo se admite el PDF de una adenda aprobada pendiente de firma." : "El original solo se carga con el contrato en borrador.");
  }
  if (addendum) {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: contract.tenantId }, select: { timezone: true } });
    const today = legalToday(tenant.timezone);
    const current = await tx.addendum.findFirst({ where: { tenantId: contract.tenantId, companyId: contract.companyId,
      projectId: contract.projectId, contractId: contract.id, status: "SIGNED", effectiveDate: { lte: new Date(today) } },
      orderBy: [{ effectiveDate: "desc" }, { signedSequence: "desc" }], select: { afterEndDate: true } });
    if (legalDate(current?.afterEndDate ?? contract.endDate) < today) throw new ServiceError("CONFLICT", "El contrato ya venció.");
  }
}

export function scopedOriginals(scope: ContractScope, type: LegalDocumentType, ids: string[]): Prisma.DocumentAttachmentWhereInput {
  return { tenantId: scope.tenantId, companyId: scope.companyId, projectId: scope.projectId,
    linkedEntityType: type, linkedEntityId: { in: ids }, status: "ACTIVE", storageProvider: "R2",
    mimeType: "application/pdf", sizeBytes: { gt: 0 }, contentSha256: { not: null }, replacesAttachmentId: null };
}

export async function requireOriginal(tx: Db, scope: ContractScope, type: LegalDocumentType, entityId: string, documentId: string, ctx: ServiceContext) {
  assertTenantModuleEnabledWithGate(await getTenantModuleGate(ctx, tx), "DOCUMENTS");
  await requireContractPermission(tx, scope, ctx, roles => can(roles, "VIEW", "DOCUMENTS") && canApproveContract(roles));
  const original = await tx.documentAttachment.findFirst({ where: {
    ...scopedOriginals(scope, type, [entityId]), id: documentId,
  }, select: { id: true } });
  if (!original) throw new ServiceError("VALIDATION", "Elegí un PDF firmado y confirmado en Documentos de este trámite.");
  return original.id;
}
