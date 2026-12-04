import { Prisma } from "@prisma/client";
import { prisma } from "../client";

export type WhatsAppDb = Prisma.TransactionClient;
export type WhatsAppScope = { tenantId: string; companyId: string };
const scoped = (scope: WhatsAppScope) => ({ tenantId: scope.tenantId, companyId: scope.companyId });

type ReceiptEvidenceFilter = "accepted-only" | "received";

function receiptEvidenceWhere(filter?: ReceiptEvidenceFilter): Prisma.WhatsAppDeliveryWhereInput {
  const receipt: Prisma.WhatsAppDeliveryAttemptWhereInput = {
    events: { some: { providerStatus: { in: ["delivered", "read"] } } },
  };
  if (filter === "received") return { attempts: { some: receipt } };
  if (filter === "accepted-only") return { attempts: { some: { status: "ACCEPTED" }, none: receipt } };
  return {};
}

export const whatsappRepository = {
  transaction: <T>(work: (db: WhatsAppDb) => Promise<T>) => prisma.$transaction(work, { maxWait: 10_000, timeout: 30_000 }),
  async lockCompany(scope: WhatsAppScope, db: WhatsAppDb) {
    await db.$queryRaw`SELECT id FROM companies WHERE id = ${scope.companyId} AND "tenantId" = ${scope.tenantId} FOR UPDATE`;
  },
  company: (scope: WhatsAppScope, db: WhatsAppDb = prisma) => db.company.findFirst({ where: { id: scope.companyId, tenantId: scope.tenantId, status: "ACTIVE", tenant: { status: "ACTIVE" } } }),
  membership: (userId: string, tenantId: string, db: WhatsAppDb = prisma) => db.userMembership.findFirst({ where: { userId, tenantId, status: "ACTIVE", user: { status: "ACTIVE" }, tenant: { status: "ACTIVE" } } }),
  soleCompany: (tenantId: string) => prisma.company.findMany({ where: { tenantId, status: "ACTIVE" }, select: { id: true }, take: 2 }),
  selectableCompanies: (tenantId: string, companyId?: string | null) => prisma.company.findMany({ where: { tenantId, status: "ACTIVE", ...(companyId ? { id: companyId } : {}) }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
  authority: async (scope: WhatsAppScope, userId: string, projectId: string, db: WhatsAppDb) => {
    const [project, member, tenant, modules] = await Promise.all([
      db.project.findFirst({ where: { id: projectId, tenantId: scope.tenantId, OR: [{ companyId: scope.companyId }, { companyId: null }] } }),
      db.projectMembership.findFirst({ where: { projectId, userId, tenantId: scope.tenantId } }),
      db.tenant.findUnique({ where: { id: scope.tenantId }, select: { projectAccessMode: true } }),
      db.tenantModuleSetting.findMany({ where: { tenantId: scope.tenantId }, select: { moduleKey: true, isEnabled: true } }),
    ]); return { project, member, tenant, modules };
  },
  connection: (id: string, scope: WhatsAppScope, db: WhatsAppDb = prisma) => db.whatsAppConnection.findFirst({ where: { id, ...scoped(scope) } }),
  activeConnection: (scope: WhatsAppScope, db: WhatsAppDb = prisma) => db.whatsAppConnection.findFirst({ where: { ...scoped(scope), status: "ACTIVE" } }),
  connectionByNumber: (wabaId: string, phoneNumberId: string, db: WhatsAppDb = prisma) => db.whatsAppConnection.findFirst({ where: { wabaId, phoneNumberId } }),
  numberUsed: (phoneNumberId: string, db: WhatsAppDb) => db.whatsAppConnection.findUnique({ where: { phoneNumberId }, select: { id: true } }),
  connections: (scope: WhatsAppScope) => prisma.whatsAppConnection.findMany({ where: scoped(scope), orderBy: { createdAt: "desc" }, take: 50 }),
  createConnection: (data: Prisma.WhatsAppConnectionUncheckedCreateInput, db: WhatsAppDb) => db.whatsAppConnection.create({ data }),
  updateConnection: (id: string, scope: WhatsAppScope, data: Prisma.WhatsAppConnectionUncheckedUpdateManyInput, db: WhatsAppDb) => db.whatsAppConnection.updateMany({ where: { id, ...scoped(scope) }, data }),
  supplier: (id: string, tenantId: string, db: WhatsAppDb) => db.contact.findFirst({ where: { id, tenantId, status: "ACTIVE", roles: { some: { tenantId, role: "SUPPLIER", status: "ACTIVE" } } } }),
  recipients: (scope: WhatsAppScope, skip = 0, db: WhatsAppDb = prisma) => db.whatsAppRecipient.findMany({ where: scoped(scope), include: { contact: { select: { legalName: true } }, recipientUser: { select: { name: true, email: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: 51 }),
  recipientCount: (scope: WhatsAppScope) => prisma.whatsAppRecipient.count({ where: scoped(scope) }),
  recipient: (id: string, scope: WhatsAppScope, db: WhatsAppDb = prisma) => db.whatsAppRecipient.findFirst({ where: { id, ...scoped(scope) } }),
  createRecipient: (data: Prisma.WhatsAppRecipientUncheckedCreateInput, db: WhatsAppDb) => db.whatsAppRecipient.create({ data }),
  updateRecipients: (where: Prisma.WhatsAppRecipientWhereInput, scope: WhatsAppScope, data: Prisma.WhatsAppRecipientUncheckedUpdateManyInput, db: WhatsAppDb) => db.whatsAppRecipient.updateMany({ where: { ...where, ...scoped(scope) }, data }),
  choices: async (scope: WhatsAppScope) => {
    const [contacts, members] = await Promise.all([
      prisma.contact.findMany({ where: { tenantId: scope.tenantId, status: "ACTIVE", roles: { some: { tenantId: scope.tenantId, role: "SUPPLIER", status: "ACTIVE" } } }, select: { id: true, legalName: true }, orderBy: { legalName: "asc" }, take: 200 }),
      prisma.userMembership.findMany({ where: { tenantId: scope.tenantId, status: "ACTIVE", user: { status: "ACTIVE" }, OR: [{ companyId: scope.companyId }, { companyId: null }] }, select: { userId: true, user: { select: { name: true, email: true } } }, take: 200 }),
    ]); return { contacts, members };
  },
  orderIdentity: (id: string, tenantId: string) => prisma.purchaseOrder.findFirst({ where: { id, tenantId }, select: { companyId: true, projectId: true } }),
  order: (id: string, scope: WhatsAppScope, db: WhatsAppDb = prisma) => db.purchaseOrder.findFirst({ where: { id, ...scoped(scope) }, include: { lines: { orderBy: { id: "asc" } } } }),
  supplierRecipient: (contactId: string, connectionId: string, scope: WhatsAppScope) => prisma.whatsAppRecipient.findFirst({ where: { ...scoped(scope), contactId, connectionId, optedOutAt: null, consentGrantedAt: { lte: new Date() } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
  notification: (id: string, scope: WhatsAppScope, db: WhatsAppDb = prisma) => db.notification.findFirst({ where: { id, tenantId: scope.tenantId, OR: [{ companyId: scope.companyId }, { companyId: null }] } }),
  approvalNotices: (purchaseOrderId: string, scope: WhatsAppScope, skip = 0) => prisma.notification.findMany({ where: { tenantId: scope.tenantId, OR: [{ companyId: scope.companyId }, { companyId: null }], type: "PURCHASE_ORDER_PENDING_APPROVAL", linkedEntityType: "PURCHASE_ORDER", linkedEntityId: purchaseOrderId, recipientUserId: { not: null } }, distinct: ["recipientUserId"], orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: 21, include: { recipient: { select: { name: true, email: true } } } }),
  latestApprovalNotice: (purchaseOrderId: string, recipientUserId: string, scope: WhatsAppScope, db: WhatsAppDb) => db.notification.findFirst({ where: { tenantId: scope.tenantId, OR: [{ companyId: scope.companyId }, { companyId: null }], type: "PURCHASE_ORDER_PENDING_APPROVAL", linkedEntityType: "PURCHASE_ORDER", linkedEntityId: purchaseOrderId, recipientUserId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
  approvalOrigin: (id: string, projectId: string, scope: WhatsAppScope, db: WhatsAppDb) => db.purchaseRequest.findFirst({ where: { id, projectId, ...scoped(scope) }, select: { requestedByUserId: true } }),
  userRecipient: (recipientUserId: string, connectionId: string, scope: WhatsAppScope, db: WhatsAppDb = prisma) => db.whatsAppRecipient.findFirst({ where: { ...scoped(scope), recipientUserId, connectionId, optedOutAt: null, consentGrantedAt: { lte: new Date() } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
  notificationDelivery: (notificationId: string, scope: WhatsAppScope, db: WhatsAppDb) => db.whatsAppDelivery.findFirst({ where: { ...scoped(scope), notificationId, cancelledAt: null }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
  approvalHistory: (purchaseOrderId: string, scope: WhatsAppScope, skip = 0) => prisma.whatsAppDelivery.findMany({ where: { ...scoped(scope), notification: { tenantId: scope.tenantId, linkedEntityType: "PURCHASE_ORDER", linkedEntityId: purchaseOrderId } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: 21, include: { recipient: { select: { phoneNumber: true, recipientUser: { select: { name: true, email: true } } } }, attempts: { orderBy: { number: "desc" }, include: { events: { distinct: ["providerStatus"], orderBy: { occurredAt: "asc" } } } } } }),
  document: (id: string, scope: WhatsAppScope, db: WhatsAppDb) => db.documentAttachment.findFirst({ where: { id, tenantId: scope.tenantId, companyId: scope.companyId } }),
  deliveryByKey: (requestKey: string, scope: WhatsAppScope, db: WhatsAppDb = prisma) => db.whatsAppDelivery.findFirst({ where: { requestKey, ...scoped(scope) } }),
  delivery: (id: string, scope: WhatsAppScope, db: WhatsAppDb = prisma) => db.whatsAppDelivery.findFirst({ where: { id, ...scoped(scope) }, include: { recipient: true, connection: true, attempts: { orderBy: { number: "desc" }, include: { events: { distinct: ["providerStatus"], orderBy: { occurredAt: "asc" } } } } } }),
  createDelivery: (data: Prisma.WhatsAppDeliveryUncheckedCreateInput, db: WhatsAppDb) => db.whatsAppDelivery.create({ data }),
  updateDelivery: (id: string, scope: WhatsAppScope, data: Prisma.WhatsAppDeliveryUncheckedUpdateManyInput, db: WhatsAppDb) => db.whatsAppDelivery.updateMany({ where: { id, ...scoped(scope) }, data }),
  createAttempt: (data: Prisma.WhatsAppDeliveryAttemptUncheckedCreateInput, db: WhatsAppDb) => db.whatsAppDeliveryAttempt.create({ data }),
  updateAttempt: (id: string, scope: WhatsAppScope, data: Prisma.WhatsAppDeliveryAttemptUncheckedUpdateManyInput, db: WhatsAppDb) => db.whatsAppDeliveryAttempt.updateMany({ where: { id, ...scoped(scope) }, data }),
  claim: (id: string, scope: WhatsAppScope, leaseToken: string, now: Date, db: WhatsAppDb) => db.whatsAppDeliveryAttempt.updateMany({ where: { id, ...scoped(scope), status: "PREPARED", OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] }, data: { leaseToken, leaseUntil: new Date(now.getTime() + 120_000) } }),
  releaseClaim: (id: string, scope: WhatsAppScope, leaseToken: string) => prisma.whatsAppDeliveryAttempt.updateMany({ where: { id, ...scoped(scope), status: "PREPARED", leaseToken }, data: { leaseToken: null, leaseUntil: null } }),
  orderHistory: (purchaseOrderId: string, scope: WhatsAppScope, skip = 0) => prisma.whatsAppDelivery.findMany({ where: { ...scoped(scope), purchaseOrderId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: 21, include: { recipient: { select: { phoneNumber: true } }, attempts: { orderBy: { number: "desc" }, include: { events: { distinct: ["providerStatus"], orderBy: { occurredAt: "asc" } } } } } }),
  attemptByMessage: (providerMessageId: string, db: WhatsAppDb) => db.whatsAppDeliveryAttempt.findUnique({ where: { providerMessageId }, include: { delivery: { include: { recipient: true } } } }),
  attemptByToken: (callbackToken: string, db: WhatsAppDb) => db.whatsAppDeliveryAttempt.findUnique({ where: { callbackToken }, include: { delivery: { include: { recipient: true } } } }),
  event: (connectionId: string, eventHash: string, db: WhatsAppDb) => db.whatsAppDeliveryEvent.findUnique({ where: { connectionId_eventHash: { connectionId, eventHash } } }),
  createEvent: (data: Prisma.WhatsAppDeliveryEventUncheckedCreateInput, db: WhatsAppDb) => db.whatsAppDeliveryEvent.create({ data }),
  updateEvent: (id: string, scope: WhatsAppScope, attemptId: string, db: WhatsAppDb) => db.whatsAppDeliveryEvent.updateMany({ where: { id, ...scoped(scope), attemptId: null }, data: { attemptId } }),
  // Stable keyset across ALL connections, including disabled ones. Unmatched rows do not block the next batch.
  orphans: (scope: WhatsAppScope, afterId: string | null, db: WhatsAppDb) => db.whatsAppDeliveryEvent.findMany({ where: { ...scoped(scope), attemptId: null, ...(afterId ? { id: { gt: afterId } } : {}) }, orderBy: { id: "asc" }, take: 101 }),
  unassignedCount: (scope: WhatsAppScope) => prisma.whatsAppDeliveryEvent.count({ where: { ...scoped(scope), attemptId: null } }),
  expired: (scope: WhatsAppScope, now: Date, db: WhatsAppDb) => db.whatsAppDeliveryAttempt.findMany({ where: { ...scoped(scope), status: "DISPATCHING", leaseUntil: { lt: now } }, take: 100 }),
  history: (scope: WhatsAppScope, skip = 0, filter?: ReceiptEvidenceFilter) => prisma.whatsAppDelivery.findMany({
    where: { ...scoped(scope), ...receiptEvidenceWhere(filter) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip,
    take: 21,
    include: {
      recipient: { select: { phoneNumber: true } },
      attempts: { orderBy: { number: "desc" }, include: { events: { distinct: ["providerStatus"], orderBy: { occurredAt: "asc" } } } },
    },
  }),
};
