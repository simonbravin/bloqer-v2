import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { Prisma, prisma } from "@bloqer/database";
import { requireDocumentLinkAccess, resolveReadableProjectDocumentScopes } from "../documents/document-link-scope";
import { getDocumentById, listEntityDocuments } from "../documents/document.service";
import { exportRfiHistory } from "../report-exports/rfi-history-export.service";
import { getProjectRfi, getProjectRfiWorkspace } from "../rfis/rfi-read";
import { clearProjectAccessModeCache } from "../security/access";
import type { ServiceContext } from "../types";
import { createProjectChangeOrder, getChangeOrderOptions, getProjectChangeOrders } from "./change-order.service";

const tenantId = randomUUID(), projectId = randomUUID(), companyId = randomUUID(), sisterId = randomUUID();
const sourceRfiId = randomUUID(), changeOrderId = randomUUID(), costItemId = randomUUID();
const ctx: ServiceContext = { tenantId, companyId: null, roles: ["OWNER"], actorUserId: randomUUID() };

/** Shared project, two active companies. Keep the session distinct from the current membership. */
function setup(t: TestContext) {
  function stub(target: object, method: string, value: unknown) {
    const db = target as Record<string, unknown>;
    const original = db[method];
    db[method] = value;
    t.after(() => { db[method] = original; });
  }
  clearProjectAccessModeCache();
  t.after(clearProjectAccessModeCache);
  const member = { companyId: null as string | null, roles: ctx.roles, userId: ctx.actorUserId };
  const project = { tenantId, id: projectId, status: "ACTIVE", companyId: null, tenant: { timezone: "UTC" }, rfiResponseDays: 5 };
  const scope = { tenantId, projectId, companyId };
  const disabled: string[] = [];
  const writes: { companyId: string }[] = [];
  const rfi = { ...scope, id: sourceRfiId, subject: "Consulta A", status: "SUBMITTED", createdAt: new Date(),
    raisedBy: { user: { name: "Autor" } }, raisedToContact: { legalName: "Cliente" }, tenant: project.tenant, project, company: { status: "ACTIVE" } };
  type Query = { where: { id?: string; projectId: string; tenantId: string; companyId?: string } };
  function matches({ where }: Query, id: string) {
    return where.projectId === projectId && where.tenantId === tenantId &&
      (!where.id || where.id === id) && (!where.companyId || where.companyId === companyId);
  }
  stub(prisma, "$transaction", (fn: (db: typeof prisma) => unknown) => fn(prisma));
  stub(prisma, "$queryRaw", async () => [{ id: projectId }]);
  for (const method of ["findFirst", "findFirstOrThrow", "findUnique"]) stub(prisma.project, method, async () => project);
  for (const method of ["findUnique", "findUniqueOrThrow"]) {
    stub(prisma.tenant, method, async () => ({ projectAccessMode: "TENANT_WIDE", timezone: "UTC" }));
  }
  stub(prisma.tenantModuleSetting, "findMany", async () => disabled.map(moduleKey => ({ moduleKey, isEnabled: false })));
  stub(prisma.userMembership, "findUnique", async () => member);
  stub(prisma.userMembership, "findMany", async () => [{ ...member, user: { id: member.userId, name: "Jefa" } }]);
  stub(prisma.contact, "findMany", async () => [{ id: "client", legalName: "Cliente de obra" }]);
  stub(prisma.company, "findMany", async () => [{ id: companyId }, { id: sisterId }]);
  stub(prisma.company, "findFirst", async ({ where }: Query) => where.id === companyId && rfi.company.status !== "ACTIVE" ? null : { id: where.id });
  stub(prisma.rfi, "findFirst", async (q: Query) => matches(q, sourceRfiId) ? rfi : null);
  stub(prisma.rfi, "findMany", async (q: Query) => {
    if (typeof q.where.id === "object") return [rfi];
    return matches(q, sourceRfiId) ? [rfi] : [];
  });
  const attachment = { id: randomUUID(), ...scope, linkedEntityType: "RFI" as const, linkedEntityId: sourceRfiId, status: "ACTIVE" };
  stub(prisma.documentAttachment, "findFirst", async () => attachment);
  stub(prisma.documentAttachment, "findMany", async () => []);
  stub(prisma.changeOrder, "findFirst", async (q: Query) => matches(q, changeOrderId) ? { ...scope, id: changeOrderId } : null);
  stub(prisma.changeOrder, "findMany", async () => []);
  stub(prisma.contract, "findMany", async () => []);
  stub(prisma.schedule, "findFirst", async () => null);
  stub(prisma.budget, "findMany", async ({ where }: { where: Prisma.BudgetWhereInput }) => {
    assert.deepEqual(where.OR, [{ companyId: null }, { companyId }]);
    return [{ id: "budget", currency: "ARS", status: "APPROVED", parentBudgetId: null }];
  });
  stub(prisma.costItem, "findMany", async () => [{ id: costItemId, quantity: new Prisma.Decimal(1),
    unitCostDirect: new Prisma.Decimal(4), wbsNode: { code: "1", name: "Partida" }, unit: "m" }]);
  stub(prisma.auditLog, "findMany", async () => []);
  stub(prisma.auditLog, "findFirst", async () => null);
  stub(prisma.auditLog, "create", async () => ({}));
  for (const model of [prisma.changeOrder, prisma.changeOrderLine]) {
    stub(model, "createMany", async ({ data }: { data: typeof writes }) => {
      writes.push(...data);
      return { count: data.length };
    });
  }
  return { member, disabled, rfi, writes, attachment, project };
}

const proposal = { projectId, id: changeOrderId, description: "Cambio de cantidad", currency: "ARS", requiresAddendum: false,
  sourceRfiId, lines: [{ costItemId, quantityDelta: "-1.2555", estimatedUnitCost: "1.3333" }] };

test("a global user can prepare and edit in the company of a verified source, never an arbitrary company", async t => {
  const { writes } = setup(t);
  assert.equal((await getProjectChangeOrders(projectId, ctx)).canCreate, false);
  await assert.rejects(getChangeOrderOptions(projectId, ctx), { code: "CONFLICT" });
  for (const origin of [{ sourceRfiId }, { changeOrderId }]) {
    const options = await getChangeOrderOptions(projectId, ctx, origin);
    assert.deepEqual(options.items.map(item => item.id), [costItemId]);
    assert.deepEqual(options.rfis.map(item => item.id), [sourceRfiId]);
  }
  await createProjectChangeOrder(proposal, ctx);
  assert.deepEqual(writes.map(row => row.companyId), [companyId, companyId]);
  await assert.rejects(getChangeOrderOptions(projectId, ctx, { changeOrderId: randomUUID() }), { code: "NOT_FOUND" });
  await assert.rejects(createProjectChangeOrder({ ...proposal, sourceRfiId: randomUUID() }, ctx), { code: "NOT_FOUND" });
  assert.equal(writes.length, 2);
});

test("RFI reads, export and linked order creation respect the current company despite an old global session", async t => {
  const { member, writes } = setup(t);
  assert.equal((await getProjectRfi(projectId, sourceRfiId, ctx)).subject, "Consulta A");
  member.companyId = sisterId;
  assert.deepEqual((await getProjectRfiWorkspace(projectId, ctx)).rows, []);
  await assert.rejects(getProjectRfi(projectId, sourceRfiId, ctx), { code: "NOT_FOUND" });
  await assert.rejects(exportRfiHistory(projectId, sourceRfiId, ctx), { code: "NOT_FOUND" });
  await assert.rejects(createProjectChangeOrder(proposal, ctx), { code: "VALIDATION" });
  assert.equal(writes.length, 0);
  member.roles = [];
  await assert.rejects(getProjectRfiWorkspace(projectId, ctx), { code: "FORBIDDEN" });
});

test("disabling RFIs hides new orders without removing the list or changing the saved draft contract", async t => {
  const { disabled, member } = setup(t);
  member.companyId = companyId;
  assert.equal((await getProjectChangeOrders(projectId, ctx)).canCreate, true);
  disabled.push("RFIS");
  assert.equal((await getProjectChangeOrders(projectId, ctx)).canCreate, false);
  assert.equal((await getChangeOrderOptions(projectId, ctx)).canCreate, false);
  await assert.rejects(createProjectChangeOrder(proposal, ctx), { code: "FORBIDDEN" });
  await createProjectChangeOrder({ ...proposal, sourceRfiId: null }, ctx);
});

test("recipient selection uses the current draft company and historical inquiries stay read-only", async t => {
  const { rfi } = setup(t);
  rfi.status = "DRAFT";
  const read = () => getProjectRfi(projectId, sourceRfiId, ctx, { includeRecipients: true });
  assert.equal((await getProjectRfiWorkspace(projectId, ctx)).canCreate, false);
  const editable = await read();
  assert.equal(editable.canEditDraft, true);
  assert.ok(editable.recipients.some(recipient => recipient.id === "client"));
  assert.deepEqual((await getProjectRfi(projectId, sourceRfiId, ctx)).recipients, []);
  rfi.company.status = "INACTIVE";
  const history = await read();
  assert.equal(history.subject, rfi.subject);
  assert.equal(history.canEditDraft, false);
  assert.deepEqual(history.recipients, []);
});

test("current RFI access also scopes direct attachments, download authorization and mixed library results", async t => {
  const { member, project, attachment } = setup(t);
  const standalone = { ...attachment, id: randomUUID(), companyId: null, linkedEntityType: "PROJECT" as const, linkedEntityId: projectId };
  const library = async () => (await resolveReadableProjectDocumentScopes([attachment, standalone], project, ctx)).map(({ doc }) => doc.id);
  assert.equal(await requireDocumentLinkAccess(attachment, ctx), companyId);
  assert.deepEqual(await library(), [attachment.id, standalone.id]);
  member.companyId = sisterId;
  await assert.rejects(requireDocumentLinkAccess(attachment, ctx), { code: "FORBIDDEN" });
  await assert.rejects(listEntityDocuments("RFI", sourceRfiId, ctx, { projectId }), { code: "FORBIDDEN" });
  await assert.rejects(getDocumentById(attachment.id, ctx), { code: "FORBIDDEN" });
  assert.deepEqual(await library(), [standalone.id]);
  member.companyId = null;
  member.roles = [];
  await assert.rejects(requireDocumentLinkAccess(attachment, ctx), { code: "FORBIDDEN" });
  assert.deepEqual(await library(), [standalone.id]);
});
