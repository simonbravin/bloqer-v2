import { Prisma } from "@prisma/client";
import type { WhatsAppDb, WhatsAppScope } from "./whatsapp.repository";

const scoped = (scope: WhatsAppScope) => ({ tenantId: scope.tenantId, companyId: scope.companyId });
const deliverySelect = {
  id: true, tenantId: true, companyId: true, connectionId: true, projectId: true,
  purchaseOrderId: true, createdAt: true,
  purchaseOrder: { select: { id: true, tenantId: true, companyId: true, projectId: true, number: true } },
  notification: { select: { tenantId: true, companyId: true, projectId: true, linkedEntityType: true, linkedEntityId: true } },
  recipient: { select: { id: true, phoneNumber: true, businessScopedUserId: true } },
} satisfies Prisma.WhatsAppDeliverySelect;
const include = { delivery: { select: deliverySelect } } satisfies Prisma.WhatsAppInboundMessageInclude;

export type WhatsAppInboundRow = Prisma.WhatsAppInboundMessageGetPayload<{ include: typeof include }>;
export type WhatsAppInboundDelivery = Prisma.WhatsAppDeliveryGetPayload<{ select: typeof deliverySelect }>;
export type WhatsAppInboundReview = "PENDING_REVIEW" | "REVIEWED" | "DISMISSED";
export type WhatsAppInboundOrder = { purchaseOrderId: string; projectId: string };

function filter(scope: WhatsAppScope, reviewStatus?: WhatsAppInboundReview, order?: WhatsAppInboundOrder): Prisma.WhatsAppInboundMessageWhereInput {
  return {
    ...scoped(scope), ...(reviewStatus ? { reviewStatus } : {}),
    ...(order ? { delivery: { ...scoped(scope), projectId: order.projectId, OR: [
      { purchaseOrder: { id: order.purchaseOrderId, projectId: order.projectId, ...scoped(scope) } },
      { notification: { tenantId: scope.tenantId, OR: [{ companyId: scope.companyId }, { companyId: null }], projectId: order.projectId, linkedEntityType: "PURCHASE_ORDER", linkedEntityId: order.purchaseOrderId } },
    ] } } : {}),
  };
}
function dispatchBefore(exclusiveBefore: Date): Prisma.WhatsAppDeliveryAttemptWhereInput {
  return { dispatchStartedAt: { lt: exclusiveBefore }, status: { in: ["DISPATCHING", "UNKNOWN", "ACCEPTED"] } };
}

export const whatsappInboundRepository = {
  existing: (connectionId: string, providerMessageId: string, db: WhatsAppDb) => db.whatsAppInboundMessage.findUnique({ where: { connectionId_providerMessageId: { connectionId, providerMessageId } } }),
  create: (data: Prisma.WhatsAppInboundMessageUncheckedCreateInput, db: WhatsAppDb) => db.whatsAppInboundMessage.create({ data, include }),
  message: (id: string, scope: WhatsAppScope, db: WhatsAppDb) => db.whatsAppInboundMessage.findFirst({ where: { id, ...scoped(scope) }, include }),
  list: (scope: WhatsAppScope, skip: number, reviewStatus: WhatsAppInboundReview | undefined, order: WhatsAppInboundOrder | undefined, db: WhatsAppDb) => db.whatsAppInboundMessage.findMany({ where: filter(scope, reviewStatus, order), include, orderBy: [{ receivedAt: "desc" }, { id: "desc" }], skip, take: 21 }),
  count: (scope: WhatsAppScope, reviewStatus: WhatsAppInboundReview | undefined, order: WhatsAppInboundOrder | undefined, db: WhatsAppDb) => db.whatsAppInboundMessage.count({ where: filter(scope, reviewStatus, order) }),
  orders: (ids: string[], scope: WhatsAppScope, db: WhatsAppDb) => db.purchaseOrder.findMany({ where: { id: { in: ids }, ...scoped(scope) }, select: { id: true, tenantId: true, companyId: true, projectId: true, number: true } }),
  delivery: (id: string, scope: WhatsAppScope, connectionId: string, exclusiveBefore: Date, db: WhatsAppDb) => db.whatsAppDelivery.findFirst({ where: { id, ...scoped(scope), connectionId, createdAt: { lt: exclusiveBefore }, attempts: { some: dispatchBefore(exclusiveBefore) } }, select: deliverySelect }),
  quotedDelivery: (providerMessageId: string, scope: WhatsAppScope, connectionId: string, exclusiveBefore: Date, db: WhatsAppDb) => db.whatsAppDelivery.findFirst({ where: { ...scoped(scope), connectionId, createdAt: { lt: exclusiveBefore }, attempts: { some: { ...dispatchBefore(exclusiveBefore), providerMessageId } } }, select: deliverySelect }),
  candidates: (scope: WhatsAppScope, connectionId: string, exclusiveBefore: Date, recipientIdentity: Prisma.WhatsAppRecipientWhereInput, skip: number, db: WhatsAppDb) => db.whatsAppDelivery.findMany({ where: { ...scoped(scope), connectionId, createdAt: { lt: exclusiveBefore }, recipient: recipientIdentity, attempts: { some: dispatchBefore(exclusiveBefore) } }, select: deliverySelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: 21 }),
  optedInRecipients: (scope: WhatsAppScope, connectionId: string, occurredAt: Date, identity: Prisma.WhatsAppRecipientWhereInput, db: WhatsAppDb) => db.whatsAppRecipient.findMany({ where: { ...identity, ...scoped(scope), connectionId, optedOutAt: null, consentGrantedAt: { lte: occurredAt } }, select: { id: true, phoneNumber: true, businessScopedUserId: true } }),
  recordOptOut: (id: string, scope: WhatsAppScope, at: Date, db: WhatsAppDb) => db.whatsAppInboundMessage.updateMany({ where: { id, ...scoped(scope), optOutAppliedAt: null }, data: { optOutAppliedAt: at } }),
  link: (id: string, scope: WhatsAppScope, expectedUpdatedAt: Date, deliveryId: string, actorUserId: string | null, updatedAt: Date, db: WhatsAppDb) => db.whatsAppInboundMessage.updateMany({ where: { id, ...scoped(scope), updatedAt: expectedUpdatedAt }, data: { deliveryId, reviewStatus: "PENDING_REVIEW", reviewedAt: null, reviewedBy: null, updatedBy: actorUserId, updatedAt } }),
  review: (id: string, scope: WhatsAppScope, expectedUpdatedAt: Date, status: WhatsAppInboundReview, actorUserId: string, updatedAt: Date, db: WhatsAppDb) => db.whatsAppInboundMessage.updateMany({ where: { id, ...scoped(scope), updatedAt: expectedUpdatedAt }, data: { reviewStatus: status, reviewedAt: status === "PENDING_REVIEW" ? null : updatedAt, reviewedBy: status === "PENDING_REVIEW" ? null : actorUserId, updatedBy: actorUserId, updatedAt } }),
  orphans: (scope: WhatsAppScope, afterId: string | null, db: WhatsAppDb) => db.whatsAppInboundMessage.findMany({ where: { ...scoped(scope), deliveryId: null, ...(afterId ? { id: { gt: afterId } } : {}) }, orderBy: { id: "asc" }, take: 101 }),
  orphanCount: (scope: WhatsAppScope, db: WhatsAppDb) => db.whatsAppInboundMessage.count({ where: { ...scoped(scope), deliveryId: null } }),
};
