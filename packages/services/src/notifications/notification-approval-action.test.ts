import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { Prisma, prisma, type Notification, type PurchaseOrderStatus } from "@bloqer/database";
import { clearProjectAccessModeCache } from "../security/access";
import type { ServiceContext } from "../types";
import { getPurchaseOrderApprovalNotificationActions } from "./notification-approval-action";
import { getNotificationBellSnapshot, listMyNotifications } from "./notification.service";

const ctx: ServiceContext = { tenantId: "tenant", companyId: "company", actorUserId: "actor", roles: ["PROCUREMENT"] };
const href = "/proyectos/project/ordenes-compra/order";

function notice(overrides: Partial<Notification> = {}): Notification {
  return {
    id: "notice", tenantId: "tenant", companyId: "company", recipientUserId: "actor",
    type: "PURCHASE_ORDER_PENDING_APPROVAL", title: "OC pendiente · OC-001", body: "Texto histórico",
    severity: "INFO", status: "UNREAD", linkedEntityType: "PURCHASE_ORDER", linkedEntityId: "order",
    projectId: "project", actionUrl: "/stale-target", createdAt: new Date("2026-11-29"),
    readAt: null, archivedAt: null, metadata: null, ...overrides,
  };
}

function stub(t: TestContext, delegate: object, method: string, replacement: unknown): void {
  const target = delegate as Record<string, unknown>;
  const previous = target[method];
  target[method] = replacement;
  t.after(() => { target[method] = previous; });
}

function setup(t: TestContext) {
  clearProjectAccessModeCache();
  t.after(clearProjectAccessModeCache);
  const state = {
    member: { companyId: "company", roles: ["PROCUREMENT"] as ServiceContext["roles"], user: { email: "synthetic@example.invalid" } } as {
      companyId: string; roles: ServiceContext["roles"]; user: { email: string };
    } | null,
    projects: ["project"],
    disabledModules: [] as string[],
    order: {
      id: "order", tenantId: "tenant", companyId: "company", projectId: "project", status: "SUBMITTED" as PurchaseOrderStatus,
      totalAmount: new Prisma.Decimal(100), currency: "ARS", fxRate: new Prisma.Decimal(1), totalAmountArs: new Prisma.Decimal(100),
      originRequestedByUserId: "requester", purchaseRequestId: "request", returnedAt: null as Date | null,
      tenant: { status: "ACTIVE" }, company: { id: "company", tenantId: "tenant", status: "ACTIVE" },
      project: { id: "project", tenantId: "tenant", companyId: "company" as string | null, status: "ACTIVE" },
      purchaseRequest: { tenantId: "tenant", companyId: "company", projectId: "project", requestedByUserId: "requester" },
      lines: [] as Array<{ varianceTier: string }>,
    },
    sourceReads: [] as Array<{ where: Prisma.PurchaseOrderWhereInput }>,
    rows: [notice()],
    sourceExists: true,
    writes: 0,
  };
  stub(t, prisma.userMembership, "findFirst", async ({ where }: { where: Prisma.UserMembershipWhereInput }) => {
    assert.equal(where.tenantId, ctx.tenantId);
    assert.equal(where.userId, ctx.actorUserId);
    assert.equal(where.status, "ACTIVE");
    return state.member;
  });
  stub(t, prisma.tenant, "findUnique", async () => ({ projectAccessMode: "MEMBERSHIP_SCOPED" }));
  stub(t, prisma.tenantModuleSetting, "findMany", async () => state.disabledModules.map((moduleKey) => ({ moduleKey, isEnabled: false })));
  stub(t, prisma.projectMembership, "findMany", async () => state.projects.map((projectId) => ({ projectId })));
  stub(t, prisma.project, "findMany", async () => state.projects.map((id) => ({ id })));
  stub(t, prisma.purchaseOrder, "findMany", async (query: { where: Prisma.PurchaseOrderWhereInput }) => {
    state.sourceReads.push(query);
    return state.sourceExists ? [state.order] : [];
  });
  stub(t, prisma.company, "findFirst", async () => ({ id: "company" }));
  stub(t, prisma.companyProcurementSettings, "findUnique", async () => null);
  stub(t, prisma.notification, "count", async ({ where }: { where: { status: string | { in: string[] } } }) =>
    state.rows.filter((row) => typeof where.status === "string" ? row.status === where.status : where.status.in.includes(row.status)).length);
  stub(t, prisma.notification, "findMany", async ({ where }: { where: { status: string | { in: string[] } } }) =>
    state.rows.filter((row) => typeof where.status === "string" ? row.status === where.status : where.status.in.includes(row.status)));
  stub(t, prisma.notification, "updateMany", async () => { state.writes += 1; throw new Error("Projection must not update notifications"); });
  return state;
}

describe("current purchase-order action on historical notifications", { concurrency: false }, () => {
  it("keeps a read notice actionable and builds the canonical authenticated detail link", async (t) => {
    const state = setup(t);
    state.rows = [notice({ status: "READ", readAt: new Date("2026-11-30") })];
    const result = await listMyNotifications("read", { ...ctx });
    assert.equal(result.total, 1);
    const item = result.items[0];
    const sourceRead = state.sourceReads[0];
    assert.ok(item); assert.ok(sourceRead);
    assert.equal(item.status, "READ");
    assert.equal(item.actionUrl, href);
    assert.deepEqual(item.approvalAction, { canApprove: true, summary: "Pendiente de aprobación", actionLabel: "Revisar aprobación" });
    assert.equal(sourceRead.where.tenantId, "tenant");
    assert.equal(sourceRead.where.companyId, "company");
    assert.deepEqual(sourceRead.where.projectId, { in: ["project"] });
    assert.equal(state.writes, 0);
  });

  it("refreshes resolved/returned/cancelled sources without rewriting history, status or unread count", async (t) => {
    const state = setup(t);
    const original = structuredClone(state.rows[0]);
    assert.ok(original);
    const cases: Array<[PurchaseOrderStatus, string]> = [
      ["APPROVED", "Orden aprobada"], ["CONFIRMED", "Orden confirmada"],
      ["PARTIALLY_RECEIVED", "Orden recibida parcialmente"], ["RECEIVED", "Orden recibida"],
      ["CANCELLED", "Orden cancelada"], ["DRAFT", "Orden devuelta para corregir"],
    ];
    for (const [status, summary] of cases) {
      state.order.status = status;
      state.order.returnedAt = status === "DRAFT" ? new Date("2026-11-30") : null;
      const bell = await getNotificationBellSnapshot({ ...ctx });
      assert.equal(bell.unreadCount, 1);
      assert.equal(bell.items.length, 1);
      const item = bell.items[0];
      assert.ok(item);
      assert.equal(item.status, "UNREAD");
      assert.equal(item.title, original.title);
      assert.equal(item.body, original.body);
      assert.equal(item.actionUrl, href);
      assert.deepEqual(item.approvalAction, { canApprove: false, summary, actionLabel: "Ver orden de compra" });
    }
    assert.deepEqual(state.rows[0], original);
    assert.equal(state.writes, 0);
  });

  it("retains archived rows in the explicit history filter and does not add them to the bell", async (t) => {
    const state = setup(t);
    state.rows = [notice({ status: "ARCHIVED", archivedAt: new Date("2026-11-30") })];
    state.order.status = "APPROVED";
    const inbox = await listMyNotifications("archived", { ...ctx });
    assert.equal(inbox.total, 1);
    const item = inbox.items[0];
    assert.ok(item);
    assert.equal(item.status, "ARCHIVED");
    assert.equal(item.approvalAction?.actionLabel, "Ver orden de compra");
    assert.deepEqual(await getNotificationBellSnapshot({ ...ctx }), { unreadCount: 0, items: [] });
    assert.equal(state.writes, 0);
  });

  it("uses current membership roles and leaves a read-only link when approval is revoked", async (t) => {
    const state = setup(t);
    state.member!.roles = ["PROJECT_MANAGER"];
    const action = (await getPurchaseOrderApprovalNotificationActions(state.rows, { ...ctx })).get("notice")!;
    assert.equal(action.canApprove, false);
    assert.equal(action.actionUrl, href);
    assert.equal(action.actionLabel, "Ver orden de compra");
    assert.match(action.summary, /no permite aprobar|Sin permisos para aprobar/);
  });

  it("hides source details and link when membership, read permission, module or project access is revoked", async (t) => {
    const state = setup(t);
    const member = state.member;
    const check = async () => {
      const action = (await getPurchaseOrderApprovalNotificationActions(state.rows, { ...ctx })).get("notice")!;
      assert.deepEqual(action, { canApprove: false, summary: "La aprobación ya no está disponible para vos.", actionLabel: null, actionUrl: null });
    };
    state.member = null; await check();
    state.member = { ...member!, roles: [] }; await check();
    state.member = member; state.disabledModules = ["PROCUREMENT"]; await check();
    state.disabledModules = []; state.projects = []; await check();
    state.projects = ["project"]; state.member = { ...member!, companyId: "other-company" }; await check();
  });

  it("rejects cross-tenant/company/project sources and mismatched notice or origin relations", async (t) => {
    const state = setup(t);
    for (const [object, field, value] of [
      [state.order, "tenantId", "other-tenant"], [state.order, "companyId", "other-company"],
      [state.order, "projectId", "other-project"], [state.order.project, "tenantId", "other-tenant"],
      [state.order.project, "companyId", "other-company"], [state.order.company, "tenantId", "other-tenant"],
      [state.order.company, "status", "INACTIVE"], [state.order.tenant, "status", "SUSPENDED"],
      [state.order.purchaseRequest, "tenantId", "other-tenant"], [state.order.purchaseRequest, "companyId", "other-company"],
      [state.order.purchaseRequest, "projectId", "other-project"],
    ] as Array<[object, string, string]>) {
      const row = object as Record<string, unknown>;
      const previous = row[field]; row[field] = value;
      const action = (await getPurchaseOrderApprovalNotificationActions(state.rows, { ...ctx })).get("notice")!;
      assert.equal(action.actionUrl, null, field); assert.equal(action.canApprove, false, field);
      row[field] = previous;
    }
    for (const overrides of [
      { tenantId: "other-tenant" }, { companyId: "other-company" }, { projectId: "other-project" },
      { recipientUserId: "other-actor" }, { linkedEntityType: "PURCHASE_REQUEST" as const }, { linkedEntityId: null },
    ]) {
      const action = (await getPurchaseOrderApprovalNotificationActions([notice(overrides)], { ...ctx })).get("notice")!;
      assert.equal(action.actionUrl, null); assert.equal(action.canApprove, false);
    }
    state.sourceExists = false;
    assert.equal((await getPurchaseOrderApprovalNotificationActions(state.rows, { ...ctx })).get("notice")!.actionUrl, null);
  });

  it("keeps shared-project visibility without widening the source company and blocks paused project actions", async (t) => {
    const state = setup(t);
    state.order.project.companyId = null;
    assert.equal((await getPurchaseOrderApprovalNotificationActions(state.rows, { ...ctx })).get("notice")!.canApprove, true);
    state.order.project.status = "ON_HOLD";
    const action = (await getPurchaseOrderApprovalNotificationActions(state.rows, { ...ctx })).get("notice")!;
    assert.equal(action.canApprove, false); assert.equal(action.actionUrl, href);
    assert.match(action.summary, /obra está pausada/);
  });

  it("reuses approval policy for variance and missing FX instead of showing a stale approval CTA", async (t) => {
    const state = setup(t);
    state.order.lines = [{ varianceTier: "EXTRA_APPROVAL" }];
    const extra = (await getPurchaseOrderApprovalNotificationActions(state.rows, { ...ctx })).get("notice")!;
    assert.equal(extra.canApprove, false); assert.match(extra.summary, /administración/);
    state.order.lines = []; state.order.currency = "USD"; state.order.fxRate = new Prisma.Decimal(0);
    const fx = (await getPurchaseOrderApprovalNotificationActions(state.rows, { ...ctx })).get("notice")!;
    assert.equal(fx.canApprove, false); assert.match(fx.summary, /tipo de cambio/);
  });

  it("leaves other notification types untouched and performs no approval-source reads", async (t) => {
    const state = setup(t);
    state.rows = [notice({ type: "PURCHASE_ORDER_CONFIRMED" })];
    const inbox = await listMyNotifications("all", { ...ctx });
    const item = inbox.items[0];
    assert.ok(item);
    assert.equal(item.approvalAction, undefined);
    assert.equal(item.actionUrl, "/stale-target");
    assert.equal(state.sourceReads.length, 0);
  });
});
