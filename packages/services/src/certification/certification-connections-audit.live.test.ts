/** AG-08 connections: maintained SQL tests, isolated identity guard, and owned fixture cleanup. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, after, describe, it } from "node:test";
import * as XLSX from "xlsx";
import { Prisma, prisma } from "@bloqer/database";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { withSyntheticStorageObjects } from "../testing/storage-signing-fixture";
import { initiateDocumentUpload } from "../documents/document.service";
import { clearProjectAccessModeCache } from "../security/access";
import { updateProject } from "../project/project.service";
import { ServiceError, type ServiceContext } from "../types";
import {
  getWbsSubcontractBudgetHints,
  getWbsIdsWithActiveSubcontract,
} from "../reports/budget-variance.service";
import {
  deleteCertificationDraft,
  getProjectCertificationMode,
  setProjectCertificationMode,
} from "./certification-settings.service";
import {
  getCertificationById,
  createCertification,
  updateCertification,
  issueCertification,
  approveCertification,
  cancelCertification,
} from "./certification.service";
import { saveCertificationMeasurement } from "./certification-measurement";
import {
  listContractLinkCandidates,
  listContractSheetOptions,
  listContractSheets,
  publishContractSheet,
} from "./contract-sheet.service";
import { getProjectContract, transitionContractAddendum } from "../contracts/contract.service";
import {
  getContractMeasurementSheet,
  saveContractMeasurement,
} from "./contract-measurement.service";
import { getAccountBalance } from "../treasury/balance.service";
import { getProjectCashFlowReport } from "../project-cash-flow/project-cash-flow.service";
import {
  getProjectCashFlowSnapshot,
  getProjectCashProjectionReport,
} from "../reports/project-cash-projection.service";
import { getProjectCashPositionProjection } from "../project-cash-flow/project-cash-position-projection.service";
import { getConsolidatedCashProjectionReport } from "../reports/consolidated-cash-projection.service";
import { getCertificationEvolutionReport } from "../reports/certification-evolution.service";
import { getProjectProgressReport } from "../reports/project-progress.service";
import { getProjectProfitabilityReport } from "../reports/project-profitability.service";
import { getProjectCostControl } from "../cost-control/cost-control.service";
import {
  cancelSalesInvoice,
  createInvoiceFromCertification,
  createSalesInvoice,
  issueSalesInvoice,
  getActiveInvoiceForCertification,
} from "../ar/sales-invoice.service";
import {
  createSalesCreditNoteFromInvoice,
  createSalesDebitNoteFromInvoice,
  issueSalesCreditNote,
  issueSalesDebitNote,
} from "../ar/credit-debit-note.service";
import { createCollection } from "../treasury/collection.service";
import { registerArSale } from "../ar/register-ar-sale.service";
import { registerArIncome } from "../ar/register-ar-income.service";
import { reviewContractMeasurementImport } from "./contract-sheet-import";

const denied = (e: unknown) =>
  e instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND"].includes(e.code);
const conflict = (e: unknown) => e instanceof ServiceError && e.code === "CONFLICT";
const invalid = (e: unknown) => e instanceof ServiceError && e.code === "VALIDATION";
const live = process.env.BLOQER_AUDIT_LIVE === "1";
describe(
  "AG-08 certification and subcontract connections on isolated SQL",
  { skip: !live, concurrency: false },
  () => {
    const tenantId = randomUUID(),
      foreignTenantId = randomUUID(),
      companyId = randomUUID(),
      otherCompanyId = randomUUID(),
      actorId = randomUUID(),
      globalActorId = randomUUID(),
      pmId = randomUUID(),
      clientId = randomUUID();
    const ctx: ServiceContext = { tenantId, companyId, actorUserId: actorId, roles: ["OWNER"] };
    const global: ServiceContext = { ...ctx, companyId: null, actorUserId: globalActorId };
    const pm: ServiceContext = { ...ctx, actorUserId: pmId, roles: ["PROJECT_MANAGER"] };
    const date = "2026-11-05",
      day = new Date(date + "T00:00:00Z");
    let verified = false,
      sequence = 9000;
    before(async () => {
      await assertAuditDatabaseIdentity(prisma);
      verified = true;
      clearProjectAccessModeCache();
      await prisma.$transaction(
        async (tx) => {
          await tx.tenant.createMany({
            data: [tenantId, foreignTenantId].map((id) => ({
              id,
              name: "Synthetic AG08 connection",
              slug: "audit-connection-" + id,
              projectAccessMode: "MEMBERSHIP_SCOPED" as const,
            })),
          });
          await tx.company.createMany({
            data: [
              { id: companyId, tenantId, name: "Synthetic connection A" },
              { id: otherCompanyId, tenantId, name: "Synthetic connection B" },
            ],
          });
          await tx.user.createMany({
            data: [actorId, globalActorId, pmId].map((id) => ({
              id,
              email: "audit-connection-" + id + "@example.test",
              status: "ACTIVE" as const,
            })),
          });
          await tx.userMembership.createMany({
            data: [
              { tenantId, companyId, userId: actorId, roles: ["OWNER"] },
              { tenantId, companyId: null, userId: globalActorId, roles: ["OWNER"] },
              { tenantId, companyId, userId: pmId, roles: ["PROJECT_MANAGER"] },
            ],
          });
          await tx.contact.create({
            data: {
              id: clientId,
              tenantId,
              legalName: "Synthetic connection counterparty",
              roles: {
                create: [
                  { tenantId, role: "CLIENT" },
                  { tenantId, role: "SUBCONTRACTOR" },
                ],
              },
            },
          });
          await tx.tenantModuleSetting.create({
            data: { tenantId, moduleKey: "ACCOUNTING", isEnabled: false },
          });
        },
        { timeout: 30_000 },
      );
    });
    after(async () => {
      clearProjectAccessModeCache();
      if (!verified) return;
      try {
        await prisma.$transaction(
          async (tx) => {
            await tx.emailDeliveryLog.deleteMany({ where: { tenantId } });
            await tx.notification.deleteMany({ where: { tenantId } });
            await tx.accountMovement.deleteMany({ where: { tenantId } });
            await tx.collection.deleteMany({ where: { tenantId } });
            await tx.receivableCreditApplication.deleteMany({ where: { tenantId } });
            await tx.receivable.deleteMany({ where: { tenantId } });
            await tx.salesInvoiceLine.deleteMany({ where: { invoice: { tenantId } } });
            await tx.salesInvoice.deleteMany({ where: { tenantId } });
            await tx.certificationLine.deleteMany({ where: { certification: { tenantId } } });
            await tx.certification.deleteMany({ where: { tenantId } });
            await tx.contractSheetLink.deleteMany({ where: { tenantId } });
            await tx.contractSheetItem.deleteMany({ where: { tenantId } });
            await tx.contractSheet.deleteMany({ where: { tenantId } });
            await tx.jobsiteLogProgress.deleteMany({ where: { jobsiteLog: { tenantId } } });
            await tx.jobsiteLog.deleteMany({ where: { tenantId } });
            await tx.addendum.deleteMany({ where: { tenantId } });
            await tx.contract.deleteMany({ where: { tenantId } });
            await tx.documentAttachment.deleteMany({ where: { tenantId } });
            await tx.documentFolder.deleteMany({ where: { tenantId } });
            await tx.subcontractLine.deleteMany({ where: { subcontract: { tenantId } } });
            await tx.subcontract.deleteMany({ where: { tenantId } });
            await tx.costAnalysisLine.deleteMany({ where: { budget: { tenantId } } });
            await tx.costItem.deleteMany({ where: { budget: { tenantId } } });
            await tx.wbsNode.deleteMany({ where: { budget: { tenantId } } });
            await tx.budgetSettings.deleteMany({ where: { budget: { tenantId } } });
            await tx.budget.deleteMany({ where: { tenantId } });
            await tx.auditLog.deleteMany({ where: { tenantId } });
            await tx.projectMembership.deleteMany({ where: { tenantId } });
            await tx.project.deleteMany({ where: { tenantId } });
            await tx.treasuryAccount.deleteMany({ where: { tenantId } });
            await tx.period.deleteMany({ where: { tenantId } });
            await tx.contactRole.deleteMany({ where: { tenantId } });
            await tx.contact.deleteMany({ where: { tenantId } });
            await tx.userMembership.deleteMany({ where: { tenantId } });
            await tx.tenantModuleSetting.deleteMany({ where: { tenantId } });
            await tx.company.deleteMany({ where: { tenantId } });
            await tx.tenant.deleteMany({ where: { id: { in: [tenantId, foreignTenantId] } } });
            await tx.user.deleteMany({ where: { id: { in: [actorId, globalActorId, pmId] } } });
          },
          { timeout: 60_000 },
        );
      } finally {
        await prisma.$disconnect();
      }
    });

    async function scope(
      options: {
        mode?: "BLOQER" | "OFFICIAL" | null;
        currency?: string;
        companyId?: string | null;
        price?: string;
        projectId?: string;
        parentBudgetId?: string;
        version?: number;
      } = {},
    ) {
      const project = options.projectId
        ? await prisma.project.findUniqueOrThrow({ where: { id: options.projectId } })
        : await prisma.project.create({
            data: {
              tenantId,
              companyId: null,
              clientContactId: clientId,
              name: "Synthetic connection project",
              certificationMode: options.mode === undefined ? "BLOQER" : options.mode,
              code: randomUUID(),
              country: "AR",
              status: "ACTIVE",
            },
          });
      const budget = await prisma.budget.create({
        data: {
          tenantId,
          companyId: options.companyId ?? null,
          projectId: project.id,
          parentBudgetId: options.parentBudgetId ?? null,
          name: "Synthetic connection budget",
          versionNumber: options.version ?? 1,
          currency: options.currency ?? "ARS",
          status: "APPROVED",
        },
      });
      const node = await prisma.wbsNode.create({
        data: {
          budgetId: budget.id,
          type: "ITEM",
          code: String(options.version ?? 1),
          name: "Synthetic connection item",
          costItem: {
            create: {
              budgetId: budget.id,
              unit: "m2",
              quantity: "10",
              unitSalePrice: options.price ?? "100",
              totalSalePrice: "1000",
              unitCostDirect: "10",
              totalCostDirect: "100",
              analysisLines: {
                create: {
                  budgetId: budget.id,
                  category: "SUBCONTRACT",
                  description: "Synthetic outsourced resource",
                  unit: "m2",
                  coefficient: 1,
                  unitCost: "17.1234",
                  totalCost: "17.1234",
                },
              },
            },
          },
        },
        include: { costItem: { include: { analysisLines: true } } },
      });
      clearProjectAccessModeCache();
      return { project, budget, node };
    }
    type Scope = Awaited<ReturnType<typeof scope>>;
    async function signedDocument(
      projectId: string,
      linkedEntityType: "CONTRACT" | "ADDENDUM" | "CERTIFICATION",
      linkedEntityId: string,
    ) {
      const fileName = randomUUID() + ".pdf";
      return prisma.documentAttachment.create({
        data: {
          tenantId,
          companyId,
          projectId,
          linkedEntityType,
          linkedEntityId,
          fileName,
          originalFileName: fileName,
          mimeType: "application/pdf",
          sizeBytes: 9,
          storageProvider: "R2",
          status: "ACTIVE",
          storageKey: "demo/" + fileName,
          category: "CONTRACT",
          contentSha256: "a".repeat(64),
          uploadedBy: actorId,
        },
      });
    }
    async function contractualScope(shared = false, baseAmount = "200.00") {
      const s = await scope({ mode: "OFFICIAL", companyId: shared ? null : companyId });
      const projectId = s.project.id,
        budgetId = s.budget.id,
        contractId = randomUUID();
      const original = await signedDocument(projectId, "CONTRACT", contractId);
      await prisma.contract.create({
        data: {
          id: contractId,
          tenantId,
          companyId,
          projectId,
          clientContactId: clientId,
          baseAmount,
          currency: "ARS",
          startDate: new Date("2026-01-01"),
          endDate: new Date("2099-12-31"),
          createdByUserId: actorId,
          status: "ACTIVE",
          activatedAt: day,
          activatedByUserId: actorId,
          originalDocumentId: original.id,
        },
      });
      // Only one item maps to the operational budget. The other has a repeating unit price.
      const items = [
        {
          code: "13.10",
          name: "Tendido adjudicado",
          unit: "ml",
          quantity: "999",
          incidencePct: "80",
          amount: "160.00",
        },
        {
          code: "13.1",
          name: "Tablero",
          unit: "un",
          quantity: "1",
          incidencePct: "20",
          amount: "40.00",
          wbsNodeIds: [s.node.id],
        },
      ];
      return {
        ...s,
        input: { projectId, budgetId, contractId, items },
        period: { projectId, budgetId, periodStart: date, periodEnd: date },
      };
    }
    async function proposedMeasurement(
      certificationId: string,
      periodPct: string,
      physicalPct: string,
    ) {
      const sheet = await getContractMeasurementSheet(certificationId, ctx);
      const item = sheet.rows.find((row) => row.code === "13.10");
      assert.ok(item);
      return {
        certificationId,
        expectedRevision: sheet.revision,
        rows: [
          {
            contractItemId: item.contractItemId,
            included: true as const,
            previousPct: item.previousPct,
            periodPct,
            physicalPct,
          },
        ],
      };
    }
    async function approved(s: Scope, context: ServiceContext = ctx) {
      const cert = await createCertification(
        { projectId: s.project.id, budgetId: s.budget.id, periodStart: date, periodEnd: date },
        context,
      );
      await saveCertificationMeasurement(
        {
          certificationId: cert.id,
          rows: [{ wbsNodeId: s.node.id, included: true, currentQty: "1", physicalPct: "10" }],
        },
        context,
      );
      await issueCertification(cert.id, context);
      await approveCertification(cert.id, context);
      return cert.id;
    }
    const fromInput = (certificationId: string, currency = "ARS") => ({
      certificationId,
      issueDate: date,
      dueDate: date,
      taxRate: "0",
      iibbPerceptionRate: "0",
      invoiceLetter: "B" as const,
      ...(currency === "ARS" ? {} : { fxRate: "1000.123456" }),
    });
    async function billed(s: Scope) {
      const certId = await approved(s),
        inv = await createInvoiceFromCertification(fromInput(certId, s.budget.currency), ctx);
      await issueSalesInvoice(inv.id, ctx, s.project.id);
      return {
        certId,
        inv,
        receivable: await prisma.receivable.findUniqueOrThrow({
          where: { salesInvoiceId: inv.id },
        }),
      };
    }
    async function account(currency = "ARS") {
      return prisma.treasuryAccount.create({
        data: {
          tenantId,
          companyId,
          name: `Synthetic settlement account ${randomUUID()}`,
          type: "BANK",
          currency,
        },
      });
    }
    async function collect(receivableId: string, projectId: string, accountId: string) {
      return createCollection(
        {
          receivableId,
          accountId,
          collectionDate: date,
          collectFullBalance: true,
          reference: null,
          idempotencyKey: randomUUID(),
        },
        ctx,
        projectId,
      );
    }
    const noteInput = (parentSalesInvoiceId: string, amount: string) => ({
      parentSalesInvoiceId,
      issueDate: date,
      dueDate: date,
      lines: [
        {
          description: "Synthetic fiscal correction",
          quantity: "1",
          unitPrice: amount,
          taxRate: "0",
          discountPct: "0",
        },
      ],
    });
    async function failAudit(work: () => Promise<unknown>) {
      const original = prisma.$transaction,
        transaction = original.bind(prisma);
      prisma.$transaction = (async (
        fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options: object,
      ) =>
        transaction(async (tx) => {
          const delegate = new Proxy(tx.auditLog, {
            get(target, key) {
              return key === "create"
                ? async () => {
                    throw Error("synthetic connection audit failure");
                  }
                : Reflect.get(target, key);
            },
          });
          return fn(
            new Proxy(tx, {
              get(target, key) {
                return key === "auditLog" ? delegate : Reflect.get(target, key);
              },
            }),
          );
        }, options)) as typeof prisma.$transaction;
      try {
        await assert.rejects(work, /synthetic connection audit failure/);
      } finally {
        prisma.$transaction = original;
      }
    }
    async function afterPreflight<T>(work: () => Promise<T>, change: () => Promise<unknown>) {
      const original = prisma.$transaction,
        transaction = original.bind(prisma);
      let first = true;
      prisma.$transaction = (async (
        fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options: object,
      ) => {
        if (first) {
          first = false;
          await change();
        }
        return transaction(fn, options);
      }) as typeof prisma.$transaction;
      try {
        return await work();
      } finally {
        prisma.$transaction = original;
      }
    }

    it("D-169 requires administration before the first draft and blocks cross-budget changes", async () => {
      const s = await scope({ mode: null });
      const projectId = s.project.id;
      await prisma.projectMembership.create({ data: { tenantId, projectId, userId: pmId } });
      assert.equal((await getProjectCertificationMode(projectId, pm)).canManage, false);
      const config = { projectId, mode: "BLOQER" as const, expectedMode: null };
      const period = { projectId, budgetId: s.budget.id, periodStart: date, periodEnd: date };
      await assert.rejects(() => createCertification(period, ctx), conflict);
      await assert.rejects(() => setProjectCertificationMode(config, pm), denied);
      await assert.rejects(
        () => setProjectCertificationMode(config, { ...pm, roles: ["ADMIN"] }),
        denied,
      );
      await assert.rejects(
        () => setProjectCertificationMode(config, { ...ctx, companyId: otherCompanyId }),
        denied,
      );
      await assert.rejects(() =>
        updateProject(
          projectId,
          { name: "Invalid", certificationMode: "BLOQER" } as Parameters<typeof updateProject>[1],
          ctx,
        ),
      );
      await failAudit(() => setProjectCertificationMode(config, ctx));
      assert.equal((await getProjectCertificationMode(projectId, ctx)).mode, null);
      await setProjectCertificationMode(config, ctx);
      await setProjectCertificationMode(config, ctx);
      assert.equal(
        await prisma.auditLog.count({
          where: { tenantId, projectId, action: "certification.mode_changed" },
        }),
        1,
      );
      await assert.rejects(
        () => setProjectCertificationMode({ ...config, mode: "OFFICIAL" }, ctx),
        conflict,
      );
      const draft = await createCertification(period, ctx);
      const switchMode = () =>
        setProjectCertificationMode({ projectId, mode: "OFFICIAL", expectedMode: "BLOQER" }, ctx);
      await assert.rejects(switchMode, conflict);
      await cancelCertification(draft.id, ctx);
      await switchMode();
      const extra = await scope({ projectId, parentBudgetId: s.budget.id, version: 2 });
      await assert.rejects(() => createCertification(period, ctx), conflict);
      await assert.rejects(
        () => createCertification({ ...period, budgetId: extra.budget.id }, ctx),
        conflict,
      );
      assert.equal((await getProjectCertificationMode(projectId, ctx)).mode, "OFFICIAL");
    });
    it("D-169 serializes the first draft with an administrator changing the mode", async () => {
      const s = await scope({ mode: null });
      const projectId = s.project.id;
      const admin: ServiceContext = { ...pm, roles: ["ADMIN"] };
      const where = { tenantId, userId: pmId };
      await prisma.userMembership.updateMany({ where, data: { roles: ["ADMIN"] } });
      try {
        await setProjectCertificationMode({ projectId, mode: "BLOQER", expectedMode: null }, admin);
        const race = await Promise.allSettled([
          createCertification(
            { projectId, budgetId: s.budget.id, periodStart: date, periodEnd: date },
            ctx,
          ),
          setProjectCertificationMode(
            { projectId, mode: "OFFICIAL", expectedMode: "BLOQER" },
            admin,
          ),
        ]);
        assert.equal(race.filter((result) => result.status === "fulfilled").length, 1);
        assert.ok(race.some((result) => result.status === "rejected" && conflict(result.reason)));
        const state = await getProjectCertificationMode(projectId, admin);
        assert.equal(state.canManage, true);
        assert.equal(state.conflictingDrafts, false);
        assert.equal(state.mode, state.hasDrafts ? "BLOQER" : "OFFICIAL");
        if (!state.hasDrafts) {
          await setProjectCertificationMode(
            { projectId, mode: "BLOQER", expectedMode: "OFFICIAL" },
            admin,
          );
          await createCertification(
            { projectId, budgetId: s.budget.id, periodStart: date, periodEnd: date },
            ctx,
          );
        }
        const draft = await prisma.certification.findFirstOrThrow({
          where: { tenantId, projectId },
        });
        await deleteCertificationDraft(
          {
            projectId,
            certificationId: draft.id,
            expectedRevision: draft.updatedAt.toISOString(),
            acknowledgeNotes: false,
          },
          admin,
        );
        assert.equal(await prisma.certification.count({ where: { tenantId, projectId } }), 0);
      } finally {
        await prisma.userMembership.updateMany({ where, data: { roles: ["PROJECT_MANAGER"] } });
      }
    });
    it("D-169 preserves a legacy empty draft until reviewed, audits deletion and reuses only the available number", async () => {
      const s = await scope({ mode: null });
      const projectId = s.project.id;
      const period = { projectId, budgetId: s.budget.id, periodStart: date, periodEnd: date };
      const legacy = await prisma.certification.create({
        data: {
          ...period,
          periodStart: day,
          periodEnd: day,
          number: 1,
          tenantId,
          companyId,
          internalNotes: "private synthetic notes",
        },
      });
      const config = { projectId, expectedMode: null, mode: "OFFICIAL" as const };
      const draft = await getCertificationById(legacy.id, ctx);
      assert.equal(draft.draftControls?.deletion?.hasNotes, true);
      assert.equal(draft.draftControls?.blocked, true);
      assert.equal((await getProjectCertificationMode(projectId, ctx)).mode, null);
      await assert.rejects(() => setProjectCertificationMode(config, ctx), conflict);
      const input = {
        projectId,
        certificationId: legacy.id,
        expectedRevision: legacy.updatedAt.toISOString(),
        acknowledgeNotes: true,
      };
      await assert.rejects(() => deleteCertificationDraft(input, pm), denied);
      await assert.rejects(
        () => deleteCertificationDraft(input, { ...pm, roles: ["OWNER"] }),
        denied,
      );
      await assert.rejects(
        () => deleteCertificationDraft({ ...input, acknowledgeNotes: false }, ctx),
        invalid,
      );
      await assert.rejects(
        () => deleteCertificationDraft({ ...input, expectedRevision: day.toISOString() }, ctx),
        conflict,
      );
      const other = await scope();
      await assert.rejects(() =>
        deleteCertificationDraft({ ...input, projectId: other.project.id }, ctx),
      );
      await failAudit(() => deleteCertificationDraft(input, ctx));
      assert.ok(await prisma.certification.findUnique({ where: { id: legacy.id } }));
      const deletes = await Promise.allSettled([
        deleteCertificationDraft(input, ctx),
        deleteCertificationDraft(input, ctx),
      ]);
      assert.equal(deletes.filter((r) => r.status === "fulfilled").length, 1);
      const logs = await prisma.auditLog.findMany({
        where: { tenantId, projectId, entityId: legacy.id, action: "certification.draft_deleted" },
      });
      assert.equal(logs.length, 1);
      assert.doesNotMatch(JSON.stringify(logs), /private synthetic notes/);
      await setProjectCertificationMode(config, ctx);
      await setProjectCertificationMode(
        { ...config, mode: "BLOQER", expectedMode: "OFFICIAL" },
        ctx,
      );
      const next = await createCertification(period, ctx);
      assert.equal(next.code, "CERT-001");
      assert.notEqual(next.id, legacy.id);
      await cancelCertification(next.id, ctx);
      assert.equal((await createCertification(period, ctx)).code, "CERT-002");
    });
    it("D-169 refuses a line even at zero, an amount without lines, issue history and any linked document", async () => {
      const s = await scope({ price: "1" });
      const projectId = s.project.id;
      const make = () =>
        createCertification(
          { projectId, budgetId: s.budget.id, periodStart: date, periodEnd: date },
          ctx,
        );
      async function remove(id: string) {
        const cert = await prisma.certification.findUniqueOrThrow({ where: { id } });
        return deleteCertificationDraft(
          {
            projectId,
            certificationId: id,
            expectedRevision: cert.updatedAt.toISOString(),
            acknowledgeNotes: true,
          },
          ctx,
        );
      }
      const draft = await make();
      await saveCertificationMeasurement(
        {
          certificationId: draft.id,
          rows: [{ wbsNodeId: s.node.id, included: true, currentQty: "0.0001", physicalPct: "1" }],
        },
        ctx,
      );
      assert.equal((await getCertificationById(draft.id, ctx)).totalAmount, "0.00");
      await assert.rejects(() => remove(draft.id), conflict);
      const amount = await make();
      await prisma.certification.update({
        where: { id: amount.id },
        data: { totalAmount: "0.01" },
      });
      await assert.rejects(() => remove(amount.id), conflict);
      const withDoc = await make();
      await assert.rejects(
        () =>
          afterPreflight(
            () => remove(withDoc.id),
            () => signedDocument(projectId, "CERTIFICATION", withDoc.id),
          ),
        conflict,
      );
      assert.ok((await getCertificationById(withDoc.id, ctx)).draftControls?.deletion?.reason);
      const withInvoice = await make();
      await prisma.salesInvoice.create({
        data: {
          tenantId,
          projectId,
          companyId,
          clientContactId: clientId,
          number: ++sequence,
          certificationId: withInvoice.id,
          issueDate: day,
          dueDate: day,
          status: "CANCELLED",
        },
      });
      await assert.rejects(() => remove(withInvoice.id), conflict);
      const issued = await approved(s);
      await assert.rejects(() => remove(issued), conflict);
      await cancelCertification(issued, ctx, "Synthetic cancellation after issue");
      await assert.rejects(() => remove(issued), conflict);
      await prisma.project.update({ where: { id: projectId }, data: { certificationMode: null } });
      const prior = await getProjectCertificationMode(projectId, ctx);
      assert.equal(prior.mode, "BLOQER");
      assert.ok(prior.locked);
    });
    it("D-169 protects pending attachments and prevents uploads to a concurrently deleted draft", async () => {
      const s = await scope();
      const projectId = s.project.id;
      const make = () =>
        createCertification(
          { projectId, budgetId: s.budget.id, periodStart: date, periodEnd: date },
          ctx,
        );
      const upload = (id: string) =>
        initiateDocumentUpload(
          {
            projectId,
            linkedEntityType: "CERTIFICATION",
            linkedEntityId: id,
            originalFileName: "medicion.pdf",
            mimeType: "application/pdf",
            category: "CERTIFICATE",
            idempotencyKey: randomUUID(),
            sizeBytes: 12,
          },
          ctx,
        );
      const remove = (cert: Awaited<ReturnType<typeof make>>) =>
        deleteCertificationDraft(
          {
            projectId,
            certificationId: cert.id,
            expectedRevision: cert.updatedAt.toISOString(),
            acknowledgeNotes: false,
          },
          ctx,
        );
      await withSyntheticStorageObjects(async () => {
        const first = await make();
        assert.equal((await upload(first.id)).status, "UPLOADING");
        await assert.rejects(() => remove(first), conflict);
        const second = await make();
        await assert.rejects(
          () =>
            afterPreflight(
              () => upload(second.id),
              () => remove(second),
            ),
          { code: "NOT_FOUND" },
        );
        assert.equal(await prisma.certification.count({ where: { tenantId, id: second.id } }), 0);
        assert.equal(
          await prisma.documentAttachment.count({
            where: { tenantId, projectId, linkedEntityId: second.id },
          }),
          0,
        );
      });
    });
    it("D-169 defaults the evolution report to the approved budget with an official sheet", async () => {
      const s = await contractualScope();
      const projectId = s.project.id;
      const extra = await scope({ projectId, parentBudgetId: s.budget.id, version: 2, companyId });
      await publishContractSheet(
        {
          ...s.input,
          budgetId: extra.budget.id,
          items: s.input.items.map((row) => ({ ...row, wbsNodeIds: [] })),
        },
        ctx,
      );
      const report = await getCertificationEvolutionReport(projectId, {}, ctx);
      assert.equal(report.type, "REPORT");
      assert.equal(report.budgetId, extra.budget.id);
      assert.equal(report.budgetTotalSale, "200.00");
    });
    it("D-169 never mixes historical sheets and the quote of a child budget", async () => {
      const s = await contractualScope();
      const projectId = s.project.id;
      const extra = await scope({ projectId, parentBudgetId: s.budget.id, version: 2 });
      const { id: contractSheetId } = await publishContractSheet(s.input, ctx);
      await prisma.project.update({ where: { id: projectId }, data: { certificationMode: null } });
      assert.equal((await getProjectCertificationMode(projectId, ctx)).mode, "OFFICIAL");
      await assert.rejects(
        () => createCertification({ ...s.period, budgetId: extra.budget.id }, ctx),
        conflict,
      );
      const progress = await getProjectProgressReport(projectId, { dateTo: date }, ctx);
      assert.equal(progress.type, "REPORT");
      assert.equal(progress.financial.budgetSale, "200.00");
      assert.equal(progress.financial.budgetCost, "200.00");
      assert.equal(progress.rows.find((row) => row.budgetId === extra.budget.id)?.budgetSale, null);
      await assert.rejects(
        () => getCertificationEvolutionReport(projectId, { budgetId: extra.budget.id }, ctx),
        conflict,
      );
      await assert.rejects(
        () =>
          setProjectCertificationMode({ projectId, mode: "BLOQER", expectedMode: "OFFICIAL" }, ctx),
        conflict,
      );
      await prisma.certification.create({
        data: {
          projectId,
          tenantId,
          companyId,
          budgetId: extra.budget.id,
          periodStart: day,
          periodEnd: day,
          number: 1,
          status: "ISSUED",
          issueDate: day,
        },
      });
      const mixed = await getProjectCertificationMode(projectId, ctx);
      assert.ok(mixed.mixed);
      assert.equal(mixed.mode, null);
      await assert.rejects(
        () => createCertification({ ...s.period, contractSheetId }, ctx),
        conflict,
      );
      assert.equal(await prisma.certification.count({ where: { projectId, tenantId } }), 1);
    });
    it("keeps the project client when a sheet was published while editing a shared work", async () => {
      const s = await contractualScope(true);
      const other = await prisma.contact.create({
        data: {
          tenantId,
          legalName: "Synthetic replacement customer",
          roles: { create: { tenantId, role: "CLIENT" } },
        },
      });
      const changeClient = () => updateProject(s.project.id, { clientContactId: other.id }, ctx);
      await assert.rejects(
        () => afterPreflight(changeClient, () => publishContractSheet(s.input, ctx)),
        (error) => conflict(error) && /planilla contractual publicada/.test(String(error)),
      );
      const observed = await prisma.project.findUniqueOrThrow({ where: { id: s.project.id } });
      assert.equal(observed.clientContactId, clientId);
      assert.equal((await listContractSheets(s.project.id, s.budget.id, ctx)).length, 1);
      const renamed = await updateProject(
        s.project.id,
        { clientContactId: clientId, name: "Same customer" },
        ctx,
      );
      assert.equal(renamed.name, "Same customer");
      const ordinary = await scope();
      const changed = await updateProject(ordinary.project.id, { clientContactId: other.id }, ctx);
      assert.equal(changed.clientContactId, other.id);
    });
    it("blocks new certification invoices when the source is disabled without freezing existing AR", async () => {
      const s = await scope();
      const { receivable } = await billed(s);
      const bank = await account();
      const pending = await approved(await scope());
      const invoice = () => createInvoiceFromCertification(fromInput(pending), ctx);
      try {
        await assert.rejects(
          () =>
            afterPreflight(invoice, () =>
              prisma.tenantModuleSetting.create({
                data: { tenantId, moduleKey: "CERTIFICATIONS", isEnabled: false },
              }),
            ),
          denied,
        );
        await assert.rejects(invoice, denied);
        assert.equal(
          await prisma.salesInvoice.count({ where: { tenantId, certificationId: pending } }),
          0,
        );
        await collect(receivable.id, s.project.id, bank.id);
        const settled = await prisma.receivable.findUniqueOrThrow({ where: { id: receivable.id } });
        assert.equal(settled.status, "PAID");
      } finally {
        await prisma.tenantModuleSetting.deleteMany({
          where: { tenantId, moduleKey: "CERTIFICATIONS" },
        });
      }
    });
    it("keeps a single contractual source and rejects cross-project links and unauthorized measurements", async () => {
      const s = await contractualScope();
      const other = await scope();
      await assert.rejects(() => publishContractSheet(s.input, pm), denied);
      await assert.rejects(
        () =>
          publishContractSheet(
            {
              ...s.input,
              items: s.input.items.map((item) => ({ ...item, wbsNodeIds: [other.node.id] })),
            },
            ctx,
          ),
        conflict,
      );
      await failAudit(() => publishContractSheet(s.input, ctx));
      assert.equal(
        await prisma.contractSheet.count({ where: { contractId: s.input.contractId } }),
        0,
      );
      const { id: contractSheetId } = await publishContractSheet(s.input, ctx);
      await assert.rejects(() => publishContractSheet(s.input, ctx), conflict);
      const sheets = await listContractSheets(s.project.id, s.budget.id, ctx);
      const options = await listContractSheetOptions(s.project.id, ctx);
      assert.equal(options.canPublish, true);
      assert.equal(options.contracts[0]?.baseAmount, "200.00");
      assert.deepEqual(
        options.sheets.map((h) => h.id),
        [contractSheetId],
      );
      await assert.rejects(() => listContractSheetOptions(s.project.id, pm), denied);
      assert.equal(sheets.length, 1);
      assert.deepEqual(
        sheets[0]!.items.map(({ code, amount, wbsNodeIds }) => ({ code, amount, wbsNodeIds })),
        [
          { code: "13.10", amount: "160.00", wbsNodeIds: [] },
          { code: "13.1", amount: "40.00", wbsNodeIds: [s.node.id] },
        ],
      );
      await assert.rejects(() => listContractSheets(s.project.id, s.budget.id, pm), denied);
      await assert.rejects(() => createCertification(s.period, ctx), conflict);
      const cert = await createCertification({ ...s.period, contractSheetId }, ctx);
      for (const caller of [
        pm,
        { ...ctx, companyId: otherCompanyId },
        { ...ctx, tenantId: foreignTenantId },
      ]) {
        await assert.rejects(() => getContractMeasurementSheet(cert.id, caller), denied);
      }
      await assert.rejects(
        () =>
          saveCertificationMeasurement(
            {
              certificationId: cert.id,
              rows: [{ wbsNodeId: s.node.id, included: true, currentQty: "1", physicalPct: "10" }],
            },
            ctx,
          ),
        conflict,
      );
      const input = await proposedMeasurement(cert.id, "25", "10");
      await assert.rejects(() => saveContractMeasurement(input, pm), denied);
      await failAudit(() => saveContractMeasurement(input, ctx));
      await assert.rejects(
        () =>
          saveContractMeasurement(
            {
              ...input,
              rows: [{ ...input.rows[0]!, previousPct: "1" }],
            },
            ctx,
          ),
        conflict,
      );
      assert.equal(
        await prisma.certificationLine.count({ where: { certificationId: cert.id } }),
        0,
      );
    });
    it("retains an existing WBS certificate and forbids resetting its limits by publishing a sheet", async () => {
      const s = await contractualScope();
      await setProjectCertificationMode(
        { projectId: s.project.id, expectedMode: "OFFICIAL", mode: "BLOQER" },
        ctx,
      );
      const id = await approved(s);
      await assert.rejects(() => publishContractSheet(s.input, ctx), conflict);
      assert.equal(
        await prisma.contractSheet.count({ where: { contractId: s.input.contractId } }),
        0,
      );
      const cert = await prisma.certification.findUniqueOrThrow({
        where: { id },
        include: { lines: true },
      });
      assert.equal(cert.contractSheetId, null);
      assert.equal(cert.lines[0]!.wbsNodeId, s.node.id);
      assert.equal(cert.lines[0]!.contractItemId, null);
      assert.equal(cert.lines[0]!.contractPeriodPct, null);
    });
    it("serializes competing publications and concurrent issues of the same contractual balance", async () => {
      const s = await contractualScope();
      const attempts = await Promise.allSettled([
        publishContractSheet(s.input, ctx),
        publishContractSheet(s.input, ctx),
      ]);
      assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
      assert.equal(attempts.filter((a) => a.status === "rejected" && conflict(a.reason)).length, 1);
      const [published] = await listContractSheets(s.project.id, s.budget.id, ctx);
      const period = { ...s.period, contractSheetId: published!.id };
      const first = await createCertification(period, ctx);
      const second = await createCertification(period, ctx);
      const a = await saveContractMeasurement(await proposedMeasurement(first.id, "75", "25"), ctx);
      const b = await saveContractMeasurement(
        await proposedMeasurement(second.id, "75", "25"),
        ctx,
      );
      const results = await Promise.allSettled([
        issueCertification(first.id, ctx, undefined, a.revision),
        issueCertification(second.id, ctx, undefined, b.revision),
      ]);
      assert.equal(results.filter((a) => a.status === "fulfilled").length, 1);
      assert.equal(results.filter((a) => a.status === "rejected" && conflict(a.reason)).length, 1);
      const next = await createCertification(period, ctx);
      const sheet = await getContractMeasurementSheet(next.id, ctx);
      assert.equal(sheet.rows[0]!.previousAmount, "120.00");
      assert.equal(sheet.rows[0]!.remainingAmount, "40.00");
    });
    it("keeps a single pending cent in the evolution count on both bases", async () => {
      const op = await scope({ companyId, price: "999.99" });
      await approved(op);
      const s = await contractualScope();
      const { id: contractSheetId } = await publishContractSheet(
        {
          ...s.input,
          items: [{ ...s.input.items[0]!, amount: "200.00", incidencePct: "100" }],
        },
        ctx,
      );
      const draft = await createCertification({ ...s.period, contractSheetId }, ctx);
      const saved = await saveContractMeasurement(
        await proposedMeasurement(draft.id, "99.995", "90"),
        ctx,
      );
      await issueCertification(draft.id, ctx, date, saved.revision);
      await approveCertification(draft.id, ctx);
      for (const target of [s, op]) {
        const report = await getCertificationEvolutionReport(target.project.id, {}, ctx);
        assert.equal(report.type, "REPORT");
        assert.equal(report.vsBudget[0]?.pendingCertify, "0.01");
        assert.equal(report.pendingCount, 1);
      }
    });
    it("does not create a zero invoice or projection, but keeps a cent billable", async () => {
      const s = await contractualScope();
      const { id: contractSheetId } = await publishContractSheet(s.input, ctx);
      for (const [pct, expected] of [
        ["0.0010", "0.00"],
        ["0.0060", "0.01"],
      ] as const) {
        const draft = await createCertification({ ...s.period, contractSheetId }, ctx);
        const saved = await saveContractMeasurement(
          await proposedMeasurement(draft.id, pct, "1"),
          ctx,
        );
        assert.equal(saved.totalAmount, expected);
        await issueCertification(draft.id, ctx, date, saved.revision);
        await approveCertification(draft.id, ctx);
        const projection = await getProjectCashProjectionReport(
          s.project.id,
          { currency: "ARS" },
          ctx,
        );
        assert.equal(
          projection.unbilled?.items.some((row) => row.certificationId === draft.id),
          expected === "0.01",
        );
        if (expected === "0.00") {
          await assert.rejects(
            () => createInvoiceFromCertification(fromInput(draft.id), ctx),
            /mayor a cero/,
          );
          assert.equal(
            await prisma.salesInvoice.count({ where: { certificationId: draft.id } }),
            0,
          );
        } else {
          const invoice = await createInvoiceFromCertification(fromInput(draft.id), ctx);
          assert.equal(invoice.totalAmount, "0.01");
        }
      }
    });
    it("protects the reviewed header against stale notes in two open tabs", async () => {
      const s = await scope({ companyId });
      const draft = await createCertification(
        {
          projectId: s.project.id,
          budgetId: s.budget.id,
          periodStart: date,
          periodEnd: date,
        },
        ctx,
      );
      const revision = draft.updatedAt.toISOString();
      await updateCertification(draft.id, { notes: "Primera revisión" }, ctx, revision);
      await assert.rejects(
        () => updateCertification(draft.id, { notes: "Revisión obsoleta" }, ctx, revision),
        conflict,
      );
      assert.equal((await getCertificationById(draft.id, ctx)).notes, "Primera revisión");
    });
    it("locks measured contract dates and requires the reviewed revision when issuing", async () => {
      const s = await contractualScope();
      const { id: contractSheetId } = await publishContractSheet(s.input, ctx);
      const draft = await createCertification({ ...s.period, contractSheetId }, ctx);
      const input = await proposedMeasurement(draft.id, "25", "5");
      const saved = await saveContractMeasurement(input, ctx);
      await assert.rejects(() => issueCertification(draft.id, ctx), conflict);
      for (const change of [{ periodStart: "2026-11-01" }, { periodEnd: "2026-11-30" }])
        await assert.rejects(
          () => updateCertification(draft.id, change, ctx),
          /quitá las mediciones/,
        );
      const annotated = await updateCertification(
        draft.id,
        {
          periodStart: date,
          periodEnd: date,
          notes: "Solo notas",
        },
        ctx,
      );
      assert.equal(annotated.notes, "Solo notas");
      await saveContractMeasurement(
        {
          certificationId: draft.id,
          expectedRevision: annotated.updatedAt.toISOString(),
          rows: [{ contractItemId: input.rows[0]!.contractItemId, included: false }],
        },
        ctx,
      );
      const moved = await updateCertification(
        draft.id,
        {
          periodStart: "2026-12-01",
          periodEnd: "2026-12-31",
        },
        ctx,
      );
      assert.equal(moved.lines.length, 0);
      const again = await saveContractMeasurement(
        await proposedMeasurement(draft.id, "25", "5"),
        ctx,
      );
      await assert.rejects(
        () => issueCertification(draft.id, ctx, undefined, saved.revision),
        conflict,
      );
      await assert.rejects(
        () =>
          afterPreflight(
            () => issueCertification(draft.id, ctx, undefined, again.revision),
            async () =>
              saveContractMeasurement(await proposedMeasurement(draft.id, "50", "5"), ctx),
          ),
        /revisá el período y los importes/,
      );
      const current = await getContractMeasurementSheet(draft.id, ctx);
      assert.equal(current.status, "DRAFT");
      assert.equal(current.periodStart, "2026-12-01");
      assert.equal(current.periodEnd, "2026-12-31");
      assert.equal(current.totalAmount, "80.00");
      await issueCertification(draft.id, ctx, undefined, current.revision);
    });
    it("requires a fresh measurement when an issued percentage rounded to zero quantity", async () => {
      const s = await contractualScope(false, "100000.00");
      const { id: contractSheetId } = await publishContractSheet(
        {
          ...s.input,
          items: [
            { ...s.input.items[0]!, quantity: "1", amount: "100000.00", incidencePct: "100" },
          ],
        },
        ctx,
      );
      const first = await createCertification({ ...s.period, contractSheetId }, ctx);
      const second = await createCertification(
        {
          ...s.period,
          contractSheetId,
          periodStart: "2026-12-01",
          periodEnd: "2026-12-31",
        },
        ctx,
      );
      const a = await saveContractMeasurement(
        await proposedMeasurement(first.id, "0.0040", "0"),
        ctx,
      );
      const b = await saveContractMeasurement(
        await proposedMeasurement(second.id, "0.0040", "0"),
        ctx,
      );
      const lines = await prisma.certificationLine.findMany({
        where: { certificationId: { in: [first.id, second.id] } },
      });
      assert.equal(lines.length, 2);
      assert.ok(lines.every((line) => line.currentQty.isZero() && line.periodAmount.eq(4)));
      await issueCertification(first.id, ctx, undefined, a.revision);
      await assert.rejects(
        () => issueCertification(second.id, ctx, undefined, b.revision),
        conflict,
      );
      const revised = await proposedMeasurement(second.id, "0.0040", "0");
      assert.equal(revised.rows[0]!.previousPct, "0.0040");
      assert.equal(revised.expectedRevision, b.revision);
      const reviewed = await saveContractMeasurement(revised, ctx);
      const issued = await issueCertification(second.id, ctx, undefined, reviewed.revision);
      assert.equal(issued.totalAmount.toFixed(2), "4.00");
    });
    it("lets the operator remove stale lines one by one without allowing stale issuance", async () => {
      const s = await contractualScope();
      const { id: contractSheetId } = await publishContractSheet(s.input, ctx);
      const period = { ...s.period, contractSheetId };
      const earlier = await createCertification(period, ctx);
      const draft = await createCertification({ ...period, periodEnd: "2026-12-31" }, ctx);
      async function measureBoth(certificationId: string) {
        const sheet = await getContractMeasurementSheet(certificationId, ctx);
        return saveContractMeasurement(
          {
            certificationId,
            expectedRevision: sheet.revision,
            rows: sheet.rows.map(({ contractItemId, previousPct }) => ({
              contractItemId,
              previousPct,
              included: true as const,
              periodPct: "10",
              physicalPct: "10",
            })),
          },
          ctx,
        );
      }
      const original = await measureBoth(earlier.id);
      const saved = await measureBoth(draft.id);
      await issueCertification(earlier.id, ctx, date, original.revision);
      await assert.rejects(() => issueCertification(draft.id, ctx, date, saved.revision), conflict);
      const sheet = await getContractMeasurementSheet(draft.id, ctx);
      const remove = (index: number, expectedRevision: string) =>
        saveContractMeasurement(
          {
            certificationId: draft.id,
            expectedRevision,
            rows: [{ contractItemId: sheet.rows[index]!.contractItemId, included: false }],
          },
          ctx,
        );
      const partial = await remove(0, saved.revision);
      assert.ok(partial.warnings.length);
      await assert.rejects(
        () => issueCertification(draft.id, ctx, date, partial.revision),
        conflict,
      );
      const empty = await remove(1, partial.revision);
      assert.equal(empty.totalAmount, "0.00");
      const corrected = await measureBoth(draft.id);
      await issueCertification(draft.id, ctx, date, corrected.revision);
    });
    for (const [priorPct, replacementPct] of [
      ["0.0040", null],
      ["10.0000", "10.0040"],
    ] as const) {
      it(`requires review after reversing ${priorPct}% even when the prior quantity stays the same`, async () => {
        const s = await contractualScope(false, "100000.00");
        const { id: contractSheetId } = await publishContractSheet(
          {
            ...s.input,
            items: [
              { ...s.input.items[0]!, quantity: "1", amount: "100000.00", incidencePct: "100" },
            ],
          },
          ctx,
        );
        const prior = await createCertification({ ...s.period, contractSheetId }, ctx);
        const first = await saveContractMeasurement(
          await proposedMeasurement(prior.id, priorPct, "0"),
          ctx,
        );
        await issueCertification(prior.id, ctx, date, first.revision);
        const draft = await createCertification(
          { ...s.period, contractSheetId, periodEnd: "2026-12-31" },
          ctx,
        );
        const input = await proposedMeasurement(draft.id, "10", "5");
        assert.equal(input.rows[0]?.previousPct, priorPct);
        const saved = await saveContractMeasurement(input, ctx);
        await cancelCertification(prior.id, ctx, "Revisión de antecedente sintético");
        if (replacementPct) {
          const next = await createCertification({ ...s.period, contractSheetId }, ctx);
          const replacement = await saveContractMeasurement(
            await proposedMeasurement(next.id, replacementPct, "0"),
            ctx,
          );
          await issueCertification(next.id, ctx, date, replacement.revision);
        }
        await assert.rejects(
          () => issueCertification(draft.id, ctx, date, saved.revision),
          conflict,
        );
        const fresh = await proposedMeasurement(draft.id, "10", "5");
        assert.equal(fresh.rows[0]?.previousPct, replacementPct ?? "0.0000");
        const reviewed = await saveContractMeasurement(fresh, ctx);
        await issueCertification(draft.id, ctx, date, reviewed.revision);
      });
    }
    it("preserves independent physical and contractual caps at save and rechecks overlapping drafts on issue", async () => {
      const s = await contractualScope();
      const { id: contractSheetId } = await publishContractSheet(s.input, ctx);
      const period = { ...s.period, contractSheetId };
      const first = await createCertification(period, ctx);
      const other = await createCertification(
        { ...period, periodStart: "2026-12-01", periodEnd: "2026-12-31" },
        ctx,
      );
      const a = await saveContractMeasurement(
        await proposedMeasurement(first.id, "62.5", "90"),
        ctx,
      );
      const b = await saveContractMeasurement(await proposedMeasurement(other.id, "50", "5"), ctx);
      await issueCertification(first.id, ctx, undefined, a.revision);
      await assert.rejects(
        () => issueCertification(other.id, ctx, undefined, b.revision),
        conflict,
      );
      const input = await proposedMeasurement(other.id, "37.5", "10");
      const line = input.rows[0]!;
      assert.ok(new Prisma.Decimal(line.previousPct).eq("62.5"));
      for (const over of [{ periodPct: "37.5001" }, { physicalPct: "10.0001" }]) {
        await assert.rejects(
          () =>
            saveContractMeasurement(
              {
                ...input,
                rows: [{ ...line, ...over }],
              },
              ctx,
            ),
          conflict,
        );
      }
      const saved = await saveContractMeasurement(input, ctx);
      const issued = await issueCertification(other.id, ctx, undefined, saved.revision);
      assert.equal(issued.totalAmount.toFixed(2), "60.00");
    });
    it("binds global drafts to the contract company and suggests only comparable, approved jobsite data", async () => {
      const s = await contractualScope(true);
      const { projectId, budgetId, contractId } = s.input;
      const nodes = await listContractLinkCandidates(projectId, budgetId, contractId, global);
      assert.equal(nodes[0]?.id, s.node.id);
      assert.equal(nodes[0]?.quantity, "10.0000");
      const { id: contractSheetId } = await publishContractSheet(
        {
          ...s.input,
          items: [s.input.items[0]!, { ...s.input.items[1]!, unit: "m2", quantity: "10" }],
        },
        global,
      );
      const cert = await createCertification({ ...s.period, contractSheetId }, global);
      assert.equal(cert.companyId, companyId);
      for (const [logDate, progress] of [
        [day, 30],
        [new Date("2026-11-06"), 40],
      ] as const) {
        await prisma.jobsiteLog.create({
          data: {
            tenantId,
            companyId,
            projectId,
            logDate,
            status: "APPROVED",
            progress: {
              create: {
                wbsNodeId: s.node.id,
                quantityCompleted: progress / 10,
                physicalPct: progress,
              },
            },
          },
        });
      }
      const measured = await getContractMeasurementSheet(cert.id, global);
      assert.equal(measured.rows[0]?.suggestedPhysicalPct, null);
      assert.equal(measured.rows[1]?.suggestedPhysicalPct, "30.0000");
      assert.equal(measured.rows[1]?.periodPct, null);
      await assert.rejects(
        () => createCertification({ ...s.period, contractSheetId, periodEnd: "2100-01-01" }, ctx),
        conflict,
      );
      const extensionId = randomUUID();
      const extension = await signedDocument(projectId, "ADDENDUM", extensionId);
      await prisma.addendum.create({
        data: {
          id: extensionId,
          tenantId,
          companyId,
          projectId,
          contractId,
          status: "SIGNED",
          reason: "Prórroga sin modificación económica",
          amountDelta: "0",
          effectiveDate: new Date("2099-12-31"),
          newEndDate: new Date("2100-01-31"),
          createdByUserId: actorId,
          approvedByUserId: globalActorId,
          approvedAt: day,
          originalDocumentId: extension.id,
          signedByUserId: globalActorId,
          signedAt: day,
          signedSequence: 1,
          beforeAmount: "200.00",
          afterAmount: "200.00",
          beforeEndDate: new Date("2099-12-31"),
          afterEndDate: new Date("2100-01-31"),
        },
      });
      const extended = await createCertification(
        { ...s.period, contractSheetId, periodStart: "2100-01-01", periodEnd: "2100-01-31" },
        ctx,
      );
      assert.equal(extended.contractSheetId, contractSheetId);
    });
    it("will not sign a reduction below the issued balance", async () => {
      const s = await contractualScope();
      const { projectId, contractId } = s.input;
      const { id: contractSheetId } = await publishContractSheet(s.input, ctx);
      const draft = await createCertification({ ...s.period, contractSheetId }, ctx);
      const saved = await saveContractMeasurement(
        await proposedMeasurement(draft.id, "100", "25"),
        ctx,
      );
      await issueCertification(draft.id, ctx, undefined, saved.revision);
      const id = randomUUID();
      const pdf = await signedDocument(projectId, "ADDENDUM", id);
      const endDate = new Date("2099-12-31");
      await prisma.addendum.create({
        data: {
          id,
          tenantId,
          companyId,
          projectId,
          contractId,
          status: "APPROVED",
          reason: "Revisión de alcance",
          amountDelta: "-50",
          effectiveDate: new Date("2026-12-01"),
          createdByUserId: actorId,
          approvedByUserId: globalActorId,
          approvedAt: day,
          beforeAmount: "200",
          afterAmount: "150",
          beforeEndDate: endDate,
          afterEndDate: endDate,
        },
      });
      const addendum = (await getProjectContract(projectId, contractId, ctx)).addenda[0]!;
      await assert.rejects(
        () =>
          transitionContractAddendum(
            projectId,
            contractId,
            id,
            { action: "sign", documentId: pdf.id, expectedVersion: addendum.version },
            ctx,
          ),
        /debajo de lo ya certificado/,
      );
      assert.equal((await prisma.addendum.findUniqueOrThrow({ where: { id } })).status, "APPROVED");
    });
    it("carries the original code and amount through a signed reduction without repricing issued work", async () => {
      const s = await contractualScope();
      const { id: contractSheetId } = await publishContractSheet(s.input, ctx);
      const first = await createCertification({ ...s.period, contractSheetId }, ctx);
      const saved = await saveContractMeasurement(
        await proposedMeasurement(first.id, "62.5", "40"),
        ctx,
      );
      await issueCertification(first.id, ctx, undefined, saved.revision);
      const addendumId = randomUUID();
      const document = await signedDocument(s.project.id, "ADDENDUM", addendumId);
      const effectiveDate = new Date("2026-12-01");
      const endDate = new Date("2099-12-31");
      await prisma.addendum.create({
        data: {
          id: addendumId,
          tenantId,
          companyId,
          projectId: s.project.id,
          contractId: s.input.contractId,
          status: "SIGNED",
          reason: "Reducción de alcance",
          amountDelta: "-50.00",
          effectiveDate,
          createdByUserId: actorId,
          approvedByUserId: globalActorId,
          approvedAt: day,
          originalDocumentId: document.id,
          signedByUserId: globalActorId,
          signedAt: day,
          signedSequence: 1,
          beforeAmount: "200.00",
          afterAmount: "150.00",
          beforeEndDate: endDate,
          afterEndDate: endDate,
        },
      });
      const items = [
        { ...s.input.items[0]!, amount: "120.00" },
        { ...s.input.items[1]!, amount: "30.00" },
      ];
      const revised = { ...s.input, addendumId, items };
      const lateDraft = await createCertification({ ...s.period, contractSheetId }, ctx);
      const excessBeforeNewSheet = await proposedMeasurement(lateDraft.id, "37.5", "5");
      await assert.rejects(
        () => saveContractMeasurement(excessBeforeNewSheet, ctx),
        /adenda posterior/,
      );
      for (const incompatible of [{ quantity: "1000" }, { unit: "m2" }]) {
        await assert.rejects(
          () =>
            publishContractSheet(
              {
                ...revised,
                items: [{ ...items[0]!, ...incompatible }, items[1]!],
              },
              ctx,
            ),
          conflict,
        );
      }
      await assert.rejects(
        () =>
          publishContractSheet(
            {
              ...revised,
              items: [
                { ...items[0]!, amount: "90.00", incidencePct: "60" },
                { ...items[1]!, amount: "60.00", incidencePct: "40" },
              ],
            },
            ctx,
          ),
        conflict,
      );
      const next = await publishContractSheet(revised, ctx);
      const options = await listContractSheetOptions(s.project.id, ctx);
      assert.deepEqual(
        options.sheets.map((h) => h.id),
        [next.id, contractSheetId],
      );
      assert.deepEqual(options.contracts[0]?.addenda, [
        { id: addendumId, effectiveDate: "2026-12-01", afterAmount: "150.00" },
      ]);
      await assert.rejects(() => getContractMeasurementSheet(first.id, ctx), conflict);
      const period = { ...s.period, periodStart: "2026-12-01", periodEnd: "2026-12-31" };
      await assert.rejects(
        () => createCertification({ ...period, contractSheetId }, ctx),
        conflict,
      );
      const second = await createCertification({ ...period, contractSheetId: next.id }, ctx);
      // 62.5% + 20% is below 100%, but 100 + 24 exceeds the revised ceiling of 120.
      const excess = await proposedMeasurement(second.id, "20", "5");
      assert.ok(new Prisma.Decimal(excess.rows[0]!.previousPct).eq("62.5"));
      await assert.rejects(() => saveContractMeasurement(excess, ctx), conflict);
      const measured = await saveContractMeasurement(
        await proposedMeasurement(second.id, "10", "5"),
        ctx,
      );
      assert.equal(
        (
          await issueCertification(second.id, ctx, undefined, measured.revision)
        ).totalAmount.toFixed(2),
        "12.00",
      );
      const original = await prisma.certification.findUniqueOrThrow({
        where: { id: first.id },
        include: { lines: { include: { contractItem: true } } },
      });
      assert.equal(original.totalAmount.toFixed(2), "100.00");
      assert.equal(original.lines[0]!.periodAmount.toFixed(2), "100.00");
      assert.equal(original.lines[0]!.contractItem?.amount.toFixed(2), "160.00");
      const before = await getCertificationEvolutionReport(
        s.project.id,
        { budgetId: s.budget.id, dateTo: "2026-11-30" },
        ctx,
      );
      assert.equal(before.type, "REPORT");
      assert.equal(before.contractSheetId, contractSheetId);
      assert.equal(before.budgetTotalSale, "200.00");
      assert.equal(before.vsBudget[0]?.certifiedCumulative, "100.00");
      assert.equal(before.vsBudget[0]?.pendingCertify, "60.00");
      const after = await getCertificationEvolutionReport(
        s.project.id,
        { budgetId: s.budget.id, dateTo: "2026-12-31" },
        ctx,
      );
      assert.equal(after.type, "REPORT");
      assert.equal(after.contractSheetId, next.id);
      assert.equal(after.budgetTotalSale, "150.00");
      assert.equal(after.vsBudget[0]?.wbsNodeId, null);
      assert.equal(after.vsBudget[0]?.contractItemId, excess.rows[0]!.contractItemId);
      assert.equal(after.vsBudget[0]?.certifiedCumulative, "112.00");
      assert.equal(after.vsBudget[0]?.pendingCertify, "8.00");
      assert.equal(after.vsBudget[1]?.certifiedCumulative, "0.00");
    });
    it("scopes unbilled certificates by project, company, currency, role and module gates", async () => {
      const s = await scope({ companyId: otherCompanyId, currency: "USD" });
      const id = await approved(s, global);
      const projectId = s.project.id;
      // Filtering invoice maturities should never turn the certificate period into a due date.
      const selected = await getProjectCashProjectionReport(
        projectId,
        { currency: "USD", dateFrom: "2026-09-01", dateTo: "2026-09-30" },
        global,
      );
      assert.deepEqual(selected.unbilled?.currencies, [
        { currency: "USD", amount: "100.00", count: 1 },
      ]);
      assert.equal(selected.unbilled?.items[0]?.certificationId, id);
      assert.deepEqual(
        (await getProjectCashProjectionReport(projectId, { currency: "ARS" }, global)).unbilled
          ?.items,
        [],
      );
      const company = await getConsolidatedCashProjectionReport(ctx);
      assert.ok(company.unbilled);
      assert.equal(
        company.unbilled.items.some((row) => row.certificationId === id),
        false,
      );
      const all = await getConsolidatedCashProjectionReport(global);
      assert.equal(all.unbilled?.items.filter((row) => row.certificationId === id).length, 1);
      assert.equal(
        all.unbilled?.currencies.find((row) => row.currency === "USD")?.amount,
        "100.00",
      );
      for (const deniedCtx of [pm, { ...ctx, tenantId: foreignTenantId }]) {
        await assert.rejects(
          () => getProjectCashProjectionReport(projectId, {}, deniedCtx),
          denied,
        );
      }
      for (const moduleKey of ["CERTIFICATIONS", "AR"] as const) {
        await prisma.tenantModuleSetting.create({
          data: { tenantId, moduleKey, isEnabled: false },
        });
        try {
          assert.equal((await getConsolidatedCashProjectionReport(global)).unbilled, null);
          assert.equal(
            (await getProjectCashProjectionReport(projectId, {}, global)).unbilled,
            null,
          );
          const position = await getProjectCashPositionProjection(
            projectId,
            { asOfDate: date },
            global,
          );
          assert.equal(position.unbilled, null);
        } finally {
          await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey } });
        }
      }
      await cancelCertification(id, global, "Synthetic certificate reversal");
      assert.deepEqual(
        (await getProjectCashProjectionReport(projectId, {}, global)).unbilled?.items,
        [],
      );
      assert.equal(
        (await getConsolidatedCashProjectionReport(global)).unbilled?.items.some(
          (row) => row.certificationId === id,
        ),
        false,
      );
    });

    it("values the awarded amount once and reconciles the invoice, project cash, bank and remaining projection", async () => {
      const s = await contractualScope();
      const { id: contractSheetId } = await publishContractSheet(s.input, ctx);
      const projectId = s.project.id;
      const cert = await createCertification({ ...s.period, contractSheetId }, ctx);
      const filters = { dateFrom: date, dateTo: date, currency: "ARS" };
      const baseline = await getConsolidatedCashProjectionReport(ctx);
      assert.ok(baseline.unbilled);
      const base = baseline.unbilled.currencies.find((row) => row.currency === "ARS");
      const opening = baseline.rows.find((row) => row.currency === "ARS");
      const plus = (amount: string | null | undefined, change: string) =>
        new Prisma.Decimal(amount ?? "0").plus(change).toFixed(2);

      async function checkPipeline(
        stage: "not-approved" | "approved" | "draft" | "billed",
        invoiceId?: string,
      ) {
        const pending = stage === "approved" || stage === "draft";
        const snapshot = await getProjectCashFlowSnapshot(projectId, filters, filters, ctx, {
          asOfDate: date,
          currency: "ARS",
        });
        assert.equal(snapshot.positionResult?.type, "REPORT");
        const position = snapshot.positionResult;
        const consolidated = await getConsolidatedCashProjectionReport(ctx);
        for (const source of [snapshot.projection, position, consolidated]) {
          assert.ok(source.unbilled);
          const rows = source.unbilled.items.filter((row) => row.projectId === projectId);
          assert.equal(rows.length, pending ? 1 : 0);
          if (pending) {
            assert.equal(rows[0]?.certificationId, cert.id);
            assert.equal(rows[0]?.draftInvoiceId, invoiceId ?? null);
            assert.equal(rows[0]?.amount, "100.00");
            assert.equal(rows[0]?.periodEnd, date);
          }
          const ars = source.unbilled.currencies.find((row) => row.currency === "ARS");
          const before = source === consolidated ? base : undefined;
          assert.equal(ars?.count ?? 0, (before?.count ?? 0) + (pending ? 1 : 0));
          assert.equal(ars?.amount ?? "0.00", plus(before?.amount, pending ? "100.00" : "0"));
        }
        if (stage !== "billed") {
          assert.deepEqual(consolidated.rows, baseline.rows);
          assert.equal(snapshot.projection.currencies[0]?.totalExpectedInflows ?? "0.00", "0.00");
          assert.equal(position.currencies[0]?.projectedCapital ?? "0.00", "0.00");
          assert.equal(snapshot.report.currencies[0]?.totalInflows ?? "0.00", "0.00");
        }
      }
      const input = await proposedMeasurement(cert.id, "62.5", "10");
      const saved = await saveContractMeasurement(input, ctx);
      await assert.rejects(() => saveContractMeasurement(input, ctx), conflict);
      await checkPipeline("not-approved");
      await issueCertification(cert.id, ctx, undefined, saved.revision);
      await checkPipeline("not-approved");
      await approveCertification(cert.id, ctx);
      await checkPipeline("approved");
      const line = await prisma.certificationLine.findFirstOrThrow({
        where: { certificationId: cert.id },
      });
      assert.equal(line.wbsNodeId, null);
      assert.equal(line.contractItemId, input.rows[0]!.contractItemId);
      assert.equal(line.periodAmount.toFixed(2), "100.00");
      assert.ok(line.contractPeriodPct?.eq("62.5") && line.physicalPct.eq("10"));
      assert.equal(await prisma.receivable.count({ where: { tenantId, projectId } }), 0);
      const reversed = await createInvoiceFromCertification(fromInput(cert.id), ctx);
      await assert.rejects(() => cancelCertification(cert.id, ctx, "Active invoice"), conflict);
      await checkPipeline("draft", reversed.id);
      await issueSalesInvoice(reversed.id, ctx, projectId);
      await checkPipeline("billed");
      await cancelSalesInvoice(reversed.id, ctx, projectId, "Synthetic approval correction");
      await checkPipeline("approved");
      const inv = await createInvoiceFromCertification(fromInput(cert.id), ctx);
      assert.equal(inv.totalAmount, "100.00");
      assert.match(inv.lines[0]!.description, /13\.10.*Tendido adjudicado/);
      await assert.rejects(() => createInvoiceFromCertification(fromInput(cert.id), ctx), conflict);
      await checkPipeline("draft", inv.id);
      await issueSalesInvoice(inv.id, ctx, projectId);
      const debt = await prisma.receivable.findUniqueOrThrow({ where: { salesInvoiceId: inv.id } });
      assert.equal(debt.originalAmount.toFixed(2), "100.00");
      assert.equal(debt.companyId, companyId);
      assert.equal(debt.projectId, projectId);
      const budgetId = s.budget.id;
      for (const revenueBasis of ["certified", "invoiced"] as const) {
        const report = await getProjectProfitabilityReport(
          projectId,
          { budgetId, revenueBasis },
          ctx,
        );
        assert.equal(report.type, "REPORT");
        assert.equal(report.revenue, "100.00");
        assert.equal(report.budgetTotalSale, "1000.00");
        assert.equal(report.contractAmount, "200.00");
      }
      const costs = await getProjectCostControl(projectId, { budgetId }, ctx);
      assert.equal(costs.type, "REPORT");
      assert.equal(costs.totals.certifiedApproved, "100.00");
      assert.ok(costs.rows.length > 0);
      assert.ok(costs.rows.every((row) => row.certifiedApproved === "0.00"));
      const bank = await account();
      async function checkBalances(received: string, due: string, movements: number) {
        await checkPipeline("billed");
        const position = await getProjectCashPositionProjection(projectId, { asOfDate: date }, ctx);
        assert.equal(position.currencies[0]?.collectionsReceived, received);
        assert.equal(position.currencies[0]?.receivablesDue, due);
        assert.equal(position.currencies[0]?.projectedCapital, "100.00");
        const cash = await getProjectCashFlowReport(projectId, filters, ctx);
        const projection = await getProjectCashProjectionReport(projectId, filters, ctx);
        const consolidated = await getConsolidatedCashProjectionReport(ctx);
        const ars = consolidated.rows.find((row) => row.currency === "ARS");
        assert.equal(ars?.cashBalance, plus(opening?.cashBalance, received));
        assert.equal(ars?.office.expectedInflows, opening?.office.expectedInflows ?? "0.00");
        assert.equal(ars?.projects?.expectedInflows, plus(opening?.projects?.expectedInflows, due));
        assert.equal(ars?.projectedBalance, plus(opening?.projectedBalance, "100.00"));
        const progress = await getProjectProgressReport(projectId, { budgetId }, ctx);
        assert.equal(progress.type, "REPORT");
        assert.equal(progress.financial.budgetSale, "200.00");
        assert.equal(progress.financial.budgetCost, "100.00");
        assert.equal(progress.financial.invoiced, "100.00");
        assert.equal(progress.financial.collected, received);
        assert.equal(progress.financial.receivableBalance, due);
        assert.equal(progress.rows[0]?.certifiedAmount, null);
        assert.equal(progress.rows[0]?.pendingCertifyQty, null);
        const evolution = await getCertificationEvolutionReport(projectId, { budgetId }, ctx);
        assert.equal(evolution.type, "REPORT");
        assert.equal(evolution.portfolio[0]?.collectedAmount, received);
        assert.equal(evolution.vsBudget[0]?.certifiedCumulative, "100.00");
        assert.equal(cash.currencies[0]?.totalInflows ?? "0.00", received);
        assert.equal(projection.currencies[0]?.totalExpectedInflows ?? "0.00", due);
        assert.equal((await getAccountBalance(bank.id)).toFixed(2), received);
        assert.equal(
          await prisma.accountMovement.count({
            where: { tenantId, companyId, projectId, type: "INFLOW", accountId: bank.id },
          }),
          movements,
        );
      }
      await checkBalances("0.00", "100.00", 0);
      const partial = {
        receivableId: debt.id,
        accountId: bank.id,
        collectionDate: date,
        amount: "40.00",
        reference: null,
        idempotencyKey: randomUUID(),
      };
      const receipt = await createCollection(partial, ctx, projectId);
      assert.equal((await createCollection(partial, ctx, projectId)).id, receipt.id);
      await assert.rejects(
        () => cancelSalesInvoice(inv.id, ctx, projectId, "Synthetic cancellation after receipt"),
        conflict,
      );
      await checkBalances("40.00", "60.00", 1);
      const partialState = (await getActiveInvoiceForCertification(cert.id, ctx))!;
      assert.equal(partialState.isSettled, false);
      assert.deepEqual(partialState.invoiceBalance, {
        originalAmount: "100.00",
        paidAmount: "40.00",
        creditedAmount: null,
        balanceDue: "60.00",
      });
      await collect(debt.id, projectId, bank.id);
      await checkBalances("100.00", "0.00", 2);
      assert.equal((await getActiveInvoiceForCertification(cert.id, ctx))!.isSettled, true);
    });
    it("keeps company/shared/global APU hints scoped and preserves native USD reference currency", async () => {
      const shared = await scope(),
        own = await scope({
          projectId: shared.project.id,
          parentBudgetId: shared.budget.id,
          companyId,
          version: 2,
          currency: "USD",
        }),
        other = await scope({
          projectId: shared.project.id,
          parentBudgetId: shared.budget.id,
          companyId: otherCompanyId,
          version: 3,
        });
      const hints = await getWbsSubcontractBudgetHints(shared.project.id, ctx, {
        excludeWithActiveContract: false,
      });
      assert.deepEqual(hints.map((x) => x.wbsNodeId).sort(), [shared.node.id, own.node.id].sort());
      const usd = hints.find((x) => x.wbsNodeId === own.node.id)!;
      assert.equal(usd.currency, "USD");
      assert.equal(usd.budgetSubcontractTotal, "171.23");
      assert.equal(usd.unitSubcontractCost, "17.1234");
      assert.equal((await getWbsSubcontractBudgetHints(shared.project.id, global)).length, 3);
      assert.ok(!hints.some((x) => x.wbsNodeId === other.node.id));
    });
    it("never lets another company's active subcontract mask an uncovered shared item", async () => {
      const s = await scope();
      await prisma.subcontract.create({
        data: {
          tenantId,
          companyId: otherCompanyId,
          projectId: s.project.id,
          subcontractorContactId: clientId,
          number: ++sequence,
          title: "Synthetic company B coverage",
          contractDate: day,
          status: "ACTIVE",
          lines: {
            create: {
              wbsNodeId: s.node.id,
              description: "Synthetic coverage",
              unit: "m2",
              quantity: 1,
              unitPrice: 1,
              lineTotal: 1,
            },
          },
        },
      });
      assert.equal((await getWbsIdsWithActiveSubcontract(s.project.id, ctx)).size, 0);
      assert.deepEqual(
        (await getWbsSubcontractBudgetHints(s.project.id, ctx)).map((x) => x.wbsNodeId),
        [s.node.id],
      );
      assert.ok((await getWbsIdsWithActiveSubcontract(s.project.id, global)).has(s.node.id));
      assert.equal((await getWbsSubcontractBudgetHints(s.project.id, global)).length, 0);
    });
    it("checks project ACL tenant and module/role gates before subcontract hint queries", async () => {
      const s = await scope();
      await assert.rejects(() => getWbsSubcontractBudgetHints(s.project.id, pm), denied);
      await assert.rejects(
        () => getWbsIdsWithActiveSubcontract(s.project.id, { ...ctx, tenantId: foreignTenantId }),
        denied,
      );
      const wbs = prisma.wbsNode.findMany,
        lines = prisma.subcontractLine.findMany;
      let queries = 0;
      prisma.wbsNode.findMany = (() => {
        queries++;
        throw Error("must not query denied hints");
      }) as typeof wbs;
      prisma.subcontractLine.findMany = (() => {
        queries++;
        throw Error("must not query denied coverage");
      }) as typeof lines;
      try {
        await assert.rejects(
          () => getWbsSubcontractBudgetHints(s.project.id, { ...ctx, roles: [] }),
          denied,
        );
        await prisma.tenantModuleSetting.create({
          data: { tenantId, moduleKey: "SUBCONTRACTS", isEnabled: false },
        });
        for (const work of [
          () => getWbsSubcontractBudgetHints(s.project.id, ctx),
          () => getWbsIdsWithActiveSubcontract(s.project.id, ctx),
        ])
          await assert.rejects(work, denied);
        assert.equal(queries, 0);
      } finally {
        prisma.wbsNode.findMany = wbs;
        prisma.subcontractLine.findMany = lines;
        await prisma.tenantModuleSetting.deleteMany({
          where: { tenantId, moduleKey: "SUBCONTRACTS" },
        });
      }
    });
    it("rejects contradictory CostItem and APU parents instead of producing a reference amount", async () => {
      const s = await scope(),
        other = await scope();
      await prisma.costItem.update({
        where: { id: s.node.costItem!.id },
        data: { budgetId: other.budget.id },
      });
      await assert.rejects(() => getWbsSubcontractBudgetHints(s.project.id, ctx), conflict);
      await prisma.costItem.update({
        where: { id: s.node.costItem!.id },
        data: { budgetId: s.budget.id },
      });
      await prisma.costAnalysisLine.update({
        where: { id: s.node.costItem!.analysisLines[0]!.id },
        data: { budgetId: other.budget.id },
      });
      await assert.rejects(() => getWbsSubcontractBudgetHints(s.project.id, ctx), conflict);
    });
    it("refuses active coverage whose WBS belongs to another project", async () => {
      const s = await scope(),
        other = await scope();
      await prisma.subcontract.create({
        data: {
          tenantId,
          companyId,
          projectId: s.project.id,
          subcontractorContactId: clientId,
          number: ++sequence,
          title: "Synthetic invalid coverage",
          contractDate: day,
          status: "ACTIVE",
          lines: {
            create: {
              wbsNodeId: other.node.id,
              description: "Wrong project",
              unit: "m2",
              quantity: 1,
              unitPrice: 1,
              lineTotal: 1,
            },
          },
        },
      });
      await assert.rejects(() => getWbsIdsWithActiveSubcontract(s.project.id, ctx), conflict);
    });
    it("returns no invoice state and performs no source queries without AR access", async () => {
      const s = await scope(),
        certId = await approved(s),
        cert = prisma.certification.findUnique,
        invoice = prisma.salesInvoice.findFirst;
      let queries = 0;
      prisma.certification.findUnique = (() => {
        queries++;
        throw Error("must not query denied certification");
      }) as typeof cert;
      prisma.salesInvoice.findFirst = (() => {
        queries++;
        throw Error("must not query denied invoice");
      }) as typeof invoice;
      try {
        assert.equal(await getActiveInvoiceForCertification(certId, { ...ctx, roles: [] }), null);
        await prisma.tenantModuleSetting.create({
          data: { tenantId, moduleKey: "AR", isEnabled: false },
        });
        assert.equal(await getActiveInvoiceForCertification(certId, ctx), null);
        assert.equal(queries, 0);
      } finally {
        prisma.certification.findUnique = cert;
        prisma.salesInvoice.findFirst = invoice;
        await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "AR" } });
      }
    });
    it("does not mark a paid original invoice settled while an issued debit note is still open", async () => {
      const s = await scope(),
        { certId, inv, receivable } = await billed(s),
        bank = await account();
      await collect(receivable.id, s.project.id, bank.id);
      assert.equal((await getActiveInvoiceForCertification(certId, ctx))!.isSettled, true);
      const note = await createSalesDebitNoteFromInvoice(noteInput(inv.id, "10"), ctx);
      await issueSalesDebitNote(note.id, ctx, s.project.id);
      const pending = (await getActiveInvoiceForCertification(certId, ctx))!;
      assert.equal(pending.isSettled, false);
      assert.equal(pending.collectionStatusAvailable, true);
      assert.equal(pending.canCollect, false);
      const noteReceivable = await prisma.receivable.findUniqueOrThrow({
        where: { salesInvoiceId: note.id },
      });
      await collect(noteReceivable.id, s.project.id, bank.id);
      assert.equal((await getActiveInvoiceForCertification(certId, ctx))!.isSettled, true);
    });
    it("treats missing cancelled or inconsistent debit-note obligations as unavailable rather than paid", async () => {
      const s = await scope(),
        { certId, inv } = await billed(s);
      const note = await createSalesDebitNoteFromInvoice(noteInput(inv.id, "10"), ctx);
      await issueSalesDebitNote(note.id, ctx, s.project.id);
      const obligation = await prisma.receivable.findUniqueOrThrow({
        where: { salesInvoiceId: note.id },
      });
      for (const change of [
        { status: "CANCELLED" as const },
        { status: "OPEN" as const, originalAmount: new Prisma.Decimal(11) },
      ]) {
        await prisma.receivable.update({ where: { id: obligation.id }, data: change });
        const state = (await getActiveInvoiceForCertification(certId, ctx))!;
        assert.equal(state.isSettled, false);
        assert.equal(state.collectionStatusAvailable, false);
        assert.equal(state.invoiceBalance, null);
      }
      await prisma.receivable.delete({ where: { id: obligation.id } });
      assert.equal(
        (await getActiveInvoiceForCertification(certId, ctx))!.collectionStatusAvailable,
        false,
      );
    });
    it("recognizes credit-note settlement without inventing a cash collection", async () => {
      const s = await scope(),
        { certId, inv } = await billed(s);
      const note = await createSalesCreditNoteFromInvoice(noteInput(inv.id, "100"), ctx);
      await issueSalesCreditNote(note.id, ctx, s.project.id);
      const state = (await getActiveInvoiceForCertification(certId, ctx))!;
      assert.equal(state.isSettled, true);
      assert.equal(state.collectionStatusAvailable, true);
      assert.equal(
        await prisma.collection.count({ where: { tenantId, salesInvoiceId: inv.id } }),
        0,
      );
      assert.equal(
        await prisma.accountMovement.count({ where: { tenantId, projectId: s.project.id } }),
        0,
      );
    });
    it("checks invoice origin project and budget-company parents even for a global caller", async () => {
      const s = await scope(),
        other = await scope(),
        { certId, inv } = await billed(s);
      await prisma.salesInvoice.update({
        where: { id: inv.id },
        data: { projectId: other.project.id },
      });
      await assert.rejects(() => getActiveInvoiceForCertification(certId, global), conflict);
      await prisma.salesInvoice.update({
        where: { id: inv.id },
        data: { projectId: s.project.id },
      });
      await prisma.budget.update({
        where: { id: s.budget.id },
        data: { companyId: otherCompanyId },
      });
      await assert.rejects(() => getActiveInvoiceForCertification(certId, global), conflict);
      await assert.rejects(
        () => getActiveInvoiceForCertification(certId, { ...ctx, companyId: otherCompanyId }),
        denied,
      );
    });
    it("keeps budget ownership native USD and manual FX when global users bill a shared-project certificate", async () => {
      const s = await scope({ companyId: otherCompanyId, currency: "USD" }),
        certId = await approved(s, global);
      const inv = await createInvoiceFromCertification(fromInput(certId, "USD"), global);
      assert.equal(inv.companyId, otherCompanyId);
      assert.equal(inv.currency, "USD");
      assert.equal(inv.fxRate.toString(), "1000.123456");
      assert.equal(inv.totalAmount, "100.00");
      await assert.rejects(() => getActiveInvoiceForCertification(certId, ctx), denied);
      assert.equal((await getActiveInvoiceForCertification(certId, global))!.id, inv.id);
    });
    it("rereads certificate parent graphs inside billing after a changed budget preflight", async () => {
      const s = await scope(),
        certId = await approved(s);
      await assert.rejects(
        () =>
          afterPreflight(
            () => createInvoiceFromCertification(fromInput(certId), global),
            () =>
              prisma.budget.update({
                where: { id: s.budget.id },
                data: { companyId: otherCompanyId },
              }),
          ),
        conflict,
      );
      assert.equal(
        await prisma.salesInvoice.count({ where: { tenantId, certificationId: certId } }),
        0,
      );
    });
    it("shares one company invoice number allocator across different-project certification and manual creates", async () => {
      const a = await scope(),
        b = await scope(),
        c = await scope(),
        aId = await approved(a),
        bId = await approved(b);
      const before = await prisma.salesInvoice.aggregate({
        where: { tenantId, companyId, documentKind: "INVOICE" },
        _max: { number: true },
      });
      const invoices = await Promise.all([
        createInvoiceFromCertification(fromInput(aId), ctx),
        createInvoiceFromCertification(fromInput(bId), ctx),
        createSalesInvoice(
          {
            projectId: c.project.id,
            clientContactId: clientId,
            issueDate: date,
            dueDate: date,
            currency: "ARS",
            invoiceLetter: "B",
            iibbPerceptionRate: "0",
            externalInvoiceRef: null,
            lines: [
              {
                description: "Synthetic manual sale",
                quantity: "1",
                unitPrice: "10",
                taxRate: "0",
                discountPct: "0",
                sortOrder: 0,
              },
            ],
          },
          ctx,
        ),
      ]);
      const first = (before._max.number ?? 0) + 1;
      assert.deepEqual(
        invoices.map((x) => x.number).sort((x, y) => x - y),
        [first, first + 1, first + 2],
      );
    });
    it("shares certification invoice numbering with project and corporate AR registrations without collections", async () => {
      const a = await scope(),
        b = await scope(),
        certId = await approved(a);
      const sale = {
        clientContactId: clientId,
        issueDate: date,
        dueDate: date,
        currency: "ARS",
        invoiceLetter: "B" as const,
        iibbPerceptionRate: "0",
        externalInvoiceRef: null,
        lines: [
          {
            description: "Synthetic concurrent registered sale",
            quantity: "1",
            unitPrice: "10",
            taxRate: "0",
            discountPct: "0",
            sortOrder: 0,
          },
        ],
      };
      const before = await prisma.salesInvoice.aggregate({
        where: { tenantId, companyId, documentKind: "INVOICE" },
        _max: { number: true },
      });
      const [invoice, projectSale, corporateSale] = await Promise.all([
        createInvoiceFromCertification(fromInput(certId), ctx),
        registerArSale({ ...sale, projectId: b.project.id, idempotencyKey: randomUUID() }, ctx),
        registerArIncome({ ...sale, idempotencyKey: randomUUID() }, ctx),
      ]);
      const ids = [
        invoice.id,
        ...[projectSale, corporateSale].map((result) => {
          const source = result.traceChain.find((link) => link.entityType === "SalesInvoice");
          assert.ok(source);
          return source.entityId;
        }),
      ];
      const rows = await prisma.salesInvoice.findMany({
        where: { tenantId, id: { in: ids } },
        orderBy: { number: "asc" },
        select: { number: true, projectId: true, status: true, companyId: true, receivable: true },
      });
      const first = (before._max.number ?? 0) + 1;
      assert.deepEqual(
        rows.map((row) => row.number),
        [first, first + 1, first + 2],
      );
      assert.ok(rows.every((row) => row.companyId === companyId));
      assert.equal(rows.filter((row) => row.status === "ISSUED" && row.receivable).length, 2);
      assert.equal(rows.filter((row) => row.projectId === null).length, 1);
      assert.equal(
        await prisma.collection.count({ where: { tenantId, salesInvoiceId: { in: ids } } }),
        0,
      );
    });
    it("rolls certification invoice header lines and allocated number back if audit fails", async () => {
      const s = await scope(),
        certId = await approved(s),
        before = await prisma.salesInvoice.count({ where: { tenantId, projectId: s.project.id } });
      await failAudit(() => createInvoiceFromCertification(fromInput(certId), ctx));
      assert.equal(
        await prisma.salesInvoice.count({ where: { tenantId, projectId: s.project.id } }),
        before,
      );
      assert.equal(
        await prisma.salesInvoiceLine.count({
          where: { certificationLine: { certificationId: certId } },
        }),
        0,
      );
      assert.equal(
        (await prisma.certification.findUniqueOrThrow({ where: { id: certId } })).status,
        "APPROVED",
      );
    });
    it("honors the existing tax-inclusive input flag without rebuilding gross totals from rounded net prices", async () => {
      const s = await scope({ price: "121" }),
        certId = await approved(s);
      const invoice = await createInvoiceFromCertification(
        { ...fromInput(certId), taxRate: "21", pricesIncludeTax: true },
        ctx,
      );
      assert.equal(invoice.totalAmount, "121.00");
      assert.equal(invoice.subtotal, "100.00");
      assert.equal(invoice.taxAmount, "21.00");
      assert.equal(invoice.lines[0]!.unitPrice, "100.0000");
    });
    it("rejects invalid calendar input and an AR module disabled after billing preflight without partial invoices", async () => {
      const s = await scope(),
        certId = await approved(s);
      await assert.rejects(
        () => createInvoiceFromCertification({ ...fromInput(certId), dueDate: "2026-02-30" }, ctx),
        invalid,
      );
      try {
        await assert.rejects(
          () =>
            afterPreflight(
              () => createInvoiceFromCertification(fromInput(certId), ctx),
              () =>
                prisma.tenantModuleSetting.create({
                  data: { tenantId, moduleKey: "AR", isEnabled: false },
                }),
            ),
          denied,
        );
        assert.equal(
          await prisma.salesInvoice.count({ where: { tenantId, certificationId: certId } }),
          0,
        );
      } finally {
        await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "AR" } });
      }
    });
    it("reconciles only the authorized monthly XLSX and requires separate review and save", async () => {
      const s = await contractualScope();
      const sheet = await publishContractSheet(s.input, ctx);
      const cert = await createCertification({ ...s.period, contractSheetId: sheet.id }, ctx);
      const workbook = (month: string, previous = 0) => {
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(
          book,
          XLSX.utils.aoa_to_sheet([
            [null, null, null, null, month],
            ["Código", "Descripción", "Incidencia", "Importe", "Anterior", "Actual", "Acumulado"],
            ["13.10", "Tendido adjudicado", 80, 160, previous, 25, previous + 25],
            ["13.1", "Tablero", 20, 40, 0, 0, 0],
          ]),
          "Acta",
        );
        return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
      };
      const options = { blockStartColumn: "E" };
      const bytes = workbook("Noviembre 2026");
      for (const deniedContext of [
        pm,
        { ...ctx, tenantId: foreignTenantId },
        { ...ctx, companyId: otherCompanyId },
      ]) {
        await assert.rejects(
          () => reviewContractMeasurementImport(cert.id, bytes, options, deniedContext),
          denied,
        );
      }
      const first = await reviewContractMeasurementImport(cert.id, bytes, options, ctx);
      assert.deepEqual(first.errors, []);
      assert.equal(first.proposedInput, null);
      assert.equal(first.selectedAmount, null);
      const contractItemId = first.review.find((item) => item.code === "13.10")!.contractItemId;
      const review = {
        ...options,
        expectedRevision: first.revision,
        reviewed: [{ contractItemId, periodPct: "25", physicalPct: "10" }],
      };
      for (const wrong of [workbook("Octubre 2026"), workbook("Noviembre 2026", 5)]) {
        const blocked = await reviewContractMeasurementImport(cert.id, wrong, review, ctx);
        assert.ok(blocked.errors.length > 0);
        assert.equal(blocked.proposedInput, null);
        assert.equal(blocked.proposedRows.length, 0);
      }
      const approved = await reviewContractMeasurementImport(cert.id, bytes, review, ctx);
      assert.ok(approved.proposedInput);
      assert.equal(approved.proposedInput.rows.length, 1);
      assert.equal(approved.selectedAmount, "40.00");
      assert.equal(
        await prisma.certificationLine.count({ where: { certificationId: cert.id } }),
        0,
      );
      const saved = await saveContractMeasurement(approved.proposedInput, ctx);
      assert.equal(saved.totalAmount, "40.00");
      await assert.rejects(
        () => reviewContractMeasurementImport(cert.id, bytes, review, ctx),
        conflict,
      );
      await issueCertification(cert.id, ctx, undefined, saved.revision);
      await assert.rejects(
        () => reviewContractMeasurementImport(cert.id, bytes, options, ctx),
        conflict,
      );
    });
    it("loads four prior months without moving the cutoff, invoice, collection or audit dates", async () => {
      const s = await contractualScope();
      const { projectId, budgetId } = s.input;
      const { id: contractSheetId } = await publishContractSheet(s.input, ctx);
      let lastId = "";
      const months = [
        ["2026-01-31", "2026-02-05", "0.0000"],
        ["2026-02-28", "2026-03-05", "10.0000"],
        ["2026-03-31", "2026-04-05", "20.0000"],
        ["2026-04-30", "2026-05-05", "30.0000"],
      ] as const;
      for (const [periodEnd, issueDate, previous] of months) {
        const cert = await createCertification(
          {
            projectId,
            budgetId,
            contractSheetId,
            periodStart: periodEnd.slice(0, 8) + "01",
            periodEnd,
          },
          ctx,
        );
        const measurement = await proposedMeasurement(cert.id, "10", "8");
        assert.equal(measurement.rows[0]!.previousPct, previous);
        const saved = await saveContractMeasurement(measurement, ctx);
        if (!lastId) {
          await assert.rejects(
            () => issueCertification(cert.id, ctx, "2026-02-30", saved.revision),
            invalid,
          );
          await assert.rejects(
            () => issueCertification(cert.id, ctx, "9999-12-31", saved.revision),
            invalid,
          );
          const draft = await prisma.certification.findUniqueOrThrow({ where: { id: cert.id } });
          assert.equal(draft.status, "DRAFT");
          assert.equal(draft.issueDate, null);
        }
        await issueCertification(cert.id, ctx, issueDate, saved.revision);
        const approved = await approveCertification(cert.id, ctx);
        assert.equal(approved.periodEnd.toISOString().slice(0, 10), periodEnd);
        assert.equal(approved.issueDate?.toISOString().slice(0, 10), issueDate);
        const audit = await prisma.auditLog.findFirstOrThrow({
          where: { tenantId, projectId, entityId: cert.id, action: "certification.issued" },
        });
        assert.deepEqual(audit.after, { status: "ISSUED", issueDate });
        assert.ok(audit.createdAt >= cert.createdAt);
        lastId = cert.id;
      }
      await assert.rejects(() => issueCertification(lastId, ctx, "2026-05-17"), conflict);
      const invoice = await createInvoiceFromCertification(
        {
          ...fromInput(lastId),
          issueDate: "2026-06-09",
          dueDate: "2026-07-09",
        },
        ctx,
      );
      await issueSalesInvoice(invoice.id, ctx, projectId);
      const debt = await prisma.receivable.findUniqueOrThrow({
        where: { salesInvoiceId: invoice.id },
      });
      assert.equal(debt.issueDate.toISOString().slice(0, 10), "2026-06-09");
      assert.equal(debt.dueDate.toISOString().slice(0, 10), "2026-07-09");
      const bank = await account();
      const receipt = {
        receivableId: debt.id,
        accountId: bank.id,
        amount: "5.00",
        reference: null,
        collectionDate: "2026-07-10",
        idempotencyKey: randomUUID(),
      };
      await createCollection(receipt, ctx, projectId);
      await prisma.period.create({
        data: {
          tenantId,
          companyId,
          periodKey: "2026-08",
          status: "CLOSED",
          startDate: new Date("2026-08-01"),
          endDate: new Date("2026-08-31"),
        },
      });
      await assert.rejects(
        () =>
          createCollection(
            {
              ...receipt,
              collectionDate: "2026-08-10",
              idempotencyKey: randomUUID(),
            },
            ctx,
            projectId,
          ),
        /PERIOD_CLOSED/,
      );
      assert.equal((await getAccountBalance(bank.id)).toFixed(2), "5.00");
      const report = await getCertificationEvolutionReport(
        projectId,
        {
          budgetId,
          dateFrom: "2026-01-01",
          dateTo: "2026-08-31",
        },
        ctx,
      );
      assert.equal(report.type, "REPORT");
      assert.deepEqual(
        report.monthlySeries.map((m) => [
          m.periodKey,
          m.certifiedAmount,
          m.invoicedAmount,
          m.collectedAmount,
        ]),
        [
          ...months.map(([end]) => [end.slice(0, 7), "16.00", "0.00", "0.00"]),
          ["2026-06", "0.00", "16.00", "0.00"],
          ["2026-07", "0.00", "0.00", "5.00"],
        ],
      );
    });
  },
);
