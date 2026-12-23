import type { LinkedEntityType, NotificationSeverity, NotificationStatus, NotificationType } from "@bloqer/database";
import { Prisma, prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { isUuid } from "@bloqer/utils";
import { companyScopeFilter } from "../company-scope";
import { canSuperviseRfi } from "../rfis/rfi-access";
import { currentProjectAccessWhere, resolveAccessibleProjectScope } from "../security/access";
import { assertTenantModuleEnabled, getTenantModuleGate, isTenantModuleEnabled } from "../tenant-modules/tenant-module.service";
import { ServiceContext, ServiceError } from "../types";
import { activeNotificationMembershipWhere } from "./notification-audience.service";
import { AP_NOTICE_TYPES, canOpenPaymentInvoice, canReceivePaymentNotice, paymentNoticeBody } from "./payment-notice";
import { getPurchaseOrderApprovalNotificationActions, type NotificationApprovalAction } from "./notification-approval-action";

export type NotificationInboxFilter = "all" | "unread" | "read" | "archived";

export type CreateNotificationInput = {
  recipientUserId: string;
  companyId?: string | null;
  type: NotificationType;
  title: string;
  body: string;
  severity?: NotificationSeverity;
  linkedEntityType?: LinkedEntityType | null;
  linkedEntityId?: string | null;
  projectId?: string | null;
  actionUrl?: string | null;
  metadata?: Prisma.JsonObject | null;
};

export type CreateSystemNotificationInput = CreateNotificationInput & {
  tenantId: string;
};

export type NotificationListItem = {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  severity: NotificationSeverity;
  status: NotificationStatus;
  linkedEntityType: LinkedEntityType | null;
  linkedEntityId: string | null;
  projectId: string | null;
  actionUrl: string | null;
  createdAt: string;
  readAt: string | null;
  archivedAt: string | null;
  /** Current source eligibility; never persisted or used to change read/archive status. */
  approvalAction?: Omit<NotificationApprovalAction, "actionUrl">;
};

async function assertRecipientInTenant(recipientUserId: string, tenantId: string, db: Prisma.TransactionClient): Promise<void> {
  const m = await db.userMembership.findFirst({
    where: { ...activeNotificationMembershipWhere(tenantId), userId: recipientUserId },
    select: { id: true },
  });
  if (!m) {
    throw new ServiceError("FORBIDDEN", "El destinatario no pertenece al tenant o no tiene membresía activa");
  }
}

/** In-app links only: same-origin path, no protocol-relative or scheme URLs. */
function normalizeActionUrl(actionUrl: string | null | undefined): string | null {
  if (actionUrl === undefined || actionUrl === null || actionUrl.trim() === "") return null;
  const u = actionUrl.trim();
  if (!u.startsWith("/") || u.startsWith("//") || /[\\\s]/.test(u)) {
    throw new ServiceError("VALIDATION", "actionUrl debe ser una ruta relativa que empiece con /");
  }
  return u;
}

async function assertProjectInTenant(projectId: string | null | undefined, tenantId: string, db: Prisma.TransactionClient): Promise<void> {
  if (!projectId) return;
  const p = await db.project.findFirst({
    where: { id: projectId, tenantId },
    select: { id: true },
  });
  if (!p) {
    throw new ServiceError("VALIDATION", "projectId no pertenece al tenant");
  }
}

function inboxStatusFilter(filter: NotificationInboxFilter): Pick<Prisma.NotificationWhereInput, "status"> {
  switch (filter) {
    case "unread":
      return { status: "UNREAD" };
    case "read":
      return { status: "READ" };
    case "archived":
      return { status: "ARCHIVED" };
    case "all":
    default:
      // Default inbox: active items only. Archived has its own filter.
      return { status: { in: ["UNREAD", "READ"] } };
  }
}

/**
 * Called from route handlers / actions with a full `ServiceContext`.
 * Only allows creating a notification for the current user (inbox self-test / future use).
 */
export async function createNotification(input: CreateNotificationInput, ctx: ServiceContext): Promise<{ id: string }> {
  await assertTenantModuleEnabled(ctx, "NOTIFICATIONS");
  if (input.recipientUserId !== ctx.actorUserId) {
    throw new ServiceError("FORBIDDEN", "Solo podés crear notificaciones para tu usuario");
  }
  return createSystemNotification({
    tenantId: ctx.tenantId,
    companyId: input.companyId ?? ctx.companyId,
    recipientUserId: input.recipientUserId,
    type: input.type,
    title: input.title,
    body: input.body,
    severity: input.severity,
    linkedEntityType: input.linkedEntityType,
    linkedEntityId: input.linkedEntityId,
    projectId: input.projectId,
    actionUrl: input.actionUrl,
    metadata: input.metadata,
  });
}

/**
 * Server-only: other services call this with an explicit tenant and a validated recipient.
 */
export async function createSystemNotification(input: CreateSystemNotificationInput, db: Prisma.TransactionClient = prisma): Promise<{ id: string }> {
  const { tenantId, recipientUserId, companyId, type, title, body, severity, linkedEntityType, linkedEntityId, projectId, actionUrl, metadata } =
    input;

  if (!recipientUserId?.trim()) {
    throw new ServiceError("VALIDATION", "recipientUserId es obligatorio");
  }

  await assertRecipientInTenant(recipientUserId, tenantId, db);
  await assertProjectInTenant(projectId ?? null, tenantId, db);
  const safeActionUrl = normalizeActionUrl(actionUrl);

  const row = await db.notification.create({
    data: {
      tenantId,
      companyId: companyId ?? null,
      recipientUserId,
      type,
      title,
      body,
      severity: severity ?? "INFO",
      status: "UNREAD",
      linkedEntityType: linkedEntityType ?? null,
      linkedEntityId: linkedEntityId ?? null,
      projectId: projectId ?? null,
      actionUrl: safeActionUrl,
      metadata:
        metadata === undefined || metadata === null
          ? undefined
          : (metadata as Prisma.InputJsonValue),
    },
    select: { id: true },
  });

  return { id: row.id };
}

export const NOTIFICATION_BELL_LIMIT = 5;
export const NOTIFICATION_INBOX_PAGE_SIZE = 20;
const NOTIFICATION_INBOX_MAX_PAGE_SIZE = 50;

const OPERATIONAL_NOTIFICATION_LOCK = 824_014_014;
const OPERATIONAL_NOTIFICATION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Make the documented rolling dedupe atomic across the cron and manual runner. */
export async function createOperationalNotificationOnce(
  input: CreateSystemNotificationInput,
): Promise<{ id: string } | null> {
  const key = {
    tenantId: input.tenantId,
    recipientUserId: input.recipientUserId,
    type: input.type,
    linkedEntityType: input.linkedEntityType ?? null,
    linkedEntityId: input.linkedEntityId ?? null,
  };
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(${OPERATIONAL_NOTIFICATION_LOCK}::integer, hashtext(${JSON.stringify(key)}::text))`);
    const existing = await tx.notification.findFirst({
      where: {
        ...key,
        status: { not: "ARCHIVED" },
        createdAt: { gte: new Date(Date.now() - OPERATIONAL_NOTIFICATION_WINDOW_MS) },
      },
      select: { id: true },
    });
    if (existing) return null;
    return createSystemNotification(input, tx);
  });
}

export type ListMyNotificationsResult = {
  items: NotificationListItem[];
  total: number;
  page: number;
  pageSize: number;
};

function overdueRfiAccessWhere(ctx: ServiceContext): Prisma.NotificationWhereInput {
  const otherTypes: Prisma.NotificationWhereInput = { type: { not: "RFI_OVERDUE" } };
  if (!canSuperviseRfi(ctx.roles) || !can(ctx.roles, "VIEW", "NOTIFICATIONS")) return otherTypes;
  const isAdministration = ctx.roles.some((role) => role === "OWNER" || role === "ADMIN");
  return {
    OR: [otherTypes, {
      tenant: { tenantModuleSettings: { none: { moduleKey: { in: ["RFIS", "NOTIFICATIONS"] }, isEnabled: false } } },
      project: {
        tenantId: ctx.tenantId,
        ...companyScopeFilter(ctx),
        ...(isAdministration ? {} : { teamMembers: { some: {
          tenantId: ctx.tenantId, userId: ctx.actorUserId, kind: "PROJECT_MANAGER",
        } } }),
      },
    }],
  };
}

/** Re-evaluate access when reading, including notifications created before an ACL revocation. */
export async function notificationAccessWhere(ctx: ServiceContext, types?: readonly NotificationType[]): Promise<Prisma.NotificationWhereInput> {
  const scope = await resolveAccessibleProjectScope(ctx);
  const paymentNotices = AP_NOTICE_TYPES.filter(type => !types || types.includes(type));
  const restrictions: Prisma.NotificationWhereInput[] = [];
  if (paymentNotices.length) {
    const gate = await getTenantModuleGate(ctx);
    const worksite = { project: currentProjectAccessWhere(ctx) };
    for (const type of paymentNotices) {
      const otherTypes = { type: { not: type } };
      if (!canReceivePaymentNotice(type, ctx.roles, gate)) {
        restrictions.push(otherTypes);
        continue;
      }
      const destination = type === "PAYABLE_READY_TO_PAY" ? worksite : { OR: [{ projectId: null }, worksite] };
      restrictions.push({ OR: [otherTypes, { companyId: { not: null }, ...destination }] });
    }
  }
  return {
    tenantId: ctx.tenantId,
    ...(types ? { type: { in: [...types] } } : {}),
    AND: [
      companyScopeFilter(ctx),
      ...restrictions,
      ...(!types || types.includes("RFI_OVERDUE") ? [overdueRfiAccessWhere(ctx)] : []),
      ...(scope === "ALL"
        ? []
        : [{ OR: [{ projectId: null }, { projectId: { in: scope.projectIds } }] }]),
    ],
  };
}

async function myNotificationAccessWhere(ctx: ServiceContext, types?: readonly NotificationType[]): Promise<Prisma.NotificationWhereInput> {
  return { ...await notificationAccessWhere(ctx, types), recipientUserId: ctx.actorUserId };
}

export async function listMyNotifications(
  filter: NotificationInboxFilter,
  ctx: ServiceContext,
  options?: { page?: number; pageSize?: number },
): Promise<ListMyNotificationsResult> {
  const rawPage = options?.page ?? 1;
  const requestedPage =
    typeof rawPage === "number" && Number.isFinite(rawPage) && rawPage >= 1
      ? Math.floor(rawPage)
      : 1;
  const rawSize = options?.pageSize ?? NOTIFICATION_INBOX_PAGE_SIZE;
  const pageSize = Math.min(
    NOTIFICATION_INBOX_MAX_PAGE_SIZE,
    Math.max(
      1,
      typeof rawSize === "number" && Number.isFinite(rawSize) ? Math.floor(rawSize) : NOTIFICATION_INBOX_PAGE_SIZE,
    ),
  );
  if (!(await isTenantModuleEnabled(ctx, "NOTIFICATIONS"))) {
    return { items: [], total: 0, page: 1, pageSize };
  }
  const where = {
    ...await myNotificationAccessWhere(ctx),
    ...inboxStatusFilter(filter),
  };

  const total = await prisma.notification.count({ where });
  const totalPages = total === 0 ? 1 : Math.ceil(total / pageSize);
  const page = Math.min(requestedPage, totalPages);

  const rows = await prisma.notification.findMany({
    where,
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  const approvalActions = await getPurchaseOrderApprovalNotificationActions(rows, ctx);

  return {
    items: rows.map((row) => serializeRow(row, ctx, approvalActions.get(row.id))),
    total,
    page,
    pageSize,
  };
}

export async function getUnreadNotificationCount(
  ctx: ServiceContext,
  types?: NotificationType[],
): Promise<number> {
  if (!(await isTenantModuleEnabled(ctx, "NOTIFICATIONS"))) return 0;
  return prisma.notification.count({
    where: {
      ...await myNotificationAccessWhere(ctx, types),
      status: "UNREAD",
    },
  });
}

export type NotificationBellSnapshot = {
  unreadCount: number;
  items: NotificationListItem[];
};

/**
 * Header bell: unread badge + last N non-archived notifications (read or unread).
 */
export async function getNotificationBellSnapshot(ctx: ServiceContext): Promise<NotificationBellSnapshot> {
  if (!(await isTenantModuleEnabled(ctx, "NOTIFICATIONS"))) return { unreadCount: 0, items: [] };
  const accessWhere = await myNotificationAccessWhere(ctx);
  const [unreadCount, rows] = await Promise.all([
    prisma.notification.count({ where: { ...accessWhere, status: "UNREAD" } }),
    prisma.notification.findMany({
      where: {
        ...accessWhere,
        status: { in: ["UNREAD", "READ"] },
      },
      orderBy: { createdAt: "desc" },
      take: NOTIFICATION_BELL_LIMIT,
    }),
  ]);

  const approvalActions = await getPurchaseOrderApprovalNotificationActions(rows, ctx);
  return { unreadCount, items: rows.map((row) => serializeRow(row, ctx, approvalActions.get(row.id))) };
}

function assertOwnNotificationId(notificationId: string): void {
  if (!isUuid(notificationId)) {
    throw new ServiceError("NOT_FOUND", "Notificación no encontrada o ya procesada");
  }
}

export async function markNotificationAsRead(notificationId: string, ctx: ServiceContext): Promise<void> {
  await assertTenantModuleEnabled(ctx, "NOTIFICATIONS");
  assertOwnNotificationId(notificationId);
  const res = await prisma.notification.updateMany({
    where: {
      ...await myNotificationAccessWhere(ctx),
      id: notificationId,
      status: "UNREAD",
    },
    data: { status: "READ", readAt: new Date() },
  });
  if (res.count === 0) {
    throw new ServiceError("NOT_FOUND", "Notificación no encontrada o ya procesada");
  }
}

export async function markNotificationAsUnread(notificationId: string, ctx: ServiceContext): Promise<void> {
  await assertTenantModuleEnabled(ctx, "NOTIFICATIONS");
  assertOwnNotificationId(notificationId);
  const res = await prisma.notification.updateMany({
    where: {
      ...await myNotificationAccessWhere(ctx),
      id: notificationId,
      status: "READ",
    },
    data: { status: "UNREAD", readAt: null },
  });
  if (res.count === 0) {
    throw new ServiceError("NOT_FOUND", "Notificación no encontrada o ya procesada");
  }
}

export async function markAllNotificationsAsRead(ctx: ServiceContext): Promise<void> {
  await assertTenantModuleEnabled(ctx, "NOTIFICATIONS");
  await prisma.notification.updateMany({
    where: {
      ...await myNotificationAccessWhere(ctx),
      status: "UNREAD",
    },
    data: { status: "READ", readAt: new Date() },
  });
}

export async function archiveNotification(notificationId: string, ctx: ServiceContext): Promise<void> {
  await assertTenantModuleEnabled(ctx, "NOTIFICATIONS");
  assertOwnNotificationId(notificationId);
  const res = await prisma.notification.updateMany({
    where: {
      ...await myNotificationAccessWhere(ctx),
      id: notificationId,
      status: { in: ["UNREAD", "READ"] },
    },
    data: { status: "ARCHIVED", archivedAt: new Date() },
  });
  if (res.count === 0) {
    throw new ServiceError("NOT_FOUND", "Notificación no encontrada o ya archivada");
  }
}

function serializeRow(row: {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  severity: NotificationSeverity;
  status: NotificationStatus;
  linkedEntityType: LinkedEntityType | null;
  linkedEntityId: string | null;
  projectId: string | null;
  actionUrl: string | null;
  createdAt: Date;
  readAt: Date | null;
  archivedAt: Date | null;
}, ctx: ServiceContext, approvalAction?: NotificationApprovalAction): NotificationListItem {
  const payment = row.type === "PAYMENT_CONFIRMED";
  const hideSource = payment && !canOpenPaymentInvoice(ctx.roles, row.projectId);
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: payment ? paymentNoticeBody(row.body) : row.body,
    severity: row.severity,
    status: row.status,
    linkedEntityType: hideSource ? null : row.linkedEntityType,
    linkedEntityId: hideSource ? null : row.linkedEntityId,
    projectId: row.projectId,
    actionUrl: hideSource ? null : approvalAction ? approvalAction.actionUrl : row.actionUrl,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    ...(approvalAction ? { approvalAction: {
      canApprove: approvalAction.canApprove, summary: approvalAction.summary, actionLabel: approvalAction.actionLabel,
    } } : {}),
  };
}
