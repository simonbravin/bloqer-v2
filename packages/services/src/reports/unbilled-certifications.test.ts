import assert from "node:assert/strict";
import { test } from "node:test";
import { Prisma, prisma } from "@bloqer/database";
import { clearProjectAccessModeCache } from "../security/access";
import { createTenantModuleGate } from "../tenant-modules/tenant-module-gate";
import { ServiceError, type ServiceContext } from "../types";
import { getProjectCashFlowSnapshot } from "./project-cash-projection.service";
import { readUnbilledCertifications } from "./unbilled-certifications";

const ctx: ServiceContext = {
  tenantId: "tenant", companyId: "company", actorUserId: "actor", roles: ["FINANCE"],
};
const projectCtx: ServiceContext = { ...ctx, roles: ["PROJECT_FINANCE"] };
const gate = createTenantModuleGate(new Map());
const owner = { companyId: "company", company: { tenantId: "tenant" } };
const shared = { companyId: null, company: null };
const draft = {
  ...owner, id: "draft", tenantId: "tenant", projectId: "project", currency: "ARS",
  clientContact: { tenantId: "tenant" },
};

function row(
  number: number,
  currency: string,
  amount: string,
  salesInvoices: typeof draft[] = [],
  scope: typeof owner | typeof shared = owner,
) {
  return {
    ...scope, id: String(number), number, projectId: "project",
    project: { name: "Obra", ...shared },
    budget: { ...scope, projectId: "project", currency },
    totalAmount: new Prisma.Decimal(amount), periodEnd: new Date("2024-03-31"),
    issueDate: null as Date | null, salesInvoices,
  };
}

function fixture(...rows: ReturnType<typeof row>[]) {
  const calls: Prisma.CertificationFindManyArgs[] = [];
  const tx = {
    certification: {
      findMany: async (args: Prisma.CertificationFindManyArgs) => {
        calls.push(args);
        return rows;
      },
    },
  } as unknown as Pick<Prisma.TransactionClient, "certification">;
  return { tx, calls };
}

test("approved work is grouped by currency; the draft is a link, never a second amount", async () => {
  const { tx, calls } = fixture(
    row(1, "USD", "121.88"),
    row(2, "ARS", "9.005", [draft]),
    { ...row(3, "ARS", "2.005"), issueDate: new Date("2024-04-02") },
  );
  const report = await readUnbilledCertifications(tx, ctx, gate);
  assert.deepEqual(report?.currencies, [
    { currency: "ARS", count: 2, amount: "11.02" },
    { currency: "USD", count: 1, amount: "121.88" },
  ]);
  assert.equal(report?.items.length, 3);
  assert.deepEqual(report?.items[1], {
    certificationId: "2", code: "CERT-002", projectId: "project", projectName: "Obra",
    periodEnd: "2024-03-31", issueDate: null, currency: "ARS", amount: "9.01", draftInvoiceId: "draft",
  });
  assert.equal(report?.items[2]?.issueDate, "2024-04-02");
  assert.equal(report?.items[2]?.draftInvoiceId, null);

  const { where, select } = calls[0]!;
  const scope = { tenantId: "tenant", OR: [{ companyId: "company" }, { companyId: null }] };
  assert.deepEqual(where, {
    ...scope,
    status: "APPROVED",
    project: { is: {
      ...scope,
      AND: [{ OR: [
        { tenant: { projectAccessMode: "TENANT_WIDE" } },
        { memberships: { some: { tenantId: "tenant", userId: "actor" } } },
      ] }],
    } },
    budget: scope,
    salesInvoices: { none: { documentKind: "INVOICE", status: "ISSUED" } },
  });
  const invoices = select?.salesInvoices;
  assert.ok(invoices && typeof invoices === "object");
  assert.deepEqual(invoices.where, { documentKind: "INVOICE", status: "DRAFT" });
});

test("company and project billing queues exclude rounded zero totals and retain a real cent", async () => {
  const { tx } = fixture(row(1, "USD", "0"), row(2, "ARS", "0.004"), row(3, "ARS", "0.01"));
  for (const report of [
    await readUnbilledCertifications(tx, ctx, gate),
    await readUnbilledCertifications(tx, projectCtx, gate, { projectId: "project" }),
  ]) {
    assert.deepEqual(report?.currencies, [{ currency: "ARS", amount: "0.01", count: 1 }]);
    assert.deepEqual(report?.items.map(item => item.certificationId), ["3"]);
  }
});

test("a project role can see a scoped currency but cannot query company totals", async () => {
  const { tx, calls } = fixture();
  assert.equal(await readUnbilledCertifications(tx, projectCtx, gate), null);
  assert.equal(await readUnbilledCertifications(tx, projectCtx, gate, { projectId: "" }), null);
  const report = await readUnbilledCertifications(tx, projectCtx, gate, { projectId: "project", currency: "USD" });
  assert.deepEqual(report, { items: [], currencies: [] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.where?.projectId, "project");
  assert.deepEqual(calls[0]?.where?.budget, {
    tenantId: "tenant", OR: [{ companyId: "company" }, { companyId: null }], currency: "USD",
  });
});

test("missing modules or AR permission never query certification data", async () => {
  const { tx, calls } = fixture();
  const scope = { projectId: "project" };
  for (const key of ["PROJECTS", "CERTIFICATIONS", "AR"]) {
    const restricted = createTenantModuleGate(new Map([[key, false]]));
    assert.equal(await readUnbilledCertifications(tx, ctx, restricted), null);
    assert.equal(await readUnbilledCertifications(tx, ctx, restricted, scope), null);
  }
  assert.equal(await readUnbilledCertifications(tx, { ...ctx, roles: ["PROCUREMENT"] }, gate, scope), null);
  assert.deepEqual(calls, []);
});

test("a shared legacy certificate drafted by another company does not expose its draft or hide other certificates", async () => {
  const cert = row(2, "ARS", "1", [{ ...draft, companyId: "other" }], shared);
  const { tx } = fixture(row(1, "ARS", "10"), cert);
  const active = await readUnbilledCertifications(tx, ctx, gate);
  assert.deepEqual(active?.items.map(item => item.certificationId), ["1"]);
  const global = await readUnbilledCertifications(tx, { ...ctx, companyId: null }, gate);
  assert.deepEqual(global?.currencies, [{ currency: "ARS", amount: "11.00", count: 2 }]);
  assert.equal(global?.items[1]?.draftInvoiceId, "draft");
});

test("inconsistent parents or several drafts suppress the backlog instead of leaking links or reporting partial totals", async () => {
  const valid = row(1, "ARS", "1");
  for (const invalid of [
    { ...valid, budget: { ...valid.budget, projectId: "other" } },
    row(2, "ARS", "2", [], { ...owner, company: { tenantId: "other" } }),
    row(2, "ARS", "2", [{ ...draft, clientContact: { tenantId: "other" } }]),
    row(2, "ARS", "2", [draft, { ...draft, id: "other" }]),
    ...["companyId", "tenantId", "projectId", "currency"].map(key =>
      row(2, "ARS", "2", [{ ...draft, [key]: "other" }]),
    ),
  ]) {
    const { tx } = fixture(valid, invalid);
    assert.equal(await readUnbilledCertifications(tx, ctx, gate), null);
  }
});

test("the project page reads a single backlog for both panels, including when there is no cash or AR yet", async t => {
  const { tx, calls } = fixture(row(1, "ARS", "150"));
  const project = {
    id: "project", name: "Obra", code: "A", status: "ACTIVE", tenantId: "tenant", companyId: null,
    tenant: { timezone: "America/Argentina/Buenos_Aires" },
  };
  let allowed = true;
  let transactions = 0;
  const db = {
    ...tx,
    tenantModuleSetting: { findMany: async () => [] },
    project: { findFirst: async ({ where }: { where: Prisma.ProjectWhereInput }) => {
      assert.equal(where.id, project.id);
      assert.equal(where.tenantId, ctx.tenantId);
      assert.match(JSON.stringify(where.AND), /"userId":"actor"/);
      return allowed ? project : null;
    } },
    collection: { findMany: async () => [] },
    receivable: { findMany: async () => [] },
  };
  function stub(delegate: object, method: string, replacement: unknown) {
    const target = delegate as Record<string, unknown>;
    const original = target[method];
    t.after(() => { target[method] = original; });
    target[method] = replacement;
  }
  t.after(clearProjectAccessModeCache);
  stub(prisma.project, "findUnique", async () => project);
  stub(prisma.tenant, "findUnique", async () => ({ projectAccessMode: "TENANT_WIDE" }));
  stub(prisma, "$transaction", async (run: (client: typeof db) => Promise<unknown>, options: object) => {
    assert.deepEqual(options, { isolationLevel: "RepeatableRead" });
    transactions++;
    return run(db);
  });
  const sales: ServiceContext = { ...ctx, roles: ["SALES"] };
  const { report, projection, positionResult } = await getProjectCashFlowSnapshot("project", {}, {}, sales, {});
  assert.equal(transactions, 1);
  assert.equal(calls.length, 1);
  assert.equal(projection.unbilled?.items[0]?.amount, "150.00");
  assert.equal(positionResult.type, "REPORT");
  assert.equal(projection.unbilled, positionResult.unbilled);
  assert.deepEqual(report.currencies, []);
  assert.deepEqual(projection.currencies, []);
  assert.equal(positionResult.currencies[0]?.projectedCapital, "0.00");
  assert.equal(positionResult.currencies[0]?.receivablesDue, "0.00");

  // Revocation after the pre-check but before the read must not reuse a cached result.
  allowed = false;
  await assert.rejects(getProjectCashFlowSnapshot("project", {}, {}, sales), ServiceError);
  assert.equal(calls.length, 1);
});
