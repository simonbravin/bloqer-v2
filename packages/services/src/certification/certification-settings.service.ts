import { prisma, type Prisma } from "@bloqer/database";
import {
  deleteCertificationDraftSchema,
  setCertificationModeSchema,
  type DeleteCertificationDraftInput,
  type SetCertificationModeInput,
} from "@bloqer/validators";
import { log } from "../audit/audit.service";
import { isCrossCompany } from "../company-scope";
import {
  assertProjectAllowsOperationalMutation,
  lockProjectForOperationalMutation,
} from "../project/project-operational-guard";
import { requireProjectAccess } from "../security/access";
import {
  assertTenantModuleEnabledWithGate,
  getTenantModuleGate,
} from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { _lockCertificationProject } from "./certification-calc.service";
import { canAdministerCertifications, readCertificationMode } from "./certification-mode";
import {
  authorizeCertification,
  loadCertificationRecord,
  type CertificationRecord,
} from "./certification-scope";

export async function getProjectCertificationMode(projectId: string, ctx: ServiceContext) {
  await authorizeCertification(ctx, "VIEW");
  const project = await requireProjectAccess(projectId, ctx);
  return {
    ...(await readCertificationMode(prisma, projectId, ctx)),
    canManage: project.status === "ACTIVE" && canAdministerCertifications(ctx.roles),
  };
}

async function authorizeAdmin(projectId: string, ctx: ServiceContext) {
  if (!canAdministerCertifications(ctx.roles))
    throw new ServiceError("FORBIDDEN", "Se requiere un administrador o propietario.");
  await authorizeCertification(ctx, "EDIT");
  await assertProjectAllowsOperationalMutation(projectId, ctx);
}

async function lockForAdministration(
  tx: Prisma.TransactionClient,
  projectId: string,
  ctx: ServiceContext,
) {
  const project = await lockProjectForOperationalMutation(tx, projectId, ctx);
  await _lockCertificationProject(tx, projectId);
  const member = await tx.userMembership.findFirst({
    where: {
      userId: ctx.actorUserId,
      tenantId: ctx.tenantId,
      status: "ACTIVE",
      user: { status: "ACTIVE" },
      tenant: { status: "ACTIVE" },
    },
    select: { roles: true, companyId: true },
  });
  const companyId = project.companyId ?? ctx.companyId;
  if (
    !member ||
    !canAdministerCertifications(member.roles) ||
    isCrossCompany(project.companyId, ctx) ||
    (member.companyId && member.companyId !== ctx.companyId) ||
    (companyId &&
      !(await tx.company.findFirst({
        where: { id: companyId, tenantId: ctx.tenantId, status: "ACTIVE" },
        select: { id: true },
      })))
  )
    throw new ServiceError("FORBIDDEN", "Revisá tus permisos y la empresa activa.");
  const gate = await getTenantModuleGate(ctx, tx);
  assertTenantModuleEnabledWithGate(gate, "CERTIFICATIONS");
  return { companyId, gate };
}

export async function setProjectCertificationMode(
  input: SetCertificationModeInput,
  ctx: ServiceContext,
) {
  const parsed = setCertificationModeSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("VALIDATION", "Revisá la obra y la modalidad.");
  const { projectId, mode, expectedMode } = parsed.data;
  await authorizeAdmin(projectId, ctx);
  return prisma.$transaction(
    async (tx) => {
      const { companyId, gate } = await lockForAdministration(tx, projectId, ctx);
      assertTenantModuleEnabledWithGate(gate, "BUDGETS");
      if (mode === "OFFICIAL") assertTenantModuleEnabledWithGate(gate, "CONTRACTS");
      const state = await readCertificationMode(tx, projectId, ctx);
      if (state.locked)
        throw new ServiceError(
          "CONFLICT",
          "Hay una planilla publicada o antecedentes de emisión. La modalidad está fija.",
        );
      if (state.hasDrafts)
        throw new ServiceError(
          "CONFLICT",
          "Resolvé los borradores de la obra antes de definir la modalidad.",
        );
      if (state.mode === mode) return;
      if (state.mode !== expectedMode)
        throw new ServiceError(
          "CONFLICT",
          "La modalidad cambió. Recargá la página antes de continuar.",
        );
      await tx.project.update({
        where: { id: projectId, tenantId: ctx.tenantId },
        data: { certificationMode: mode, updatedBy: ctx.actorUserId },
      });
      await log(
        {
          tenantId: ctx.tenantId,
          companyId,
          projectId,
          actorUserId: ctx.actorUserId,
          action: "certification.mode_changed",
          entityType: "Project",
          entityId: projectId,
          before: { certificationMode: state.mode },
          after: { certificationMode: mode },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
}

async function deletionBlock(
  db: Pick<Prisma.TransactionClient, "salesInvoice" | "documentAttachment" | "auditLog">,
  cert: CertificationRecord,
) {
  if (cert.status !== "DRAFT" || cert.issueDate)
    return "Solo se pueden eliminar borradores que nunca se emitieron.";
  if (cert.lines.length || !cert.totalAmount.isZero())
    return "El borrador debe tener importe cero y estar sin partidas.";
  const tenantId = cert.tenantId;
  const [invoice, document, issued] = await Promise.all([
    db.salesInvoice.findFirst({
      where: { tenantId, certificationId: cert.id },
      select: { id: true },
    }),
    db.documentAttachment.findFirst({
      where: { tenantId, linkedEntityType: "CERTIFICATION", linkedEntityId: cert.id },
      select: { id: true },
    }),
    db.auditLog.findFirst({
      where: {
        tenantId,
        entityType: "Certification",
        entityId: cert.id,
        action: "certification.issued",
      },
      select: { id: true },
    }),
  ]);
  return invoice || document || issued
    ? "El borrador tiene documentos, facturas o antecedentes de emisión y debe conservarse."
    : null;
}

function hasNotes(cert: CertificationRecord) {
  return Boolean(cert.notes?.trim() || cert.internalNotes?.trim());
}

export async function getDraftControls(cert: CertificationRecord, ctx: ServiceContext) {
  const state = await readCertificationMode(prisma, cert.projectId, ctx);
  const canDelete = canAdministerCertifications(ctx.roles) && cert.project.status === "ACTIVE";
  return {
    blocked: state.conflictingDrafts || state.mixed || !state.mode,
    deletion: canDelete
      ? { reason: await deletionBlock(prisma, cert), hasNotes: hasNotes(cert) }
      : null,
  };
}

export async function deleteCertificationDraft(
  input: DeleteCertificationDraftInput,
  ctx: ServiceContext,
) {
  const result = deleteCertificationDraftSchema.safeParse(input);
  if (!result.success) throw new ServiceError("VALIDATION", "Revisá la obra y el borrador.");
  const { projectId, certificationId, expectedRevision, acknowledgeNotes } = result.data;
  await authorizeAdmin(projectId, ctx);
  await prisma.$transaction(
    async (tx) => {
      const { companyId } = await lockForAdministration(tx, projectId, ctx);
      const cert = await loadCertificationRecord(certificationId, ctx, tx);
      if (cert.projectId !== projectId)
        throw new ServiceError("NOT_FOUND", "Borrador no encontrado en esta obra.");
      if (cert.updatedAt.toISOString() !== expectedRevision)
        throw new ServiceError(
          "CONFLICT",
          "El borrador cambió. Recargá y revisalo antes de eliminarlo.",
        );
      const reason = await deletionBlock(tx, cert);
      if (reason) throw new ServiceError("CONFLICT", reason);
      if (hasNotes(cert) && !acknowledgeNotes)
        throw new ServiceError(
          "VALIDATION",
          "Confirmá que revisaste las notas que se van a eliminar.",
        );
      const deleted = await tx.certification.deleteMany({
        where: {
          id: cert.id,
          projectId,
          tenantId: ctx.tenantId,
          status: "DRAFT",
          issueDate: null,
          totalAmount: 0,
          updatedAt: cert.updatedAt,
          lines: { none: {} },
          salesInvoices: { none: {} },
        },
      });
      if (deleted.count !== 1)
        throw new ServiceError("CONFLICT", "El borrador cambió. Recargá y revisalo.");
      await log(
        {
          tenantId: ctx.tenantId,
          companyId: cert.companyId ?? companyId,
          projectId,
          actorUserId: ctx.actorUserId,
          action: "certification.draft_deleted",
          entityType: "Certification",
          entityId: cert.id,
          ipAddress: ctx.ipAddress,
          before: {
            number: cert.number,
            budgetId: cert.budgetId,
            contractSheetId: cert.contractSheetId,
            status: cert.status,
            totalAmount: "0.00",
            hadNotes: hasNotes(cert),
            periodStart: cert.periodStart.toISOString(),
            periodEnd: cert.periodEnd.toISOString(),
          },
        },
        tx,
      );
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
}
