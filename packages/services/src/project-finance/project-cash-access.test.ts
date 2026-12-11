import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Prisma, prisma } from "@bloqer/database";
import { listSupportedTenantModules, type PermissionModule, type UserRole } from "@bloqer/domain";
import { getProjectOverviewDashboard } from "../project/project-overview-dashboard.service";
import { clearProjectAccessModeCache } from "../security/access";
import { ServiceError, type ServiceContext } from "../types";
import { getProjectAttributedCashBalance } from "./project-attributed-cash.service";
import { getProjectFinanceSnapshot } from "./project-finance-snapshot.service";

const projectId = "project";
function context(...roles: UserRole[]): ServiceContext {
  return { tenantId: "tenant", companyId: "company", actorUserId: "actor", roles };
}

function fixture(t: TestContext, ...enabled: PermissionModule[]) {
  function stub(delegate: object, method: string, replacement: unknown) {
    const target = delegate as Record<string, unknown>;
    const original = target[method];
    t.after(() => { target[method] = original; });
    target[method] = replacement;
  }
  clearProjectAccessModeCache();
  t.after(clearProjectAccessModeCache);
  const modules = new Set<PermissionModule>(["PROJECTS", ...enabled]);
  stub(prisma.tenantModuleSetting, "findMany", async () => listSupportedTenantModules()
    .map(({ moduleKey }) => ({ moduleKey, isEnabled: modules.has(moduleKey) })));
  stub(prisma.tenant, "findUnique", async () => ({ projectAccessMode: "MEMBERSHIP_SCOPED" }));
  stub(prisma.projectMembership, "findUnique", async () => ({ id: "assigned" }));
  stub(prisma.project, "findUnique", async () => ({
    id: projectId, code: "A", name: "Obra", status: "ACTIVE", tenantId: "tenant", companyId: "company",
    startDate: new Date("2026-04-01"), client: { id: "client", legalName: "Cliente" },
  }));
  stub(prisma.documentAttachment, "count", async () => 0);
  const reads: string[] = [];
  for (const [model, name, dateField, date, currency, amount] of [
    [prisma.collection, "AR", "collectionDate", "2026-02-10", "USD", "750.50"],
    [prisma.payment, "AP", "paymentDate", "2026-01-05", "ARS", "3000"],
  ] as const) {
    for (const method of ["findFirst", "findMany"]) {
      stub(model, method, async ({ where }: { where: Record<string, unknown> }) => {
        reads.push(`${name}.${method}`);
        assert.equal(where.tenantId, "tenant");
        assert.equal(where.companyId, "company");
        assert.equal(where.projectId, projectId);
        assert.equal(where.status, "CONFIRMED");
        return method === "findFirst" ? { [dateField]: new Date(date) } : [{ currency, amount: new Prisma.Decimal(amount) }];
      });
    }
  }
  return { reads, modules };
}

for (const [role, module, date, currency, netBalance] of [
  ["SALES", "AR", "2026-02-10", "USD", "750.50"],
  ["PROCUREMENT", "AP", "2026-01-05", "ARS", "-3000.00"],
] as const) {
  test(`project cash for ${role} never reads the other source, including its first date`, async (t) => {
    const { reads, modules } = fixture(t, "AR", "AP");
    const ctx = context(role);
    const cash = await getProjectAttributedCashBalance(projectId, ctx);
    assert.deepEqual(reads, [`${module}.findFirst`, `${module}.findMany`]);
    assert.equal(cash.inceptionDate, date);
    assert.deepEqual(cash.byCurrency.map((row) => [row.currency, row.netBalance]), [[currency, netBalance]]);
    const empty = { totalByCurrency: [], overdueByCurrency: [] };
    const snapshot = await getProjectFinanceSnapshot(projectId, ctx, { attributedCash: cash, arSummary: empty, apSummary: empty });
    assert.equal(snapshot.attributedCashKpis[0]?.label, "Saldo visible acumulado");
    assert.ok(!snapshot.alerts.some(({ message }) => message.includes("caja imputada negativa")));
    modules.delete(module);
    reads.length = 0;
    assert.equal((await getProjectAttributedCashBalance(projectId, ctx)).visible, false);
    assert.deepEqual(reads, []);
  });
}

test("project cash combines authorized roles and rejects unrelated roles before reading movements", async (t) => {
  const { reads } = fixture(t, "AR", "AP");
  await assert.rejects(getProjectAttributedCashBalance(projectId, context("SITE_FOREMAN")),
    (error: unknown) => error instanceof ServiceError && error.code === "FORBIDDEN");
  assert.deepEqual(reads, []);
  const ctx = context("SALES", "PROCUREMENT");
  const cash = await getProjectAttributedCashBalance(projectId, ctx);
  assert.deepEqual(cash.byCurrency.map((row) => row.currency), ["ARS", "USD"]);
  const empty = { totalByCurrency: [], overdueByCurrency: [] };
  const snapshot = await getProjectFinanceSnapshot(projectId, ctx, { attributedCash: cash, arSummary: empty, apSummary: empty });
  assert.equal(snapshot.attributedCashKpis[0]?.label, "Caja imputada acumulada");
  assert.ok(snapshot.alerts.some(({ message }) => message.includes("caja imputada negativa")));
  const restricted = await getProjectFinanceSnapshot(projectId, context("SALES"), {
    attributedCash: cash, arSummary: empty, apSummary: empty,
  });
  assert.deepEqual(restricted.attributedCashKpis, []);
  assert.equal(restricted.attributedCashMeta, null);
  assert.deepEqual(restricted.alerts, []);
});

test("the overview keeps the project client name independent of the directory link and cash shortcut", async (t) => {
  const { modules } = fixture(t, "DIRECTORY");
  const viewer = await getProjectOverviewDashboard(context("PROJECT_VIEWER"), projectId);
  assert.equal(viewer.project.clientName, "Cliente");
  assert.equal(viewer.project.canViewDirectory, false);
  assert.equal(viewer.kpis.cashFlow, null);
  const owner = await getProjectOverviewDashboard(context("OWNER"), projectId);
  assert.equal(owner.project.canViewDirectory, true);
  assert.equal(owner.kpis.cashFlow?.href, "/proyectos/project/flujo-caja");
  modules.delete("DIRECTORY");
  const restricted = await getProjectOverviewDashboard(context("OWNER"), projectId);
  assert.equal(restricted.project.canViewDirectory, false);
  assert.equal(restricted.project.clientName, "Cliente");
});
