import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";

import { Prisma, prisma } from "@bloqer/database";

import { clearProjectAccessModeCache } from "../security/access";
import { ServiceError, type ServiceContext } from "../types";
import { assertPreferredProjectAccess, getFieldHome, listFieldProjects } from "./field-home.service";
import { getMyFieldPendingItems, type FieldPendingCounts } from "./field-pending.service";

const assignedId = "00000000-0000-4000-8000-000000000001";
const unassignedId = "00000000-0000-4000-8000-000000000002";
const ctx: ServiceContext = {
  tenantId: "tenant", companyId: "company", actorUserId: "actor", roles: ["PROJECT_MANAGER"],
};
const pendingCounts: FieldPendingCounts = {
  total: 0, purchaseRequests: 0, purchaseOrders: 0, purchaseOrdersToConfirm: 0,
  purchaseOrdersToReceive: 0, purchaseOrdersToInvoice: 0, jobsiteLogs: 0,
  certifications: 0, subcontractCertifications: 0,
};

function stub(t: TestContext, delegate: object, method: string, replacement: unknown): void {
  const target = delegate as Record<string, unknown>;
  const original = target[method];
  target[method] = replacement;
  t.after(() => { target[method] = original; });
}

function setup(t: TestContext) {
  clearProjectAccessModeCache();
  t.after(clearProjectAccessModeCache);
  stub(t, prisma.tenant, "findUnique", async () => ({ projectAccessMode: "MEMBERSHIP_SCOPED" }));
  stub(t, prisma.projectMembership, "findMany", async () => [{ projectId: assignedId }]);
  stub(t, prisma.tenantModuleSetting, "findMany", async () => []);
}

describe("Field project/company isolation", { concurrency: false }, () => {
  it("project overview uses accessible scope before applying its limit", async (t) => {
    setup(t);
    const findMany = t.mock.fn(async () => []);
    stub(t, prisma.project, "findMany", findMany);
    await listFieldProjects({ ...ctx });
    assert.deepEqual(findMany.mock.calls[0]!.arguments, [{
      where: { tenantId: ctx.tenantId, status: { not: "CANCELLED" }, id: { in: [assignedId] } },
      select: { id: true, code: true, name: true, status: true },
      orderBy: { code: "asc" }, take: 100,
    }]);
  });

  it("the company inbox can filter the 101st authorized work, including paused or completed projects", async (t) => {
    setup(t);
    const works = Array.from({ length: 103 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      code: `OB-${String(index + 1).padStart(3, "0")}`,
      name: `Obra ${index + 1}`,
      status: index === 102 ? "CANCELLED" : index === 101 ? "COMPLETED" : index === 100 ? "ON_HOLD" : "ACTIVE",
    }));
    const ids = works.map(({ id }) => id);
    prisma.projectMembership.findMany = (async () => ids.map((projectId) => ({ projectId }))) as unknown as typeof prisma.projectMembership.findMany;
    stub(t, prisma.project, "findMany", async ({ where, take }: { where: Record<string, unknown>; take?: number }) => {
      assert.deepEqual(where, { tenantId: ctx.tenantId, status: { not: "CANCELLED" }, id: { in: ids } });
      return works.filter(({ status }) => status !== "CANCELLED").slice(0, take);
    });
    const overview = await listFieldProjects({ ...ctx });
    const options = await listFieldProjects({ ...ctx }, "pendingFilter");
    assert.equal(overview.length, 100);
    assert.equal(options.length, 102);
    assert.equal(options[100]?.status, "ON_HOLD");
    assert.equal(options[101]?.status, "COMPLETED");
    prisma.tenantModuleSetting.findMany = (async () => [{ moduleKey: "PROJECTS", isEnabled: false }]) as unknown as typeof prisma.tenantModuleSetting.findMany;
    assert.deepEqual(await listFieldProjects({ ...ctx }, "pendingFilter"), []);
  });

  it("registration queries all assigned active works with an enabled action even if Projects is disabled", async (t) => {
    setup(t);
    prisma.tenantModuleSetting.findMany = (async () => [{ moduleKey: "PROJECTS", isEnabled: false }]) as unknown as typeof prisma.tenantModuleSetting.findMany;
    const findMany = t.mock.fn(async () => []);
    stub(t, prisma.project, "findMany", findMany);
    await listFieldProjects(ctx, "registration");
    assert.deepEqual(findMany.mock.calls[0]!.arguments, [{
      where: { tenantId: ctx.tenantId, status: "ACTIVE", id: { in: [assignedId] } },
      select: { id: true, code: true, name: true, status: true },
      orderBy: { code: "asc" },
    }]);
  });

  it("registration does not list projects for a view-only actor", async (t) => {
    setup(t);
    const unexpected = () => { assert.fail("read-only actor queried registration projects"); };
    stub(t, prisma.project, "findMany", unexpected);
    assert.deepEqual(await listFieldProjects({ ...ctx, roles: ["VIEWER"] }, "registration"), []);
  });

  it("stale preferred project cannot override membership or select its schedule", async (t) => {
    setup(t);
    stub(t, prisma.project, "findMany", async () => []);
    const preferredLookup = t.mock.fn(async ({ where }: { where: Record<string, unknown> }) => {
      assert.equal(where.id, unassignedId);
      assert.deepEqual(where.AND, [{ id: { in: [assignedId] } }]);
      return null;
    });
    const schedule = t.mock.fn(async () => []);
    stub(t, prisma.project, "findFirst", preferredLookup);
    stub(t, prisma.scheduleItem, "findMany", schedule);
    const home = await getFieldHome({ ...ctx }, { preferredProjectId: unassignedId, pendingCounts });
    assert.equal(home.featuredProject, null);
    assert.equal(home.rememberedProjectId, null);
    assert.deepEqual(home.todayItems, []);
    assert.equal(schedule.mock.callCount(), 0);
  });

  it("Field Home retains only an active assigned registration preference when the Projects overview is disabled", async (t) => {
    setup(t);
    prisma.tenantModuleSetting.findMany = (async () => [{ moduleKey: "PROJECTS", isEnabled: false }]) as unknown as typeof prisma.tenantModuleSetting.findMany;
    prisma.projectMembership.findMany = (async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, {
        tenantId: ctx.tenantId, userId: ctx.actorUserId,
        project: { tenantId: ctx.tenantId, OR: [{ companyId: ctx.companyId }, { companyId: null }] },
      });
      return [{ projectId: assignedId }];
    }) as unknown as typeof prisma.projectMembership.findMany;
    stub(t, prisma.project, "findMany", () => assert.fail("hidden project overview was queried"));
    stub(t, prisma.scheduleItem, "findMany", () => assert.fail("hidden project schedule was queried"));
    stub(t, prisma.project, "findFirst", async ({ where }: { where: Record<string, unknown> }) => {
      assert.equal(where.tenantId, ctx.tenantId);
      assert.equal(where.status, "ACTIVE");
      assert.deepEqual(where.AND, [{ id: { in: [assignedId] } }]);
      return where.id === assignedId ? { id: assignedId, code: "A", name: "Obra A", status: "ACTIVE" } : null;
    });
    const accessible = await getFieldHome({ ...ctx }, { preferredProjectId: assignedId, pendingCounts });
    assert.equal(accessible.actions.jobsiteLog, true);
    assert.deepEqual(accessible.projects, []);
    assert.equal(accessible.featuredProject, null);
    assert.equal(accessible.rememberedProjectId, assignedId);
    const revoked = await getFieldHome({ ...ctx }, { preferredProjectId: unassignedId, pendingCounts });
    assert.equal(revoked.rememberedProjectId, null);
  });

  it("saving preferred project rejects absent membership", async (t) => {
    setup(t);
    stub(t, prisma.project, "findUnique", async () => ({
      id: unassignedId, tenantId: ctx.tenantId, companyId: ctx.companyId, status: "ACTIVE", country: "AR",
    }));
    stub(t, prisma.projectMembership, "findUnique", async () => null);
    await assert.rejects(() => assertPreferredProjectAccess(unassignedId, { ...ctx }),
      (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN");
  });

  it("saving preferred project rejects another company even for OWNER", async (t) => {
    setup(t);
    stub(t, prisma.project, "findUnique", async () => ({
      id: assignedId, tenantId: ctx.tenantId, companyId: "other-company", status: "ACTIVE", country: "AR",
    }));
    await assert.rejects(() => assertPreferredProjectAccess(assignedId, { ...ctx, roles: ["OWNER"] }),
      (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN");
  });

  it("pending list and badge queries apply company plus project scope to every source", async (t) => {
    setup(t);
    stub(t, prisma.project, "findMany", async () => [{ id: assignedId }]);
    const lookups: Record<string, unknown>[] = [];
    const list = async ({ where }: { where: Record<string, unknown> }) => {
      lookups.push(where);
      return [];
    };
    const count = async ({ where }: { where: Record<string, unknown> }) => {
      lookups.push(where);
      return 0;
    };
    for (const delegate of [prisma.purchaseRequest, prisma.purchaseOrder, prisma.jobsiteLog,
      prisma.certification, prisma.subcontractCertification]) {
      stub(t, delegate, "findMany", list);
      stub(t, delegate, "count", count);
    }
    const result = await getMyFieldPendingItems({ ...ctx, roles: ["OWNER"] });
    assert.equal(result.counts.total, 0);
    assert.equal(lookups.length, 15, "invoice coverage shares its list and count lookup");
    for (const where of lookups) {
      assert.equal(where.tenantId, ctx.tenantId);
      assert.deepEqual(where.projectId, { in: [assignedId] });
      if (where.OR) {
        assert.deepEqual(where.OR, [{ companyId: ctx.companyId }, { companyId: null }]);
        assert.deepEqual(where.budget, {
          tenantId: ctx.tenantId,
          projectId: { in: [assignedId] },
          OR: [{ companyId: ctx.companyId }, { companyId: null }],
        });
      } else {
        assert.equal(where.companyId, ctx.companyId);
      }
    }
    assert.equal(lookups.filter((where) => where.OR).length, 2, "only nullable Certification keeps shared rows");
  });

  it("shows issued certification money in its budget's original currency", async (t) => {
    setup(t);
    stub(t, prisma.tenantModuleSetting, "findMany", async () =>
      ["PROCUREMENT", "JOBSITE_LOG", "SUBCONTRACTS"].map((moduleKey) => ({ moduleKey, isEnabled: false })));
    stub(t, prisma.project, "findMany", async () => [{ id: assignedId }]);
    stub(t, prisma.certification, "count", async () => 1);
    stub(t, prisma.certification, "findMany", async (args: { select: { budget: unknown } }) => {
      assert.deepEqual(args.select.budget, { select: { currency: true } });
      return [{
        id: "certificate", number: 1, totalAmount: new Prisma.Decimal("125.25"),
        issueDate: new Date("2026-08-01"), createdAt: new Date("2026-08-01"), createdBy: null,
        projectId: assignedId, project: { code: "P1", name: "Proyecto asignado" }, budget: { currency: "USD" },
      }];
    });
    const result = await getMyFieldPendingItems({ ...ctx, roles: ["OWNER"] });
    assert.equal(result.counts.certifications, 1);
    assert.equal(result.items[0]?.amount, "125.25");
    assert.equal(result.items[0]?.currency, "USD");
  });

  it("keeps partially invoiced receipts pending even if the first invoice covers the order value", async (t) => {
    setup(t);
    const money = (value: number) => new Prisma.Decimal(value);
    const scope = {
      tenantId: ctx.tenantId, companyId: ctx.companyId, projectId: assignedId,
      supplierContactId: "supplier", currency: "ARS",
    };
    const orders = ["partly-invoiced", "fully-invoiced", "legacy-with-covered-quantity"].map((id, index) => ({
      ...scope, id, number: index + 1, totalAmount: money(100),
      createdAt: new Date("2026-08-01"), createdBy: null, originRequestedByUserId: null,
      status: "RECEIVED", project: { companyId: null, code: "P1", name: "Proyecto asignado" },
      supplierContact: { fantasyName: null, legalName: "Proveedor" },
      receipts: [{ ...scope, receiptDate: new Date("2026-08-02") }],
      lines: [{ id: `${id}-line`, quantity: money(10), receivedQuantity: money(10), lineTotal: money(100) }],
    }));
    let coverageReads = 0;
    let invoiceReads = 0;
    stub(t, prisma.purchaseOrder, "count", async () => 0);
    stub(t, prisma.purchaseOrder, "findMany", async (args: {
      where: { companyId?: string }; select: { lines?: object };
    }) => {
      if (!args.select.lines) return [];
      assert.equal(args.where.companyId, ctx.companyId);
      coverageReads++;
      return orders;
    });
    stub(t, prisma.supplierInvoice, "findMany", async ({ where }: { where: {
      tenantId: string; OR: object[]; status: object; documentKind: string;
    } }) => {
      assert.equal(where.tenantId, ctx.tenantId);
      const purchaseOrderId = { in: orders.map(order => order.id) };
      assert.deepEqual(where.OR, [{ purchaseOrderId }, { orderAllocations: { some: { tenantId: ctx.tenantId, purchaseOrderId } } }]);
      assert.deepEqual(where.status, { in: ["DRAFT", "ISSUED"] });
      assert.equal(where.documentKind, "INVOICE");
      invoiceReads++;
      return [
        ...orders.map(({ id }, index) => ({
          ...scope, id: `${id}-invoice`, purchaseOrderId: id, orderAllocations: [], status: "ISSUED",
          subtotal: money(index === 2 ? 80 : 100), taxAmount: money(0),
          lines: [
            { purchaseOrderLineId: `${id}-line`, quantity: money(index === 0 ? 4 : 10) },
            ...(index === 2 ? [{ purchaseOrderLineId: null, quantity: money(1) }] : []),
          ],
        })),
        { ...scope, id: "remaining-draft", status: "DRAFT", purchaseOrderId: "partly-invoiced", orderAllocations: [],
          subtotal: money(60), taxAmount: money(0), lines: [{ purchaseOrderLineId: "partly-invoiced-line", quantity: money(6) }] },
      ];
    });
    const finance: ServiceContext = { ...ctx, roles: ["FINANCE"] };
    const list = await getMyFieldPendingItems(finance);
    assert.equal(list.counts.purchaseOrdersToInvoice, 1);
    assert.equal(list.items[0]?.href, `/proyectos/${assignedId}/facturas-proveedor/remaining-draft`);
    const counts = await getMyFieldPendingItems(finance, { countsOnly: true });
    assert.equal(counts.counts.purchaseOrdersToInvoice, 1);
    assert.deepEqual(counts.items, []);
    assert.equal(coverageReads, 2);
    assert.equal(invoiceReads, 2);
  });

  it("module-off pending sources perform no operational queries", async (t) => {
    setup(t);
    // Replace this test's default module stub directly; its original is restored by setup.
    prisma.tenantModuleSetting.findMany = (async () => ["PROCUREMENT", "JOBSITE_LOG", "CERTIFICATIONS", "SUBCONTRACTS"]
      .map((moduleKey) => ({ moduleKey, isEnabled: false }))) as unknown as typeof prisma.tenantModuleSetting.findMany;
    stub(t, prisma.project, "findMany", async () => [{ id: assignedId }]);
    const unexpected = () => { assert.fail("disabled module was queried"); };
    for (const delegate of [prisma.purchaseRequest, prisma.purchaseOrder, prisma.jobsiteLog,
      prisma.certification, prisma.subcontractCertification]) {
      stub(t, delegate, "findMany", unexpected);
      stub(t, delegate, "count", unexpected);
    }
    const result = await getMyFieldPendingItems({ ...ctx, roles: ["OWNER"] });
    assert.equal(result.counts.total, 0);
    assert.deepEqual(result.items, []);
  });

  it("Field Home and Registrar require storage for uploads without hiding the project overview", async (t) => {
    setup(t);
    const keys = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME", "R2_PUBLIC_URL"];
    for (const key of keys) {
      const previous = process.env[key];
      t.after(() => {
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
      });
      process.env[key] = key === "R2_PUBLIC_URL" ? "" : "synthetic";
    }
    prisma.tenantModuleSetting.findMany = (async () => ["JOBSITE_LOG", "PROCUREMENT", "SCHEDULE"]
      .map((moduleKey) => ({ moduleKey, isEnabled: false }))) as unknown as typeof prisma.tenantModuleSetting.findMany;
    const project = { id: assignedId, code: "A", name: "Obra A", status: "ACTIVE" };
    stub(t, prisma.project, "findMany", async () => [project]);
    for (const available of [true, false]) {
      if (!available) delete process.env.R2_BUCKET_NAME;
      const home = await getFieldHome({ ...ctx }, { pendingCounts });
      assert.equal(home.actions.document, available);
      assert.equal(home.featuredProject?.id, assignedId);
      assert.deepEqual(await listFieldProjects({ ...ctx }, "registration"), available ? [project] : []);
    }
  });

  it("Field home hides disabled project uploads while retaining independent operational actions", async (t) => {
    setup(t);
    prisma.tenantModuleSetting.findMany = (async () => [{ moduleKey: "PROJECTS", isEnabled: false }]) as unknown as typeof prisma.tenantModuleSetting.findMany;
    const unexpected = () => { assert.fail("disabled project overview was queried"); };
    stub(t, prisma.project, "findMany", unexpected);
    stub(t, prisma.scheduleItem, "findMany", unexpected);
    const home = await getFieldHome({ ...ctx, roles: ["OWNER"] }, { pendingCounts });
    assert.equal(home.actions.document, false);
    assert.equal(home.actions.jobsiteLog, true);
    assert.equal(home.actions.purchaseRequest, true);
    assert.equal(home.actions.consumption, true);
    assert.deepEqual(home.projects, []);
  });
});
