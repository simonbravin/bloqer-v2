import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { prisma } from "@bloqer/database";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import type { ServiceContext } from "../types";
import { signedAddenda } from "./contract-read";
import {
  activateProjectContract, createContractAddendum, createProjectContract, getProjectContract,
  getProjectContracts, transitionContractAddendum, updateContractAddendum,
} from "./contract.service";
import { contractStatusAt, effectiveTerms, legalDate, legalToday } from "./contract-terms";

describe("H2 client contracts and effective legal addenda on isolated SQL", {
  skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false,
}, () => {
  const tenantId = randomUUID(), companyId = randomUUID(), sisterCompany = randomUUID();
  const projectId = randomUUID(), otherProject = randomUUID(), contactId = randomUUID();
  const today = legalToday("America/Argentina/Buenos_Aires");
  function day(offset: number) {
    const date = new Date(today + "T00:00:00.000Z");
    date.setUTCDate(date.getUTCDate() + offset);
    return legalDate(date);
  }
  const actor = (roles: ServiceContext["roles"], company = companyId): ServiceContext => ({ tenantId, companyId: company, actorUserId: randomUUID(), roles });
  const pm = actor(["PROJECT_MANAGER"]), admin = actor(["ADMIN"]), owner = actor(["OWNER"]),
    sister = actor(["ADMIN"], sisterCompany), reader = actor(["VIEWER"]);
  const actors = [pm, admin, owner, sister, reader];
  let verified = false;
  before(async () => {
    await assertAuditDatabaseIdentity(prisma);
    verified = true;
    await prisma.$transaction(async tx => {
      await tx.tenant.create({ data: { id: tenantId, name: "Contrato de prueba H2", slug: "audit-h2-" + tenantId,
        projectAccessMode: "MEMBERSHIP_SCOPED", timezone: "America/Argentina/Buenos_Aires" } });
      await tx.company.createMany({ data: [companyId, sisterCompany].map((id, index) => ({ id, tenantId, name: "Empresa H2 " + index })) });
      await tx.user.createMany({ data: actors.map(c => ({ id: c.actorUserId, email: c.actorUserId + "@example.test", status: "ACTIVE" })) });
      await tx.userMembership.createMany({ data: actors.map(c => ({ tenantId, companyId: c.companyId, userId: c.actorUserId, roles: c.roles, status: "ACTIVE" })) });
      await tx.contact.create({ data: { id: contactId, legalName: "Cliente sintético", tenantId } });
      await tx.contactRole.create({ data: { tenantId, contactId, role: "CLIENT" } });
      await tx.project.createMany({ data: [projectId, otherProject].map((id, index) => ({ id, tenantId, companyId: index ? companyId : null,
        clientContactId: contactId, name: "Obra H2 " + index, code: "H2-" + index, status: "ACTIVE" })) });
      await tx.projectMembership.createMany({ data: [pm, reader].map(c => ({ projectId, tenantId, userId: c.actorUserId })) });
    });
  });
  after(async () => {
    if (!verified) return;
    await prisma.$transaction(async tx => {
      await tx.auditLog.deleteMany({ where: { tenantId } });
      await tx.addendum.deleteMany({ where: { tenantId } });
      await tx.contract.deleteMany({ where: { tenantId } });
      await tx.documentAttachment.deleteMany({ where: { tenantId } });
      await tx.projectMembership.deleteMany({ where: { tenantId } });
      await tx.project.deleteMany({ where: { tenantId } });
      await tx.contactRole.deleteMany({ where: { tenantId } });
      await tx.contact.deleteMany({ where: { tenantId } });
      await tx.tenantModuleSetting.deleteMany({ where: { tenantId } });
      await tx.userMembership.deleteMany({ where: { tenantId } });
      await tx.company.deleteMany({ where: { tenantId } });
      await tx.tenant.delete({ where: { id: tenantId } });
      await tx.user.deleteMany({ where: { id: { in: actors.map(user => user.actorUserId) } } });
    }, { timeout: 30_000 });
  });

  async function pdf(type: "CONTRACT" | "ADDENDUM", id: string, otherCompany = companyId) {
    const name = randomUUID() + ".pdf";
    return prisma.documentAttachment.create({ data: { tenantId, companyId: otherCompany, projectId, linkedEntityType: type, linkedEntityId: id,
      originalFileName: name, fileName: name, mimeType: "application/pdf", sizeBytes: 9, storageProvider: "R2", status: "ACTIVE",
      contentSha256: "e".repeat(64), storageKey: "demo/" + name, category: "CONTRACT", uploadedBy: admin.actorUserId } });
  }
  async function activatedContract() {
    const input = { id: randomUUID(), projectId, currency: "USD" as const, baseAmount: "100.005", startDate: day(-14), endDate: day(30) };
    const { id } = await createProjectContract(input, pm);
    assert.deepEqual(await createProjectContract(input, pm), { id });
    const draft = await getProjectContract(projectId, id, admin);
    assert.equal(draft.status, "DRAFT");
    assert.equal(draft.baseAmount, "100.01");
    const original = await pdf("CONTRACT", id);
    const activation = { expectedVersion: draft.version, documentId: original.id };
    await assert.rejects(activateProjectContract(projectId, id, activation, pm), { code: "FORBIDDEN" });
    const foreign = await pdf("CONTRACT", id, sisterCompany);
    await assert.rejects(activateProjectContract(projectId, id, { ...activation, documentId: foreign.id }, admin), { code: "VALIDATION" });
    await activateProjectContract(projectId, id, activation, admin);
    assert.deepEqual(await activateProjectContract(projectId, id, activation, admin), { id });
    return { id, original };
  }

  it("segregates approval, preserves both PDFs, rounds signed deltas and applies each snapshot on its effective day", async () => {
    const { id, original } = await activatedContract();
    await assert.rejects(getProjectContract(projectId, id, sister), { code: "NOT_FOUND" });
    await assert.rejects(createProjectContract({ id: randomUUID(), projectId: otherProject, baseAmount: "1", currency: "USD", startDate: today, endDate: day(1) }, pm), { code: "FORBIDDEN" });
    const firstInput = { id: randomUUID(), reason: "Extensión de alcance", amountDelta: "-10.005", newEndDate: day(65), effectiveDate: day(-2) };
    await createContractAddendum(projectId, id, firstInput, owner);
    assert.deepEqual(await createContractAddendum(projectId, id, firstInput, owner), { id: firstInput.id });
    const item = async (key: string) => (await getProjectContract(projectId, id, admin)).addenda.find(row => row.id === key)!;
    const draft = await item(firstInput.id);
    assert.equal(draft.beforeAmount, "100.01");
    assert.equal(draft.afterAmount, "90.00");
    const submit = { action: "submit" as const, expectedVersion: draft.version };
    await transitionContractAddendum(projectId, id, draft.id, submit, owner);
    const review = await item(draft.id);
    await assert.rejects(transitionContractAddendum(projectId, id, draft.id, { action: "approve", expectedVersion: review.version }, owner), { code: "FORBIDDEN" });
    await transitionContractAddendum(projectId, id, draft.id, { action: "approve", expectedVersion: review.version }, admin);
    const ready = await item(draft.id);
    assert.equal((await getProjectContract(projectId, id, reader)).currentAmount, "100.01");
    const addendumPdf = await pdf("ADDENDUM", draft.id);
    await assert.rejects(transitionContractAddendum(projectId, id, draft.id, { action: "sign", documentId: original.id, expectedVersion: ready.version }, admin), { code: "VALIDATION" });
    const sign = { action: "sign" as const, documentId: addendumPdf.id, expectedVersion: ready.version };
    await Promise.all([transitionContractAddendum(projectId, id, draft.id, sign, admin), transitionContractAddendum(projectId, id, draft.id, sign, admin)]);
    const signed = await getProjectContract(projectId, id, reader);
    assert.equal(signed.baseAmount, "100.01"); assert.equal(signed.currentAmount, "90.00");
    assert.equal(signed.original?.id, original.id); assert.equal(signed.addenda[0]!.original?.id, addendumPdf.id);
    assert.equal(signed.endDate, day(30)); assert.equal(signed.currentEndDate, day(65));
    assert.equal(signed.history.filter(event => event.action === "addendum.signed").length, 1);
    await assert.rejects(transitionContractAddendum(projectId, id, draft.id, { action: "cancel", reason: "Cancelación común", expectedVersion: signed.addenda[0]!.version }, admin), { code: "CONFLICT" });

    const future = { id: randomUUID(), reason: "Cambio pactado a futuro", effectiveDate: day(5), amountDelta: "20.005" };
    await createContractAddendum(projectId, id, future, pm);
    for (const action of ["submit", "approve"] as const) {
      await transitionContractAddendum(projectId, id, future.id, { action, expectedVersion: (await item(future.id)).version }, action === "submit" ? pm : admin);
    }
    const futureOriginal = await pdf("ADDENDUM", future.id);
    await transitionContractAddendum(projectId, id, future.id, { action: "sign", expectedVersion: (await item(future.id)).version, documentId: futureOriginal.id }, admin);
    assert.equal((await getProjectContracts(projectId, reader)).rows.find(contract => contract.id === id)?.currentAmount, "90.00");
    const contract = await prisma.contract.findUniqueOrThrow({ where: { id } });
    const chain = await signedAddenda(prisma, contract);
    assert.deepEqual(chain.map(row => row.signedSequence), [1, 2]);
    assert.equal(effectiveTerms(contract, chain, day(4)).amount, "90.00");
    assert.equal(effectiveTerms(contract, chain, day(5)).amount, "110.01");
    assert.equal(contractStatusAt(contract, effectiveTerms(contract, chain, day(31)), day(31)), "ACTIVE");
    assert.equal(contractStatusAt(contract, effectiveTerms(contract, chain, day(66)), day(66)), "EXPIRED");
    const financial = await Promise.all([prisma.budget.count({ where: { tenantId } }), prisma.receivable.count({ where: { tenantId } }),
      prisma.accountMovement.count({ where: { tenantId } }), prisma.certification.count({ where: { tenantId } })]);
    assert.deepEqual(financial, [0, 0, 0, 0]);
  });

  it("rechecks the economic basis under lock, preserves a returned draft and never replaces a previously signed snapshot", async () => {
    const { id } = await activatedContract();
    const item = async (key: string) => (await getProjectContract(projectId, id, admin)).addenda.find(row => row.id === key)!;
    const proposals = [randomUUID(), randomUUID()];
    for (const key of proposals) {
      await createContractAddendum(projectId, id, { id: key, reason: "Ampliación " + key, effectiveDate: today, amountDelta: "5" }, pm);
      await transitionContractAddendum(projectId, id, key, { action: "submit", expectedVersion: (await item(key)).version }, pm);
      await transitionContractAddendum(projectId, id, key, { action: "return", reason: "Precisar el cambio", expectedVersion: (await item(key)).version }, admin);
      const returned = await item(key);
      const editor = key === proposals[0] ? admin : pm;
      await updateContractAddendum(projectId, id, key, { reason: "Plazo contractual revisado", effectiveDate: today, amountDelta: "7", expectedVersion: returned.version }, editor);
      await assert.rejects(transitionContractAddendum(projectId, id, key, { action: "submit", expectedVersion: returned.version }, pm), { code: "CONFLICT" });
      await transitionContractAddendum(projectId, id, key, { action: "submit", expectedVersion: (await item(key)).version }, pm);
      const review = await item(key);
      const approval = { action: "approve" as const, expectedVersion: review.version };
      if (editor === admin) {
        assert.equal(review.canApprove, false);
        await assert.rejects(transitionContractAddendum(projectId, id, key, approval, admin), { code: "FORBIDDEN" });
        await transitionContractAddendum(projectId, id, key, approval, owner);
      } else {
        assert.equal(review.canApprove, true, "devolver o revisar sin editar las condiciones permite aprobar");
        await transitionContractAddendum(projectId, id, key, approval, admin);
      }
    }
    const signatures = await Promise.all(proposals.map(async key => ({ action: "sign" as const, expectedVersion: (await item(key)).version, documentId: (await pdf("ADDENDUM", key)).id })));
    const results = await Promise.allSettled(proposals.map((key, i) => transitionContractAddendum(projectId, id, key, signatures[i]!, admin)));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const staleId = proposals[results.findIndex(result => result.status === "rejected")]!;
    const stale = await item(staleId);
    assert.match(stale.signatureConflict!, /condiciones aprobadas/);
    assert.equal(stale.canSign, false); assert.equal(stale.status, "APPROVED");
    await transitionContractAddendum(projectId, id, staleId, { action: "cancel", expectedVersion: stale.version, reason: "Nueva revisión del monto de partida" }, admin);
    await assert.rejects(createContractAddendum(projectId, id, { id: randomUUID(), reason: "Intercalada", amountDelta: "1", effectiveDate: day(-1) }, pm), /vigencia posterior/);
    const fresh = { id: randomUUID(), reason: "Nuevo plazo", amountDelta: "0", effectiveDate: today, newEndDate: day(90) };
    await createContractAddendum(projectId, id, fresh, pm);
    assert.equal((await item(fresh.id)).beforeAmount, "107.01");
    await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "CONTRACTS", isEnabled: false } });
    try { await assert.rejects(getProjectContract(projectId, id, admin), { code: "FORBIDDEN" }); }
    finally { await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "CONTRACTS" } }); }
  });

  it("allows a pending addendum to be withdrawn with its reason after the contract expires", async () => {
    const { id } = await activatedContract();
    const pending = { id: randomUUID(), effectiveDate: today, amountDelta: "10", reason: "Pendiente de revisión" };
    await createContractAddendum(projectId, id, pending, pm);
    const endEarly = { id: randomUUID(), reason: "Fin anticipado firmado", effectiveDate: day(-3), newEndDate: day(-1), amountDelta: "0" };
    await createContractAddendum(projectId, id, endEarly, pm);
    const item = async (key: string) => (await getProjectContract(projectId, id, admin)).addenda.find(row => row.id === key)!;
    for (const action of ["submit", "approve"] as const) {
      await transitionContractAddendum(projectId, id, endEarly.id, { action, expectedVersion: (await item(endEarly.id)).version }, action === "submit" ? pm : admin);
    }
    const original = await pdf("ADDENDUM", endEarly.id);
    await transitionContractAddendum(projectId, id, endEarly.id, { action: "sign", documentId: original.id, expectedVersion: (await item(endEarly.id)).version }, admin);
    const expired = await getProjectContract(projectId, id, pm);
    assert.equal(expired.status, "EXPIRED");
    assert.equal(expired.canCreateAddendum, false);
    const previousDraft = expired.addenda.find(row => row.id === pending.id)!;
    assert.equal(previousDraft.canSubmit, false); assert.equal(previousDraft.canCancel, true);
    await transitionContractAddendum(projectId, id, pending.id, { action: "cancel", reason: "Venció el contrato", expectedVersion: previousDraft.version }, pm);
    const closed = await getProjectContract(projectId, id, pm);
    assert.equal(closed.addenda.find(row => row.id === pending.id)?.status, "CANCELLED");
    assert.equal(closed.history.find(event => event.action === "addendum.cancelled")?.reason, "Venció el contrato");
  });
});
