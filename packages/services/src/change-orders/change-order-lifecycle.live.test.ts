import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { prisma } from "@bloqer/database";
import { getProjectRfi } from "../rfis/rfi.service";
import {
  activateProjectContract,
  createContractAddendum,
  createProjectContract,
  getProjectContract,
  transitionContractAddendum,
} from "../contracts/contract.service";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import type { ServiceContext } from "../types";
import {
  createProjectChangeOrder,
  getChangeOrderOptions,
  getProjectChangeOrder,
  transitionProjectChangeOrder,
  updateProjectChangeOrder,
} from "./change-order.service";

describe(
  "RFI, change order estimates and legal addenda on isolated SQL",
  {
    skip: process.env.BLOQER_AUDIT_LIVE !== "1",
    concurrency: false,
  },
  () => {
    const tenantId = randomUUID(),
      companyId = randomUUID(),
      projectId = randomUUID(),
      clientId = randomUUID(),
      budgetId = randomUUID();
    const rfiId = randomUUID(),
      itemA = randomUUID(),
      itemB = randomUUID();
    const actor = (roles: ServiceContext["roles"]): ServiceContext => ({
      tenantId,
      companyId,
      actorUserId: randomUUID(),
      roles,
    });
    const pm = actor(["PROJECT_MANAGER"]),
      otherPm = actor(["PROJECT_MANAGER"]),
      admin = actor(["ADMIN"]),
      owner = actor(["OWNER"]);
    const actors = [pm, otherPm, admin, owner];
    let verified = false,
      contractId = "";
    async function pdf(type: "CONTRACT" | "ADDENDUM", id: string) {
      const name = randomUUID() + ".pdf";
      return prisma.documentAttachment.create({
        data: {
          tenantId,
          companyId,
          projectId,
          linkedEntityType: type,
          linkedEntityId: id,
          originalFileName: name,
          fileName: name,
          mimeType: "application/pdf",
          sizeBytes: 11,
          storageProvider: "R2",
          status: "ACTIVE",
          contentSha256: "a".repeat(64),
          storageKey: "demo/" + name,
          category: "CONTRACT",
          uploadedBy: admin.actorUserId,
        },
      });
    }
    before(async () => {
      await assertAuditDatabaseIdentity(prisma);
      verified = true;
      await prisma.$transaction(async (tx) => {
        await tx.tenant.create({
          data: {
            id: tenantId,
            name: "Cambio de obra sintético",
            slug: "audit-co-" + tenantId,
            projectAccessMode: "MEMBERSHIP_SCOPED",
          },
        });
        await tx.company.create({ data: { id: companyId, tenantId, name: "Empresa demo de cambio" } });
        await tx.user.createMany({
          data: actors.map((c) => ({
            id: c.actorUserId,
            email: c.actorUserId + "@example.test",
            status: "ACTIVE",
          })),
        });
        await tx.userMembership.createMany({
          data: actors.map((c) => ({
            tenantId,
            companyId,
            userId: c.actorUserId,
            roles: c.roles,
            status: "ACTIVE",
          })),
        });
        await tx.contact.create({ data: { id: clientId, tenantId, legalName: "Cliente de obra de prueba" } });
        await tx.contactRole.create({ data: { tenantId, contactId: clientId, role: "CLIENT" } });
        await tx.project.create({
          data: {
            id: projectId,
            tenantId,
            companyId: null,
            clientContactId: clientId,
            code: "CO-TEST",
            name: "Obra de demostración",
            status: "ACTIVE",
          },
        });
        await tx.projectMembership.createMany({
          data: [pm, otherPm].map(({ actorUserId }) => ({ tenantId, projectId, userId: actorUserId })),
        });
        await tx.budget.create({
          data: {
            id: budgetId,
            tenantId,
            projectId,
            companyId: null,
            status: "CLOSED",
            name: "Base contractual de prueba",
            currency: "ARS",
            versionNumber: 1,
            totalCost: 100,
            totalSalePrice: 200,
          },
        });
        const items = [itemA, itemB];
        for (const [index, id] of items.entries()) {
          const node = await tx.wbsNode.create({
            data: { budgetId, type: "ITEM", code: "A." + index, name: "Partida de prueba " + index },
          });
          await tx.costItem.create({
            data: { id, budgetId, wbsNodeId: node.id, unit: "m2", quantity: "10", unitCostDirect: "11" },
          });
        }
        await tx.rfi.create({
          data: {
            id: rfiId,
            tenantId,
            companyId,
            projectId,
            subject: "Canalización del patio",
            description: "Definir el alcance",
            raisedByUserId: pm.actorUserId,
            raisedToUserId: owner.actorUserId,
            status: "ANSWERED",
            dueDate: new Date("2026-12-10"),
            response: "Cambiar trazado",
          },
        });
      });
      const created = await createProjectContract(
        {
          id: randomUUID(),
          projectId,
          currency: "USD",
          baseAmount: "1000.00",
          startDate: "2000-01-01",
          endDate: "2099-12-31",
        },
        pm,
      );
      contractId = created.id;
      const draft = await getProjectContract(projectId, contractId, admin);
      await activateProjectContract(
        projectId,
        contractId,
        { expectedVersion: draft.version, documentId: (await pdf("CONTRACT", contractId)).id },
        admin,
      );
    });
    after(async () => {
      if (!verified) return;
      await prisma.$transaction(
        async (tx) => {
          await tx.auditLog.deleteMany({ where: { tenantId } });
          await tx.addendum.deleteMany({ where: { tenantId } });
          await tx.changeOrderLine.deleteMany({ where: { tenantId } });
          await tx.changeOrder.deleteMany({ where: { tenantId } });
          await tx.contract.deleteMany({ where: { tenantId } });
          await tx.rfi.deleteMany({ where: { tenantId } });
          await tx.documentAttachment.deleteMany({ where: { tenantId } });
          await tx.costItem.deleteMany({ where: { budgetId } });
          await tx.wbsNode.deleteMany({ where: { budgetId } });
          await tx.budget.deleteMany({ where: { tenantId } });
          await tx.projectMembership.deleteMany({ where: { tenantId } });
          await tx.project.deleteMany({ where: { tenantId } });
          await tx.contactRole.deleteMany({ where: { tenantId } });
          await tx.contact.deleteMany({ where: { tenantId } });
          await tx.tenantModuleSetting.deleteMany({ where: { tenantId } });
          await tx.userMembership.deleteMany({ where: { tenantId } });
          await tx.company.deleteMany({ where: { tenantId } });
          await tx.tenant.delete({ where: { id: tenantId } });
          await tx.user.deleteMany({ where: { id: { in: actors.map(({ actorUserId }) => actorUserId) } } });
        },
        { timeout: 30_000 },
      );
    });
    const read = (id: string, ctx: ServiceContext = pm) => getProjectChangeOrder(projectId, id, ctx);
    const input = (id: string, contractual: boolean) => ({
      id,
      projectId,
      description: "Ajuste de canalización",
      sourceRfiId: rfiId,
      requiresAddendum: contractual,
      contractId: contractual ? contractId : null,
      currency: "ARS" as const,
      lines: [
        { costItemId: itemA, quantityDelta: "1.5000", estimatedUnitCost: "10.0100" },
        { costItemId: itemB, quantityDelta: "-0.5000", estimatedUnitCost: "0.0100" },
      ],
    });

    it("traces the same RFI to an operational close and to an independently signed addendum without moving budget or cash", async () => {
      const create = input(randomUUID(), true);
      assert.equal((await getChangeOrderOptions(projectId, pm)).currencies.join(","), "ARS");
      await Promise.all([createProjectChangeOrder(create, pm), createProjectChangeOrder(create, pm)]);
      const draft = await read(create.id);
      assert.equal(draft.estimatedCostDelta, "15.01");
      assert.equal(draft.currency, "ARS");
      assert.deepEqual(
        draft.lines.map((l) => [l.estimatedCostDelta, l.afterQuantity]),
        [
          ["15.02", "11.5000"],
          ["-0.01", "9.5000"],
        ],
      );
      assert.equal(draft.sourceRfi?.id, rfiId);
      assert.equal(draft.contract?.currency, "USD");
      assert.ok((await getProjectRfi(projectId, rfiId, pm)).changeOrders.some((c) => c.id === draft.id));
      await transitionProjectChangeOrder(projectId, draft.id, { action: "submit", expectedVersion: draft.version }, pm);
      const submitted = await read(draft.id, admin);
      const approve = { action: "approve" as const, expectedVersion: submitted.version };
      await assert.rejects(transitionProjectChangeOrder(projectId, draft.id, approve, pm), { code: "FORBIDDEN" });
      await Promise.all([
        transitionProjectChangeOrder(projectId, draft.id, approve, admin),
        transitionProjectChangeOrder(projectId, draft.id, approve, admin),
      ]);
      const approved = await read(draft.id);
      assert.equal(approved.canApply, false);
      await assert.rejects(
        transitionProjectChangeOrder(projectId, draft.id, { action: "apply", expectedVersion: approved.version }, pm),
        { code: "CONFLICT" },
      );
      const addendumInput = {
        id: randomUUID(),
        sourceChangeOrderId: draft.id,
        reason: "Precio negociado con el cliente",
        effectiveDate: "2020-01-01",
        amountDelta: "80.78",
      };
      await Promise.all([
        createContractAddendum(projectId, contractId, addendumInput, pm),
        createContractAddendum(projectId, contractId, addendumInput, pm),
      ]);
      const linked = await read(draft.id);
      assert.deepEqual(linked.addenda, [{ id: addendumInput.id, status: "DRAFT" }]);
      assert.equal(linked.canApply, true);
      await transitionProjectChangeOrder(projectId, draft.id, { action: "apply", expectedVersion: linked.version }, pm);
      const legal = async () =>
        (await getProjectContract(projectId, contractId, admin)).addenda.find((a) => a.id === addendumInput.id)!;
      assert.equal((await legal()).sourceChangeOrderId, draft.id);
      for (const action of ["submit", "approve"] as const) {
        await transitionContractAddendum(
          projectId,
          contractId,
          addendumInput.id,
          { action, expectedVersion: (await legal()).version },
          action === "submit" ? pm : admin,
        );
      }
      assert.equal((await getProjectContract(projectId, contractId, pm)).currentAmount, "1000.00");
      await transitionContractAddendum(
        projectId,
        contractId,
        addendumInput.id,
        {
          action: "sign",
          expectedVersion: (await legal()).version,
          documentId: (await pdf("ADDENDUM", addendumInput.id)).id,
        },
        admin,
      );
      const signed = await getProjectContract(projectId, contractId, pm);
      assert.equal(signed.currentAmount, "1080.78");
      assert.equal(signed.currency, "USD");
      assert.equal(signed.baseAmount, "1000.00");
      const closed = await read(draft.id);
      assert.equal(closed.estimatedCostDelta, "15.01");
      assert.equal(closed.status, "APPLIED");
      assert.equal(closed.addenda[0]?.status, "SIGNED");
      assert.equal(closed.history.filter((e) => e.action === "change_order.addendum_linked").length, 1);
      assert.equal(closed.history.filter((e) => e.action === "change_order.approved").length, 1);
      const withdrawn = await createContractAddendum(
        projectId,
        contractId,
        { ...addendumInput, id: randomUUID(), reason: "Proyecto de segunda adenda" },
        pm,
      );
      const withdrawal = (await getProjectContract(projectId, contractId, pm)).addenda.find(
        (a) => a.id === withdrawn.id,
      )!;
      await transitionContractAddendum(
        projectId,
        contractId,
        withdrawn.id,
        {
          action: "cancel",
          expectedVersion: withdrawal.version,
          reason: "Reemplazada antes de la firma",
        },
        pm,
      );
      const replacement = await createContractAddendum(
        projectId,
        contractId,
        { ...addendumInput, id: randomUUID(), reason: "Adenda de reemplazo" },
        pm,
      );
      const traced = await read(draft.id);
      assert.deepEqual(
        traced.addenda.map((item) => [item.id, item.status]),
        [
          [addendumInput.id, "SIGNED"],
          [withdrawn.id, "CANCELLED"],
          [replacement.id, "DRAFT"],
        ],
      );
      assert.equal((await getProjectContract(projectId, contractId, pm)).currentAmount, "1080.78");
      assert.equal(
        (await prisma.budget.findUniqueOrThrow({ where: { id: budgetId } })).totalSalePrice.toFixed(2),
        "200.00",
      );
      assert.equal((await prisma.costItem.findUniqueOrThrow({ where: { id: itemA } })).quantity.toFixed(4), "10.0000");
      assert.equal(await prisma.accountMovement.count({ where: { tenantId } }), 0);
    });

    it("allows zero-cost schedule changes, independent review of edited terms and reconsideration of a rejection", async () => {
      const start = input(randomUUID(), false);
      const original = { ...start, lines: [{ costItemId: itemA, quantityDelta: "0", estimatedUnitCost: "0" }] };
      await createProjectChangeOrder(original, pm);
      const draft = await read(original.id);
      const edit = {
        ...original,
        description: "Se reprograma el frente oeste sin costo estimado",
        expectedVersion: draft.version,
      };
      await updateProjectChangeOrder(projectId, draft.id, edit, admin);
      await assert.rejects(
        transitionProjectChangeOrder(projectId, draft.id, { action: "submit", expectedVersion: draft.version }, pm),
        { code: "CONFLICT" },
      );
      await transitionProjectChangeOrder(
        projectId,
        draft.id,
        { action: "submit", expectedVersion: (await read(draft.id)).version },
        pm,
      );
      const sent = await read(draft.id, admin);
      assert.equal(sent.canApprove, false);
      assert.equal(sent.estimatedCostDelta, "0.00");
      await assert.rejects(
        transitionProjectChangeOrder(projectId, draft.id, { action: "approve", expectedVersion: sent.version }, admin),
        { code: "FORBIDDEN" },
      );
      await transitionProjectChangeOrder(
        projectId,
        draft.id,
        { action: "reject", reason: "Indicar el nuevo plazo", expectedVersion: sent.version },
        owner,
      );
      const rejected = await read(draft.id);
      assert.equal(rejected.status, "REJECTED");
      assert.equal(
        rejected.history.find((e) => e.action === "change_order.rejected")?.reason,
        "Indicar el nuevo plazo",
      );
      await transitionProjectChangeOrder(
        projectId,
        draft.id,
        { action: "revise", expectedVersion: rejected.version },
        pm,
      );
      await transitionProjectChangeOrder(
        projectId,
        draft.id,
        { action: "submit", expectedVersion: (await read(draft.id)).version },
        pm,
      );
      const managerView = await read(draft.id, otherPm);
      assert.equal(managerView.requiresAddendum, false);
      assert.equal(managerView.status, "SUBMITTED");
      assert.equal(managerView.canApprove, false);
      const approval = { action: "approve" as const, expectedVersion: managerView.version };
      await assert.rejects(transitionProjectChangeOrder(projectId, draft.id, approval, otherPm), { code: "FORBIDDEN" });
      const ownerView = await read(draft.id, owner);
      assert.equal(ownerView.canApprove, true);
      assert.equal(ownerView.version, managerView.version);
      await transitionProjectChangeOrder(projectId, draft.id, approval, owner);
      assert.equal((await read(draft.id)).status, "APPROVED");
      await transitionProjectChangeOrder(
        projectId,
        draft.id,
        { action: "apply", expectedVersion: (await read(draft.id)).version },
        pm,
      );
      const applied = await read(draft.id);
      assert.equal(applied.status, "APPLIED");
      assert.deepEqual(applied.addenda, []);
    });
  },
);
