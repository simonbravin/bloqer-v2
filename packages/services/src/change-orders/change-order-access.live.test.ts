import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { prisma, type Prisma } from "@bloqer/database";
import { removeWbsNode } from "../budget/wbs.service";
import { activateProjectContract, createContractAddendum, createProjectContract, getProjectContract } from "../contracts/contract.service";
import { legalToday } from "../contracts/contract-terms";
import { getDocumentById, listEntityDocuments } from "../documents/document.service";
import { exportRfiHistory } from "../report-exports/rfi-history-export.service";
import { getProjectRfi, getProjectRfiWorkspace, transitionProjectRfi } from "../rfis/rfi.service";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { ServiceError, type ServiceContext, type ServiceErrorCode } from "../types";
import {
  createProjectChangeOrder, getChangeOrderOptions, getProjectChangeOrder, getProjectChangeOrders, transitionProjectChangeOrder, updateProjectChangeOrder,
} from "./change-order.service";

describe("change orders respect source, budget and addendum access in shared projects", {
  skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false,
}, () => {
  const tenantId = randomUUID(), companyId = randomUUID(), sisterCompanyId = randomUUID();
  const projectId = randomUUID(), otherProjectId = randomUUID(), clientId = randomUUID();
  const activeItemId = randomUUID(), draftItemId = randomUUID(), otherItemId = randomUUID();
  function actor(roles: ServiceContext["roles"], company = companyId): ServiceContext {
    return { tenantId, companyId: company, roles, actorUserId: randomUUID() };
  }
  const pm = actor(["PROJECT_MANAGER"]), admin = actor(["OWNER"]), finance = actor(["FINANCE"]);
  const foreman = actor(["SITE_FOREMAN"]), sister = actor(["ADMIN"], sisterCompanyId);
  const globalOwner: ServiceContext = { ...actor(["OWNER"]), companyId: null };
  const actors = [pm, admin, finance, foreman, sister, globalOwner];
  const today = legalToday("America/Argentina/Buenos_Aires");
  let initialized = false;

  before(async () => {
    await assertAuditDatabaseIdentity(prisma);
    await prisma.$transaction(async tx => {
      await tx.tenant.create({ data: { id: tenantId, slug: "audit-change-orders-" + tenantId,
        name: "Órdenes de cambio de prueba", projectAccessMode: "MEMBERSHIP_SCOPED", allowApprovedBudgetEconomicEdits: true } });
      await tx.company.createMany({ data: [companyId, sisterCompanyId].map((id, i) => ({ id, tenantId, name: "Empresa " + i })) });
      await tx.user.createMany({ data: actors.map(a => ({ id: a.actorUserId, email: a.actorUserId + "@example.test", status: "ACTIVE" })) });
      await tx.userMembership.createMany({ data: actors.map(a => ({ tenantId, companyId: a.companyId, userId: a.actorUserId, roles: a.roles, status: "ACTIVE" })) });
      await tx.contact.create({ data: { id: clientId, tenantId, legalName: "Cliente de obra" } });
      await tx.contactRole.create({ data: { tenantId, contactId: clientId, role: "CLIENT" } });
      await tx.project.createMany({ data: [projectId, otherProjectId].map((id, i) => ({
        id, tenantId, companyId: i ? companyId : null, name: "Obra " + i, code: "CO-" + i, status: "ACTIVE", clientContactId: clientId,
        allowApprovedBudgetEconomicEdits: true,
      })) });
      await tx.projectMembership.createMany({ data: [pm, finance, foreman].flatMap(a =>
        [projectId, otherProjectId].map(id => ({ tenantId, projectId: id, userId: a.actorUserId }))) });
      for (const [itemId, inProject, version, status] of [
        [activeItemId, projectId, 1, "APPROVED"], [draftItemId, projectId, 2, "DRAFT"], [otherItemId, otherProjectId, 1, "APPROVED"],
      ] as const) {
        const budget = await tx.budget.create({ data: { tenantId, companyId, projectId: inProject, versionNumber: version,
          name: "Presupuesto " + version, status, currency: "ARS" } });
        const node = await tx.wbsNode.create({ data: { budgetId: budget.id, code: "1.1", type: "ITEM", name: "Revoque" } });
        await tx.costItem.create({ data: { id: itemId, budgetId: budget.id, wbsNodeId: node.id, unit: "m2", quantity: "15.75", unitCostDirect: "600.20" } });
      }
    }, { timeout: 30_000 });
    initialized = true;
  });

  after(async () => {
    if (!initialized) return;
    await prisma.$transaction(async tx => {
      await tx.auditLog.deleteMany({ where: { tenantId } });
      await tx.addendum.deleteMany({ where: { tenantId } });
      await tx.changeOrderLine.deleteMany({ where: { tenantId } });
      await tx.changeOrder.deleteMany({ where: { tenantId } });
      await tx.contract.deleteMany({ where: { tenantId } });
      await tx.documentAttachment.deleteMany({ where: { tenantId } });
      await tx.rfi.deleteMany({ where: { tenantId } });
      await tx.costItem.deleteMany({ where: { budget: { tenantId } } });
      await tx.wbsNode.deleteMany({ where: { budget: { tenantId } } });
      await tx.budget.deleteMany({ where: { tenantId } });
      await tx.projectMembership.deleteMany({ where: { tenantId } });
      await tx.project.deleteMany({ where: { tenantId } });
      await tx.contactRole.deleteMany({ where: { tenantId } });
      await tx.contact.deleteMany({ where: { tenantId } });
      await tx.tenantModuleSetting.deleteMany({ where: { tenantId } });
      await tx.userMembership.deleteMany({ where: { tenantId } });
      await tx.company.deleteMany({ where: { tenantId } });
      await tx.tenant.delete({ where: { id: tenantId } });
      await tx.user.deleteMany({ where: { id: { in: actors.map(a => a.actorUserId) } } });
    }, { timeout: 30_000 });
  });

  function rfi(status: Prisma.RfiGetPayload<true>["status"], inProject = projectId, company = companyId) {
    return prisma.rfi.create({ data: { projectId: inProject, companyId: company, tenantId, status,
      raisedByUserId: company === sisterCompanyId ? sister.actorUserId : pm.actorUserId, raisedToContactId: clientId,
      subject: "Pregunta " + randomUUID(), description: "Precisar el alcance de la terminación.",
      dueDate: status === "DRAFT" ? null : new Date(today),
      response: status === "ANSWERED" || status === "CLOSED" ? "Consultar el plano de terminaciones." : null,
    } });
  }
  function proposal(sourceRfiId: string, costItemId = activeItemId) {
    return { id: randomUUID(), projectId, description: "Variación del revoque", currency: "ARS" as const, requiresAddendum: false,
      sourceRfiId, lines: [{ costItemId, quantityDelta: "1.25", estimatedUnitCost: "600.20" }] };
  }
  function original(type: "RFI" | "CONTRACT", id: string) {
    const fileName = randomUUID() + ".pdf";
    return prisma.documentAttachment.create({ data: { projectId, companyId, tenantId, linkedEntityType: type, linkedEntityId: id,
      originalFileName: fileName, fileName, mimeType: "application/pdf", sizeBytes: 40, storageProvider: "R2", status: "ACTIVE",
      contentSha256: type === "CONTRACT" ? "c".repeat(64) : null, storageKey: "audit/" + fileName,
      category: type === "CONTRACT" ? "CONTRACT" : "OTHER", uploadedBy: admin.actorUserId } });
  }
  async function disabled(moduleKey: string, run: () => Promise<void>) {
    const setting = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey, isEnabled: false } });
    try { await run(); }
    finally { await prisma.tenantModuleSetting.delete({ where: { id: setting.id } }); }
  }
  function rejectsDomain(promise: Promise<unknown>, ...codes: ServiceErrorCode[]) {
    return assert.rejects(promise, (error: unknown) => error instanceof ServiceError && codes.includes(error.code));
  }

  it("selects formal consultations and current budget items, preserves the original after cancellation, and hides gated sources", async () => {
    const [sent, answered, closed, draft, cancelled, foreignProject, foreignCompany] = await Promise.all([
      rfi("SUBMITTED"), rfi("ANSWERED"), rfi("CLOSED"), rfi("DRAFT"), rfi("CANCELLED"), rfi("SUBMITTED", otherProjectId), rfi("SUBMITTED", projectId, sisterCompanyId),
    ]);
    const file = await original("RFI", sent.id);
    const options = await getChangeOrderOptions(projectId, pm);
    assert.deepEqual(options.rfis.map(row => row.id).sort(), [sent.id, answered.id, closed.id].sort());
    assert.deepEqual(options.items.map(row => row.id), [activeItemId]);
    for (const source of [draft, cancelled, foreignProject, foreignCompany]) {
      await rejectsDomain(createProjectChangeOrder(proposal(source.id), pm), "VALIDATION", "NOT_FOUND", "FORBIDDEN", "CONFLICT");
    }
    for (const item of [draftItemId, otherItemId]) {
      await rejectsDomain(createProjectChangeOrder(proposal(sent.id, item), pm), "VALIDATION", "NOT_FOUND", "FORBIDDEN", "CONFLICT");
    }
    assert.equal(await prisma.changeOrder.count({ where: { tenantId } }), 0);

    const { id } = await createProjectChangeOrder(proposal(sent.id), pm);
    const item = await prisma.costItem.findUniqueOrThrow({ where: { id: activeItemId }, select: { wbsNodeId: true } });
    await assert.rejects(removeWbsNode(item.wbsNodeId, pm), (error: unknown) =>
      error instanceof ServiceError && error.code === "CONFLICT" && /orden de cambio/.test(error.message));
    const consultation = await getProjectRfi(projectId, sent.id, pm);
    assert.deepEqual(consultation.changeOrders.map(order => order.id), [id]);
    assert.equal((await getProjectChangeOrder(projectId, id, finance)).sourceRfi?.id, sent.id);
    assert.deepEqual((await listEntityDocuments("RFI", sent.id, pm, { projectId })).map(row => row.id), [file.id]);
    await transitionProjectRfi(projectId, sent.id, { action: "cancel", expectedVersion: consultation.version }, pm);
    assert.equal((await getProjectChangeOrder(projectId, id, pm)).sourceRfi?.id, sent.id);
    assert.equal((await getDocumentById(file.id, pm)).id, file.id);
    assert.equal(await prisma.documentAttachment.count({ where: { tenantId, originalFileName: file.originalFileName } }), 1);
    await rejectsDomain(createProjectChangeOrder(proposal(sent.id), pm), "VALIDATION", "CONFLICT", "NOT_FOUND");

    const internalDraft = { ...proposal(answered.id), sourceRfiId: null };
    await createProjectChangeOrder(internalDraft, pm);
    const pendingSource = await getProjectChangeOrder(projectId, internalDraft.id, pm);
    assert.equal(pendingSource.canSubmit, false);
    await rejectsDomain(transitionProjectChangeOrder(projectId, internalDraft.id, { action: "submit", expectedVersion: pendingSource.version }, pm), "CONFLICT", "VALIDATION");
    await updateProjectChangeOrder(projectId, internalDraft.id, { ...internalDraft, sourceRfiId: answered.id, expectedVersion: pendingSource.version }, pm);
    assert.equal((await getProjectChangeOrder(projectId, internalDraft.id, pm)).canSubmit, true);

    await disabled("RFIS", async () => {
      const detail = await getProjectChangeOrder(projectId, id, pm);
      assert.equal(detail.sourceRfi, null);
      assert.ok(!JSON.stringify(detail).includes(sent.id));
      assert.equal(detail.canEdit, false);
      await rejectsDomain(updateProjectChangeOrder(projectId, id, { ...proposal(sent.id), description: "Redacción actualizada",
        sourceRfiId: null, expectedVersion: detail.version }, pm), "FORBIDDEN");
      await rejectsDomain(getDocumentById(file.id, pm), "FORBIDDEN", "NOT_FOUND");
      await rejectsDomain(createProjectChangeOrder(proposal(answered.id), pm), "FORBIDDEN", "VALIDATION", "NOT_FOUND");
    });
    await disabled("CHANGE_ORDERS", async () => {
      await rejectsDomain(getProjectChangeOrder(projectId, id, pm), "FORBIDDEN");
      const stillReadable = await getProjectRfi(projectId, sent.id, pm);
      assert.equal(stillReadable.canCreateChangeOrder, false);
      assert.deepEqual(stillReadable.changeOrders, []);
      assert.equal((await getDocumentById(file.id, pm)).id, file.id);
    });
  });

  it("anchors a global owner's draft to the inquiry and refuses stale access from a sister company", async () => {
    const source = await rfi("ANSWERED");
    const file = await original("RFI", source.id);
    await rejectsDomain(getChangeOrderOptions(projectId, globalOwner), "CONFLICT");
    const options = await getChangeOrderOptions(projectId, globalOwner, { sourceRfiId: source.id });
    assert.deepEqual(options.items.map(item => item.id), [activeItemId]);
    const input = proposal(source.id);
    const { id } = await createProjectChangeOrder(input, globalOwner);
    const edit = await getChangeOrderOptions(projectId, globalOwner, { changeOrderId: id });
    assert.deepEqual(edit.items.map(item => item.id), [activeItemId]);
    const draft = await getProjectChangeOrder(projectId, id, globalOwner);
    await updateProjectChangeOrder(projectId, id, { ...input, expectedVersion: draft.version, description: "Ajuste de alcance" }, globalOwner);
    assert.equal((await prisma.changeOrder.findUniqueOrThrow({ where: { id } })).companyId, companyId);
    const stale = { ...sister, companyId: null };
    assert.ok(!(await getProjectRfiWorkspace(projectId, stale)).rows.some(row => row.id === source.id));
    await rejectsDomain(getProjectRfi(projectId, source.id, stale), "NOT_FOUND", "FORBIDDEN");
    await rejectsDomain(exportRfiHistory(projectId, source.id, stale), "NOT_FOUND", "FORBIDDEN");
    await rejectsDomain(getDocumentById(file.id, stale), "NOT_FOUND", "FORBIDDEN");
    await rejectsDomain(listEntityDocuments("RFI", source.id, stale, { projectId }), "NOT_FOUND", "FORBIDDEN");
    assert.equal((await getDocumentById(file.id, globalOwner)).id, file.id);
  });

  it("keeps read-only and field roles, live project membership and the owning company independent", async () => {
    const source = await rfi("ANSWERED");
    const { id } = await createProjectChangeOrder(proposal(source.id), pm);
    assert.ok((await getProjectChangeOrders(projectId, finance)).rows.some(row => row.id === id));
    await rejectsDomain(createProjectChangeOrder(proposal(source.id), finance), "FORBIDDEN");
    await rejectsDomain(getProjectChangeOrder(projectId, id, foreman), "FORBIDDEN");
    const fieldSource = await getProjectRfi(projectId, source.id, foreman);
    assert.equal(fieldSource.canCreateChangeOrder, false);
    assert.deepEqual(fieldSource.changeOrders, []);
    assert.ok(!(await getProjectChangeOrders(projectId, sister)).rows.some(row => row.id === id));
    await rejectsDomain(getProjectChangeOrder(projectId, id, sister), "FORBIDDEN", "NOT_FOUND");
    await rejectsDomain(getProjectChangeOrder(projectId, id, { ...sister, companyId: null }), "FORBIDDEN", "NOT_FOUND");
    await rejectsDomain(getProjectChangeOrder(otherProjectId, id, pm), "FORBIDDEN", "NOT_FOUND");
    await rejectsDomain(getProjectChangeOrder(projectId, id, { ...admin, tenantId: randomUUID() }), "FORBIDDEN", "NOT_FOUND");

    const membership = { tenantId, projectId, userId: finance.actorUserId };
    await prisma.projectMembership.delete({ where: { tenantId_projectId_userId: membership } });
    try { await rejectsDomain(getProjectChangeOrder(projectId, id, finance), "FORBIDDEN"); }
    finally { await prisma.projectMembership.create({ data: membership }); }
    const memberKey = { userId_tenantId: { userId: pm.actorUserId, tenantId } };
    await prisma.userMembership.update({ where: memberKey, data: { roles: ["SITE_FOREMAN"] } });
    try {
      await rejectsDomain(createProjectChangeOrder(proposal(source.id), pm), "FORBIDDEN");
      await rejectsDomain(getProjectChangeOrder(projectId, id, pm), "FORBIDDEN");
      const refreshed = await getProjectRfi(projectId, source.id, pm);
      assert.deepEqual(refreshed.changeOrders, []);
      assert.equal(refreshed.canCreateChangeOrder, false);
    } finally { await prisma.userMembership.update({ where: memberKey, data: { roles: pm.roles } }); }
  });

  it("binds an addendum to the approved order's contract and rechecks each side's module before revealing links", async () => {
    async function activeContract() {
      const { id } = await createProjectContract({ id: randomUUID(), projectId, startDate: "2020-01-01", endDate: "2099-12-31",
        currency: "ARS", baseAmount: "12000.00" }, pm);
      const draft = await getProjectContract(projectId, id, admin);
      const file = await original("CONTRACT", id);
      await activateProjectContract(projectId, id, { expectedVersion: draft.version, documentId: file.id }, admin);
      return id;
    }
    const contractId = await activeContract();
    const otherContract = await activeContract();
    const source = await rfi("CLOSED");
    const { id } = await createProjectChangeOrder({ ...proposal(source.id), requiresAddendum: true, contractId }, pm);
    const addendum = () => ({ id: randomUUID(), sourceChangeOrderId: id, reason: "Alcance pactado", amountDelta: "750.25", effectiveDate: today });
    await rejectsDomain(createContractAddendum(projectId, contractId, addendum(), pm), "CONFLICT", "VALIDATION");
    for (const action of ["submit", "approve"] as const) {
      const reviewer = action === "submit" ? pm : admin;
      const item = await getProjectChangeOrder(projectId, id, reviewer);
      await transitionProjectChangeOrder(projectId, id, { action, expectedVersion: item.version }, reviewer);
    }
    assert.deepEqual((await getProjectChangeOrder(projectId, id, pm)).addenda, []);
    await rejectsDomain(createContractAddendum(projectId, otherContract, addendum(), pm), "CONFLICT", "VALIDATION", "NOT_FOUND", "FORBIDDEN");
    const { id: addendumId } = await createContractAddendum(projectId, contractId, addendum(), pm);
    assert.deepEqual((await getProjectChangeOrder(projectId, id, pm)).addenda.map(row => row.id), [addendumId]);
    assert.equal((await getProjectContract(projectId, contractId, pm)).addenda[0]?.sourceChangeOrderId, id);
    await disabled("CONTRACTS", async () => {
      const detail = await getProjectChangeOrder(projectId, id, pm);
      assert.equal(detail.contract, null);
      assert.deepEqual(detail.addenda, []);
      assert.ok(!JSON.stringify(detail).includes(contractId));
      assert.ok(!JSON.stringify(detail).includes(addendumId));
    });
    await disabled("CHANGE_ORDERS", async () => {
      const detail = await getProjectContract(projectId, contractId, pm);
      assert.equal(detail.addenda[0]?.sourceChangeOrderId, null);
      assert.ok(!JSON.stringify(detail).includes(id));
      await rejectsDomain(createContractAddendum(projectId, contractId, addendum(), pm), "FORBIDDEN", "NOT_FOUND");
    });
  });
});
