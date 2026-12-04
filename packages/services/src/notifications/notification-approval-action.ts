import { prisma, type Notification, type Prisma, type PurchaseOrderStatus } from "@bloqer/database";
import { isCrossCompany } from "../company-scope";
import { getCompanyProcurementSettings } from "../procurement/company-procurement-settings.service";
import { canViewProcurementProjectArea } from "../procurement/procurement-access";
import { getPurchaseOrderApprovalAvailability } from "../procurement/purchase-order-approval-policy";
import { getProjectOperationalMutationBlockReason } from "../project/project-operational-guard";
import { resolveAccessibleProjectScope } from "../security/access";
import { isTenantModuleEnabled } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { loadActiveNotificationRecipient } from "./notification-audience.service";

export type NotificationApprovalAction = {
  canApprove: boolean;
  summary: string;
  actionLabel: "Revisar aprobación" | "Ver orden de compra" | null;
  actionUrl: string | null;
};

type ApprovalNotice = Pick<Notification,
  "id" | "tenantId" | "companyId" | "recipientUserId" | "type" | "linkedEntityType" | "linkedEntityId" | "projectId"
>;

const approvalSourceSelect = {
  id: true, tenantId: true, companyId: true, projectId: true, status: true,
  totalAmount: true, currency: true, fxRate: true, totalAmountArs: true,
  originRequestedByUserId: true, purchaseRequestId: true, returnedAt: true,
  tenant: { select: { status: true } },
  company: { select: { id: true, tenantId: true, status: true } },
  project: { select: { id: true, tenantId: true, companyId: true, status: true } },
  purchaseRequest: { select: { tenantId: true, companyId: true, projectId: true, requestedByUserId: true } },
  lines: { select: { varianceTier: true } },
} satisfies Prisma.PurchaseOrderSelect;

type ApprovalSource = Prisma.PurchaseOrderGetPayload<{ select: typeof approvalSourceSelect }>;

function unavailable(): NotificationApprovalAction {
  return {
    canApprove: false,
    summary: "La aprobación ya no está disponible para vos.",
    actionLabel: null,
    actionUrl: null,
  };
}

const ORDER_STATUS_COPY: Record<PurchaseOrderStatus, string> = {
  DRAFT: "Orden en borrador",
  SUBMITTED: "Pendiente de aprobación",
  APPROVED: "Orden aprobada",
  CONFIRMED: "Orden confirmada",
  PARTIALLY_RECEIVED: "Orden recibida parcialmente",
  RECEIVED: "Orden recibida",
  CANCELLED: "Orden cancelada",
};

function validSource(notice: ApprovalNotice, order: ApprovalSource, ctx: ServiceContext): boolean {
  return notice.tenantId === ctx.tenantId && notice.recipientUserId === ctx.actorUserId &&
    notice.companyId === order.companyId && notice.projectId === order.projectId &&
    order.tenantId === ctx.tenantId && !isCrossCompany(order.companyId, ctx) &&
    order.tenant.status === "ACTIVE" && order.company.id === order.companyId &&
    order.company.tenantId === ctx.tenantId && order.company.status === "ACTIVE" &&
    order.project.id === order.projectId && order.project.tenantId === ctx.tenantId &&
    (order.project.companyId === null || order.project.companyId === order.companyId) &&
    (!order.purchaseRequestId || (order.purchaseRequest !== null &&
      order.purchaseRequest.tenantId === ctx.tenantId && order.purchaseRequest.companyId === order.companyId &&
      order.purchaseRequest.projectId === order.projectId));
}

/**
 * Read-only projection. Notification status is deliberately not an input: reading or
 * archiving an event neither resolves nor authorizes its source operation.
 * Lists/counts/history keep their existing notification access and status semantics.
 */
export async function getPurchaseOrderApprovalNotificationActions(
  rows: readonly ApprovalNotice[],
  ctx: ServiceContext,
): Promise<Map<string, NotificationApprovalAction>> {
  const notices = rows.filter((row) => row.type === "PURCHASE_ORDER_PENDING_APPROVAL");
  const actions = new Map(notices.map((row) => [row.id, unavailable()]));
  if (!notices.length) return actions;

  const recipient = await loadActiveNotificationRecipient(ctx.tenantId, ctx.actorUserId);
  if (!recipient || (recipient.companyId && ctx.companyId && recipient.companyId !== ctx.companyId) ||
    !canViewProcurementProjectArea(recipient.roles)) return actions;
  const current: ServiceContext = { ...ctx, roles: recipient.roles, companyId: ctx.companyId ?? recipient.companyId };
  if (!(await isTenantModuleEnabled(current, "PROCUREMENT"))) return actions;
  const scope = await resolveAccessibleProjectScope(current);
  const eligible = notices.filter((row) => row.tenantId === current.tenantId &&
    row.recipientUserId === current.actorUserId && !isCrossCompany(row.companyId, current) &&
    row.linkedEntityType === "PURCHASE_ORDER" && row.linkedEntityId && row.projectId &&
    (scope === "ALL" || scope.projectIds.includes(row.projectId)));
  if (!eligible.length) return actions;

  const orders = await prisma.purchaseOrder.findMany({
    where: {
      id: { in: [...new Set(eligible.map((row) => row.linkedEntityId!))] },
      tenantId: current.tenantId,
      // PurchaseOrder has a required company; shared project visibility cannot widen it.
      ...(current.companyId ? { companyId: current.companyId } : {}),
      ...(scope === "ALL" ? {} : { projectId: { in: scope.projectIds } }),
    },
    select: approvalSourceSelect,
  });
  const sources = new Map(orders.map((order) => [order.id, order]));
  const settingsByCompany = new Map<string, ReturnType<typeof getCompanyProcurementSettings>>();
  await Promise.all(eligible.map(async (notice) => {
    const order = sources.get(notice.linkedEntityId!);
    if (!order || !validSource(notice, order, current)) return;
    const action: NotificationApprovalAction = {
      canApprove: false,
      summary: order.status === "DRAFT" && order.returnedAt ? "Orden devuelta para corregir" : ORDER_STATUS_COPY[order.status],
      actionLabel: "Ver orden de compra",
      actionUrl: `/proyectos/${order.projectId}/ordenes-compra/${order.id}`,
    };
    if (order.status === "SUBMITTED") {
      const blockReason = getProjectOperationalMutationBlockReason(order.project.status);
      if (blockReason) {
        action.summary += `. ${blockReason}`;
      } else {
        let settings = settingsByCompany.get(order.companyId);
        if (!settings) {
          settings = getCompanyProcurementSettings(order.companyId, current);
          settingsByCompany.set(order.companyId, settings);
        }
        try {
          const availability = getPurchaseOrderApprovalAvailability(await settings, {
            ...order, purchaseRequestRequestedByUserId: order.purchaseRequest?.requestedByUserId,
          }, current);
          action.canApprove = availability.canApprove;
          if (availability.canApprove) action.actionLabel = "Revisar aprobación";
          else if (availability.approvalBlockedReason) action.summary += `. ${availability.approvalBlockedReason}`;
        } catch (error) {
          // A concurrent access change must not leave a previously actionable link.
          if (error instanceof ServiceError && (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")) return;
          throw error;
        }
      }
    }
    actions.set(notice.id, action);
  }));
  return actions;
}
