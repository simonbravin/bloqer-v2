import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { prisma, type Prisma } from "@bloqer/database";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { ServiceError, type ServiceContext } from "../types";
import { archiveNotification, getNotificationBellSnapshot, listMyNotifications, markNotificationAsRead } from "./notification.service";
import { buildOperationalAlertsCronServiceContext, runOperationalAlert } from "./operational-alerts-runner.service";
import { runOverdueRfisAlert } from "./rfi-overdue-alert.service";

describe("D-162 RFI overdue notice on disposable SQL", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  const tenantId = randomUUID();
  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const projectId = randomUUID();
  const clientId = randomUUID();
  const manager = randomUUID(), admin = randomUUID(), owner = randomUUID(), wrongCompany = randomUUID();
  const noAcl = randomUUID(), noRoster = randomUUID(), foreman = randomUUID();
  const userIds = [manager, admin, owner, wrongCompany, noAcl, noRoster, foreman];
  const eventualRecipients = [manager, admin, owner].sort();
  const adminCtx: ServiceContext = { tenantId, companyId, actorUserId: admin, roles: ["ADMIN", "PROJECT_MANAGER"] };
  const managerCtx: ServiceContext = { tenantId, companyId, actorUserId: manager, roles: ["PROJECT_MANAGER"] };
  const fixtureDate = new Date("2031-07-21T05:00:00Z"); // Still July 20 in the tenant timezone.
  const base = {
    tenantId, companyId, projectId, raisedByUserId: foreman, raisedToUserId: manager,
    subject: "Synthetic technical inquiry", description: "Synthetic question",
  };
  let verified = false;
  before(async () => {
    await assertAuditDatabaseIdentity(prisma);
    verified = true;
    await prisma.$transaction(async (tx) => {
      await tx.tenant.create({ data: { id: tenantId, name: "H1 audit", slug: `audit-rfi-${tenantId}`,
        timezone: "America/Los_Angeles", projectAccessMode: "MEMBERSHIP_SCOPED" } });
      await tx.company.createMany({ data: [companyId, otherCompanyId].map(id => ({ id, tenantId, name: "Synthetic company" })) });
      await tx.contact.create({ data: { id: clientId, tenantId, legalName: "Synthetic client" } });
      await tx.project.create({ data: { id: projectId, tenantId, companyId: null, clientContactId: clientId,
        name: "Shared synthetic project", code: "H1-TEST", status: "ACTIVE" } });
      await tx.user.createMany({ data: userIds.map(id => ({ id, email: `${id}@example.invalid`, status: "ACTIVE" })) });
      const memberships: Prisma.UserMembershipCreateManyInput[] = [
        { userId: manager, roles: ["PROJECT_MANAGER"], tenantId, companyId },
        { userId: admin, roles: ["ADMIN", "PROJECT_MANAGER"], tenantId, companyId },
        { userId: owner, roles: ["OWNER"], tenantId, companyId: null },
        { userId: wrongCompany, roles: ["ADMIN"], tenantId, companyId: otherCompanyId },
        { userId: noAcl, roles: ["PROJECT_MANAGER"], tenantId, companyId },
        { userId: noRoster, roles: ["PROJECT_MANAGER"], tenantId, companyId },
        { userId: foreman, roles: ["SITE_FOREMAN"], tenantId, companyId },
      ];
      await tx.userMembership.createMany({ data: memberships });
      await tx.projectMembership.createMany({ data: [manager, noRoster, foreman].map(userId => ({ tenantId, projectId, userId })) });
      await tx.projectTeamMember.createMany({ data: [manager, admin, noAcl, foreman, wrongCompany]
        .map(userId => ({ tenantId, projectId, userId, kind: "PROJECT_MANAGER" })) });
    });
  });
  after(async () => {
    try {
      if (!verified) return;
      await prisma.$transaction(async (tx) => {
        await tx.notification.deleteMany({ where: { tenantId } });
        await tx.auditLog.deleteMany({ where: { tenantId } });
        await tx.rfi.deleteMany({ where: { tenantId } });
        await tx.project.deleteMany({ where: { tenantId } });
        await tx.contact.deleteMany({ where: { tenantId } });
        await tx.userMembership.deleteMany({ where: { tenantId } });
        await tx.company.deleteMany({ where: { tenantId } });
        await tx.tenant.deleteMany({ where: { id: tenantId } });
        await tx.user.deleteMany({ where: { id: { in: userIds } } });
      });
    } finally { await prisma.$disconnect(); }
  });

  it("delivers a single internal notice to the current audience across concurrent runs, archiving and source ACL changes", async () => {
    const expired = randomUUID(), dueToday = randomUUID(), foreignRfi = randomUUID();
    const past = new Date("2031-07-19");
    await prisma.rfi.createMany({ data: [
      { ...base, id: expired, status: "SUBMITTED", dueDate: past },
      { ...base, id: dueToday, status: "SUBMITTED", dueDate: new Date("2031-07-20") },
      { ...base, status: "ANSWERED", response: "Resolved", dueDate: past },
      { ...base, status: "CLOSED", closureWithoutResponseReason: "Withdrawn", dueDate: past },
      { ...base, status: "CANCELLED", dueDate: past },
      { ...base, status: "DRAFT" },
      { ...base, id: foreignRfi, companyId: otherCompanyId, raisedByUserId: wrongCompany,
        raisedToUserId: owner, status: "SUBMITTED", dueDate: past },
    ] });
    const results = await Promise.all([runOverdueRfisAlert(adminCtx, fixtureDate), runOverdueRfisAlert(adminCtx, fixtureDate)]);
    assert.deepEqual(results.flatMap(result => result.errors), []);
    assert.equal(results.reduce((sum, result) => sum + result.createdCount, 0), eventualRecipients.length,
      `Concurrent alert summaries: ${JSON.stringify(results)}`);
    const notifications = await prisma.notification.findMany({ where: { tenantId } });
    assert.deepEqual(notifications.map(n => n.recipientUserId).sort(), eventualRecipients);
    assert.ok(notifications.every(n => n.linkedEntityType === "RFI" && n.linkedEntityId === expired &&
      n.type === "RFI_OVERDUE" && n.actionUrl === `/proyectos/${projectId}/consultas-tecnicas/${expired}`));
    const event = { tenantId, entityType: "Rfi", entityId: expired, action: "rfi.overdue" };
    assert.equal(await prisma.auditLog.count({ where: event }), 1);
    assert.equal((await getNotificationBellSnapshot({ ...managerCtx })).unreadCount, 1);

    const managerNotice = notifications.find(n => n.recipientUserId === manager)!;
    await archiveNotification(managerNotice.id, { ...managerCtx });
    await prisma.notification.updateMany({ where: { tenantId }, data: { createdAt: new Date("2000-01-01") } });
    const retry = await runOverdueRfisAlert(buildOperationalAlertsCronServiceContext(tenantId), new Date("2031-08-01T16:00:00Z"));
    assert.deepEqual(retry.errors, []);
    assert.equal(await prisma.notification.count({ where: { tenantId, linkedEntityId: expired } }), eventualRecipients.length);
    assert.equal(await prisma.auditLog.count({ where: event }), 1);
    assert.equal(await prisma.notification.count({ where: { tenantId, linkedEntityId: dueToday } }), eventualRecipients.length);
    assert.deepEqual((await prisma.notification.findMany({ where: { tenantId, linkedEntityId: foreignRfi } }))
      .map(n => n.recipientUserId).sort(), [wrongCompany, owner].sort());
    assert.equal(await prisma.emailDeliveryLog.count({ where: { tenantId } }), 0);
    assert.equal(await prisma.whatsAppDelivery.count({ where: { tenantId } }), 0);

    const memberScope = { tenantId, projectId, userId: manager };
    await prisma.projectMembership.deleteMany({ where: memberScope });
    assert.equal((await listMyNotifications("archived", { ...managerCtx })).total, 0);
    await prisma.projectMembership.create({ data: memberScope });
    assert.equal((await listMyNotifications("archived", { ...managerCtx })).total, 1);
    await prisma.projectTeamMember.deleteMany({ where: memberScope });
    assert.equal((await getNotificationBellSnapshot({ ...managerCtx })).unreadCount, 0);
    assert.equal((await listMyNotifications("archived", { ...managerCtx })).total, 0);
    const otherManagerNotice = await prisma.notification.findFirstOrThrow({ where: { tenantId, linkedEntityId: dueToday, recipientUserId: manager } });
    await assert.rejects(markNotificationAsRead(otherManagerNotice.id, { ...managerCtx }),
      (e: unknown) => e instanceof ServiceError && e.code === "NOT_FOUND");

    // Both gates also apply when the administrator launches the alert manually.
    for (const moduleKey of ["RFIS", "NOTIFICATIONS"]) {
      const setting = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey, isEnabled: false } });
      const pending = await prisma.rfi.create({ data: { ...base, status: "SUBMITTED", dueDate: new Date("2000-01-01") } });
      assert.equal((await getNotificationBellSnapshot({ ...adminCtx })).unreadCount, 0);
      assert.equal((await runOperationalAlert("overdueRfis", adminCtx)).createdCount, 0);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: pending.id, action: "rfi.overdue" } }), 0);
      await prisma.rfi.delete({ where: { id: pending.id } });
      await prisma.tenantModuleSetting.delete({ where: { id: setting.id } });
    }
  });

  it("keeps unstaffed RFIs eligible for later assignment without blocking those ready to notify", async () => {
    const emptyCompany = randomUUID();
    const backlogIds = Array.from({ length: 51 }, () => randomUUID());
    const ready = randomUUID();
    const now = new Date("2005-02-01T16:00:00Z");
    await prisma.$transaction(async (tx) => {
      await tx.company.create({ data: { tenantId, id: emptyCompany, name: "Formerly unstaffed scope" } });
      await tx.userMembership.update({
        where: { userId_tenantId: { tenantId, userId: owner } }, data: { companyId },
      });
      await tx.userMembership.update({
        where: { userId_tenantId: { tenantId, userId: noRoster } }, data: { companyId: emptyCompany },
      });
      await tx.rfi.createMany({ data: backlogIds.map(id => ({
        ...base, id, companyId: emptyCompany, raisedByUserId: noRoster,
        raisedToUserId: null, raisedToContactId: clientId, status: "SUBMITTED", dueDate: new Date("2005-01-01"),
      })) });
      await tx.rfi.create({ data: { ...base, id: ready, status: "SUBMITTED", dueDate: new Date("2005-01-02") } });
    });
    const events = { tenantId, action: "rfi.overdue", entityId: { in: backlogIds } };
    const cron = buildOperationalAlertsCronServiceContext(tenantId);
    const first = await runOverdueRfisAlert(cron, now);
    assert.deepEqual(first.errors, []);
    assert.equal(first.checkedCount, 1);
    assert.ok(first.createdCount > 0);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: ready, action: "rfi.overdue" } }), 1);
    assert.equal(await prisma.auditLog.count({ where: events }), 0);

    await prisma.projectTeamMember.create({ data: { tenantId, projectId, userId: noRoster, kind: "PROJECT_MANAGER" } });
    const next = await runOverdueRfisAlert(cron, now);
    assert.deepEqual(next, { checkedCount: backlogIds.length, createdCount: backlogIds.length, skippedCount: 0, errors: [] });
    const delivered = await prisma.auditLog.findMany({ where: events, select: { entityId: true } });
    const notices = await prisma.notification.findMany({
      where: { tenantId, companyId: emptyCompany, recipientUserId: noRoster }, select: { linkedEntityId: true },
    });
    const expectedIds = [...backlogIds].sort();
    assert.deepEqual(delivered.map(event => event.entityId).sort(), expectedIds);
    assert.deepEqual(notices.map(notice => notice.linkedEntityId).sort(), expectedIds);
    const retry = await runOverdueRfisAlert(cron, now);
    assert.deepEqual(retry, { checkedCount: 0, createdCount: 0, skippedCount: 0, errors: [] });
  });
});
