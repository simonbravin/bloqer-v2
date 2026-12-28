import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Prisma, prisma } from "@bloqer/database";
import { compareDecimal } from "@bloqer/utils";
import { createInvoiceFromCertification, issueSalesInvoice } from "../ar/sales-invoice.service";
import {
  approveCertification,
  createCertification,
  issueCertification,
} from "../certification/certification.service";
import { saveContractMeasurement } from "../certification/contract-measurement.service";
import {
  getProjectCertificationMode,
  setProjectCertificationMode,
} from "../certification/certification-settings.service";
import {
  previewContractSheetXlsx,
  reviewContractMeasurementImport,
} from "../certification/contract-sheet-import";
import {
  listContractSheetOptions,
  publishContractSheet,
} from "../certification/contract-sheet.service";
import {
  activateProjectContract,
  createProjectContract,
  getProjectContract,
} from "../contracts/contract.service";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { getProjectCashPositionProjection } from "../project-cash-flow/project-cash-position-projection.service";
import { getConsolidatedCashProjectionReport } from "../reports/consolidated-cash-projection.service";
import { getProjectCashProjectionReport } from "../reports/project-cash-projection.service";
import { getAccountBalance } from "../treasury/balance.service";
import { createCollection } from "../treasury/collection.service";
import type { ServiceContext } from "../types";
import { assertAuditDatabaseIdentity } from "./audit-fixture";
import { contractSheetPilotBooks, pilotAmount } from "./contract-sheet-pilot-books";

// The first three identifiers mirror DOCS_GUIDE_IDS from the official demo seed.
const projectId = "a00000f0-0000-4000-8000-0000000000f0";
const companyId = "00000000-0000-4000-8000-000000000001";
const clientContactId = "a0000001-0000-4000-8000-000000000001";
const budgetId = "a00003c0-0000-4000-8000-000000000001";
const contractId = "a00003c0-0000-4000-8000-000000000002";
const documentId = "a00003c0-0000-4000-8000-000000000003";
const logId = "a00003c0-0000-4000-8000-000000000004";

async function demoOwner(): Promise<ServiceContext> {
  const project = await prisma.project.findFirstOrThrow({
    where: {
      id: projectId,
      code: "DEMO-002",
      name: "Ampliación Demo Sur",
      status: "ACTIVE",
      companyId,
      clientContactId,
      tenant: { slug: "demo", name: "Bloqer Demo Construcciones" },
      company: { name: "Bloqer Demo Construcciones", status: "ACTIVE" },
      client: { legalName: "Cliente Demo SA", status: "ACTIVE" },
      contractSheets: { none: {} },
      certifications: { none: {} },
      salesInvoices: { none: {} },
      receivables: { none: {} },
      collections: { none: {} },
      accountMovements: { none: {} },
      payables: { none: {} },
      payments: { none: {} },
      budgets: { none: { id: { not: budgetId } } },
      contracts: { none: { id: { not: contractId } } },
      jobsiteLogs: { none: { id: { not: logId } } },
    },
    select: {
      tenantId: true,
      createdBy: true,
      company: { select: { tenantId: true } },
      client: { select: { tenantId: true } },
    },
  });
  const { tenantId, createdBy } = project;
  assert.ok(createdBy);
  assert.equal(project.company?.tenantId, tenantId);
  assert.equal(project.client.tenantId, tenantId);
  const owner = await prisma.userMembership.findFirstOrThrow({
    where: {
      tenantId,
      companyId,
      userId: createdBy,
      status: "ACTIVE",
      roles: { has: "OWNER" },
      user: {
        status: "ACTIVE",
        name: "Usuario Guía Demo",
        emailVerified: { not: null },
        passwordHash: { not: null },
      },
    },
    select: { roles: true, userId: true },
  });
  return { tenantId, companyId, actorUserId: owner.userId, roles: owner.roles };
}

async function preparePrerequisites(ctx: ServiceContext) {
  const scope = { tenantId: ctx.tenantId, companyId, projectId };
  const createdBy = ctx.actorUserId;
  await prisma.$transaction(async (tx) => {
    const existing = await tx.budget.findUnique({ where: { id: budgetId } });
    if (existing) {
      assert.equal(existing.projectId, projectId);
      assert.equal(existing.tenantId, scope.tenantId);
      assert.equal(existing.companyId, companyId);
      assert.equal(existing.status, "APPROVED");
      return;
    }
    await tx.budget.create({
      data: {
        ...scope,
        id: budgetId,
        name: "Presupuesto interno Demo Sur",
        versionNumber: 1,
        createdBy,
        currency: "ARS",
        status: "APPROVED",
        totalCost: "6400000",
        totalSalePrice: "8960000",
        approvedSnapshotTotalCost: "6400000",
        approvedSnapshotTotalSalePrice: "8960000",
        settings: { create: { profitPct: "40" } },
      },
    });
    const costs = [
      {
        name: "Ejecución de muros",
        unit: "m2",
        quantity: "120",
        unitCostDirect: "30000",
        unitSalePrice: "42000",
        totalCostDirect: "3600000",
        totalSalePrice: "5040000",
      },
      {
        name: "Colocación de zócalos",
        unit: "ml",
        quantity: "80",
        unitCostDirect: "35000",
        unitSalePrice: "49000",
        totalCostDirect: "2800000",
        totalSalePrice: "3920000",
      },
    ];
    for (const [sortOrder, { name, ...item }] of costs.entries()) {
      const node = await tx.wbsNode.create({
        data: {
          budgetId,
          name,
          type: "ITEM",
          code: "0" + (sortOrder + 1),
          sortOrder,
          costItem: { create: { budgetId, ...item } },
        },
      });
      if (sortOrder === 0)
        await tx.jobsiteLog.create({
          data: {
            ...scope,
            id: logId,
            createdBy,
            status: "APPROVED",
            title: "Parte de prueba Demo Sur",
            logDate: new Date("2026-08-20"),
            progress: {
              create: { wbsNodeId: node.id, quantityCompleted: "30", physicalPct: "25" },
            },
          },
        });
    }
  });
  await createProjectContract(
    {
      id: contractId,
      projectId,
      baseAmount: pilotAmount,
      currency: "ARS",
      startDate: "2026-08-01",
      endDate: "2099-12-31",
    },
    ctx,
  );
  const contract = await getProjectContract(projectId, contractId, ctx);
  if (contract.status === "DRAFT") {
    // Same metadata-only document double as contract-lifecycle.live.test. No external object or upload.
    const fileName = "contrato-sintetico-demo-sur.pdf";
    const mock = Buffer.from("%PDF-1.4\n% Ampliacion Demo Sur - prueba sin validez\n%%EOF\n");
    const original = await prisma.documentAttachment.upsert({
      where: { id: documentId },
      update: {},
      create: {
        ...scope,
        id: documentId,
        linkedEntityType: "CONTRACT",
        linkedEntityId: contractId,
        fileName,
        originalFileName: fileName,
        mimeType: "application/pdf",
        sizeBytes: mock.length,
        storageProvider: "R2",
        status: "ACTIVE",
        contentSha256: createHash("sha256").update(mock).digest("hex"),
        storageKey: "fixture-only/" + fileName,
        category: "CONTRACT",
        uploadedBy: createdBy,
        description: "Referencia sintética local sin archivo remoto.",
      },
    });
    await activateProjectContract(
      projectId,
      contractId,
      { expectedVersion: contract.version, documentId: original.id },
      ctx,
    );
  }
}

function inside(base: string, child: string) {
  const path = relative(base, child);
  return path !== "" && path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}

async function outputDirectory() {
  const temp = await realpath(tmpdir());
  const repo = await realpath(fileURLToPath(new URL("../../../../", import.meta.url)));
  assert.ok(temp !== repo && !inside(repo, temp), "Use a temporary directory outside the checkout");
  const configured = process.env.BLOQER_PILOT_XLSX_DIR;
  if (!configured) return mkdtemp(join(temp, "bloqer-demo-sur-"));
  const target = resolve(configured);
  const parent = await realpath(dirname(target));
  assert.ok(
    parent === temp || inside(temp, parent),
    "Use an existing parent in the temporary directory",
  );
  const output = join(parent, basename(target));
  assert.ok(inside(temp, output));
  assert.ok(output !== repo && !inside(repo, output), "Do not write fixtures to the checkout");
  await mkdir(output, { recursive: true });
  assert.equal(await realpath(output), output, "The fixture requires a real temporary directory");
  return output;
}

test("the Demo Sur quote and four sequential periods reconcile using the production XLSX reader", () => {
  contractSheetPilotBooks();
});

/**
 * Opt-in E2E fixture for the disposable, docs-seeded PostgreSQL cluster only.
 * Leave prerequisites for the UI run. Re-running setup never resets operator work.
 * Run from packages/services with BLOQER_CONTRACT_SHEET_PILOT=1 and the local audit variables.
 */
test(
  "Demo Sur is ready for publishing the first contractual sheet",
  {
    skip: process.env.BLOQER_CONTRACT_SHEET_PILOT !== "1",
  },
  async (t) => {
    assert.equal(process.env.BLOQER_AUDIT_TEST_DATABASE, "bloqer_audit_contracts_local");
    assert.equal(await assertAuditDatabaseIdentity(prisma), "bloqer_audit_contracts_local");
    const ctx = await demoOwner();
    const { offer, measurements } = contractSheetPilotBooks();
    const output = await outputDirectory();
    await preparePrerequisites(ctx);
    await demoOwner();
    const mode = await getProjectCertificationMode(projectId, ctx);
    assert.equal(mode.canManage, true);
    const options = await listContractSheetOptions(projectId, ctx);
    assert.equal(options.canPublish, mode.mode === "OFFICIAL");
    assert.deepEqual(
      options.contracts.map((c) => [c.id, c.baseAmount]),
      [[contractId, pilotAmount]],
    );
    assert.deepEqual(options.sheets, []);
    assert.equal(await prisma.wbsNode.count({ where: { budgetId, type: "ITEM" } }), 2);
    assert.equal(
      await prisma.jobsiteLog.count({ where: { id: logId, projectId, status: "APPROVED" } }),
      1,
    );
    for (const [file, bytes] of [
      ["oferta-demo-sur.xlsx", offer],
      ["actas-demo-sur.xlsx", measurements],
    ] as const) {
      const path = join(output, file);
      try {
        await writeFile(path, bytes, { flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        assert.ok(
          (await readFile(path)).equals(bytes),
          "An existing workbook differs. Choose a fresh temporary directory.",
        );
      }
      t.diagnostic(path);
    }
    t.diagnostic("/proyectos/" + projectId + "/certificaciones");
  },
);

/**
 * Optional second step after BLOQER_CONTRACT_SHEET_PILOT=1. The same local server,
 * seed and pristine-project checks are mandatory. Leave all four states visible
 * in the disposable browser session, never reset or overwrite an operator's data.
 */
test(
  "Demo Sur separates approved work, draft invoices, receivables and actual deposits",
  { skip: process.env.BLOQER_CONTRACT_SHEET_PROJECTION !== "1" },
  async (t) => {
    assert.equal(process.env.BLOQER_AUDIT_TEST_DATABASE, "bloqer_audit_contracts_local");
    assert.equal(await assertAuditDatabaseIdentity(prisma), "bloqer_audit_contracts_local");
    const ctx = await demoOwner();
    const bank = await prisma.treasuryAccount.findFirstOrThrow({
      where: {
        tenantId: ctx.tenantId,
        companyId,
        name: "Cuenta Demo Conciliación",
        type: "BANK",
        currency: "ARS",
        status: "ACTIVE",
      },
      select: { id: true },
    });
    const initialBalance = await getAccountBalance(bank.id);
    const baseline = await getConsolidatedCashProjectionReport(ctx);
    const before = baseline.rows.find((row) => row.currency === "ARS");
    assert.ok(before?.cashBalance && before.expectedInflows && before.projectedBalance);
    assert.ok(baseline.unbilled);
    const initialUnbilled = baseline.unbilled.currencies.find((row) => row.currency === "ARS");
    const { offer, measurements } = contractSheetPilotBooks();
    const quote = previewContractSheetXlsx(offer, { expectedAmount: pilotAmount });
    assert.deepEqual(quote.errors, []);
    await setProjectCertificationMode({ projectId, mode: "OFFICIAL", expectedMode: null }, ctx);
    const { id: contractSheetId } = await publishContractSheet(
      { projectId, budgetId, contractId, items: quote.items, sourceName: "oferta-demo-sur.xlsx" },
      ctx,
    );
    const stages = [
      ["2026-08-31", "F", "1200000.00", "2026-09", "paid"],
      ["2026-09-30", "K", "2520000.00", "2026-10", "approved"],
      ["2026-10-31", "P", "3180000.00", "2026-11", "draft"],
      ["2026-11-30", "U", "5100000.00", "2026-12", "partial"],
    ] as const;
    const pending = new Map<string, string | null>();
    for (const [periodEnd, blockStartColumn, amount, issuedMonth, stage] of stages) {
      const { id, number } = await createCertification(
        {
          projectId,
          budgetId,
          contractSheetId,
          periodStart: periodEnd.slice(0, 8) + "01",
          periodEnd,
        },
        ctx,
      );
      if (stage === "paid") assert.equal(number, 1);
      const first = await reviewContractMeasurementImport(
        id,
        measurements,
        { blockStartColumn },
        ctx,
      );
      assert.deepEqual(first.errors, []);
      assert.equal(first.proposedInput, null);
      const reviewed = first.review.flatMap(({ contractItemId, source, code }) => {
        if (!source || compareDecimal(source.periodPct, "0") <= 0) return [];
        return [
          {
            contractItemId,
            periodPct: source.periodPct,
            physicalPct: code === "13.1" ? "25" : source.periodPct,
          },
        ];
      });
      const confirmed = await reviewContractMeasurementImport(
        id,
        measurements,
        { blockStartColumn, expectedRevision: first.revision, reviewed },
        ctx,
      );
      assert.deepEqual(confirmed.errors, []);
      assert.ok(confirmed.proposedInput);
      const saved = await saveContractMeasurement(confirmed.proposedInput, ctx);
      assert.equal(saved.totalAmount, amount);
      await issueCertification(id, ctx, issuedMonth + "-03", saved.revision);
      await approveCertification(id, ctx);
      if (stage === "approved") {
        pending.set(id, null);
        continue;
      }
      const invoice = await createInvoiceFromCertification(
        {
          certificationId: id,
          issueDate: issuedMonth + "-04",
          dueDate: issuedMonth + "-18",
          invoiceLetter: "B",
          taxRate: "0",
          iibbPerceptionRate: "0",
        },
        ctx,
      );
      assert.equal(invoice.totalAmount, amount);
      if (stage === "draft") {
        pending.set(id, invoice.id);
        continue;
      }
      await issueSalesInvoice(invoice.id, ctx, projectId);
      const debt = await prisma.receivable.findFirstOrThrow({
        where: { tenantId: ctx.tenantId, companyId, projectId, salesInvoiceId: invoice.id },
      });
      const receipt = {
        accountId: bank.id,
        receivableId: debt.id,
        collectionDate: issuedMonth + "-14",
        amount: stage === "paid" ? amount : "2100000.00",
        reference: "Simulación demo " + issuedMonth,
        paymentMethod: "BANK_TRANSFER" as const,
        idempotencyKey: randomUUID(),
      };
      const original = await createCollection(receipt, ctx, projectId);
      assert.equal((await createCollection(receipt, ctx, projectId)).id, original.id);
    }

    const company = await getConsolidatedCashProjectionReport(ctx);
    const after = company.rows.find((row) => row.currency === "ARS");
    const project = await getProjectCashProjectionReport(projectId, {}, ctx);
    const position = await getProjectCashPositionProjection(
      projectId,
      { asOfDate: "2026-12-28" },
      ctx,
    );
    const delta = (end: string | null | undefined, start: string) => {
      assert.ok(end);
      return serializeMoneyDecimal(new Prisma.Decimal(end).minus(start));
    };
    for (const report of [company, project, position]) {
      assert.ok(report.unbilled);
      const items = report.unbilled.items.filter((item) => item.projectId === projectId);
      assert.equal(items.length, pending.size);
      assert.deepEqual(
        new Map(items.map((item) => [item.certificationId, item.draftInvoiceId])),
        pending,
      );
      const ars = report.unbilled.currencies.find((row) => row.currency === "ARS");
      assert.equal(
        delta(ars?.amount, report === company ? (initialUnbilled?.amount ?? "0") : "0"),
        "5700000.00",
      );
      assert.equal(ars?.count, 2 + (report === company ? (initialUnbilled?.count ?? 0) : 0));
    }
    assert.equal(delta(after?.expectedInflows, before.expectedInflows), "3000000.00");
    assert.equal(delta(after?.cashBalance, before.cashBalance), "3300000.00");
    assert.equal(delta(after?.projectedBalance, before.projectedBalance), "6300000.00");
    assert.equal(
      serializeMoneyDecimal((await getAccountBalance(bank.id)).minus(initialBalance)),
      "3300000.00",
    );
    assert.equal(project.currencies[0]?.totalExpectedInflows, "3000000.00");
    assert.equal(position.currencies[0]?.collectionsReceived, "3300000.00");
    assert.equal(position.currencies[0]?.receivablesDue, "3000000.00");
    assert.equal(position.currencies[0]?.projectedCapital, "6300000.00");
    assert.equal(
      await prisma.accountMovement.count({
        where: {
          tenantId: ctx.tenantId,
          companyId,
          projectId,
          accountId: bank.id,
          sourceType: "COLLECTION",
        },
      }),
      2,
    );
    t.diagnostic("/proyectos/" + projectId + "/finanzas");
    t.diagnostic("/finanzas?proyeccion=consolidada#proyeccion-liquidez");
  },
);
