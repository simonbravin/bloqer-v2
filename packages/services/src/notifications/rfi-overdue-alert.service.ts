import { prisma, type Prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { productCalendarDateUtc, resolveDisplayTimeZone } from "@bloqer/utils";
import { logSystemAction } from "../audit/audit.service";
import { findActiveCompanyInTenant } from "../company/company.service";
import { lockProjectForMutation } from "../project/project-write-lock";
import { canSuperviseRfi, lockRfi } from "../rfis/rfi-access";
import { filterUserIdsByProjectAccess } from "../security/access";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import type { ServiceContext } from "../types";
import { activeNotificationMembershipWhere } from "./notification-audience.service";
import { createSystemNotification } from "./notification.service";
import type { OperationalAlertRunSummary } from "./operational-alerts.service";

const BATCH_SIZE = 50;
const OVERDUE_EVENT = "rfi.overdue";

type RfiCandidate = { id: string; projectId: string; companyId: string; dueDate: Date };

async function notifyIfOverdue(
  tx: Prisma.TransactionClient,
  scope: RfiCandidate,
  today: Date,
  ctx: ServiceContext,
): Promise<number> {
  const { id, projectId, companyId } = scope;
  const { tenantId } = ctx;
  // Same lock order as answering or closing the consultation.
  const project = await lockProjectForMutation(tx, projectId, tenantId);
  if (project.companyId && project.companyId !== companyId) return 0;
  const rfi = await lockRfi(tx, projectId, id, ctx);
  if (rfi.companyId !== companyId || rfi.status !== "SUBMITTED" ||
      rfi.response !== null || !rfi.dueDate || rfi.dueDate >= today) return 0;
  if (!await findActiveCompanyInTenant(companyId, tenantId, tx)) return 0;

  const gate = await getTenantModuleGate(ctx, tx);
  if (!gate.isEnabled("RFIS") || !gate.isEnabled("NOTIFICATIONS")) return 0;
  const event = { tenantId, entityType: "Rfi", entityId: id, action: OVERDUE_EVENT };
  if (await tx.auditLog.findFirst({ where: event, select: { id: true } })) return 0;

  const candidates = await tx.userMembership.findMany({
    where: {
      ...activeNotificationMembershipWhere(tenantId),
      AND: [{ OR: [
        { roles: { hasSome: ["OWNER", "ADMIN"] } },
        { user: { projectTeamMemberships: { some: { tenantId, projectId, kind: "PROJECT_MANAGER" } } } },
      ] }],
    },
    select: { userId: true },
  });
  const recipients = await filterUserIdsByProjectAccess(tenantId, projectId, candidates.map((m) => m.userId), {
    companyId,
    canView: (roles) => canSuperviseRfi(roles) && can(roles, "VIEW", "NOTIFICATIONS"),
  }, tx);
  if (recipients.length === 0) return 0;
  for (const recipientUserId of recipients) {
    await createSystemNotification({
      tenantId, companyId, projectId, recipientUserId,
      type: "RFI_OVERDUE", severity: "WARNING", title: "Consulta técnica vencida",
      body: rfi.subject, linkedEntityType: "RFI", linkedEntityId: id,
      actionUrl: `/proyectos/${projectId}/consultas-tecnicas/${id}`,
    }, tx);
  }
  // The audit event survives inbox archival and is atomic with all recipient copies.
  await logSystemAction({
    ...event, projectId, companyId, after: {
      dueDate: rfi.dueDate.toISOString().slice(0, 10), recipientCount: recipients.length,
    },
  }, tx);
  return recipients.length;
}

async function listOverdueRfiBatch(ctx: ServiceContext, todayIso: string, after?: RfiCandidate): Promise<RfiCandidate[]> {
  // Bind a calendar date. PostgreSQL casts a timestamptz through the database session's timezone.
  const afterDate = after?.dueDate.toISOString().slice(0, 10) ?? null;
  return prisma.$queryRaw<RfiCandidate[]>`
    SELECT r.id, r."companyId", r."projectId", r."dueDate" FROM rfis r
    JOIN projects p ON p.id = r."projectId" AND p."tenantId" = r."tenantId"
      AND (p."companyId" IS NULL OR p."companyId" = r."companyId")
    JOIN companies c ON c.id = r."companyId" AND c."tenantId" = r."tenantId" AND c.status = 'ACTIVE'
    JOIN tenants t ON t.id = r."tenantId"
    WHERE r."tenantId" = ${ctx.tenantId} AND r.status = 'SUBMITTED' AND r.response IS NULL
      AND r."dueDate" < ${todayIso}::date
      AND (r."dueDate", r.id) > (COALESCE(${afterDate}::date, '-infinity'::date), COALESCE(${after?.id ?? null}::text, ''))
      AND (${ctx.companyId}::text IS NULL OR r."companyId" = ${ctx.companyId})
      AND NOT EXISTS (
        SELECT 1 FROM audit_logs a WHERE a."tenantId" = r."tenantId"
          AND a."entityType" = 'Rfi' AND a."entityId" = r.id AND a.action = ${OVERDUE_EVENT}
      )
      AND EXISTS (
        SELECT 1 FROM user_memberships m JOIN users u ON u.id = m."userId"
        WHERE m."tenantId" = r."tenantId" AND m.status = 'ACTIVE' AND u.status = 'ACTIVE'
          AND (m."companyId" IS NULL OR m."companyId" = r."companyId")
          AND (m.roles && ARRAY['OWNER','ADMIN']::"UserRole"[] OR (
            'PROJECT_MANAGER' = ANY(m.roles)
            AND EXISTS (SELECT 1 FROM project_team_members tm WHERE tm."tenantId" = r."tenantId"
              AND tm."projectId" = r."projectId" AND tm."userId" = m."userId" AND tm.kind = 'PROJECT_MANAGER')
            AND (t."projectAccessMode" = 'TENANT_WIDE' OR EXISTS (
              SELECT 1 FROM project_memberships acl WHERE acl."tenantId" = r."tenantId"
                AND acl."projectId" = r."projectId" AND acl."userId" = m."userId"
            ))
          ))
      )
    ORDER BY r."dueDate", r.id LIMIT ${BATCH_SIZE}`;
}

export async function runOverdueRfisAlert(ctx: ServiceContext, now = new Date()): Promise<OperationalAlertRunSummary> {
  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: ctx.tenantId }, select: { timezone: true },
  });
  const today = productCalendarDateUtc(now, resolveDisplayTimeZone(tenant.timezone));
  const todayIso = today.toISOString().slice(0, 10);
  const summary: OperationalAlertRunSummary = { checkedCount: 0, createdCount: 0, skippedCount: 0, errors: [] };
  let cursor: RfiCandidate | undefined;
  for (;;) {
    const candidates = await listOverdueRfiBatch(ctx, todayIso, cursor);
    summary.checkedCount += candidates.length;
    for (const candidate of candidates) {
      try {
        const count = await prisma.$transaction((tx) => notifyIfOverdue(tx, candidate, today, ctx), {
          maxWait: 10_000, timeout: 30_000,
        });
        summary.createdCount += count;
        if (count === 0) summary.skippedCount++;
      } catch {
        summary.errors.push("No se pudo registrar el aviso de vencimiento de la consulta técnica.");
      }
    }
    if (candidates.length < BATCH_SIZE) return summary;
    // Advance past the last scanned record even when it failed or was answered concurrently.
    cursor = candidates[candidates.length - 1];
  }
}
