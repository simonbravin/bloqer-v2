import type {
  NotificationSeverity,
  NotificationStatus,
  NotificationType,
  EmailDeliveryType,
  LinkedEntityType,
  Prisma,
} from "@bloqer/database";
import { prisma } from "@bloqer/database";
import { getPublicAppBaseUrl, isEmailConfigured } from "@bloqer/config";
import {
  sendEmail,
  formatNotificationEmailSubject,
  sanitizeEmailSubject,
  renderNotificationEmailHtml,
  renderNotificationEmailText,
  renderOperationalAlertEmailHtml,
  renderOperationalAlertEmailText,
  type EmailSendResult,
  type OperationalAlertSeverityLabel,
} from "@bloqer/email";
import {
  createEmailDeliveryLog,
  markEmailDeliveryFailed,
  markEmailDeliverySent,
  markEmailDeliverySkipped,
} from "../email-delivery/email-delivery-log.service";
import { isCrossCompany } from "../company-scope";
import { currentProjectAccessWhere, requireProjectAccess } from "../security/access";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { canOpenPaymentInvoice, canReceivePaymentNotice, paymentNoticeBody } from "./payment-notice";
import { ServiceContext, ServiceError } from "../types";
import { loadActiveNotificationRecipient, sameNotificationRecipientAccess } from "./notification-audience.service";
import { canRunOperationalAlerts } from "./operational-alerts-runner.service";
import { OPERATIONAL_NOTIFICATION_TYPES } from "./operational-alerts.service";
import { resolveNotificationEmailContext, notificationLeadBody } from "./notification-email-context";
import { shouldSendNotificationEmailForRecipient } from "./notification-email-preference.service";

function isOperationalNotificationType(type: NotificationType): boolean {
  return (OPERATIONAL_NOTIFICATION_TYPES as readonly NotificationType[]).includes(type);
}

const SKIP_LOG_PLACEHOLDER_EMAIL = "skipped@internal.bloqer";

function canDispatchNotificationEmail(ctx: ServiceContext, recipientUserId: string): boolean {
  if (ctx.actorUserId === recipientUserId) return true;
  return canRunOperationalAlerts(ctx);
}

function severityToLabel(s: NotificationSeverity): OperationalAlertSeverityLabel {
  return s as OperationalAlertSeverityLabel;
}

export type SendNotificationEmailResult = {
  ok: boolean;
  skipped?:
    | "email_disabled"
    | "no_recipient_email"
    | "archived"
    | "invalid_status"
    | "recipient_not_in_tenant"
    | "user_preference"
    | "role_default"
    | "category_no_email";
  provider?: EmailSendResult["provider"];
  messageId?: string;
  error?: string;
};

type NotificationRow = {
  id: string;
  tenantId: string;
  companyId: string | null;
  recipientUserId: string | null;
  status: NotificationStatus;
  type: NotificationType;
  title: string;
  body: string;
  severity: NotificationSeverity;
  actionUrl: string | null;
  projectId: string | null;
  linkedEntityType: LinkedEntityType | null;
  linkedEntityId: string | null;
  metadata: Prisma.JsonValue | null;
};

async function loadNotification(notificationId: string, tenantId: string): Promise<NotificationRow | null> {
  return prisma.notification.findFirst({
    where: { id: notificationId, tenantId },
    select: {
      id: true,
      tenantId: true,
      companyId: true,
      recipientUserId: true,
      status: true,
      type: true,
      title: true,
      body: true,
      severity: true,
      actionUrl: true,
      projectId: true,
      linkedEntityType: true,
      linkedEntityId: true,
      metadata: true,
    },
  });
}

async function canAccessNotification(row: NotificationRow, ctx: ServiceContext): Promise<boolean> {
  if (isCrossCompany(row.companyId, ctx)) return false;
  if (row.type === "PAYMENT_CONFIRMED" || row.type === "PAYABLE_READY_TO_PAY") {
    if (!row.companyId || (row.type === "PAYABLE_READY_TO_PAY" && !row.projectId) ||
        !canReceivePaymentNotice(row.type, ctx.roles, await getTenantModuleGate(ctx))) return false;
    if (!row.projectId) return true;
    return Boolean(await prisma.project.findFirst({
      where: { id: row.projectId, ...currentProjectAccessWhere({ ...ctx, companyId: row.companyId }) },
      select: { id: true },
    }));
  }
  if (!row.projectId) return true;
  try {
    await requireProjectAccess(row.projectId, ctx);
    return true;
  } catch (error) {
    if (error instanceof ServiceError && ["NOT_FOUND", "FORBIDDEN"].includes(error.code)) {
      return false;
    }
    throw error;
  }
}

async function logNotificationEmailSkipped(
  ctx: ServiceContext,
  emailType: EmailDeliveryType,
  n: Pick<
    NotificationRow,
    "recipientUserId" | "companyId" | "linkedEntityType" | "linkedEntityId" | "title" | "type"
  >,
  skippedReason: string,
): Promise<void> {
  await createEmailDeliveryLog(
    {
      recipientEmail: SKIP_LOG_PLACEHOLDER_EMAIL,
      subject: sanitizeEmailSubject(n.title),
      emailType,
      status: "SKIPPED",
      provider: "DISABLED",
      recipientUserId: n.recipientUserId,
      companyId: n.companyId,
      relatedEntityType: n.linkedEntityType,
      relatedEntityId: n.linkedEntityId,
      metadata: { notificationType: n.type },
      skippedReason,
    },
    ctx,
  );
}

/**
 * Email a single in-app notification to the recipient's user email.
 * Does not mutate the notification row, mark read, or create new notifications.
 * No-op when Resend is not configured (skipped, not an error).
 * Phase 9D: each attempt is recorded in EmailDeliveryLog.
 */
export async function sendNotificationEmail(
  notificationId: string,
  ctx: ServiceContext,
  options?: { emailType?: EmailDeliveryType },
): Promise<SendNotificationEmailResult> {
  return dispatchNotificationEmail(notificationId, ctx, {
    emailType: options?.emailType,
    systemDispatch: false,
  });
}

/**
 * Internal system fan-out (procurement events, cron runners). Not for UI/actions —
 * skips self-only AuthZ. Optional `emailType` lets operational runners tag the
 * delivery log so it shows up in the operational-alerts activity card.
 */
export async function sendNotificationEmailAsSystem(
  notificationId: string,
  ctx: ServiceContext,
  options?: { emailType?: EmailDeliveryType },
): Promise<SendNotificationEmailResult> {
  return dispatchNotificationEmail(notificationId, ctx, {
    systemDispatch: true,
    emailType: options?.emailType,
  });
}

/**
 * Same as {@link sendNotificationEmailAsSystem} but tags the delivery log as
 * `OPERATIONAL_ALERT` and refuses to fire for non-operational notification types.
 * Preferred entry point for cron runners in `operational-alerts.service` and
 * `procurement-overdue-alerts.service`.
 */
export async function sendOperationalAlertEmailAsSystem(
  notificationId: string,
  ctx: ServiceContext,
): Promise<SendNotificationEmailResult> {
  const n = await loadNotification(notificationId, ctx.tenantId);
  if (!n) {
    throw new ServiceError("NOT_FOUND", "Notificación no encontrada");
  }
  if (!isOperationalNotificationType(n.type)) {
    throw new ServiceError("VALIDATION", "Esta notificación no es una alerta operativa");
  }
  return dispatchNotificationEmail(notificationId, ctx, {
    systemDispatch: true,
    emailType: "OPERATIONAL_ALERT",
  });
}

async function dispatchNotificationEmail(
  notificationId: string,
  ctx: ServiceContext,
  options: { emailType?: EmailDeliveryType; systemDispatch?: boolean },
): Promise<SendNotificationEmailResult> {
  const n = await loadNotification(notificationId, ctx.tenantId);
  if (!n) {
    throw new ServiceError("NOT_FOUND", "Notificación no encontrada");
  }
  // Smart default: if the runner did not tag the email type but the notification is
  // operational, log it as OPERATIONAL_ALERT so it shows up in the activity card.
  const emailType: EmailDeliveryType =
    options.emailType ??
    (isOperationalNotificationType(n.type) ? "OPERATIONAL_ALERT" : "NOTIFICATION");
  if (!n.recipientUserId) {
    throw new ServiceError("VALIDATION", "Notificación sin destinatario");
  }

  if (!options.systemDispatch && (
    !canDispatchNotificationEmail(ctx, n.recipientUserId) || !await canAccessNotification(n, ctx)
  )) {
    throw new ServiceError("FORBIDDEN", "No podés enviar esta notificación por email");
  }

  if (n.status === "ARCHIVED") {
    await logNotificationEmailSkipped(ctx, emailType, n, "archived");
    return { ok: true, skipped: "archived", provider: "disabled" };
  }
  if (n.status !== "UNREAD" && n.status !== "READ") {
    await logNotificationEmailSkipped(ctx, emailType, n, "invalid_status");
    return { ok: true, skipped: "invalid_status", provider: "disabled" };
  }

  const recipient = await loadActiveNotificationRecipient(ctx.tenantId, n.recipientUserId);
  if (!recipient || !await canAccessNotification(n, recipient)) {
    await logNotificationEmailSkipped(ctx, emailType, n, "recipient_not_in_tenant");
    return { ok: true, skipped: "recipient_not_in_tenant", provider: "disabled" };
  }

  // [D-114] Preference gate — in-app already created; email is opt-in by category/role.
  const prefGate = await shouldSendNotificationEmailForRecipient({
    tenantId: ctx.tenantId,
    recipientUserId: n.recipientUserId,
    notificationType: n.type,
    metadata: n.metadata,
  });
  if (!prefGate.send) {
    const reason = prefGate.reason ?? "role_default";
    await logNotificationEmailSkipped(ctx, emailType, n, reason);
    const skipped: NonNullable<SendNotificationEmailResult["skipped"]> =
      reason === "user_preference" ||
      reason === "role_default" ||
      reason === "category_no_email" ||
      reason === "recipient_not_in_tenant"
        ? reason
        : "role_default";
    return { ok: true, skipped, provider: "disabled" };
  }

  if (!isEmailConfigured()) {
    await logNotificationEmailSkipped(ctx, emailType, n, "email_not_configured");
    return { ok: true, skipped: "email_disabled", provider: "disabled" };
  }

  const email = recipient.email.trim();
  if (!email) {
    await logNotificationEmailSkipped(ctx, emailType, n, "no_recipient_email");
    return { ok: true, skipped: "no_recipient_email", provider: "disabled" };
  }

  // A payment notice already carries the approved snapshot. Do not enrich
  // it with a live balance, due date or creator from a restricted invoice.
  const payment = n.type === "PAYMENT_CONFIRMED";
  const actionUrl = payment && !canOpenPaymentInvoice(recipient.roles, n.projectId) ? null : n.actionUrl;
  const emailContext = await resolveNotificationEmailContext({
    tenantId: n.tenantId,
    companyId: n.companyId,
    recipientCompanyId: recipient.companyId,
    projectId: n.projectId,
    linkedEntityType: n.linkedEntityType,
    linkedEntityId: payment ? null : n.linkedEntityId,
    notificationType: n.type,
    metadata: n.metadata,
    actionUrl,
  }).catch(() => ({
    organizationName: null as string | null,
    contextFields: [] as { label: string; value: string }[],
    items: [] as string[],
    itemsHeading: "Ítems",
    actionLabel: "Abrir en Bloqer",
  }));

  const subject = formatNotificationEmailSubject(n.title, emailContext.organizationName);

  const { id: logId } = await createEmailDeliveryLog(
    {
      recipientEmail: email,
      subject,
      emailType,
      recipientUserId: n.recipientUserId,
      companyId: n.companyId,
      relatedEntityType: n.linkedEntityType,
      relatedEntityId: n.linkedEntityId,
      metadata: { notificationType: n.type },
    },
    ctx,
  );

  const base = getPublicAppBaseUrl();
  const actionUrlAbsolute =
    actionUrl && base && actionUrl.startsWith("/") && !actionUrl.startsWith("//") && !/[\\\s]/.test(actionUrl)
      ? `${base}${actionUrl}`
      : null;

  const isOperational = isOperationalNotificationType(n.type);
  const templateInput = {
    title: n.title,
    body: notificationLeadBody(payment ? paymentNoticeBody(n.body) : n.body),
    actionUrlAbsolute,
    actionLabel: emailContext.actionLabel,
    organizationName: emailContext.organizationName,
    contextFields: emailContext.contextFields,
    items: emailContext.items,
    itemsHeading: emailContext.itemsHeading,
  };

  const { html, text } = isOperational
    ? {
        html: renderOperationalAlertEmailHtml({
          ...templateInput,
          severityLabel: severityToLabel(n.severity),
        }),
        text: renderOperationalAlertEmailText({
          ...templateInput,
          severityLabel: severityToLabel(n.severity),
        }),
      }
    : {
        html: renderNotificationEmailHtml(templateInput),
        text: renderNotificationEmailText(templateInput),
      };

  const currentRecipient = await loadActiveNotificationRecipient(ctx.tenantId, n.recipientUserId);
  if (!sameNotificationRecipientAccess(recipient, currentRecipient) ||
    !await canAccessNotification(n, currentRecipient)) {
    await markEmailDeliverySkipped(logId, "recipient_not_in_tenant", ctx);
    return { ok: true, skipped: "recipient_not_in_tenant", provider: "disabled" };
  }

  // D-070 applies even if delivery waited for a lock or was requested again later.
  if (n.type === "PAYMENT_CONFIRMED" || n.type === "PAYABLE_READY_TO_PAY") {
    const company = n.companyId && await prisma.company.findFirst({
      where: { id: n.companyId, tenantId: n.tenantId, status: "ACTIVE" },
      select: { procurementSettings: { select: { apPaymentNotificationChannel: true } } },
    }).catch(() => null);
    if (!company || company.procurementSettings?.apPaymentNotificationChannel === "IN_APP") {
      await markEmailDeliverySkipped(logId, "category_no_email", ctx);
      return { ok: true, skipped: "category_no_email", provider: "disabled" };
    }
  }

  const sendResult = await sendEmail({
    to: email,
    subject,
    html,
    text,
  });

  if (sendResult.provider === "disabled") {
    await markEmailDeliverySkipped(logId, "email_not_configured", ctx);
    return { ok: true, skipped: "email_disabled", provider: "disabled" };
  }

  if (!sendResult.ok) {
    await markEmailDeliveryFailed(logId, sendResult.error ?? "send_failed", ctx, "RESEND");
    return {
      ok: false,
      provider: sendResult.provider,
      error: sendResult.error,
    };
  }

  await markEmailDeliverySent(logId, sendResult.messageId, ctx);
  return {
    ok: true,
    provider: sendResult.provider,
    messageId: sendResult.messageId,
  };
}

/**
 * Same as {@link sendNotificationEmail} but only for Phase 8B operational alert types.
 */
export async function sendOperationalAlertEmail(
  notificationId: string,
  ctx: ServiceContext,
): Promise<SendNotificationEmailResult> {
  const n = await loadNotification(notificationId, ctx.tenantId);
  if (!n) {
    throw new ServiceError("NOT_FOUND", "Notificación no encontrada");
  }
  if (!isOperationalNotificationType(n.type)) {
    throw new ServiceError("VALIDATION", "Esta notificación no es una alerta operativa");
  }
  return sendNotificationEmail(notificationId, ctx, { emailType: "OPERATIONAL_ALERT" });
}
