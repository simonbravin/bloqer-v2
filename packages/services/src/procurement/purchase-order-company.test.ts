import assert from "node:assert/strict";
import { test } from "node:test";
import { prisma } from "@bloqer/database";
import { createPurchaseOrderSchema } from "@bloqer/validators";
import { clearProjectAccessModeCache } from "../security/access";
import { ServiceError, type ServiceContext } from "../types";
import { createPurchaseOrder } from "./purchase-order.service";

const tenantId = "tenant";
const input = createPurchaseOrderSchema.parse({
  projectId: "00000000-0000-4000-8000-000000000001",
  supplierContactId: "00000000-0000-4000-8000-000000000002",
  issueDate: "2026-12-15",
  lines: [{ wbsNodeId: "00000000-0000-4000-8000-000000000003", description: "Arena", quantity: "1", unitPrice: "10" }],
});

// Exercise the real ACL, policy and numbering paths. Capture the insert without writing a document.
async function submit(session: string | null, projectCompany: string | null, lockedCompany = projectCompany, companyActive = true, expectedCompanyId?: string) {
  const ctx: ServiceContext = { tenantId, companyId: session, actorUserId: "owner", roles: ["OWNER"] };
  const project = { tenantId, id: input.projectId, companyId: projectCompany, status: "ACTIVE", country: "AR" };
  const stop = new Error("Captured direct order");
  const calls: string[] = [];
  const restore: Array<() => void> = [];
  function stub(model: object, key: string, value: unknown) {
    const delegate = model as Record<string, unknown>;
    const original = delegate[key];
    delegate[key] = value;
    restore.push(() => { delegate[key] = original; });
  }
  const active = async () => ({ tenantId, status: "ACTIVE" });
  const findCompany = async ({ where }: { where: { id?: string; tenantId: string } }) => {
    assert.equal(where.tenantId, tenantId);
    assert.ok(where.id, "Never select an arbitrary company");
    return { id: where.id };
  };
  const wbs = async () => ({ type: "ITEM", budget: { tenantId, projectId: project.id, status: "APPROVED" } });
  const tx = {
    $queryRaw: async () => [{ id: project.id }],
    project: { findFirst: async () => ({ ...project, companyId: lockedCompany }) },
    company: { findFirst: async (query: { where: { tenantId: string; id: string; status: string } }) => {
      if (query.where.status !== undefined) assert.equal(query.where.status, "ACTIVE");
      const company = await findCompany(query);
      return companyActive ? company : null;
    } },
    companyProcurementSettings: { findUnique: async ({ where }: { where: { companyId: string } }) => {
      calls.push(`policy:${where.companyId}`);
      return null;
    } },
    contact: { findUnique: active },
    contactRole: { findUnique: active },
    wbsNode: { findFirst: wbs, findMany: async () => [] },
    purchaseOrder: {
      aggregate: async ({ where }: { where: { companyId: string } }) => {
        calls.push(`number:${where.companyId}`);
        return { _max: { number: null } };
      },
      create: async ({ data }: { data: { companyId: string } }) => {
        calls.push(`create:${data.companyId}`);
        throw stop;
      },
    },
  };
  clearProjectAccessModeCache();
  try {
    stub(prisma.tenantModuleSetting, "findMany", async () => []);
    stub(prisma.tenant, "findUnique", async () => ({ projectAccessMode: "TENANT_WIDE" }));
    stub(prisma.project, "findUnique", async () => project);
    stub(prisma.project, "findFirst", async () => project);
    stub(prisma.company, "findFirst", findCompany);
    stub(prisma.contact, "findUnique", active);
    stub(prisma.contactRole, "findUnique", active);
    stub(prisma.wbsNode, "findFirst", wbs);
    stub(prisma, "$transaction", async (work: (client: typeof tx) => Promise<unknown>) => work(tx));
    await createPurchaseOrder(input, ctx, expectedCompanyId);
    assert.fail("The simulated insert must stop the transaction");
  } catch (error) {
    if (error === stop) return calls;
    if (!(error instanceof ServiceError)) throw error;
    return [...calls, error.code];
  } finally {
    for (const reset of restore.reverse()) reset();
    clearProjectAccessModeCache();
  }
}

test("direct order in shared project rejects ambiguous company before policy or numbering", async () => {
  assert.deepEqual(await submit(null, null), ["CONFLICT"]);
  assert.deepEqual(await submit("A", "B"), ["FORBIDDEN"]);
});

test("direct order uses the same authorized company for policy, numbering and persistence", async () => {
  assert.deepEqual(await submit("B", null), ["policy:B", "number:B", "create:B"]);
  assert.deepEqual(await submit(null, "A"), ["policy:A", "number:A", "create:A"]);
});

test("direct order rechecks company under the project lock before numbering", async () => {
  assert.deepEqual(await submit(null, "A", "B"), ["CONFLICT"]);
  assert.deepEqual(await submit(null, "A", null), ["CONFLICT"]);
  assert.deepEqual(await submit("A", null, "B"), ["CONFLICT"]);
  assert.deepEqual(await submit("A", null, null, false), ["CONFLICT"]);
});

test("a stale direct form cannot follow a company switch or project reassignment before numbering", async () => {
  assert.deepEqual(await submit("B", null, null, true, "A"), ["CONFLICT"]);
  assert.deepEqual(await submit(null, "B", "B", true, "A"), ["CONFLICT"]);
  assert.deepEqual(await submit("B", null, null, true, "B"), ["policy:B", "number:B", "create:B"]);
});
