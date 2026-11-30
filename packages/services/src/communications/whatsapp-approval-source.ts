import { whatsappRepository as repo, type WhatsAppDb, type WhatsAppScope } from "@bloqer/database";
import { getCompanyProcurementSettings } from "../procurement/company-procurement-settings.service";
import { getPurchaseOrderApprovalAvailability } from "../procurement/purchase-order-workflow.service";
import { getProjectOperationalMutationBlockReason } from "../project/project-operational-guard";
import { ServiceError, type ServiceContext } from "../types";
import { assertWhatsAppProject } from "./whatsapp-access";
import { whatsappPayloadHash } from "./whatsapp-delivery-policy";

/** A persisted audience is evidence of the original notice, not a grant of current authority. */
export async function assertWhatsAppApprovalSource(notificationId: string, recipientUserId: string, ctx: ServiceContext, scope: WhatsAppScope, db: WhatsAppDb) {
  const stale = () => new ServiceError("CONFLICT", "La aprobación ya no está pendiente o el destinatario dejó de estar habilitado.");
  const notice = await repo.notification(notificationId, scope, db);
  if (!notice || notice.recipientUserId !== recipientUserId || notice.status === "ARCHIVED" || !notice.projectId
    || notice.type !== "PURCHASE_ORDER_PENDING_APPROVAL" || notice.linkedEntityType !== "PURCHASE_ORDER" || !notice.linkedEntityId) throw stale();
  const order = await repo.order(notice.linkedEntityId, scope, db);
  if (!order || order.projectId !== notice.projectId || order.status !== "SUBMITTED") throw stale();
  await assertWhatsAppProject(ctx, scope, order.projectId, db);
  const recipient = await assertWhatsAppProject({ ...ctx, actorUserId: recipientUserId }, scope, order.projectId, db, true);
  const authority = await repo.authority(scope, recipientUserId, order.projectId, db);
  if (!authority.project || getProjectOperationalMutationBlockReason(authority.project.status)
    || authority.modules.some(row => row.moduleKey === "NOTIFICATIONS" && !row.isEnabled)) throw stale();
  const latest = await repo.latestApprovalNotice(order.id, recipientUserId, scope, db);
  if (latest?.id !== notice.id) throw stale();
  const origin = order.purchaseRequestId ? await repo.approvalOrigin(order.purchaseRequestId, order.projectId, scope, db) : null;
  if (order.purchaseRequestId && !origin) throw stale();
  const settings = await getCompanyProcurementSettings(scope.companyId, recipient, db);
  const availability = getPurchaseOrderApprovalAvailability(settings, { ...order, purchaseRequestRequestedByUserId: origin?.requestedByUserId }, recipient);
  if (!availability.canApprove) throw stale();
  return { order, notice, projectId: order.projectId, sourceHash: whatsappPayloadHash({ id: notice.id, actionUrl: notice.actionUrl, order }) };
}
