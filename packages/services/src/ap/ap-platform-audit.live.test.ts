/** Maintained AG-09 SQL regressions. Never writes before effective isolated-DB verification. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import * as XLSX from "xlsx";
import { createFakeAiProvider } from "@bloqer/ai";
import { Prisma, prisma } from "@bloqer/database";
import { createSupplierInvoiceSchema, registerApExpenseSchema, createJournalEntrySchema } from "@bloqer/validators";
import { cancelJournalEntry, createJournalEntryAsAutomation, postJournalEntry, reversePostedJournalEntry, updateJournalEntry } from "../accounting/journal-entry.service";
import { listPostedJournalBook } from "../accounting/accounting-reports.service";
import { getJournalEntrySourceLink } from "../accounting/journal-entry-source-link.service";
import { closeFinancialPeriod, reopenFinancialPeriod } from "../finance/period-lock.service";
import { buildProjectOperationalListExport, exportProjectOperationalListXlsx, readCompanySupplierInvoicesForExport } from "../report-exports/operational-list-export.service";
import { clearProjectAccessModeCache } from "../security/access";
import { getAccountBalance } from "../treasury/balance.service";
import { closeTreasuryAccount, createTreasuryAccount } from "../treasury/treasury-account.service";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { ServiceError, type ServiceContext } from "../types";
import { resolveCompanyIdForAp, createSupplierInvoice, recoverSupplierInvoiceAttempt, issueSupplierInvoice, updateSupplierInvoice, cancelSupplierInvoice, getCompanySupplierInvoiceById, listCompanySupplierInvoices, listSupplierInvoicesByProject, countOpenSupplierInvoicesByProject, getSupplierInvoiceById } from "./supplier-invoice.service";
import { createPayment, cancelPayment, listPaymentsByProject, PayableBalanceChangedError } from "./payment.service";
import { getCompanyPayableById, getPayableById, listPayablesByProject, summarizePayablesByProject, listPayablesFieldBoard } from "./payable.service";
import { matchAuthorizedIssuer, previewSupplierInvoiceDocument } from "./supplier-invoice-document-preview.service";
import { assertApTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { assertProjectAllowsOperationalMutation } from "../project/project-operational-guard";
import { supplierInvoiceCaptureContext } from "./supplier-invoice-capture";
import { getSupplierAccount } from "./supplier-account.service";
import { registerApExpense } from "./register-ap-expense.service";
import { createSupplierCreditNoteFromInvoice, createSupplierDebitNoteFromInvoice, issueSupplierCreditNote, issueSupplierDebitNote, cancelSupplierCreditNote } from "./credit-debit-note.service";

const invalid = (error: unknown) => error instanceof ServiceError && error.code === "VALIDATION";
const conflict = (error: unknown) => error instanceof ServiceError && error.code === "CONFLICT";
const denied = (error: unknown) => error instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND", "CONFLICT"].includes(error.code);

describe("AG-09 AP on isolated SQL", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  const tenantId = randomUUID(), foreignTenantId = randomUUID(), companyId = randomUUID(), secondCompanyId = randomUUID(), foreignCompanyId = randomUUID();
  const actorId = randomUUID(), otherActorId = randomUUID(), supplierId = randomUUID(), foreignSupplierId = randomUUID();
  const usdAccountId = randomUUID(), arsAccountId = randomUUID(), projectId = randomUUID(), foreignProjectId = randomUUID();
  const budgetId = randomUUID(), foreignBudgetId = randomUUID(), wbsId = randomUUID(), foreignWbsId = randomUUID();
  const debitAccountId = randomUUID(), creditAccountId = randomUUID();
  const ctx: ServiceContext = { tenantId, companyId, actorUserId: actorId, roles: ["OWNER"] };
  const day = "2026-11-05";
  const actorMembership = { userId_tenantId: { tenantId, userId: actorId } };
  const setActor = (session: ServiceContext) => prisma.userMembership.update({
    where: actorMembership, data: { roles: session.roles, companyId: session.companyId, status: "ACTIVE" },
  });
  let verified = false;
  before(async () => {
    await assertAuditDatabaseIdentity(prisma); verified = true;
    await prisma.$transaction(async tx => {
      await tx.tenant.createMany({ data: [tenantId, foreignTenantId].map(id => ({ id, name: "Synthetic AG09 AP", slug: "audit-ap-" + id })) });
      await tx.company.createMany({ data: [
        { id: companyId, tenantId, name: "Synthetic AP A", ivaCondition: "RESPONSIBLE_INSCRIPTO" },
        { id: secondCompanyId, tenantId, name: "Synthetic AP B", legalName: "Synthetic AP B Legal" },
        { id: foreignCompanyId, tenantId: foreignTenantId, name: "Synthetic foreign AP" },
      ] });
      await tx.user.create({ data: { id: actorId, status: "ACTIVE", email: "audit-ap-" + actorId + "@example.test" } });
      await tx.userMembership.create({ data: { tenantId, companyId, userId: actorId, roles: ["OWNER"] } });
      await tx.user.create({ data: { id: otherActorId, status: "ACTIVE", email: "audit-ap-" + otherActorId + "@example.test" } });
      await tx.userMembership.create({ data: { tenantId, companyId: secondCompanyId, userId: otherActorId, roles: ["OWNER"] } });
      for (const [id, tenant] of [[supplierId, tenantId], [foreignSupplierId, foreignTenantId]]) {
        await tx.contact.create({ data: { id: id!, tenantId: tenant!, legalName: "Synthetic AP counterparty", country: "AR", ivaCondition: "RESPONSIBLE_INSCRIPTO",
          roles: { create: [{ tenantId: tenant!, role: "SUPPLIER" }, { tenantId: tenant!, role: "CLIENT" }] } } });
      }
      await tx.treasuryAccount.createMany({ data: [
        { id: usdAccountId, tenantId, companyId: null, name: "Synthetic AP USD", type: "BANK", currency: "USD", openingBalance: "100000" },
        { id: arsAccountId, tenantId, companyId: null, name: "Synthetic AP ARS", type: "CASH", currency: "ARS", openingBalance: "100000" },
      ] });
      for (const scope of [
        { tenantId, companyId, projectId, budgetId, contactId: supplierId, wbsId },
        { tenantId: foreignTenantId, companyId: foreignCompanyId, projectId: foreignProjectId, budgetId: foreignBudgetId, contactId: foreignSupplierId, wbsId: foreignWbsId },
      ]) {
        await tx.project.create({ data: { id: scope.projectId, tenantId: scope.tenantId, companyId: scope.companyId, clientContactId: scope.contactId, code: "AP-AUDIT", name: "Synthetic AP project", status: "ACTIVE" } });
        await tx.budget.create({ data: { id: scope.budgetId, tenantId: scope.tenantId, companyId: scope.companyId, projectId: scope.projectId, versionNumber: 1, name: "Synthetic AP budget", status: "APPROVED" } });
        await tx.wbsNode.create({ data: { id: scope.wbsId, budgetId: scope.budgetId, type: "ITEM", code: "1", name: "Synthetic AP cost" } });
      }
      await tx.companyProcurementSettings.create({ data: { companyId, apPaymentNotificationChannel: "IN_APP" } });
      await tx.accountingAccount.createMany({ data: [
        { id: debitAccountId, tenantId, companyId, code: "AP-TEST-DEBIT", name: "Synthetic AP GL debit", type: "ASSET" },
        { id: creditAccountId, tenantId, companyId, code: "AP-TEST-CREDIT", name: "Synthetic AP GL credit", type: "LIABILITY" },
      ] });
      for (const tenant of [tenantId, foreignTenantId]) await tx.tenantModuleSetting.create({ data: { tenantId: tenant, moduleKey: "ACCOUNTING", isEnabled: false } });
    }, { timeout: 30_000 });
  });
  after(async () => {
    if (!verified) return;
    const tenants = { in: [tenantId, foreignTenantId] };
    try {
      await prisma.$transaction(async tx => {
        await tx.notification.deleteMany({ where: { tenantId: tenants } });
        await tx.emailDeliveryLog.deleteMany({ where: { tenantId: tenants } });
        await tx.journalEntryLine.deleteMany({ where: { journalEntry: { tenantId: tenants } } });
        await tx.journalEntry.deleteMany({ where: { tenantId: tenants, reversesEntryId: { not: null } } });
        await tx.journalEntry.deleteMany({ where: { tenantId: tenants } });
        await tx.accountingAccount.deleteMany({ where: { tenantId: tenants } });
        await tx.accountMovement.deleteMany({ where: { tenantId: tenants } });
        await tx.payment.deleteMany({ where: { tenantId: tenants } });
        await tx.payableCreditApplication.deleteMany({ where: { tenantId: tenants } });
        await tx.payable.deleteMany({ where: { tenantId: tenants } });
        await tx.supplierInvoiceLine.deleteMany({ where: { invoice: { tenantId: tenants } } });
        await tx.supplierInvoice.deleteMany({ where: { tenantId: tenants } });
        await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrder: { tenantId: tenants } } });
        await tx.purchaseOrder.deleteMany({ where: { tenantId: tenants } });
        await tx.treasuryAccount.deleteMany({ where: { tenantId: tenants } });
        await tx.wbsNode.deleteMany({ where: { budget: { tenantId: tenants } } });
        await tx.budget.deleteMany({ where: { tenantId: tenants } });
        await tx.project.deleteMany({ where: { tenantId: tenants } });
        await tx.auditLog.deleteMany({ where: { tenantId: tenants } });
        await tx.companyProcurementSettings.deleteMany({ where: { company: { tenantId: tenants } } });
        await tx.contactRole.deleteMany({ where: { tenantId: tenants } });
        await tx.contact.deleteMany({ where: { tenantId: tenants } });
        await tx.userMembership.deleteMany({ where: { tenantId: tenants } });
        await tx.tenantModuleSetting.deleteMany({ where: { tenantId: tenants } });
        await tx.company.deleteMany({ where: { tenantId: tenants } });
        await tx.tenant.deleteMany({ where: { id: tenants } });
        await tx.user.deleteMany({ where: { id: { in: [actorId, otherActorId] } } });
      }, { timeout: 30_000 });
    } finally { await prisma.$disconnect(); }
  });
  async function issued(currency = "ARS", project = false, context = ctx) {
    const draft = await createSupplierInvoice(createSupplierInvoiceSchema.parse({ projectId: project ? projectId : null,
      supplierContactId: supplierId, issueDate: day, dueDate: "2026-12-05", currency, fxRate: currency === "USD" ? "1200" : undefined,
      invoiceLetter: "A", iibbPerceptionRate: "0", lines: [{ description: "Synthetic AP expense", quantity: "1", unitPrice: "100", taxRate: "0", wbsNodeId: project ? wbsId : null }] }), context);
    await issueSupplierInvoice(draft.id, context);
    const payable = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: draft.id } });
    return { invoiceId: draft.id, payable };
  }
  const journalInput = (paymentId: string) => createJournalEntrySchema.parse({ entryDate: day, description: "Synthetic AP GL boundary", sourceType: "PAYMENT", sourceId: paymentId,
    lines: [{ accountId: debitAccountId, debit: "40", credit: "0", currency: "ARS" }, { accountId: creditAccountId, debit: "0", credit: "40", currency: "ARS" }] });
  async function paidWithJournal() {
    const s = await issued();
    const payment = await createPayment({ payableId: s.payable.id, reviewedBalance: "100", accountId: arsAccountId, paymentDate: day,
      amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx);
    const journal = await createJournalEntryAsAutomation(journalInput(payment.id), ctx, companyId);
    return { ...s, payment, journal };
  }
  const setAccounting = (isEnabled: boolean) => prisma.tenantModuleSetting.update({ where: { tenantId_moduleKey: { tenantId, moduleKey: "ACCOUNTING" } }, data: { isEnabled } });

  it("T34 and T37 keep the complete authorized balance, scope of the link and company behind each code", async () => {
    const { buildAiExecutionContext } = await import("../ai/context");
    const { createDefaultBloqerAiToolRegistry } = await import("../ai/create-default-registry");
    const { getPayableAgingReport } = await import("../aging/aging.service");
    const registry = createDefaultBloqerAiToolRegistry();
    const ask = (service: ServiceContext, args = {}) => registry.execute(buildAiExecutionContext({ service }), {
      id: randomUUID(), name: "get_payables", argumentsJson: JSON.stringify(args),
    });
    const base = { tenantId, companyId, supplierContactId: supplierId, projectId: null,
      issueDate: new Date(day), dueDate: new Date("2026-12-05"), currency: "ARS" };
    const rows = [
      ...Array.from({ length: 500 }, (_, i) => ({ ...base, number: 20000 + i })),
      { ...base, number: 20500, dueDate: new Date("2027-12-05") },
      { ...base, number: 20501, projectId },
      { ...base, number: 20500, companyId: secondCompanyId },
      { ...base, number: 20502, companyId: secondCompanyId, currency: "USD" },
      { ...base, number: 20503, tenantId: foreignTenantId, supplierContactId: foreignSupplierId, companyId: foreignCompanyId },
    ].map(row => ({ ...row, id: randomUUID() }));
    const ids = rows.map(row => row.id);
    const scope = { companyOnly: true } as const;
    const global = { ...ctx, companyId: null };
    try {
      await prisma.supplierInvoice.createMany({ data: rows.map(row => ({
        ...row, status: "ISSUED", subtotal: "100", totalAmount: "100", amountArs: "100",
      })) });
      await prisma.payable.createMany({ data: rows.map(({ id, number, ...row }) => ({
        ...row, supplierInvoiceId: id, originalAmount: "100",
        ...(number < 20500 ? { paidAmount: "100", status: "PAID" as const } : {}),
      })) });
      const board = await listPayablesFieldBoard(ctx, scope);
      assert.equal(board.total, 501);
      assert.equal(board.kpis.paid, 500);
      assert.equal(board.kpis.pending, 1);
      assert.deepEqual(board.rows.map(r => r.supplierInvoiceCode), ["FP-20500"]);
      const paid = await Promise.all([1, 2, 3].map(page => listPayablesFieldBoard(ctx, scope, { field: "paid", page })));
      assert.deepEqual(paid.map(b => b.rows.length), [200, 200, 100]);
      assert.equal(new Set(paid.flatMap(b => b.rows.map(r => r.id))).size, 500);
      const last = paid[2]!.rows.at(-1)!;
      const found = await listPayablesFieldBoard(ctx, scope, { field: "paid", search: last.supplierInvoiceCode!, page: 9 });
      assert.deepEqual(found.rows, [last]);
      assert.equal(found.page, 1);
      assert.equal((await listPayablesFieldBoard(ctx, { projectId })).total, 1);
      await assert.rejects(listPayablesFieldBoard(ctx, { projectId: foreignProjectId }), denied);
      const report = JSON.parse((await ask(ctx, { limit: 1 })).content);
      assert.equal(report.data.totals.totalBalance, "200.00");
      assert.equal(report.data.top.length, 1);
      assert.deepEqual(report.data.balanceByScope, [{ currency: "ARS", withoutProject: "100.00", projects: "100.00" }]);
      assert.equal((await getPayableAgingReport({ corporateOnly: true }, ctx)).totals?.totalBalance,
        report.data.balanceByScope[0].withoutProject);
      assert.deepEqual(report.ui.links, [{ label: "Ver cuentas sin obra", href: "/finanzas/cuentas-por-pagar" }]);
      assert.equal(JSON.parse((await ask(ctx, { projectId })).content).ui.links[0].href, `/proyectos/${projectId}/cuentas-por-pagar`);
      assert.equal((await ask(ctx, { projectId: foreignProjectId })).isError, true);
      const pm: ServiceContext = { ...ctx, roles: ["PROJECT_MANAGER"] };
      await assert.rejects(listPayablesFieldBoard(pm, scope), denied);
      assert.equal((await ask(pm)).isError, true);
      await setActor(global);
      const consolidated = JSON.parse((await ask(global)).content).data;
      assert.equal(consolidated.totals, null);
      assert.deepEqual(consolidated.balanceByScope.sort((a: {currency:string}, b: {currency:string}) => a.currency.localeCompare(b.currency)), [
        { currency: "ARS", withoutProject: "200.00", projects: "100.00" },
        { currency: "USD", withoutProject: "100.00", projects: "0.00" },
      ]);
      const labels = ["Synthetic AP A", "Synthetic AP B Legal"];
      const sameCode = await listPayablesFieldBoard(global, scope, { search: "fp-20500" });
      assert.deepEqual(sameCode.rows.map(r => r.companyName).sort(), labels);
      assert.deepEqual(consolidated.top.filter((r: {invoiceNumber:number}) => r.invoiceNumber === 20500)
        .map((r: {companyName:string}) => r.companyName).sort(), labels);
      assert.equal((await listPayablesFieldBoard(global, scope, { search: "b legal" })).matchedCount, 2);
      assert.equal((await listPayablesFieldBoard(global, scope, { search: "fp-20503" })).matchedCount, 0);
      // Legacy precision must be rounded once per scope, just like the linked report.
      await prisma.payable.updateMany({
        where: { tenantId, supplierInvoiceId: { in: rows.filter(r => r.number === 20500).map(r => r.id) } },
        data: { paidAmount: "98.9950", status: "PARTIAL" },
      });
      const legacy = JSON.parse((await ask(global)).content).data.balanceByScope;
      assert.equal(legacy.find((r: { currency: string }) => r.currency === "ARS").withoutProject, "2.01");
      assert.equal((await getPayableAgingReport({ corporateOnly: true }, global)).byCurrency.ARS?.totalBalance, "2.01");
    } finally {
      await setActor(ctx);
      const tenants = { in: [tenantId, foreignTenantId] };
      await prisma.payable.deleteMany({ where: { tenantId: tenants, supplierInvoiceId: { in: ids } } });
      await prisma.supplierInvoice.deleteMany({ where: { tenantId: tenants, id: { in: ids } } });
    }
  });

  it("T25 corporate exports include all 101 matching rows and distinguish equal numbers across companies", async () => {
    const { exportCompanyPayablesCsv, exportCompanySupplierInvoicesCsv, exportCompanySupplierInvoicesXlsx, exportPayableAgingCsv,
      parseCompanyPayableExportFilters, parseCompanySupplierInvoiceExportFilters } = await import("../report-exports/report-export.service");
    const { parseBuiltCsv } = await import("../report-exports/csv-export.service");
    const base = { tenantId, companyId, supplierContactId: supplierId, projectId: null,
      issueDate: new Date(day), dueDate: new Date("2026-12-05"), currency: "ARS" };
    const fixtures = [
      ...Array.from({ length: 101 }, (_, i) => ({ ...base, number: 10001 + i })),
      { ...base, companyId: secondCompanyId, number: 10001 },
      { ...base, projectId, number: 10102 },
      { ...base, tenantId: foreignTenantId, companyId: foreignCompanyId, supplierContactId: foreignSupplierId, number: 10103 },
    ].map(row => ({ ...row, id: randomUUID() }));
    const ids = fixtures.map(row => row.id);
    const where = { tenantId: { in: [tenantId, foreignTenantId] } };
    const query = { search: "  COUNTERPARTY  ", dir: "desc", page: "2", companyId: secondCompanyId, projectId };
    const payable = parseCompanyPayableExportFilters({ ...query, from: "2026-12-05", to: "2026-12-05" });
    const invoice = parseCompanySupplierInvoiceExportFilters({ ...query, from: day, to: day });
    try {
      await prisma.supplierInvoice.createMany({ data: fixtures.map(row => ({
        ...row, status: "ISSUED" as const, subtotal: "100.01", totalAmount: "100.01", amountArs: "100.01",
      })) });
      await prisma.payable.createMany({ data: fixtures.map(({ id, ...row }) => ({
        tenantId: row.tenantId, companyId: row.companyId, supplierContactId: row.supplierContactId,
        projectId: row.projectId, currency: row.currency, issueDate: row.issueDate, dueDate: row.dueDate,
        supplierInvoiceId: id, originalAmount: "100.01",
      })) });
      const global = { ...ctx, companyId: null };
      for (const session of [ctx, global]) {
        await setActor(session);
        const [ap, invoices, xlsx] = await Promise.all([
          exportCompanyPayablesCsv(payable, session), exportCompanySupplierInvoicesCsv(invoice, session),
          exportCompanySupplierInvoicesXlsx(invoice, session),
        ]);
        const debt = parseBuiltCsv(ap.content), bills = parseBuiltCsv(invoices.content);
        const aging = parseBuiltCsv((await exportPayableAgingCsv({ corporateOnly: true }, session)).content);
        assert.equal(aging.rows.length, session.companyId ? 101 : 102);
        assert.equal(aging.headers.includes("Empresa"), !session.companyId);
        if (!session.companyId) {
          assert.deepEqual(aging.rows.filter(r => r[aging.headers.indexOf("NroFactura")] === "10001")
            .map(r => r[aging.headers.indexOf("Empresa")]).sort(), ["Synthetic AP A", "Synthetic AP B Legal"]);
        }
        const book = XLSX.read(xlsx.buffer, { type: "buffer" });
        assert.deepEqual(XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]!]!, { header: 1 }), [bills.headers, ...bills.rows]);
        const expected = Array.from({ length: 101 }, (_, i) => `FP-${10001 + i}`);
        if (!session.companyId) expected.push("FP-10001");
        for (const table of [debt, bills]) {
          const code = table.headers.indexOf(table === debt ? "Factura" : "Codigo");
          assert.deepEqual(table.rows.map(row => row[code]).sort(), [...expected].sort());
          assert.ok(table.rows.every(row => row.at(-1) === "100.01"));
          const company = table.headers.indexOf("Empresa");
          if (session.companyId) assert.equal(company, -1);
          else assert.deepEqual(table.rows.filter(row => row[code] === "FP-10001").map(row => row[company]).sort(),
            ["Synthetic AP A", "Synthetic AP B Legal"]);
        }
      }
      await setActor(ctx);
      const empty = await exportCompanyPayablesCsv(parseCompanyPayableExportFilters({ ...query, search: "Missing supplier" }), ctx);
      assert.equal(parseBuiltCsv(empty.content).rows.length, 0);
      const buyer: ServiceContext = { ...ctx, roles: ["PROCUREMENT"] };
      await setActor(buyer);
      await assert.rejects(exportCompanyPayablesCsv(payable, buyer), denied);
      await assert.rejects(exportCompanySupplierInvoicesXlsx(invoice, buyer), denied);
    } finally {
      await setActor(ctx);
      await prisma.payable.deleteMany({ where: { ...where, supplierInvoiceId: { in: ids } } });
      await prisma.supplierInvoice.deleteMany({ where: { ...where, id: { in: ids } } });
    }
  });

  it("invoice matching uses only active supplier roles in the authorized tenant and honors Directory access", async () => {
    const issuer = { supplierName: "áridos solar", supplierTaxId: null };
    const candidates = async (session = ctx) => matchAuthorizedIssuer(issuer, projectId, session);
    const id = randomUUID();
    for (const [tenant, role, state, roleState] of [
      [tenantId, "EMPLOYEE", "ACTIVE", "ACTIVE"],
      [tenantId, "SUPPLIER", "ARCHIVED", "ACTIVE"],
      [tenantId, "SUPPLIER", "ACTIVE", "INACTIVE"],
      [foreignTenantId, "SUPPLIER", "ACTIVE", "ACTIVE"],
    ] as const) {
      await prisma.contact.create({ data: { tenantId: tenant, legalName: "Áridos Solar", status: state,
        roles: { create: { tenantId: tenant, role, status: roleState } } } });
    }
    assert.deepEqual(await candidates(), { decision: "none", candidates: [] });
    await prisma.contact.create({ data: { id, tenantId, legalName: "Canteras del Sol SRL", fantasyName: "ARIDOS SOLAR",
      taxIdType: "CUIT", taxId: "30-12345678-9", roles: { create: { tenantId, role: "SUPPLIER" } } } });
    assert.deepEqual(await candidates(), { decision: "select", candidates: [{ id, basis: "fantasy", taxEnding: "6789" }] });
    const fiscal = await matchAuthorizedIssuer({ supplierName: null, supplierTaxId: "30123456789" }, null, ctx);
    assert.deepEqual(fiscal, { decision: "select", candidates: [{ id, basis: "tax", taxEnding: "6789" }] });
    assert.equal(await candidates({ ...ctx, roles: [] }), undefined);
    const where = { tenantId, moduleKey: "DIRECTORY" as const };
    await prisma.tenantModuleSetting.create({ data: { ...where, isEnabled: false } });
    try { assert.equal(await candidates(), undefined); }
    finally { await prisma.tenantModuleSetting.deleteMany({ where }); }
  });

  it("isolates AP reads, paging and actual exports by company and project before applying class and search", async t => {
    const shared = await prisma.project.create({ data: { tenantId, companyId: null, clientContactId: supplierId,
      code: "AP-READ", name: "Synthetic AP shared reads", status: "ACTIVE" } });
    const budget = await prisma.budget.create({ data: { tenantId, companyId: null, projectId: shared.id,
      name: "Synthetic shared budget", versionNumber: 1, status: "APPROVED" } });
    const item = await prisma.wbsNode.create({ data: { budgetId: budget.id, type: "ITEM", code: "1", name: "Synthetic line" } });
    const other = { ...ctx, actorUserId: otherActorId, companyId: secondCompanyId };
    const global = { ...ctx, companyId: null };
    const draft = (session: ServiceContext, project: string | null, unitPrice: string, purchaseOrderId?: string) =>
      createSupplierInvoice(createSupplierInvoiceSchema.parse({
        projectId: project, supplierContactId: supplierId, issueDate: day, dueDate: day, currency: "ARS", purchaseOrderId,
        invoiceLetter: "A", iibbPerceptionRate: "0", lines: [{ description: "Synthetic material", quantity: "1", unitPrice,
          taxRate: "0", wbsNodeId: project === shared.id ? item.id : project ? wbsId : null }],
      }), session);
    const a = await draft(ctx, shared.id, "100");
    const b = await draft(other, shared.id, "200");
    assert.equal(a.code, b.code);
    const order = await prisma.purchaseOrder.create({ data: {
      tenantId, companyId, projectId: shared.id, supplierContactId: supplierId, number: 41, status: "CONFIRMED",
      issueDate: new Date(day), subtotal: "50", totalAmount: "50", totalAmountArs: "50",
      lines: { create: { wbsNodeId: item.id, description: "Material", unit: "u", quantity: "1",
        unitPrice: "50", lineSubtotal: "50", lineTotal: "50" } },
    } });
    const linked = await draft(ctx, shared.id, "50", order.id);
    const privateInvoice = await draft(ctx, projectId, "315");
    const corporate = await draft(ctx, null, "425");
    const issueAndPay = async (id: string, session: ServiceContext) => {
      await issueSupplierInvoice(id, session, shared.id);
      const payable = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: id } });
      return createPayment({ payableId: payable.id, reviewedBalance: payable.originalAmount.toFixed(2), accountId: arsAccountId, paymentDate: day,
        amount: "40", idempotencyKey: randomUUID(), reference: null }, session, shared.id);
    };
    const paymentA = await issueAndPay(a.id, ctx);
    const paymentB = await issueAndPay(b.id, other);
    await t.test("T31 shared project notifications do not create rows for the other company's owner", async () => {
      const notices = await prisma.notification.count({ where: { tenantId,
        type: { in: ["PAYABLE_READY_TO_PAY", "PAYMENT_CONFIRMED"] },
        OR: [{ linkedEntityId: a.id, recipientUserId: otherActorId }, { linkedEntityId: b.id, recipientUserId: actorId }],
      } });
      assert.equal(notices, 0);
    });
    await t.test("scoped users page only their rows and global readers see both verified company names", async () => {
      const first = await listSupplierInvoicesByProject(shared.id, ctx, { page: 1, pageSize: 1 });
      const second = await listSupplierInvoicesByProject(shared.id, ctx, { page: 2, pageSize: 1 });
      assert.deepEqual([first.total, second.total], [2, 2]);
      assert.deepEqual([...first.data, ...second.data].map(row => row.id), [linked.id, a.id]);
      assert.deepEqual((await listSupplierInvoicesByProject(shared.id, other)).data.map(row => row.id), [b.id]);
      const consolidated = await listSupplierInvoicesByProject(shared.id, global, { search: a.code });
      assert.equal(consolidated.total, 2);
      assert.deepEqual(consolidated.data.map(row => row.companyName).sort(), ["Synthetic AP A", "Synthetic AP B Legal"]);
      const sharedTable = await buildProjectOperationalListExport(shared.id, "supplier-invoices", { search: a.code }, global);
      assert.ok(sharedTable.columns.some(column => column.key === "company"));
      assert.deepEqual(sharedTable.rows.map(row => [row.company, row.code, row.total]).sort(), [
        ["Synthetic AP A", a.code, "100.00"], ["Synthetic AP B Legal", b.code, "200.00"],
      ]);
      const scopedTable = await buildProjectOperationalListExport(shared.id, "supplier-invoices", { search: a.code }, other);
      assert.equal(scopedTable.columns.some(column => column.key === "company"), false);
      assert.deepEqual(scopedTable.rows.map(row => row.total), ["200.00"]);
      assert.equal((await getSupplierInvoiceById(b.id, global, shared.id)).companyName, "Synthetic AP B Legal");
      await assert.rejects(getSupplierInvoiceById(b.id, ctx, shared.id), { code: "FORBIDDEN" });
      await assert.rejects(listSupplierInvoicesByProject(foreignProjectId, ctx), { code: "FORBIDDEN" });
    });
    await t.test("supplier account separates companies with identical invoice numbers and keeps debt outside the movement period", async () => {
      const filters = { projectId: shared.id, supplierContactId: supplierId, currency: "ARS" };
      const combined = await getSupplierAccount(global, filters);
      assert.equal(combined.selected, null);
      assert.deepEqual(combined.accounts.map(row => [row.company, row.balance, row.paid]), [
        ["Synthetic AP A", "60.00", "40.00"], ["Synthetic AP B Legal", "160.00", "40.00"],
      ]);
      for (const [session, invoice, payment, amount] of [[ctx,a,paymentA,"60.00"],[other,b,paymentB,"160.00"]] as const) {
        const statement = await getSupplierAccount(session, filters);
        assert.equal(statement.selected?.balance, amount);
        assert.deepEqual(statement.open.map(row => row.invoiceId), [invoice.id]);
        const detail = await getPayableById(statement.open[0]!.id, global, shared.id);
        assert.equal(detail.companyName, statement.selected?.company);
        assert.equal(detail.supplierInvoiceCode, statement.open[0]!.code);
        const movements = await getSupplierAccount(global, { ...filters, companyId: session.companyId!, view: "movements" });
        assert.deepEqual(movements.history.map(row => row.kind).sort(), ["INVOICE", "PAYMENT"]);
        assert.equal(movements.history.find(row => row.kind === "PAYMENT")?.paymentId, payment.id);
        const outside = await getSupplierAccount(session, { ...filters, view: "movements", from: "2027-01-01" });
        assert.equal(outside.history.length, 0);
        assert.equal(outside.selected?.balance, amount);
        assert.equal((await getSupplierAccount(session, { ...filters, supplierContactId: foreignSupplierId })).total, 0);
      }
      await assert.rejects(getSupplierAccount(ctx, { ...filters, companyId: secondCompanyId }), denied);
      await assert.rejects(getSupplierAccount(ctx, { ...filters, projectId: foreignProjectId }), denied);
      await assert.rejects(getSupplierAccount({ ...ctx, roles: [] }, filters), denied);
      await assert.rejects(getSupplierAccount(ctx, { ...filters, view: "movements", from: "2026-02-30" }), invalid);
      await assert.rejects(getSupplierAccount(ctx, { ...filters, view: "movements", from: day, to: "2026-01-01" }), invalid);
    });
    await t.test("invoice capture binds the opening actor, tenant, worksite and effective company across reconnects", async () => {
      const snapshot = { actorUserId: ctx.actorUserId, tenantId, activeCompanyId: companyId, companyId, projectId: shared.id };
      const scoped = await supplierInvoiceCaptureContext(ctx, snapshot, shared.id);
      assert.equal(scoped.companyId, companyId);
      const corporate = { ...snapshot, projectId: null };
      assert.equal((await supplierInvoiceCaptureContext(ctx, corporate, null)).companyId, companyId);
      await assert.rejects(supplierInvoiceCaptureContext(other, snapshot, shared.id), conflict);
      await assert.rejects(supplierInvoiceCaptureContext(other, corporate, null), conflict);
      await assert.rejects(supplierInvoiceCaptureContext(ctx, snapshot, projectId), conflict);
      await assert.rejects(supplierInvoiceCaptureContext(ctx, null, shared.id), conflict);
      await assert.rejects(supplierInvoiceCaptureContext({ ...ctx, roles: ["VIEWER"] }, snapshot, shared.id), denied);
      for (const change of [{ tenantId: foreignTenantId }, { actorUserId: randomUUID() }, { companyId: secondCompanyId }]) {
        await assert.rejects(supplierInvoiceCaptureContext(ctx, { ...snapshot, ...change }, shared.id), conflict);
      }
      const noSelection = { ...snapshot, activeCompanyId: null };
      await assert.rejects(supplierInvoiceCaptureContext(global, noSelection, shared.id), conflict);
      assert.equal((await supplierInvoiceCaptureContext(global, { ...noSelection, projectId }, projectId)).companyId, companyId);
    });
    await t.test("capture refuses a deactivated company even when a private project supplies it", async () => {
      const snapshot = { actorUserId: ctx.actorUserId, tenantId, companyId, activeCompanyId: null, projectId };
      const where = { id: companyId };
      await prisma.company.update({ where, data: { status: "INACTIVE" } });
      try {
        await assert.rejects(supplierInvoiceCaptureContext(global, snapshot, projectId), conflict);
        await assert.rejects(supplierInvoiceCaptureContext(ctx, { ...snapshot, activeCompanyId: companyId, projectId: null }, null), conflict);
      } finally {
        await prisma.company.update({ where, data: { status: "ACTIVE" } });
      }
    });
    await t.test("AP can read authorized worksites independently of PROJECTS and stops when AP is off", async () => {
      const where = { tenantId, moduleKey: "PROJECTS" as const };
      const scoped = { projectId: shared.id, supplierContactId: supplierId };
      await prisma.tenantModuleSetting.create({ data: { ...where, isEnabled: false } });
      try {
        assert.equal((await getSupplierAccount(ctx, scoped)).selected?.balance, "60.00");
        const selected = await getSupplierAccount(ctx, { site: shared.id, supplierContactId: supplierId });
        assert.equal(selected.selected?.balance, "60.00");
        assert.deepEqual(selected.open.map(row => row.invoiceId), [a.id]);
        await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "AP", isEnabled: false } });
        await assert.rejects(getSupplierAccount(ctx, scoped), denied);
        await assert.rejects(getSupplierAccount(ctx), denied);
      } finally {
        await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: { in: ["PROJECTS", "AP"] } } });
      }
    });
    await t.test("class and search intersect with authorized scope in both the list and the exported workbook", async () => {
      const restricted: ServiceContext = { ...ctx, roles: ["PROCUREMENT"] };
      await prisma.projectMembership.create({ data: { tenantId, projectId: shared.id, userId: actorId } });
      await prisma.tenant.update({ where: { id: tenantId }, data: { projectAccessMode: "MEMBERSHIP_SCOPED" } });
      clearProjectAccessModeCache();
      try {
        await assert.rejects(listSupplierInvoicesByProject(projectId, restricted), { code: "FORBIDDEN" });
        await assert.rejects(getSupplierAccount(restricted, { supplierContactId: supplierId }), denied);
        await assert.rejects(getSupplierAccount(restricted, { projectId, supplierContactId: supplierId }), denied);
        const accessible = await getSupplierAccount(restricted, { projectId: shared.id, supplierContactId: supplierId });
        assert.equal(accessible.selected?.balance, "60.00");
        assert.equal(accessible.open[0]!.canPay, false);
        const list = (cls: string, search?: string) => listSupplierInvoicesByProject(shared.id, restricted, { class: cls, search });
        assert.deepEqual((await list("DIRECT_PROJECT")).data.map(row => row.id), [a.id]);
        assert.equal((await list("DIRECT_PROJECT", privateInvoice.code)).total, 0);
        assert.equal((await list("OVERHEAD")).total, 0);
        assert.deepEqual((await list("PURCHASE_COMMITTED", linked.code)).data.map(row => row.id), [linked.id]);
        assert.equal((await list("PURCHASE_COMMITTED", a.code)).total, 0);
        assert.equal((await list("PURCHASE_COMMITTED", "Missing supplier")).total, 0);
        assert.equal((await listCompanySupplierInvoices(ctx, { class: "DIRECT_PROJECT" })).total, 0);
        assert.equal((await readCompanySupplierInvoicesForExport({ class: "DIRECT_PROJECT" }, ctx)).length, 0);
        const companyList = await listCompanySupplierInvoices(global, { class: "OVERHEAD", search: corporate.code });
        assert.deepEqual(companyList.data.map(row => [row.id, row.companyName]), [[corporate.id, "Synthetic AP A"]]);
        assert.equal((await getCompanySupplierInvoiceById(corporate.id, global)).companyName, "Synthetic AP A");
        const file = await exportProjectOperationalListXlsx(shared.id, "supplier-invoices", { class: "DIRECT_PROJECT" }, restricted);
        const workbook = XLSX.read(file.buffer, { type: "buffer" });
        const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[workbook.SheetNames[0]!]!, { header: 1 });
        const data = rows.filter(row => row.some(cell => typeof cell === "string" && cell.startsWith("FP-")));
        assert.equal(data.length, 1);
        assert.ok(data[0]!.includes(a.code) && data[0]!.includes("100.00"));
        const empty = await buildProjectOperationalListExport(shared.id, "supplier-invoices",
          { class: "PURCHASE_COMMITTED", search: a.code }, restricted);
        assert.equal(empty.rows.length, 0);
      } finally {
        await prisma.tenant.update({ where: { id: tenantId }, data: { projectAccessMode: "TENANT_WIDE" } });
        await prisma.projectMembership.deleteMany({ where: { tenantId, projectId: shared.id, userId: actorId } });
        clearProjectAccessModeCache();
      }
    });
    await t.test("payable and payment counts, mobile rows, balances and exports share one company scope", async () => {
      for (const [session, payments, expectedBalance] of [
        [ctx, [paymentA], "60.00"], [other, [paymentB], "160.00"], [global, [paymentA, paymentB], "220.00"],
      ] as const) {
        const [count, payables, mobile, summary, recorded, exported] = await Promise.all([
          countOpenSupplierInvoicesByProject(shared.id, session), listPayablesByProject(shared.id, session),
          listPayablesFieldBoard(session, { projectId: shared.id }), summarizePayablesByProject(shared.id, session),
          listPaymentsByProject(shared.id, session), buildProjectOperationalListExport(shared.id, "payments", {}, session),
        ]);
        const obligations = payments.map(payment => payment.payableId).sort();
        assert.equal(count, payments.length);
        assert.equal(payables.total, payments.length);
        assert.equal(mobile.total, payments.length);
        assert.equal(recorded.total, payments.length);
        assert.deepEqual(payables.data.map(row => row.id).sort(), obligations);
        assert.deepEqual(mobile.rows.map(row => row.id).sort(), obligations);
        assert.deepEqual(summary.totalByCurrency, [{ currency: "ARS", amount: expectedBalance }]);
        assert.deepEqual(recorded.data.map(row => row.id).sort(), payments.map(row => row.id).sort());
        assert.deepEqual(exported.rows.map(row => row.id).sort(), payments.map(row => row.id).sort());
        if (session.companyId) {
          assert.equal(exported.companyDisplayName, session === ctx ? "Synthetic AP A" : "Synthetic AP B Legal");
          assert.equal(exported.columns.some(column => column.key === "company"), false);
        } else {
          assert.equal(exported.companyDisplayName, null);
          assert.equal(exported.columns[1]?.key, "company");
          assert.match(exported.filterLine, /Consolidado de empresas/);
          assert.deepEqual(exported.rows.map(row => row.company).sort(), ["Synthetic AP A", "Synthetic AP B Legal"]);
        }
      }
    });
  });

  const manualInput = (project: string | null, sourceSha256: string | null = null) => ({
    ...createSupplierInvoiceSchema.parse({
      projectId: project, supplierContactId: supplierId, issueDate: day, dueDate: day, currency: "ARS",
      invoiceLetter: "A", iibbPerceptionRate: "0", lines: [{ description: "T09", quantity: "1",
        unitPrice: "120", taxRate: "0", wbsNodeId: project ? wbsId : null }],
    }),
    manualAttempt: { idempotencyKey: randomUUID(), sourceSha256 },
  });
  it("T09: two tabs and a lost response recover one draft, including after an edit, but distinct purchases remain possible", async () => {
    const input = manualInput(projectId);
    const id = input.manualAttempt.idempotencyKey;
    assert.deepEqual(await recoverSupplierInvoiceAttempt(projectId, { ...input.manualAttempt, kind: "MANUAL" }, ctx), { id: null });
    const attempts = await Promise.all([createSupplierInvoice(input, ctx), createSupplierInvoice(input, ctx)]);
    assert.deepEqual(attempts.map(invoice => invoice.id), [id, id]);
    assert.deepEqual(await recoverSupplierInvoiceAttempt(projectId, { ...input.manualAttempt, kind: "MANUAL" }, ctx), { id });
    await updateSupplierInvoice(id, { notes: "Edited after creation" }, ctx, projectId);
    assert.equal((await createSupplierInvoice(input, ctx)).notes, "Edited after creation");
    await assert.rejects(createSupplierInvoice({ ...input, notes: "Edited after creation" }, ctx), conflict);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: id, action: "supplier_invoice.created" } }), 1);
    assert.equal(await prisma.supplierInvoiceLine.count({ where: { invoiceId: id } }), 1);
    assert.equal(await prisma.payable.count({ where: { tenantId, supplierInvoiceId: id } }), 0);
    const stored = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id } });
    assert.equal(stored.idempotencyKey, null);
    assert.equal(stored.status, "DRAFT");
    await assert.rejects(recoverSupplierInvoiceAttempt(projectId, { ...input.manualAttempt, kind: "PAID", paymentKey: randomUUID() }, ctx), conflict);
    await assert.rejects(registerApExpense(registerApExpenseSchema.parse({
      ...input, idempotencyKey: id, payNow: { accountId: arsAccountId, paymentDate: day, payFullBalance: true, idempotencyKey: randomUUID() },
    }), ctx), conflict);
    const next = await createSupplierInvoice(manualInput(projectId), ctx);
    assert.notEqual(next.id, id);
    assert.equal(next.number, stored.number + 1);
  });
  it("T09: simultaneous changes between manual and immediate registration cannot create two invoices", async () => {
    const input = manualInput(projectId, "4".repeat(64));
    const id = input.manualAttempt.idempotencyKey;
    const expense = registerApExpenseSchema.parse({ ...input, idempotencyKey: id,
      payNow: { accountId: arsAccountId, paymentDate: day, payFullBalance: true, idempotencyKey: randomUUID() } });
    const results = await Promise.allSettled([createSupplierInvoice(input, ctx), registerApExpense(expense, ctx, input.manualAttempt.sourceSha256)]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(results.find(r => r.status === "rejected")?.reason.code, "CONFLICT");
    const saved = await prisma.supplierInvoice.findMany({ where: { tenantId, OR: [{ id }, { idempotencyKey: id }] } });
    assert.equal(saved.length, 1);
    assert.equal(await prisma.payment.count({ where: { tenantId, supplierInvoiceId: saved[0]!.id } }), saved[0]!.id === id ? 0 : 1);
  });

  it("T20 replacing an issued invoice rolls back the cancellation if authority is lost at the final link", async () => {
    const { prepareSupplierInvoiceReplacement } = await import("./supplier-invoice-replacement.service");
    const { invoiceId, payable } = await issued("ARS", true);
    const draft = await createSupplierInvoice(manualInput(projectId), ctx);
    const snapshot = () => Promise.all([
      prisma.supplierInvoice.findUniqueOrThrow({ where: { id: invoiceId } }),
      prisma.supplierInvoice.findUniqueOrThrow({ where: { id: draft.id } }),
      prisma.payable.findUniqueOrThrow({ where: { id: payable.id } }),
      prisma.auditLog.count({ where: { tenantId, entityId: { in: [invoiceId, draft.id] } } }),
    ]);
    const before = await snapshot();
    const run = () => prepareSupplierInvoiceReplacement(invoiceId, projectId, {
      expectedVersion: before[0].updatedAt.toISOString(), reason: "Corrección de importe", evidence: "T20",
      existingDraftNumber: draft.number, expectedDraftVersion: before[1].updatedAt.toISOString(),
    }, ctx);
    await assertRevokedWhileWaiting(run,
      tx => tx.userMembership.update({ where: actorMembership, data: { roles: ["VIEWER"] } }),
      Prisma.sql`SELECT pg_backend_pid() AS pid FROM supplier_invoices WHERE id = ${draft.id} FOR UPDATE`);
    assert.deepEqual(await snapshot(), before);
    assert.equal((await run()).id, draft.id);
    assert.equal((await run()).id, draft.id);
  });

  for (const action of ["recover", "retry"] as const) {
    it(`T09 manual invoice rechecks AP after waiting to ${action} the same attempt`, async () => {
      const input = manualInput(projectId);
      const { id } = await createSupplierInvoice(input, ctx);
      const key = JSON.stringify(["supplier-invoice", tenantId, input.manualAttempt.idempotencyKey]);
      const where = { tenantId, moduleKey: "AP" };
      const run = () => action === "recover"
        ? recoverSupplierInvoiceAttempt(projectId, { ...input.manualAttempt, kind: "MANUAL" }, ctx)
        : createSupplierInvoice(input, ctx);
      try {
        await assertRevokedWhileWaiting(run,
          tx => tx.tenantModuleSetting.create({ data: { ...where, isEnabled: false } }),
          Prisma.sql`SELECT pg_backend_pid() AS pid FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
      } finally {
        await prisma.tenantModuleSetting.deleteMany({ where });
      }
      assert.equal((await run()).id, id);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: id, action: "supplier_invoice.created" } }), 1);
    });
  }

  it("T09: manual draft recovery binds the actor, worksite, company, request and exact original", async () => {
    const input = manualInput(null, "a".repeat(64));
    const { manualAttempt } = input;
    const { id } = await createSupplierInvoice(input, ctx);
    assert.equal((await createSupplierInvoice(input, ctx)).id, id);
    assert.deepEqual(await recoverSupplierInvoiceAttempt(null, { ...manualAttempt, kind: "MANUAL" }, ctx), { id });
    const different = { ...manualAttempt, sourceSha256: "b".repeat(64) };
    await assert.rejects(recoverSupplierInvoiceAttempt(null, { ...different, kind: "MANUAL" }, ctx), conflict);
    await assert.rejects(createSupplierInvoice({ ...input, manualAttempt: different }, ctx), conflict);
    await assert.rejects(createSupplierInvoice({ ...input, manualAttempt: { ...manualAttempt, sourceSha256: "broken" } }, ctx), invalid);
    await assert.rejects(createSupplierInvoice({ ...input, manualAttempt: { ...manualAttempt, idempotencyKey: "" } }, ctx), invalid);
    await assert.rejects(createSupplierInvoice({ ...manualInput(projectId), manualAttempt }, ctx), conflict);
    assert.deepEqual(await recoverSupplierInvoiceAttempt(projectId, { ...manualAttempt, kind: "MANUAL" }, ctx), { id: null });
    const other = { ...ctx, actorUserId: otherActorId, companyId: secondCompanyId };
    assert.deepEqual(await recoverSupplierInvoiceAttempt(null, { ...manualAttempt, kind: "MANUAL" }, other), { id: null });
    await assert.rejects(createSupplierInvoice(input, other), conflict);
    const where = { userId_tenantId: { tenantId, userId: otherActorId } };
    await prisma.userMembership.update({ where, data: { companyId } });
    try {
      const sameCompany = { ...other, companyId };
      assert.deepEqual(await recoverSupplierInvoiceAttempt(null, { ...manualAttempt, kind: "MANUAL" }, sameCompany), { id: null });
      await assert.rejects(createSupplierInvoice(input, sameCompany), conflict);
      await assert.rejects(recoverSupplierInvoiceAttempt(null, { ...manualAttempt, kind: "MANUAL" }, other), denied);
      await assert.rejects(recoverSupplierInvoiceAttempt(null, { ...manualAttempt, kind: "MANUAL" }, { ...ctx, roles: ["VIEWER"] }), denied);
    } finally {
      await prisma.userMembership.update({ where, data: { companyId: secondCompanyId } });
    }
    assert.equal(await prisma.supplierInvoice.count({ where: { id } }), 1);
  });

  it("keeps the supplier, order, WBS and every draft line when treasury edits only its header", async () => {
    const purchaseLineId = randomUUID();
    const order = await prisma.purchaseOrder.create({ data: {
      tenantId, companyId, projectId, supplierContactId: supplierId, number: 1,
      issueDate: new Date(day), status: "CONFIRMED", subtotal: "100", totalAmount: "100", totalAmountArs: "100",
      lines: { create: { id: purchaseLineId, wbsNodeId: wbsId, description: "AP linked item", unit: "u",
        quantity: "1", unitPrice: "100", lineSubtotal: "100", lineTotal: "100" } },
    } });
    const draft = await createSupplierInvoice(createSupplierInvoiceSchema.parse({
      projectId, supplierContactId: supplierId, purchaseOrderId: order.id, issueDate: day, dueDate: day,
      currency: "ARS", invoiceLetter: "A", iibbPerceptionRate: "0", lines: [{
        purchaseOrderLineId: purchaseLineId, wbsNodeId: wbsId, description: "AP linked item", quantity: "1", unitPrice: "100", taxRate: "0",
      }],
    }), ctx);
    const membership = { userId_tenantId: { userId: actorId, tenantId } };
    await prisma.userMembership.update({ where: membership, data: { roles: ["TREASURER"] } });
    try {
      const treasurer: ServiceContext = { ...ctx, roles: ["TREASURER"] };
      const { getPurchaseOrderInvoiceDraftPreview } = await import("./supplier-invoice-from-po.service");
      await assert.rejects(getPurchaseOrderInvoiceDraftPreview(order.id, projectId, treasurer), { code: "FORBIDDEN" });
      await assert.rejects(updateSupplierInvoice(draft.id, { purchaseOrderId: null }, treasurer, projectId), { code: "FORBIDDEN" });
      await updateSupplierInvoice(draft.id, { dueDate: "2026-12-08", notes: "Vencimiento verificado" }, treasurer, projectId);
      const stored = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: draft.id }, include: { lines: true } });
      assert.equal(stored.dueDate.toISOString().slice(0, 10), "2026-12-08");
      assert.equal(stored.notes, "Vencimiento verificado");
      assert.equal(stored.supplierContactId, supplierId);
      assert.equal(stored.purchaseOrderId, order.id);
      assert.equal(stored.status, "DRAFT");
      assert.equal(stored.totalAmount.toFixed(2), "100.00");
      assert.deepEqual(stored.lines.map((line) => [line.id, line.wbsNodeId, line.purchaseOrderLineId]),
        [[draft.lines[0]!.id, wbsId, purchaseLineId]]);
    } finally {
      await prisma.userMembership.update({ where: membership, data: { roles: ["OWNER"] } });
    }
  });

  it("retains a committed issue and a single immediate payment if the advance journal lookup fails", async () => {
    const lookup = prisma.supplierAdvanceApplication.findMany;
    const input = registerApExpenseSchema.parse({
      projectId, supplierContactId: supplierId, issueDate: day, dueDate: day, invoiceLetter: "A", iibbPerceptionRate: "0",
      idempotencyKey: randomUUID(), lines: [{ description: "Synthetic advance draft failure", quantity: "1", unitPrice: "100", wbsNodeId: wbsId }],
      payNow: { accountId: arsAccountId, paymentDate: day, payFullBalance: true, idempotencyKey: randomUUID() },
    });
    const failingIds: string[] = [];
    prisma.supplierAdvanceApplication.findMany = (args) => {
      const where = args?.where?.payable;
      if (where && "supplierInvoiceId" in where && typeof where.supplierInvoiceId === "string") {
        failingIds.push(where.supplierInvoiceId);
      }
      throw new Error("Synthetic advance journal lookup failure");
    };
    let paymentId: string;
    try {
      const invoice = await issued("ARS", true);
      assert.equal(invoice.payable.status, "OPEN");
      const result = await registerApExpense(input, ctx);
      assert.equal(result.primaryEntityType, "Payment");
      paymentId = result.primaryEntityId;
      assert.equal(failingIds.length, 2);
      assert.equal(failingIds[0], invoice.invoiceId);
      assert.notEqual(failingIds[1], invoice.invoiceId);
    } finally {
      prisma.supplierAdvanceApplication.findMany = lookup;
    }
    assert.equal((await registerApExpense(input, ctx)).primaryEntityId, paymentId);
    const reference = { kind: "PAID" as const, idempotencyKey: input.idempotencyKey,
      paymentKey: input.payNow!.idempotencyKey, sourceSha256: null };
    assert.deepEqual(await recoverSupplierInvoiceAttempt(projectId, reference, ctx), { id: failingIds[1] });
    await assert.rejects(recoverSupplierInvoiceAttempt(projectId, { ...reference, paymentKey: randomUUID() }, ctx), conflict);
    await assert.rejects(recoverSupplierInvoiceAttempt(projectId, {
      kind: "MANUAL", idempotencyKey: input.idempotencyKey, sourceSha256: null,
    }, ctx), conflict);
    await assert.rejects(createSupplierInvoice({ ...manualInput(projectId),
      manualAttempt: { idempotencyKey: input.idempotencyKey, sourceSha256: null } }, ctx), conflict);
    const payable = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: failingIds[1]! } });
    assert.equal(await prisma.payment.count({ where: { tenantId, payableId: payable.id } }), 1);
  });

  it("AG-14 keeps AP issue and expense committed when the post-commit notification lookup fails", async () => {
    const payableLookup = prisma.payable.findUnique;
    const invoiceLookup = prisma.supplierInvoice.findUnique;
    let noticeLookups = 0;
    const failNoticeLookup = () => {
      noticeLookups += 1;
      throw new Error("Synthetic notification lookup failure");
    };
    prisma.payable.findUnique = failNoticeLookup;
    try {
      const invoice = await issued("ARS", true);
      assert.equal(invoice.payable.status, "OPEN");
    } finally {
      prisma.payable.findUnique = payableLookup;
    }

    const input = registerApExpenseSchema.parse({
      projectId, supplierContactId: supplierId, issueDate: day, dueDate: day, invoiceLetter: "A", iibbPerceptionRate: "0",
      idempotencyKey: randomUUID(), lines: [{ description: "Synthetic notice failure expense", quantity: "1", unitPrice: "100", wbsNodeId: wbsId }],
    });
    prisma.supplierInvoice.findUnique = failNoticeLookup;
    try {
      const expense = await registerApExpense(input, ctx);
      assert.equal(expense.primaryEntityType, "SupplierInvoice");
      assert.equal((await registerApExpense(input, ctx)).primaryEntityId, expense.primaryEntityId);
      const obligation = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: expense.primaryEntityId } });
      assert.equal(obligation.status, "OPEN");
      assert.equal(obligation.originalAmount.toFixed(2), "100.00");
      assert.equal(noticeLookups, 2);
    } finally {
      prisma.supplierInvoice.findUnique = invoiceLookup;
    }
  });

  it("pays USD with the payment's manual FX, replays once, then reverses exactly once", async () => {
    const pesoInvoice = await issued("ARS");
    const s = await issued("USD"), idempotencyKey = randomUUID();
    const input = { payableId: s.payable.id, reviewedBalance: "100", accountId: usdAccountId, paymentDate: day, amount: "40", fxRate: "1250.123456", idempotencyKey, reference: null };
    const payment = await createPayment(input, ctx);
    assert.equal(payment.fxRate, "1250.123456"); assert.equal(payment.amountArs, "50004.94");
    const filter = { supplierContactId: supplierId, companyId, site: "empresa" };
    const choices = await getSupplierAccount(ctx, { ...filter, search: "USD" });
    assert.equal(choices.selected, null);
    assert.deepEqual(choices.accounts.map(account => account.currency).sort(), ["ARS", "USD"]);
    const dollars = await getSupplierAccount(ctx, { ...filter, currency: "USD", view: "movements" });
    assert.equal(dollars.selected?.balance, "60.00");
    assert.equal(dollars.history.find(row => row.paymentId === payment.id)?.fxRate, "1250.123456");
    assert.equal(dollars.history.find(row => row.invoiceId === s.invoiceId && row.kind === "INVOICE")?.fxRate, "1200.000000");
    const pesos = await getSupplierAccount(ctx, { ...filter, currency: "ARS", view: "movements" });
    assert.ok(pesos.history.some(row => row.invoiceId === pesoInvoice.invoiceId));
    assert.ok(pesos.history.every(row => row.invoiceId !== s.invoiceId && row.paymentId !== payment.id));
    assert.equal((await createPayment(input, ctx)).id, payment.id);
    await assert.rejects(() => createPayment({ ...input, fxRate: "1300" }, ctx), conflict);
    await assert.rejects(() => createPayment({ ...input, fxRate: undefined }, ctx), conflict);
    const movements = await prisma.accountMovement.findMany({
      where: { tenantId, sourceType: "PAYMENT", sourceId: payment.id },
    });
    assert.equal(movements.length, 1);
    assert.equal(movements[0]?.fxRate?.toFixed(6), "1250.123456");
    assert.equal(movements[0]?.amountArs?.toFixed(2), "50004.94");
    await cancelPayment(payment.id, ctx, undefined, "Synthetic reversal");
    await cancelPayment(payment.id, ctx, undefined, "Synthetic retry");
    const payable = await prisma.payable.findUniqueOrThrow({ where: { id: s.payable.id } });
    assert.equal(payable.paidAmount.toFixed(2), "0.00");
    assert.equal(await prisma.auditLog.count({ where: { entityId: payment.id, action: "payment.cancelled" } }), 1);
    const reversed = await getSupplierAccount(ctx, { ...filter, currency: "USD", view: "movements" });
    assert.equal(reversed.selected?.balance, "100.00");
    assert.equal(reversed.history.find(row => row.paymentId === payment.id)?.cancelled, true);
  });
  it("missing FX is a rollback and cannot create cash or change balance", async () => {
    const s = await issued("USD");
    await assert.rejects(() => createPayment({ payableId: s.payable.id, reviewedBalance: "100", accountId: usdAccountId, paymentDate: day, amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx), invalid);
    assert.equal(await prisma.payment.count({ where: { payableId: s.payable.id } }), 0);
    assert.equal((await prisma.payable.findUniqueOrThrow({ where: { id: s.payable.id } })).paidAmount.toFixed(2), "0.00");
  });

  it("AG-10 preserves a payment when its cash leg is duplicated, dated differently or in a closed account", async () => {
    const expense = await issued();
    const account = await createTreasuryAccount({
      name: `Synthetic AG10 payment close ${randomUUID()}`,
      type: "BANK",
      currency: "ARS",
      openingBalance: "100",
    }, ctx);
    const payment = await createPayment({
      payableId: expense.payable.id, reviewedBalance: "100",
      accountId: account.id,
      paymentDate: day,
      amount: "100",
      idempotencyKey: randomUUID(),
      reference: null,
    }, ctx);
    const movement = await prisma.accountMovement.findFirstOrThrow({
      where: { tenantId, sourceType: "PAYMENT", sourceId: payment.id },
    });
    const cancel = () => cancelPayment(payment.id, ctx, undefined, "Synthetic invalid cancellation");
    const wrongDate = new Date(movement.movementDate.getTime() + 24 * 60 * 60 * 1_000);
    await prisma.accountMovement.update({ where: { id: movement.id }, data: { movementDate: wrongDate } });
    try {
      await assert.rejects(cancel, /movimiento de tesorería tienen relaciones o importes inconsistentes/);
    } finally {
      await prisma.accountMovement.update({ where: { id: movement.id }, data: { movementDate: movement.movementDate } });
    }

    const duplicate = await prisma.accountMovement.create({ data: { ...movement, id: randomUUID() } });
    try {
      await assert.rejects(cancel, /único movimiento/);
    } finally {
      await prisma.accountMovement.delete({ where: { id: duplicate.id } });
    }

    assert.equal((await closeTreasuryAccount(account.id, ctx)).status, "CLOSED");
    await assert.rejects(cancel, /cuenta de tesorería cerrada/);
    assert.equal((await getAccountBalance(account.id)).toFixed(2), "0.00");
    assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, "CONFIRMED");
    assert.equal((await prisma.accountMovement.findUniqueOrThrow({ where: { id: movement.id } })).status, "CONFIRMED");
    assert.equal((await prisma.payable.findUniqueOrThrow({ where: { id: expense.payable.id } })).paidAmount.toFixed(2), "100.00");
  });
  it("partial cash plus full remaining NC keeps cash and credit separate through reads and reversal", async () => {
    const s = await issued();
    await createPayment({ payableId: s.payable.id, reviewedBalance: "100", accountId: arsAccountId, paymentDate: day, amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx);
    const note = await createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: s.invoiceId }, ctx);
    await issueSupplierCreditNote(note.id, ctx);
    await prisma.payable.update({ where: { id: s.payable.id }, data: { status: "OPEN" } });
    const read = await getCompanyPayableById(s.payable.id, ctx);
    assert.equal(read.paidAmount, "40.00"); assert.equal(read.creditedAmount, "60.00"); assert.equal(read.balanceDue, "0.00");
    const companyFilter = { supplierContactId: supplierId, companyId, currency: "ARS", view: "movements" as const, site: "empresa" };
    const old = await getSupplierAccount(ctx, companyFilter);
    assert.ok(old.history.some(row => row.invoiceId === note.id && row.kind === "CREDIT_NOTE" && !row.cancelled));
    assert.ok(old.history.every(row => row.projectId === null));
    await cancelSupplierCreditNote(note.id, ctx, undefined, "Synthetic credit reversal");
    const after = await getSupplierAccount(ctx, companyFilter);
    assert.ok(after.history.some(row => row.invoiceId === note.id && row.cancelled));
    assert.equal(after.selected!.paid, old.selected!.paid);
    const restored = await getCompanyPayableById(s.payable.id, ctx);
    assert.equal(restored.paidAmount, "40.00"); assert.equal(restored.balanceDue, "60.00");
  });
  it("notes round each line and simultaneous corporate creators get separate numbers", async () => {
    const s = await issued();
    const notes = await Promise.all([0, 1, 2].map(() => createSupplierDebitNoteFromInvoice({ parentSupplierInvoiceId: s.invoiceId,
      lines: [0, 1].map(sortOrder => ({ description: "Synthetic tiny line", quantity: "1", unitPrice: "0.05", taxRate: "10", sortOrder })) }, ctx)));
    assert.equal(new Set(notes.map(n => n.number)).size, 3);
    for (const note of notes) { assert.equal(note.totalAmount, "0.12"); assert.equal(note.lines[0]!.lineTax, "0.01"); }
  });
  it("operates corporate NC and ND through editing, issuing, list balances and reversal without cash", async () => {
    const s = await issued();
    const movements = await prisma.accountMovement.count({ where: { tenantId } });
    const nc = await createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: s.invoiceId,
      lines: [{ description: "Corporate credit", quantity: "1", unitPrice: "30" }] }, ctx);
    assert.equal(nc.projectId, null); assert.equal(nc.companyId, companyId);
    await updateSupplierInvoice(nc.id, { lines: [{ description: "Corrected corporate credit", quantity: "1", unitPrice: "25", taxRate: "0", discountPct: "0", sortOrder: 0 }] }, ctx, null);
    await issueSupplierCreditNote(nc.id, ctx, null);
    const credited = await getCompanyPayableById(s.payable.id, ctx);
    assert.equal(credited.paidAmount, "0.00"); assert.equal(credited.creditedAmount, "25.00"); assert.equal(credited.balanceDue, "75.00");
    assert.equal(await prisma.payable.count({ where: { supplierInvoiceId: nc.id } }), 0);
    const ncRows = await listCompanySupplierInvoices(ctx, { documentKind: "CREDIT_NOTE", search: nc.code });
    assert.equal(ncRows.data.find(row => row.id === nc.id)?.payable, null);
    const parent = await getCompanySupplierInvoiceById(s.invoiceId, ctx);
    const parentRows = await listCompanySupplierInvoices(ctx, { documentKind: "INVOICE", search: parent.code });
    assert.equal(parentRows.data.find(row => row.id === s.invoiceId)?.payable?.balanceDue, "75.00");
    const nd = await createSupplierDebitNoteFromInvoice({ parentSupplierInvoiceId: s.invoiceId,
      lines: [{ description: "Corporate debit", quantity: "1", unitPrice: "10" }] }, ctx);
    await issueSupplierDebitNote(nd.id, ctx, null);
    const newDebt = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: nd.id } });
    assert.equal(newDebt.projectId, null); assert.equal(newDebt.originalAmount.toFixed(2), "10.00");
    assert.equal((await prisma.payable.findUniqueOrThrow({ where: { id: s.payable.id } })).originalAmount.toFixed(2), "100.00");
    await assert.rejects(() => cancelSupplierInvoice(s.invoiceId, ctx, null, "Parent has notes"), conflict);
    await cancelSupplierInvoice(nd.id, ctx, null, "Corporate debit reversal");
    await cancelSupplierCreditNote(nc.id, ctx, null, "Corporate credit reversal");
    assert.equal((await getCompanyPayableById(s.payable.id, ctx)).balanceDue, "100.00");
    assert.equal(await prisma.accountMovement.count({ where: { tenantId } }), movements);
  });
  it("foreign WBS cannot enter a note or be emitted from a malformed historical draft", async () => {
    const s = await issued("ARS", true);
    await assert.rejects(() => createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: s.invoiceId,
      lines: [{ description: "Synthetic invalid relation", quantity: "1", unitPrice: "10", wbsNodeId: foreignWbsId }] }, ctx), denied);
    const note = await createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: s.invoiceId }, ctx);
    await prisma.supplierInvoiceLine.update({ where: { id: note.lines[0]!.id }, data: { wbsNodeId: foreignWbsId } });
    await assert.rejects(() => issueSupplierCreditNote(note.id, ctx), denied);
    assert.equal(await prisma.payableCreditApplication.count({ where: { creditNoteSupplierInvoiceId: note.id } }), 0);
  });
  it("parent cancellation racing credit issue never leaves an issued note on a cancelled parent", async () => {
    const s = await issued(); const note = await createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: s.invoiceId }, ctx);
    const results = await Promise.allSettled([issueSupplierCreditNote(note.id, ctx), cancelSupplierInvoice(s.invoiceId, ctx, undefined, "Synthetic race")]);
    assert.ok(results.some(result => result.status === "fulfilled"));
    for (const result of results) if (result.status === "rejected") assert.ok(conflict(result.reason));
    const [parent, credit] = await Promise.all([prisma.supplierInvoice.findUniqueOrThrow({ where: { id: s.invoiceId } }), prisma.supplierInvoice.findUniqueOrThrow({ where: { id: note.id } })]);
    assert.ok(parent.status !== "CANCELLED" || credit.status !== "ISSUED");
  });
  it("corporate credit issue racing cancellation keeps credit application and document consistent", async () => {
    const s = await issued(); const note = await createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: s.invoiceId }, ctx);
    const results = await Promise.allSettled([issueSupplierCreditNote(note.id, ctx), cancelSupplierCreditNote(note.id, ctx, undefined, "Synthetic race")]);
    assert.ok(results.some(result => result.status === "fulfilled"));
    for (const result of results) if (result.status === "rejected") assert.ok(conflict(result.reason));
    const row = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: note.id }, include: { creditApplicationAsNote: true } });
    assert.equal(row.creditApplicationAsNote?.status === "CONFIRMED", row.status === "ISSUED");
  });
  it("cross-company replay and forged contact parents are rejected", async () => {
    const input = registerApExpenseSchema.parse({ supplierContactId: supplierId, issueDate: day, dueDate: "2026-12-05", currency: "ARS", invoiceLetter: "A", iibbPerceptionRate: "0",
      lines: [{ description: "Synthetic composite", quantity: "1", unitPrice: "10" }], idempotencyKey: randomUUID() });
    const result = await registerApExpense(input, ctx);
    await assert.rejects(() => registerApExpense(input, { ...ctx, companyId: secondCompanyId }), conflict);
    const invoiceId = result.traceChain.find(link => link.entityType === "SupplierInvoice")!.entityId;
    await prisma.supplierInvoice.update({ where: { id: invoiceId }, data: { supplierContactId: foreignSupplierId } });
    await assert.rejects(() => getCompanySupplierInvoiceById(invoiceId, ctx), conflict);
    const payable = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: invoiceId } });
    await assert.rejects(() => createPayment({ payableId: payable.id, reviewedBalance: payable.originalAmount.toFixed(2), accountId: arsAccountId, paymentDate: day,
      amount: "10", idempotencyKey: randomUUID(), reference: null }, ctx), conflict);
    assert.equal(await prisma.payment.count({ where: { payableId: payable.id } }), 0);
  });
  it("direct spend threshold includes the final IIBB perception", async () => {
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { purchaseRequestRequiredAboveArs: "1000" } });
    const input = registerApExpenseSchema.parse({ projectId, supplierContactId: supplierId, issueDate: day, dueDate: "2026-12-05", currency: "ARS", invoiceLetter: "A", iibbPerceptionRate: "3",
      lines: [{ description: "Synthetic threshold", quantity: "1", unitPrice: "980", taxRate: "0", wbsNodeId: wbsId }], idempotencyKey: randomUUID() });
    try {
      await setActor({ ...ctx, roles: ["PROCUREMENT"] });
      await assert.rejects(() => registerApExpense(input, { ...ctx, roles: ["PROCUREMENT"] }), conflict);
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, idempotencyKey: input.idempotencyKey } }), 0);
      const lower = { ...input, idempotencyKey: randomUUID(), lines: input.lines.map(line => ({ ...line, unitPrice: "970" })) };
      await registerApExpense(lower, { ...ctx, roles: ["PROCUREMENT"] });
    } finally {
      await setActor(ctx);
      await prisma.companyProcurementSettings.update({ where: { companyId }, data: { purchaseRequestRequiredAboveArs: null } });
    }
  });
  it("a composite retry cannot change invoice FX, IIBB or payment FX", async () => {
    const input = registerApExpenseSchema.parse({ supplierContactId: supplierId, issueDate: day, dueDate: "2026-12-05", currency: "USD", fxRate: "1200", invoiceLetter: "A", iibbPerceptionRate: "0",
      lines: [{ description: "Synthetic FX replay", quantity: "1", unitPrice: "10" }], idempotencyKey: randomUUID(),
      payNow: { accountId: usdAccountId, paymentDate: day, fxRate: "1250", payFullBalance: true, idempotencyKey: randomUUID() } });
    const created = await registerApExpense(input, ctx);
    assert.equal((await registerApExpense(input, ctx)).primaryEntityId, created.primaryEntityId);
    for (const changed of [
      { ...input, fxRate: "1201" }, { ...input, iibbPerceptionRate: "3" },
      { ...input, payNow: { ...input.payNow!, fxRate: "1300" } },
    ]) await assert.rejects(() => registerApExpense(changed, ctx), conflict);
    await assert.rejects(() => registerApExpense({ ...input, payNow: { ...input.payNow!, reference: "Changed retry" } }, ctx), conflict);
    await assert.rejects(() => registerApExpense({ ...input, payNow: { ...input.payNow!, notes: "Changed retry" } }, ctx), conflict);
    await assert.rejects(() => registerApExpense({ ...input, payNow: { ...input.payNow!, idempotencyKey: randomUUID() } }, ctx), conflict);
    assert.equal(await prisma.payment.count({ where: { tenantId, idempotencyKey: input.payNow!.idempotencyKey } }), 1);
  });
  it("different companies cannot concurrently overdraw the same shared account", async () => {
    const other = { ...ctx, actorUserId: otherActorId, companyId: secondCompanyId };
    const [a, b] = await Promise.all([issued(), issued("ARS", false, other)]);
    const account = await prisma.treasuryAccount.create({ data: { tenantId, companyId: null, name: "Synthetic constrained shared cash", type: "CASH", currency: "ARS", openingBalance: "150" } });
    const results = await Promise.allSettled([a, b].map((s, index) => createPayment({ payableId: s.payable.id, reviewedBalance: "100",
      accountId: account.id, paymentDate: day, payFullBalance: true, idempotencyKey: randomUUID(), reference: null }, index === 0 ? ctx : other)));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    for (const result of results) if (result.status === "rejected") assert.ok(conflict(result.reason));
    const movements = await prisma.accountMovement.findMany({ where: { accountId: account.id, status: "CONFIRMED" } });
    assert.equal(movements.length, 1); assert.equal(movements[0]!.amount.toFixed(2), "100.00");
  });
  it("a GL audit failure rolls back payment, cash, debt, GL and their cancellation audits together", async () => {
    const s = await paidWithJournal();
    const originalTransaction = prisma.$transaction.bind(prisma);
    const fail = new Error("Synthetic GL audit failure");
    prisma.$transaction = (async (run: unknown, options: unknown) => originalTransaction(async tx => {
      const wrapped = new Proxy(tx, { get(target, property) {
        if (property !== "auditLog") return Reflect.get(target, property);
        return new Proxy(target.auditLog, { get(model, method) {
          if (method !== "create") return Reflect.get(model, method);
          return async (args: { data: { action: string } }) => {
            if (args.data.action === "journal_entry.cancelled") throw fail;
            return model.create(args as Parameters<typeof model.create>[0]);
          };
        } });
      } });
      return (run as (db: typeof tx) => unknown)(wrapped);
    }, options as Parameters<typeof originalTransaction>[1])) as typeof prisma.$transaction;
    try { await assert.rejects(() => cancelPayment(s.payment.id, ctx, undefined, "Synthetic rollback"), error => error === fail); }
    finally { prisma.$transaction = originalTransaction; }
    const [payment, debt, journal, movement] = await Promise.all([
      prisma.payment.findUniqueOrThrow({ where: { id: s.payment.id } }), prisma.payable.findUniqueOrThrow({ where: { id: s.payable.id } }),
      prisma.journalEntry.findUniqueOrThrow({ where: { id: s.journal.id } }), prisma.accountMovement.findFirstOrThrow({ where: { sourceType: "PAYMENT", sourceId: s.payment.id } }),
    ]);
    assert.equal(payment.status, "CONFIRMED"); assert.equal(debt.paidAmount.toFixed(2), "40.00"); assert.equal(journal.status, "DRAFT"); assert.equal(movement.status, "CONFIRMED");
    assert.equal(await prisma.auditLog.count({ where: { entityId: { in: [s.payment.id, s.journal.id] }, action: { in: ["payment.cancelled", "journal_entry.cancelled"] } } }), 0);
  });
  it("D-135 rolls back payment cancellation when its GL draft date is closed and allows it after reopening", async () => {
    const s = await paidWithJournal();
    const periodKey = "2026-10";
    await setAccounting(true);
    try {
      await updateJournalEntry(s.journal.id, { entryDate: "2026-10-31" }, ctx);
      await closeFinancialPeriod({ companyId, periodKey }, ctx);
      const initialCash = await getAccountBalance(arsAccountId);
      await assert.rejects(
        () => cancelPayment(s.payment.id, ctx, undefined, "Synthetic closed GL rollback"),
        error => error instanceof ServiceError && error.code === "CONFLICT" && error.message.includes("PERIOD_CLOSED"),
      );
      const readEffects = () => Promise.all([
        prisma.payment.findUniqueOrThrow({ where: { id: s.payment.id } }),
        prisma.payable.findUniqueOrThrow({ where: { id: s.payable.id } }),
        prisma.journalEntry.findUniqueOrThrow({ where: { id: s.journal.id } }),
        prisma.accountMovement.findFirstOrThrow({ where: { tenantId, sourceType: "PAYMENT", sourceId: s.payment.id } }),
        prisma.auditLog.count({ where: { tenantId, entityId: { in: [s.payment.id, s.journal.id] }, action: { in: ["payment.cancelled", "journal_entry.cancelled"] } } }),
      ]);
      const [payment, debt, journal, movement, auditCount] = await readEffects();
      assert.equal(payment.status, "CONFIRMED");
      assert.equal(debt.paidAmount.toFixed(2), "40.00");
      assert.equal(journal.status, "DRAFT");
      assert.equal(movement.status, "CONFIRMED");
      assert.equal(auditCount, 0);
      assert.equal((await getAccountBalance(arsAccountId)).toFixed(2), initialCash.toFixed(2));

      await reopenFinancialPeriod({ companyId, periodKey, reason: "Synthetic D-135 reopening" }, ctx);
      await cancelPayment(s.payment.id, ctx, undefined, "Synthetic cancellation after reopening");
      const [cancelled, openDebt, cancelledJournal, cancelledMovement, newAudits] = await readEffects();
      assert.equal(cancelled.status, "CANCELLED");
      assert.equal(openDebt.paidAmount.toFixed(2), "0.00");
      assert.equal(cancelledJournal.status, "CANCELLED");
      assert.equal(cancelledMovement.status, "CANCELLED");
      assert.equal(newAudits, 2);
      assert.equal((await getAccountBalance(arsAccountId)).minus(initialCash).toFixed(2), "40.00");
    } finally {
      await setAccounting(false);
    }
  });
  it("AG-10 rejects an adulterated sourced GL draft, then posts and reverses the trusted draft in the journal book", async () => {
    const s = await paidWithJournal();
    // Reproduce a stored draft that the old public manual entry point could forge.
    await prisma.journalEntryLine.updateMany({ where: { journalEntryId: s.journal.id, debit: { gt: 0 } }, data: { debit: "39" } });
    await prisma.journalEntryLine.updateMany({ where: { journalEntryId: s.journal.id, credit: { gt: 0 } }, data: { credit: "39" } });
    await setAccounting(true);
    try {
      await assert.rejects(() => postJournalEntry(s.journal.id, ctx),
        error => conflict(error) && (error as ServiceError).message.includes("no coinciden con su origen"));
      const [draft, payment, cash, posts] = await Promise.all([
        prisma.journalEntry.findUniqueOrThrow({ where: { id: s.journal.id } }),
        prisma.payment.findUniqueOrThrow({ where: { id: s.payment.id } }),
        prisma.accountMovement.findFirstOrThrow({ where: { tenantId, sourceType: "PAYMENT", sourceId: s.payment.id } }),
        prisma.auditLog.count({ where: { tenantId, entityId: s.journal.id, action: "journal_entry.posted" } }),
      ]);
      assert.equal(draft.status, "DRAFT");
      assert.equal(payment.status, "CONFIRMED");
      assert.equal(cash.status, "CONFIRMED");
      assert.equal(cash.amount.toFixed(2), "40.00");
      assert.equal(posts, 0);

      await cancelJournalEntry(s.journal.id, ctx);
      const trusted = await createJournalEntryAsAutomation(journalInput(s.payment.id), ctx, companyId);
      const posted = await postJournalEntry(trusted.id, ctx);
      const reverse = await reversePostedJournalEntry(posted.id, ctx, { entryDate: day });
      const book = await listPostedJournalBook(ctx, { dateFrom: day, dateTo: day });
      assert.equal(reverse.reversesEntryId, posted.id);
      assert.equal(book.data.find(entry => entry.id === posted.id)?.lines.find(line => line.accountCode === "AP-TEST-DEBIT")?.debit, "40.00");
      assert.equal(book.data.find(entry => entry.id === reverse.id)?.lines.find(line => line.accountCode === "AP-TEST-DEBIT")?.credit, "40.00");
      assert.ok(!book.data.some(entry => entry.id === s.journal.id));
      const link = await getJournalEntrySourceLink(ctx, reverse);
      assert.equal(link?.href, `/contabilidad/asientos/${posted.id}?empresa=${companyId}`);
    } finally {
      await setAccounting(false);
    }
  });
  it("posting racing payment cancellation leaves either active cash plus POSTED, or cancelled cash plus CANCELLED GL", async () => {
    const s = await paidWithJournal(); await setAccounting(true);
    try {
      await Promise.allSettled([postJournalEntry(s.journal.id, ctx), cancelPayment(s.payment.id, ctx, undefined, "Synthetic GL race")]);
      const [payment, journal] = await Promise.all([prisma.payment.findUniqueOrThrow({ where: { id: s.payment.id } }), prisma.journalEntry.findUniqueOrThrow({ where: { id: s.journal.id } })]);
      assert.ok((payment.status === "CONFIRMED" && journal.status === "POSTED") || (payment.status === "CANCELLED" && journal.status === "CANCELLED"));
    } finally { await setAccounting(false); }
  });
  it("late automation cannot create a postable journal after payment cancellation", async () => {
    const s = await issued();
    const payment = await createPayment({ payableId: s.payable.id, reviewedBalance: "100", accountId: arsAccountId, paymentDate: day, amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx);
    await cancelPayment(payment.id, ctx, undefined, "Synthetic late automation");
    await assert.rejects(() => createJournalEntryAsAutomation(journalInput(payment.id), ctx, companyId), conflict);
    assert.equal(await prisma.journalEntry.count({ where: { tenantId, sourceType: "PAYMENT", sourceId: payment.id } }), 0);
    const legacy = await prisma.journalEntry.create({ data: { tenantId, companyId, entryDate: new Date(day), status: "DRAFT", sourceType: "PAYMENT", sourceId: payment.id,
      description: "Synthetic legacy late draft", createdByUserId: actorId, updatedByUserId: actorId,
      lines: { create: [{ accountId: debitAccountId, debit: "40", credit: "0", currency: "ARS" }, { accountId: creditAccountId, debit: "0", credit: "40", currency: "ARS" }] } } });
    await setAccounting(true);
    try { await assert.rejects(() => postJournalEntry(legacy.id, ctx), conflict); }
    finally { await setAccounting(false); }
    assert.equal((await prisma.journalEntry.findUniqueOrThrow({ where: { id: legacy.id } })).status, "DRAFT");
  });
  it("new negative taxes are rejected and a historical negative draft cannot issue new debt", async () => {
    const raw = { supplierContactId: supplierId, issueDate: day, dueDate: "2026-12-05", currency: "ARS", invoiceLetter: "A", iibbPerceptionRate: "0",
      lines: [{ description: "Synthetic negative tax", quantity: "1", unitPrice: "100", taxRate: "-1" }] };
    assert.equal(createSupplierInvoiceSchema.safeParse(raw).success, false);
    assert.equal(createSupplierInvoiceSchema.safeParse({ ...raw, iibbPerceptionRate: "-1", lines: [{ ...raw.lines[0]!, taxRate: "0" }] }).success, false);
    const draft = await createSupplierInvoice(createSupplierInvoiceSchema.parse({ ...raw, lines: [{ ...raw.lines[0]!, taxRate: "0" }] }), ctx);
    await prisma.supplierInvoiceLine.update({ where: { id: draft.lines[0]!.id }, data: { taxRate: "-1", lineTax: "-1", lineTotal: "99" } });
    await assert.rejects(() => issueSupplierInvoice(draft.id, ctx), invalid);
    assert.equal(await prisma.payable.count({ where: { supplierInvoiceId: draft.id } }), 0);
    assert.equal((await prisma.supplierInvoiceLine.findUniqueOrThrow({ where: { id: draft.lines[0]!.id } })).taxRate.toString(), "-1");
  });
  it("a corrupted historical WBS link blocks payment before cash or debt changes", async () => {
    const s = await issued("ARS", true);
    const line = await prisma.supplierInvoiceLine.findFirstOrThrow({ where: { invoiceId: s.invoiceId } });
    await prisma.supplierInvoiceLine.update({ where: { id: line.id }, data: { wbsNodeId: foreignWbsId } });
    await assert.rejects(() => createPayment({ payableId: s.payable.id, reviewedBalance: "100", accountId: arsAccountId, paymentDate: day,
      amount: "10", idempotencyKey: randomUUID(), reference: null }, ctx), conflict);
    assert.equal(await prisma.payment.count({ where: { payableId: s.payable.id } }), 0);
    assert.equal((await prisma.payable.findUniqueOrThrow({ where: { id: s.payable.id } })).paidAmount.toFixed(2), "0.00");
    await prisma.supplierInvoiceLine.update({ where: { id: line.id }, data: { wbsNodeId: wbsId } });
  });
  it("D133 rejects stored negative header amounts before recalculation and requires explicit correction for INVOICE NC ND", async () => {
    for (const kind of ["INVOICE", "CREDIT_NOTE", "DEBIT_NOTE"] as const) {
      const parent = await issued();
      const inv = kind === "INVOICE"
        ? await createSupplierInvoice(createSupplierInvoiceSchema.parse({ supplierContactId: supplierId, issueDate: day, dueDate: "2026-12-05", currency: "ARS", invoiceLetter: "A", iibbPerceptionRate: "0", lines: [{ description: "Header-only tax regression", quantity: "1", unitPrice: "100", taxRate: "0" }] }), ctx)
        : kind === "CREDIT_NOTE" ? await createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: parent.invoiceId }, ctx)
        : await createSupplierDebitNoteFromInvoice({ parentSupplierInvoiceId: parent.invoiceId }, ctx);
      const issue = () => kind === "INVOICE" ? issueSupplierInvoice(inv.id, ctx) : kind === "CREDIT_NOTE" ? issueSupplierCreditNote(inv.id, ctx) : issueSupplierDebitNote(inv.id, ctx);
      for (const field of ["taxAmount", "iibbPerceptionAmount"] as const) {
        await prisma.supplierInvoice.update({ where: { id: inv.id }, data: { [field]: "-1" } });
        const before = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: inv.id } });
        const debtBefore = await prisma.payable.findUniqueOrThrow({ where: { id: parent.payable.id } });
        const auditBefore = await prisma.auditLog.count({ where: { tenantId, entityId: inv.id } });
        assert.equal(before.iibbPerceptionRate.toString(), "0");
        assert.ok((await prisma.supplierInvoiceLine.findMany({ where: { invoiceId: inv.id } })).every((line) => line.taxRate.eq(0) && line.lineTax.eq(0)));
        await assert.rejects(issue, invalid);
        const after = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: inv.id } });
        assert.equal(after.status, "DRAFT"); assert.equal(after[field].toString(), "-1");
        assert.equal(after.totalAmount.toString(), before.totalAmount.toString());
        assert.equal(after.taxAmount.toString(), before.taxAmount.toString());
        assert.equal(after.iibbPerceptionAmount.toString(), before.iibbPerceptionAmount.toString());
        assert.equal(after.updatedAt.getTime(), before.updatedAt.getTime());
        assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: inv.id } }), auditBefore);
        assert.equal(await prisma.payable.count({ where: { supplierInvoiceId: inv.id } }), 0);
        const debtAfter = await prisma.payable.findUniqueOrThrow({ where: { id: parent.payable.id } });
        assert.equal(debtAfter.creditedAmount.toString(), debtBefore.creditedAmount.toString());
        assert.equal(debtAfter.paidAmount.toString(), debtBefore.paidAmount.toString());
        assert.equal(debtAfter.status, debtBefore.status);
        assert.equal(debtAfter.updatedAt.getTime(), debtBefore.updatedAt.getTime());
        await updateSupplierInvoice(inv.id, { iibbPerceptionRate: "0" }, ctx);
      }
      await issue();
      assert.equal((await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: inv.id } })).status, "ISSUED");
    }
  });
  it("keeps manual and paid invoices scoped to the active company on shared projects", async () => {
    const shared = await prisma.project.create({ data: { tenantId, companyId: null, clientContactId: supplierId,
      code: "SHARED-AP", name: "Synthetic shared AP", status: "ACTIVE" } });
    const other = { ...ctx, actorUserId: otherActorId, companyId: secondCompanyId };
    const global = { ...ctx, companyId: null };
    const items: string[] = [];
    for (const company of [companyId, secondCompanyId, null]) {
      const budget = await prisma.budget.create({ data: { tenantId, companyId: company, projectId: shared.id,
        versionNumber: items.length + 1, status: company ? "CLOSED" : "APPROVED", name: "Synthetic shared-project budget" } });
      const line = await prisma.wbsNode.create({ data: { budgetId: budget.id, type: "ITEM", code: "01", name: "Material" } });
      items.push(line.id);
    }
    const payload = (item: string | null, project: string | null = shared.id) => ({
      projectId: project, supplierContactId: supplierId, issueDate: day, dueDate: day, currency: "ARS",
      invoiceLetter: "A", iibbPerceptionRate: "0",
      lines: [{ description: "Synthetic purchase", quantity: "1", unitPrice: "100", taxRate: "21", wbsNodeId: item }],
    });
    const draft = (item: string, session: ServiceContext) => createSupplierInvoice(createSupplierInvoiceSchema.parse(payload(item)), session);
    const pay = (item: string, session: ServiceContext) => registerApExpense(registerApExpenseSchema.parse({
      ...payload(item), idempotencyKey: randomUUID(), payNow: { accountId: arsAccountId, paymentDate: day,
        payFullBalance: true, idempotencyKey: randomUUID() },
    }), session);
    const [a, b, common] = items as [string, string, string];
    const previous = await prisma.supplierInvoice.count({ where: { tenantId } });
    await assert.rejects(createSupplierInvoice(createSupplierInvoiceSchema.parse(payload(null, null)), global), conflict);
    await assert.rejects(draft(common, global), conflict);
    await assert.rejects(pay(common, global), conflict);
    await assert.rejects(draft(b, ctx), denied);
    await assert.rejects(draft(a, other), denied);
    await assert.rejects(pay(b, ctx), denied);
    await assert.rejects(draft(common, { ...ctx, roles: ["WAREHOUSE"] }), denied);
    await assert.rejects(draft(common, { ...ctx, companyId: foreignCompanyId }), denied);
    assert.equal(await prisma.supplierInvoice.count({ where: { tenantId } }), previous);
    assert.equal((await draft(a, ctx)).companyId, companyId);
    assert.equal((await draft(b, other)).companyId, secondCompanyId);
    assert.equal((await draft(common, ctx)).companyId, companyId);
    assert.equal((await draft(common, other)).companyId, secondCompanyId);
    assert.equal((await createSupplierInvoice(createSupplierInvoiceSchema.parse(payload(wbsId, projectId)), global)).companyId, companyId);
    assert.equal(await prisma.payable.count({ where: { tenantId, projectId: shared.id } }), 0);
    assert.equal(await prisma.payment.count({ where: { tenantId, projectId: shared.id } }), 0);
  });

  const manualInvoice = (price: string, rate = "0") => createSupplierInvoiceSchema.parse({
    projectId, supplierContactId: supplierId, issueDate: day, dueDate: "2026-12-05",
    currency: "ARS", invoiceLetter: "A", iibbPerceptionRate: rate,
    lines: [{ description: "Supplier invoice", quantity: "1", unitPrice: price, taxRate: "0", wbsNodeId: wbsId }],
  });

  it("T05: a buyer with read-only company access cannot pay, cancel payments, advance or edit corporate AP", async () => {
    const { registerSupplierAdvance } = await import("./register-supplier-advance.service");
    const s = await issued();
    const corporate = await createSupplierInvoice(createSupplierInvoiceSchema.parse({
      ...manualInvoice("70"), projectId: null, lines: [{ ...manualInvoice("70").lines[0]!, wbsNodeId: null }],
    }), ctx);
    const input = { payableId: s.payable.id, reviewedBalance: "100", accountId: arsAccountId, paymentDate: day, amount: "40", reference: null };
    const authorized = await createPayment({ ...input, idempotencyKey: randomUUID() }, ctx);
    const balance = await getAccountBalance(arsAccountId);
    const where = { userId_tenantId: { tenantId, userId: actorId } };
    const setRoles = async (roles: ServiceContext["roles"]) => {
      await prisma.userMembership.update({ where, data: { roles } });
      return { ...ctx, roles };
    };
    const forbidden = { code: "FORBIDDEN" };
    try {
      for (const roles of [["VIEWER"], ["PROCUREMENT"], ["PROCUREMENT", "VIEWER"]] as const) {
        const session = await setRoles([...roles]);
        await assert.rejects(createPayment({ ...input, idempotencyKey: randomUUID() }, session), forbidden);
      }
      const mixed = await setRoles(["VIEWER", "PROCUREMENT"]);
      await assert.rejects(cancelPayment(authorized.id, mixed, undefined, "No autorizado"), forbidden);
      await assert.rejects(updateSupplierInvoice(corporate.id, { notes: "No autorizado" }, mixed, null), forbidden);
      await assert.rejects(issueSupplierInvoice(corporate.id, mixed, null), forbidden);
      await assert.rejects(registerApExpense(registerApExpenseSchema.parse({
        ...manualInvoice("60"), idempotencyKey: randomUUID(), payNow: { accountId: arsAccountId, paymentDate: day,
          payFullBalance: true, idempotencyKey: randomUUID() },
      }), mixed), forbidden);
      await assert.rejects(registerSupplierAdvance({ projectId, purchaseOrderId: randomUUID(), supplierContactId: supplierId,
        accountId: arsAccountId, currency: "ARS", amount: "10", paymentDate: day, idempotencyKey: randomUUID() }, mixed), forbidden);
      assert.equal((await getAccountBalance(arsAccountId)).toString(), balance.toString());
      const payable = await prisma.payable.findUniqueOrThrow({ where: { id: s.payable.id } });
      assert.equal(payable.paidAmount.toString(), "40");
      assert.equal(await prisma.payment.count({ where: { tenantId, payableId: s.payable.id } }), 1);
      assert.equal((await getCompanySupplierInvoiceById(corporate.id, mixed)).status, "DRAFT");
      assert.equal((await createSupplierInvoice(manualInvoice("30"), mixed)).projectId, projectId);
    } finally { await setRoles(ctx.roles); }
  });

  it("T07: the direct spend limit includes IIBB for a draft, edit and issuance", async () => {
    const set = (value: string | null) => prisma.companyProcurementSettings.update({
      where: { companyId }, data: { purchaseRequestRequiredAboveArs: value },
    });
    const buyer: ServiceContext = { ...ctx, roles: ["PROCUREMENT"] };
    await set("1000");
    try {
      await setActor(buyer);
      const count = () => prisma.supplierInvoice.count({ where: { tenantId, projectId } });
      const previous = await count();
      await assert.rejects(createSupplierInvoice(manualInvoice("980", "3"), buyer), conflict);
      assert.equal(await count(), previous);
      const lower = await createSupplierInvoice(manualInvoice("980"), buyer);
      await assert.rejects(updateSupplierInvoice(lower.id, { iibbPerceptionRate: "3" }, buyer), conflict);
      assert.equal((await getSupplierInvoiceById(lower.id, ctx)).totalAmount, "980.00");
      await setActor(ctx);
      const higher = await createSupplierInvoice(manualInvoice("980", "3"), ctx);
      assert.equal(higher.totalAmount, "1009.40");
      await setActor(buyer);
      await assert.rejects(issueSupplierInvoice(higher.id, buyer), conflict);
      await setActor(ctx);
      assert.equal((await issueSupplierInvoice(higher.id, ctx)).status, "ISSUED");
    } finally { await setActor(ctx); await set(null); }
  });

  it("T08: direct invoice authorization is current on issue", async () => {
    const buyer: ServiceContext = { ...ctx, roles: ["PROCUREMENT"] };
    const where = { companyId };
    const set = (value: string | null) => prisma.companyProcurementSettings.update({
      where, data: { purchaseRequestRequiredAboveArs: value },
    });
    await set("2000");
    let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await setActor(buyer);
      const draft = await createSupplierInvoice(manualInvoice("1500"), buyer);
      await prisma.$transaction(async tx => {
        const [blocker] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid FROM projects WHERE id = ${projectId} FOR NO KEY UPDATE`;
        assert.ok(blocker);
        outcome = Promise.allSettled([issueSupplierInvoice(draft.id, buyer)]);
        const deadline = Date.now() + 8_000;
        while (true) {
          const [state] = await tx.$queryRaw<Array<{ waiting: boolean }>>`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
          if (state?.waiting) break;
          assert.ok(Date.now() < deadline, "issue did not reach the project lock");
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        await tx.companyProcurementSettings.update({ where, data: { purchaseRequestRequiredAboveArs: "1000" } });
      }, { timeout: 15_000 });
      assert.ok(outcome);
      const [attempt] = await outcome;
      assert.ok(attempt?.status === "rejected" && conflict(attempt.reason));
      assert.equal((await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: draft.id } })).status, "DRAFT");
      assert.equal(await prisma.payable.count({ where: { tenantId, supplierInvoiceId: draft.id } }), 0);
    } finally { if (outcome) await outcome; await setActor(ctx); await set(null); }
  });

  it("checks the locked invoice's own company in a shared worksite and cannot issue into another", async () => {
    const shared = await prisma.project.create({ data: { tenantId, companyId: null, clientContactId: supplierId,
      code: "SHARED-LIMIT", name: "Shared project for policy checks", status: "ACTIVE" } });
    const budget = await prisma.budget.create({ data: { tenantId, projectId: shared.id, name: "Shared budget", versionNumber: 1, status: "APPROVED" } });
    const item = await prisma.wbsNode.create({ data: { budgetId: budget.id, type: "ITEM", code: "1", name: "Item" } });
    const input = manualInvoice("1200");
    const invoice = { ...input, projectId: shared.id, lines: [{ ...input.lines[0]!, wbsNodeId: item.id }] };
    const a = await createSupplierInvoice(invoice, ctx);
    const b = await createSupplierInvoice(invoice, { ...ctx, actorUserId: otherActorId, companyId: secondCompanyId });
    const global: ServiceContext = { ...ctx, companyId: null, roles: ["PROCUREMENT"] };
    const set = (value: string | null) => prisma.companyProcurementSettings.update({ where: { companyId },
      data: { purchaseRequestRequiredAboveArs: value } });
    await set("1000");
    try {
      await setActor(global);
      await assert.rejects(issueSupplierInvoice(a.id, global, shared.id), conflict);
      await assert.rejects(issueSupplierInvoice(b.id, ctx, shared.id), { code: "FORBIDDEN" });
      await assert.rejects(issueSupplierInvoice(b.id, global, projectId), { code: "FORBIDDEN" });
      await prisma.company.update({ where: { id: secondCompanyId }, data: { status: "INACTIVE" } });
      try {
        await assert.rejects(issueSupplierInvoice(b.id, global, shared.id), denied);
      } finally { await prisma.company.update({ where: { id: secondCompanyId }, data: { status: "ACTIVE" } }); }
      assert.equal(await prisma.payable.count({ where: { tenantId, projectId: shared.id } }), 0);
      assert.equal((await issueSupplierInvoice(b.id, global, shared.id)).companyId, secondCompanyId);
      assert.deepEqual(await prisma.payable.findMany({ where: { tenantId, projectId: shared.id },
        select: { companyId: true, supplierInvoiceId: true } }), [{ companyId: secondCompanyId, supplierInvoiceId: b.id }]);
    } finally { await setActor(ctx); await set(null); }
  });

  async function settleWhileRevoking(
    effect: () => Promise<unknown>, revoke: (tx: Prisma.TransactionClient) => Promise<unknown>,
    blocker = Prisma.sql`SELECT pg_backend_pid() AS pid FROM projects WHERE id = ${projectId} FOR NO KEY UPDATE`,
  ) {
    let waiting: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await prisma.$transaction(async tx => {
        const [lock] = await tx.$queryRaw<{ pid: number }[]>(blocker);
        assert.ok(lock);
        waiting = Promise.allSettled([effect()]);
        const deadline = Date.now() + 8_000;
        for (;;) {
          const [state] = await tx.$queryRaw<{ blocked: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND ${lock.pid} = ANY(pg_blocking_pids(pid))) AS blocked`;
          if (state?.blocked) break;
          assert.ok(Date.now() < deadline, "the document operation did not reach its lock");
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        await revoke(tx);
      }, { timeout: 15_000 });
      assert.ok(waiting);
      const [result] = await waiting;
      return result;
    } finally {
      if (waiting) await waiting;
      await setActor(ctx);
    }
  }

  async function assertRevokedWhileWaiting(...args: Parameters<typeof settleWhileRevoking>) {
    const result = await settleWhileRevoking(...args);
    assert.ok(result?.status === "rejected" && result.reason instanceof ServiceError);
    assert.equal(result.reason.code, "FORBIDDEN");
  }

  for (const operation of ["edit", "issue", "cancel"] as const) {
    it("T20 rechecks role and company after the project lock on invoice " + operation, async () => {
      const draft = await createSupplierInvoice(manualInvoice("1500"), ctx);
      if (operation === "cancel") await issueSupplierInvoice(draft.id, ctx, projectId);
      const read = async () => prisma.supplierInvoice.findUniqueOrThrow({ where: { id: draft.id },
        include: { payable: true, lines: true } });
      const before = await read();
      const logs = () => prisma.auditLog.count({ where: { tenantId, entityId: draft.id } });
      const count = await logs();
      const run = () => operation === "edit" ? updateSupplierInvoice(draft.id, { notes: "New details" }, ctx, projectId)
        : operation === "issue" ? issueSupplierInvoice(draft.id, ctx, projectId, before.updatedAt.toISOString())
        : cancelSupplierInvoice(draft.id, ctx, projectId, "Synthetic reversal");
      for (const data of [{ roles: ["VIEWER" as const] }, { companyId: secondCompanyId }]) {
        await assertRevokedWhileWaiting(run, tx => tx.userMembership.update({ where: actorMembership, data }));
        assert.deepEqual(await read(), before);
        assert.equal(await logs(), count);
      }
      await assertRevokedWhileWaiting(run,
        tx => tx.userMembership.update({ where: actorMembership, data: { roles: ["VIEWER"] } }),
        Prisma.sql`SELECT pg_backend_pid() AS pid FROM supplier_invoices WHERE id = ${draft.id} FOR UPDATE`);
      assert.deepEqual(await read(), before);
      assert.equal(await logs(), count);
      const result = await run();
      assert.equal(result.status, operation === "edit" ? "DRAFT" : operation === "issue" ? "ISSUED" : "CANCELLED");
    });
  }

  it("T20 a loss of project assignment during the supplier wait cannot open a payable", async () => {
    const draft = await createSupplierInvoice(manualInvoice("220"), ctx);
    const buyer: ServiceContext = { ...ctx, roles: ["PROCUREMENT"] };
    const issue = () => issueSupplierInvoice(draft.id, buyer, projectId);
    await prisma.tenant.update({ where: { id: tenantId }, data: { projectAccessMode: "MEMBERSHIP_SCOPED" } });
    clearProjectAccessModeCache();
    try {
      await setActor(buyer);
      const assignment = await prisma.projectMembership.create({ data: { tenantId, projectId, userId: actorId } });
      await assertRevokedWhileWaiting(issue,
        tx => tx.projectMembership.delete({ where: { id: assignment.id } }),
        Prisma.sql`SELECT pg_backend_pid() AS pid FROM contacts WHERE id = ${supplierId} FOR UPDATE`);
      assert.equal((await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: draft.id } })).status, "DRAFT");
      assert.equal(await prisma.payable.count({ where: { tenantId, supplierInvoiceId: draft.id } }), 0);
      await setActor(buyer);
      await assert.rejects(issue(), { code: "FORBIDDEN" });
      await prisma.projectMembership.create({ data: { tenantId, projectId, userId: actorId } });
      assert.equal((await issue()).status, "ISSUED");
    } finally {
      await setActor(ctx);
      await prisma.tenant.update({ where: { id: tenantId }, data: { projectAccessMode: "TENANT_WIDE" } });
      await prisma.projectMembership.deleteMany({ where: { tenantId, projectId, userId: actorId } });
      clearProjectAccessModeCache();
    }
  });

  it("T20 corporate issue and credit note creation recheck the actor too", async () => {
    const parent = await issued();
    const draft = await createSupplierInvoice(createSupplierInvoiceSchema.parse({
      ...manualInvoice("70"), projectId: null, lines: [{ ...manualInvoice("70").lines[0]!, wbsNodeId: null }],
    }), ctx);
    const lock = Prisma.sql`SELECT pg_backend_pid() AS pid FROM companies WHERE id = ${companyId} FOR UPDATE`;
    const revoke = (tx: Prisma.TransactionClient) => tx.userMembership.update({ where: actorMembership, data: { companyId: secondCompanyId } });
    await assertRevokedWhileWaiting(() => issueSupplierInvoice(draft.id, ctx, null), revoke, lock);
    await assertRevokedWhileWaiting(() => createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: parent.invoiceId,
      lines: [{ description: "Synthetic credit", quantity: "1", unitPrice: "10", taxRate: "0", sortOrder: 0 }] }, ctx), revoke, lock);
    assert.equal(await prisma.payable.count({ where: { tenantId, supplierInvoiceId: draft.id } }), 0);
    assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, referencedSupplierInvoiceId: parent.invoiceId } }), 0);
  });

  it("T31 office and worksite alerts retain eligible recipients and exclude another company", async () => {
    const { listMyNotifications } = await import("../notifications/notification.service");
    const where = { userId_tenantId: { tenantId, userId: otherActorId } };
    const pay = async (project: boolean) => {
      const { invoiceId, payable } = await issued("ARS", project);
      await createPayment({ payableId: payable.id, reviewedBalance: "100", accountId: arsAccountId, paymentDate: day, amount: "40",
        idempotencyKey: randomUUID(), reference: null }, ctx, project ? projectId : undefined);
      return invoiceId;
    };
    const forInvoice = (linkedEntityId: string) => prisma.notification.findMany({
      where: { tenantId, recipientUserId: otherActorId, linkedEntityId }, select: { type: true, companyId: true } });
    assert.deepEqual(await forInvoice(await pay(false)), []);
    await prisma.userMembership.update({ where, data: { companyId } });
    const ids = new Set<string>();
    try {
      const id = await pay(true);
      ids.add(id);
      assert.deepEqual((await forInvoice(id)).map(n => n.type).sort(), ["PAYABLE_READY_TO_PAY", "PAYMENT_CONFIRMED"]);
      const office = await pay(false);
      ids.add(office);
      assert.deepEqual(await forInvoice(office), [{ type: "PAYMENT_CONFIRMED", companyId }]);
    } finally {
      await prisma.userMembership.update({ where, data: { companyId: secondCompanyId } });
    }
    const list = await listMyNotifications("all", { ...ctx, companyId: secondCompanyId, actorUserId: otherActorId });
    assert.ok(list.items.every(n => !n.linkedEntityId || !ids.has(n.linkedEntityId)));
  });

  it("T31 drops the pending payment alert if its recipient changes company during insertion", async () => {
    const { notifySavedApPayment } = await import("./ap-notifications.service");
    const { invoiceId, payable } = await issued("ARS", true);
    const payment = await createPayment({ payableId: payable.id, reviewedBalance: "100", accountId: arsAccountId,
      paymentDate: day, amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx, projectId);
    const where = { userId_tenantId: { tenantId, userId: otherActorId } };
    const count = () => prisma.notification.count({
      where: { tenantId, recipientUserId: otherActorId, linkedEntityId: invoiceId, type: "PAYMENT_CONFIRMED" },
    });
    const send = () => notifySavedApPayment(payment.id, ctx);
    await prisma.userMembership.update({ where, data: { companyId } });
    try {
      // The foreign key on notification.recipient waits for this row.
      const result = await settleWhileRevoking(send,
        tx => tx.userMembership.update({ where, data: { companyId: secondCompanyId } }),
        Prisma.sql`SELECT pg_backend_pid() AS pid FROM users WHERE id = ${otherActorId} FOR UPDATE`);
      assert.equal(result?.status, "fulfilled");
      assert.equal(await count(), 0);
      await prisma.userMembership.update({ where, data: { companyId } });
      await send();
      assert.equal(await count(), 1);
    } finally {
      await prisma.userMembership.update({ where, data: { companyId: secondCompanyId } });
    }
  });

  it("T43 ready-to-pay notices follow current payment authority in inbox, count, bell and mutations", async () => {
    const { getNotificationBellSnapshot, getUnreadNotificationCount, listMyNotifications, markNotificationAsRead } =
      await import("../notifications/notification.service");
    const where = { userId_tenantId: { userId: otherActorId, tenantId } };
    const finance: ServiceContext = { ...ctx, actorUserId: otherActorId, roles: ["FINANCE"] };
    const buyer: ServiceContext = { ...finance, roles: ["PROCUREMENT"] };
    const count = (target: ServiceContext) => getUnreadNotificationCount(target, ["PAYABLE_READY_TO_PAY"]);
    const disabled = { tenantId, moduleKey: "TREASURY" };
    try {
      await prisma.userMembership.update({ where, data: { companyId, roles: finance.roles } });
      const { invoiceId } = await issued("ARS", true);
      const record = await prisma.notification.findFirstOrThrow({
        where: { tenantId, companyId, projectId, recipientUserId: otherActorId, type: "PAYABLE_READY_TO_PAY", linkedEntityId: invoiceId },
      });
      assert.ok((await getNotificationBellSnapshot(finance)).items.some(item => item.id === record.id));
      assert.ok(await count(finance) > 0);
      // A change made by another instance does not evict this instance's TTL cache.
      await prisma.tenant.update({ where: { id: tenantId }, data: { projectAccessMode: "MEMBERSHIP_SCOPED" } });
      assert.equal(await count({ ...finance }), 0);
      assert.ok((await listMyNotifications("all", finance)).items.every(item => item.id !== record.id));
      await prisma.projectMembership.create({ data: { tenantId, projectId, userId: otherActorId } });
      assert.ok(await count({ ...finance }) > 0);
      await prisma.userMembership.update({ where, data: { roles: buyer.roles } });
      assert.equal(await count(buyer), 0);
      for (const view of [await getNotificationBellSnapshot(buyer), await listMyNotifications("all", buyer)]) {
        assert.ok(view.items.every(item => item.type !== "PAYABLE_READY_TO_PAY"));
      }
      await assert.rejects(markNotificationAsRead(record.id, buyer), denied);
      await prisma.userMembership.update({ where, data: { roles: finance.roles } });
      await prisma.tenantModuleSetting.create({ data: { ...disabled, isEnabled: false } });
      assert.equal(await count(finance), 0);
      assert.ok((await getNotificationBellSnapshot(finance)).items.every(item => item.id !== record.id));
    } finally {
      await prisma.tenantModuleSetting.deleteMany({ where: disabled });
      await prisma.projectMembership.deleteMany({ where: { tenantId, projectId, userId: otherActorId } });
      await prisma.tenant.update({ where: { id: tenantId }, data: { projectAccessMode: "TENANT_WIDE" } });
      clearProjectAccessModeCache();
      await prisma.userMembership.update({ where, data: { companyId: secondCompanyId, roles: ["OWNER"] } });
    }
  });

  it("T32 procurement receives invoice lines and the actual payment without bank details or extra access", async () => {
    const { getNotificationBellSnapshot, listMyNotifications } = await import("../notifications/notification.service");
    const where = { userId_tenantId: { userId: otherActorId, tenantId } };
    const target: ServiceContext = { ...ctx, actorUserId: otherActorId, roles: ["PROCUREMENT"] };
    try {
      await prisma.userMembership.update({ where, data: { companyId, roles: target.roles } });
      const draft = await createSupplierInvoice(createSupplierInvoiceSchema.parse({
        projectId: null, supplierContactId: supplierId, issueDate: day, dueDate: "2026-12-05", currency: "ARS",
        invoiceLetter: "A", iibbPerceptionRate: "0", lines: [
          { description: "T32 Arena fina", quantity: "2.5", unitPrice: "20", taxRate: "0" },
          { description: "T32 Cal", quantity: "10", unitPrice: "5", taxRate: "0" },
        ],
      }), ctx);
      await issueSupplierInvoice(draft.id, ctx);
      const payable = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: draft.id } });
      const intent = { payableId: payable.id, reviewedBalance: "100", accountId: arsAccountId, paymentDate: day,
        amount: "40", idempotencyKey: randomUUID(), reference: "Private treasury reference" };
      const paid = await createPayment(intent, ctx);
      assert.equal((await createPayment(intent, ctx)).id, paid.id);
      await assert.rejects(getCompanyPayableById(payable.id, target), denied);
      await assert.rejects(getCompanySupplierInvoiceById(draft.id, target), denied);
      const records = await prisma.notification.findMany({
        where: { tenantId, recipientUserId: otherActorId, linkedEntityId: draft.id, type: "PAYMENT_CONFIRMED" },
      });
      assert.equal(records.length, 1);
      const record = records[0]!;
      assert.equal(record.companyId, companyId);
      assert.equal(record.actionUrl, null);
      assert.match(record.body, /Pago de 40,00 ARS a Synthetic AP counterparty/);
      assert.match(record.body, /FP-\d+ · Total del comprobante 100,00 ARS · Sin obra/);
      assert.match(record.body, /T32 Arena fina · Cant\. 2,5 · 50,00 ARS/);
      assert.match(record.body, /T32 Cal · Cant\. 10 · 50,00 ARS/);
      assert.doesNotMatch(record.body, /Synthetic AP ARS|Private treasury reference|Saldo/);
      for (const view of [await getNotificationBellSnapshot(target), await listMyNotifications("all", target)]) {
        const item = view.items.find(n => n.id === record.id);
        assert.equal(item?.body, record.body);
        assert.equal(item?.actionUrl, null);
        assert.equal(item?.linkedEntityId, null);
      }
      // A prior version stored the account name and invoice URL in the notification.
      await prisma.notification.update({ where: { id: record.id }, data: {
        body: "Se confirmó el pago de 40.00 ARS de FP-00001 desde Synthetic AP ARS.",
        actionUrl: `/finanzas/facturas-proveedor/${draft.id}`,
      } });
      const historic = (await getNotificationBellSnapshot(target)).items.find(n => n.id === record.id);
      assert.equal(historic?.body, "Se confirmó el pago de 40.00 ARS de FP-00001.");
      assert.equal(historic?.actionUrl, null);
      const project = await issued("ARS", true);
      await createPayment({ ...intent, idempotencyKey: randomUUID(), payableId: project.payable.id }, ctx, projectId);
      const projectNotice = (await getNotificationBellSnapshot(target)).items.find(n => n.linkedEntityId === project.invoiceId);
      assert.equal(projectNotice?.actionUrl, `/proyectos/${projectId}/facturas-proveedor/${project.invoiceId}`);
      assert.match(projectNotice!.body, /Synthetic AP expense · Cant\. 1 · 100,00 ARS/);
      await prisma.userMembership.update({ where, data: { roles: ["PROJECT_VIEWER"] } });
      const viewer: ServiceContext = { ...target, roles: ["PROJECT_VIEWER"] };
      assert.ok((await listMyNotifications("all", viewer)).items.every(n => n.type !== "PAYMENT_CONFIRMED"));
      assert.ok((await getNotificationBellSnapshot(viewer)).items.every(n => n.type !== "PAYMENT_CONFIRMED"));
    } finally {
      await prisma.userMembership.update({ where, data: { companyId: secondCompanyId, roles: ["OWNER"] } });
    }
  });

  it("T40 ordinary supplier notes recover one draft per attempt, kind and parent", async () => {
    for (const project of [false, true]) {
      const { invoiceId } = await issued("ARS", project);
      const other = await issued("ARS", project);
      const lines = [{ description: "NC", quantity: "1", unitPrice: "10", taxRate: "0", wbsNodeId: project ? wbsId : null }];
      for (const create of [createSupplierCreditNoteFromInvoice, createSupplierDebitNoteFromInvoice]) {
        const input = { parentSupplierInvoiceId: invoiceId, lines, idempotencyKey: randomUUID() };
        const [a, b] = await Promise.all([
          create(input, ctx), create({ ...input, idempotencyKey: input.idempotencyKey.toUpperCase() }, ctx),
        ]);
        assert.equal(a.id, b.id);
        assert.equal(a.id, input.idempotencyKey);
        assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: a.id,
          action: { in: ["supplier_credit_note.created", "supplier_debit_note.created"] } } }), 1);
        await assert.rejects(create({ ...input, lines: [{ ...lines[0]!, unitPrice: "11" }] }, ctx), conflict);
        await assert.rejects(create({ ...input, parentSupplierInvoiceId: other.invoiceId }, ctx), conflict);
        const opposite = create === createSupplierCreditNoteFromInvoice
          ? createSupplierDebitNoteFromInvoice : createSupplierCreditNoteFromInvoice;
        await assert.rejects(opposite(input, ctx), conflict);
        assert.notEqual((await create({ ...input, idempotencyKey: randomUUID() }, ctx)).id, a.id);
      }
    }
  });

  it("T41 losing payment authority during the final write rolls back cancellation and cash", async () => {
    const { payable } = await issued("ARS", true);
    const payment = await createPayment({
      payableId: payable.id, reviewedBalance: "100", accountId: arsAccountId,
      paymentDate: day, amount: "40", idempotencyKey: randomUUID(), reference: null,
    }, ctx, projectId);
    const read = () => Promise.all([
      prisma.payment.findUniqueOrThrow({ where: { id: payment.id } }),
      prisma.accountMovement.findMany({ where: { tenantId, sourceType: "PAYMENT", sourceId: payment.id } }),
      prisma.payable.findUniqueOrThrow({ where: { id: payable.id } }),
      prisma.auditLog.count({ where: { tenantId, entityId: payment.id, action: "payment.cancelled" } }),
    ]);
    const before = await read();
    assert.equal(before[0].status, "CONFIRMED");
    assert.equal(before[1][0]?.status, "CONFIRMED");
    assert.equal(before[2].paidAmount.toFixed(2), "40.00");
    const cancel = () => cancelPayment(payment.id, ctx, projectId, "Synthetic reversal during write");
    await assertRevokedWhileWaiting(cancel,
      tx => tx.userMembership.update({ where: actorMembership, data: { roles: ["PROCUREMENT"] } }),
      Prisma.sql`SELECT pg_backend_pid() AS pid FROM payments WHERE id = ${payment.id} FOR UPDATE`);
    assert.deepEqual(await read(), before);
    await cancel();
    const after = await read();
    assert.equal(after[0].status, "CANCELLED");
    assert.equal(after[1][0]?.status, "CANCELLED");
    assert.equal(after[2].paidAmount.toFixed(2), "0.00");
    assert.equal(after[3], 1);
  });

  it("T33 refreshes access while reading a file and matching the issuer", async () => {
    const document = {
      documentKind: "INVOICE", supplierName: "Synthetic AP counterparty", supplierTaxId: null,
      fiscalReference: "FIXTURE-001", invoiceLetter: "A", issueDate: "2026-11-19", dueDate: null,
      currency: "ARS", pricesIncludeTax: false, iibbPerceptionRate: "0", iibbPerceptionAmount: "0.00",
      subtotal: "100.00", taxTotal: "21.00", total: "121.00", hasUnsupportedTaxes: false,
      lines: [{ description: "Material sintético", quantity: "1", unitPrice: "100", taxRate: "21", discountPercent: "0" }],
    };
    const read = (change: "admission" | "inactivate" | "reassign" | "lookup" | "none") => {
      const provider = createFakeAiProvider({ turns: [{ kind: "text", text: JSON.stringify(document) }] });
      provider.capabilities.supportsVision = true;
      provider.capabilities.supportsStructuredOutput = true;
      const generate = provider.generateResponse;
      provider.generateResponse = async request => {
        assert.notEqual(change, "admission", "Never send the document after revocation during quota admission");
        if (change === "inactivate") await prisma.userMembership.update({ where: actorMembership, data: { status: "INACTIVE" } });
        if (change === "reassign") await prisma.userMembership.update({ where: actorMembership, data: { companyId: secondCompanyId } });
        return generate(request);
      };
      return previewSupplierInvoiceDocument({
        projectId, mimeType: "application/pdf", bytes: Buffer.from("%PDF-1.4\nSYNTHETIC FIXTURE ONLY\n%%EOF"),
      }, ctx, {
        admit: async () => {
          if (change === "admission") await prisma.userMembership.update({ where: actorMembership, data: { roles: ["VIEWER"] } });
        }, enabled: () => true, assertModule: assertApTenantModule,
        assertProject: assertProjectAllowsOperationalMutation, resolveCompany: resolveCompanyIdForAp, provider: () => provider,
        matchIssuer: async (...args) => {
          const result = await matchAuthorizedIssuer(...args);
          if (change === "lookup") await prisma.userMembership.update({ where: actorMembership, data: { roles: ["VIEWER"] } });
          return result;
        },
        config: () => ({ enabled: true, providerId: "fake", model: "fake", timeoutMs: 10_000, maxToolCalls: 1, maxAgentTurns: 1, maxOutputTokens: 1_000 }),
      });
    };
    for (const change of ["admission", "inactivate", "reassign", "lookup"] as const) {
      try { await assert.rejects(read(change), { code: "FORBIDDEN" }); }
      finally { await setActor(ctx); }
    }
    assert.ok((await read("none")).supplierMatch?.candidates.some(candidate => candidate.id === supplierId));
    for (const moduleKey of ["DIRECTORY", "PROJECTS", "BUDGETS", "PROCUREMENT"] as const) {
      const setting = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey, isEnabled: false } });
      try {
        const preview = await read("none");
        assert.equal(preview.canApply, true);
        assert.equal(preview.supplierMatch, undefined);
      } finally { await prisma.tenantModuleSetting.delete({ where: { id: setting.id } }); }
    }
  });

  it("T05: losing payment authority or deactivating the company during a wait leaves debt and cash unchanged", async () => {
    const { payable } = await issued();
    const amountBefore = await getAccountBalance(arsAccountId);
    const where = { userId_tenantId: { tenantId, userId: actorId } };
    const pay = () => createPayment({ payableId: payable.id, reviewedBalance: "100", accountId: arsAccountId, paymentDate: day,
      amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx);
    for (const change of ["role", "company", "assignment"]) {
      let attempt: Promise<PromiseSettledResult<unknown>[]> | undefined;
      try {
        await prisma.$transaction(async tx => {
          const [blocker] = await tx.$queryRaw<Array<{ pid: number }>>`
            SELECT pg_backend_pid() AS pid FROM companies WHERE id = ${companyId} AND "tenantId" = ${tenantId} FOR UPDATE`;
          assert.ok(blocker);
          attempt = Promise.allSettled([pay()]);
          const deadline = Date.now() + 8_000;
          while (true) {
            const [state] = await tx.$queryRaw<Array<{ waiting: boolean }>>`
              SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
            if (state?.waiting) break;
            assert.ok(Date.now() < deadline, "payment did not reach the company lock");
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          if (change === "company") await tx.company.update({ where: { id: companyId }, data: { status: "INACTIVE" } });
          else await tx.userMembership.update({ where, data: change === "role" ? { roles: ["PROCUREMENT", "VIEWER"] } : { companyId: secondCompanyId } });
        }, { timeout: 15_000 });
        assert.ok(attempt);
        const [outcome] = await attempt;
        assert.ok(outcome?.status === "rejected" && denied(outcome.reason), change);
        assert.equal(await prisma.payment.count({ where: { tenantId, payableId: payable.id } }), 0);
        assert.equal((await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } })).paidAmount.toString(), "0");
        assert.equal((await getAccountBalance(arsAccountId)).toString(), amountBefore.toString());
      } finally {
        if (attempt) await attempt;
        await prisma.company.update({ where: { id: companyId }, data: { status: "ACTIVE" } });
        await prisma.userMembership.update({ where, data: { companyId, roles: ctx.roles } });
      }
    }
    await pay();
    assert.equal((await getAccountBalance(arsAccountId)).toString(), amountBefore.minus(40).toString());
  });

  it("rejects an out-of-scope OC uniformly before evaluating its supplier or state", async () => {
    const otherSupplier = await prisma.contact.create({ data: {
      tenantId, legalName: "Second synthetic supplier", country: "AR", roles: { create: { tenantId, role: "SUPPLIER" } },
    } });
    const shared = await prisma.project.create({ data: { tenantId, companyId: null, clientContactId: supplierId,
      code: "SHARED-PRIVATE-AP", name: "Other project", status: "ACTIVE" } });
    const invoice = await createSupplierInvoice(manualInvoice("100"), ctx);
    const messages = new Set<string>();
    const reject = async (work: Promise<unknown>) => {
      await assert.rejects(work, (e: unknown) => {
        if (!(e instanceof ServiceError) || e.code !== "FORBIDDEN") return false;
        messages.add(e.message);
        return true;
      });
    };
    for (const [index, company] of [secondCompanyId, companyId].entries()) {
      const order = await prisma.purchaseOrder.create({ data: {
        tenantId, companyId: company, projectId: shared.id, supplierContactId: otherSupplier.id,
        number: 8050 + index, issueDate: new Date(day), status: index ? "DRAFT" : "CONFIRMED",
        subtotal: "100", totalAmount: "100", totalAmountArs: "100",
      } });
      for (const supplierContactId of [otherSupplier.id, supplierId]) {
        const selected = { supplierContactId, purchaseOrderId: order.id };
        await reject(updateSupplierInvoice(invoice.id, selected, ctx, projectId));
        await reject(createSupplierInvoice({ ...manualInvoice("50"), ...selected }, ctx));
        await reject(registerApExpense(registerApExpenseSchema.parse({ ...manualInvoice("50"), ...selected, idempotencyKey: randomUUID() }), ctx));
      }
    }
    assert.equal(messages.size, 1);
    const unchanged = await getSupplierInvoiceById(invoice.id, ctx);
    assert.equal(unchanged.purchaseOrderId, null);
    assert.equal(unchanged.supplierContactId, supplierId);
  });

  for (const project of [false, true]) {
    it(`T27 a reversed payment cannot increase a reviewed debit (worksite=${project})`, async () => {
      const site = project ? projectId : undefined;
      const { payable } = await issued("ARS", project);
      const base = { payableId: payable.id, accountId: arsAccountId, paymentDate: day, reference: null };
      const partial = await createPayment({ ...base, reviewedBalance: "100", amount: "40", idempotencyKey: randomUUID() }, ctx, site);
      const review = project ? await getPayableById(payable.id, ctx, site) : await getCompanyPayableById(payable.id, ctx);
      assert.equal(review.balanceDue, "60.00");
      const intent = { ...base, reviewedBalance: review.balanceDue, payFullBalance: true, idempotencyKey: randomUUID() };
      await cancelPayment(partial.id, ctx, site, "T27 synthetic reversal");
      const before = await getAccountBalance(arsAccountId);
      await assert.rejects(createPayment(intent, ctx, site), err =>
        err instanceof PayableBalanceChangedError && err.currentBalance === "100.00");
      assert.equal((await getAccountBalance(arsAccountId)).toFixed(2), before.toFixed(2));
      assert.equal(await prisma.payment.count({ where: { tenantId, payableId: payable.id, status: "CONFIRMED" } }), 0);
      assert.equal((await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } })).paidAmount.toString(), "0");
      // Explicitly keeping the original amount must create a partial payment.
      const confirmed = { ...intent, amount: "60", payFullBalance: false, reviewedBalance: "100" };
      const cash = await createPayment(confirmed, ctx, site);
      assert.equal(cash.amount, "60.00");
      assert.equal((await createPayment(confirmed, ctx, site)).id, cash.id);
      assert.equal((await getAccountBalance(arsAccountId)).toFixed(2), before.minus(60).toFixed(2));
      assert.equal((await getPayableById(payable.id, ctx, site)).balanceDue, "40.00");
    });
  }

  it("T27 a credit, a partial payment and settlement each invalidate the previous balance, including manual amounts", async () => {
    const { invoiceId, payable } = await issued();
    const input = { payableId: payable.id, accountId: arsAccountId, paymentDate: day, reviewedBalance: "100",
      amount: "10", idempotencyKey: randomUUID(), reference: null };
    const credit = await createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: invoiceId,
      lines: [{ description: "T27 synthetic credit", quantity: "1", unitPrice: "30", taxRate: "0" }] }, ctx);
    await issueSupplierCreditNote(credit.id, ctx);
    const before = await getAccountBalance(arsAccountId);
    await assert.rejects(createPayment(input, ctx), { code: "CONFLICT", currentBalance: "70.00" });
    await assert.rejects(createPayment({ ...input, amount: "100" }, ctx), { currentBalance: "70.00" });
    await assert.rejects(createPayment({ ...input, reviewedBalance: undefined } as unknown as typeof input, ctx), invalid);
    const different = { ...ctx, actorUserId: otherActorId, companyId: secondCompanyId };
    await assert.rejects(createPayment(input, different), err => denied(err) && !(err instanceof PayableBalanceChangedError));
    assert.equal(await prisma.payment.count({ where: { tenantId, payableId: payable.id } }), 0);
    const reviewed = { ...input, amount: undefined, payFullBalance: true, reviewedBalance: "70" };
    await createPayment({ ...input, amount: "20", reviewedBalance: "70", idempotencyKey: randomUUID() }, ctx);
    await assert.rejects(createPayment(reviewed, ctx), { currentBalance: "50.00" });
    assert.equal((await getAccountBalance(arsAccountId)).toFixed(2), before.minus(20).toFixed(2));
    const final = { ...reviewed, reviewedBalance: "50" };
    const payment = await createPayment(final, ctx);
    assert.equal(payment.amount, "50.00");
    assert.equal((await createPayment(final, ctx)).id, payment.id);
    await assert.rejects(createPayment(reviewed, ctx), err => conflict(err) && !(err instanceof PayableBalanceChangedError));
    await assert.rejects(createPayment({ ...reviewed, idempotencyKey: randomUUID() }, ctx), { currentBalance: "0.00" });
    assert.equal((await getAccountBalance(arsAccountId)).toFixed(2), before.minus(70).toFixed(2));
    assert.equal(await prisma.payment.count({ where: { tenantId, payableId: payable.id } }), 2);
  });

  it("T27 two simultaneous partial payments on the same reviewed balance require a second review", async () => {
    const { payable } = await issued("ARS", true);
    const before = await getAccountBalance(arsAccountId);
    const payment = { payableId: payable.id, accountId: arsAccountId, paymentDate: day, amount: "20",
      reviewedBalance: "100", reference: null };
    const results = await Promise.allSettled([randomUUID(), randomUUID()].map(idempotencyKey =>
      createPayment({ ...payment, idempotencyKey }, ctx, projectId)));
    const deniedResult = results.find(result => result.status === "rejected");
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.ok(deniedResult?.reason instanceof PayableBalanceChangedError);
    assert.equal(deniedResult.reason.currentBalance, "80.00");
    assert.equal(await prisma.payment.count({ where: { tenantId, payableId: payable.id } }), 1);
    assert.equal((await getAccountBalance(arsAccountId)).toFixed(2), before.minus(20).toFixed(2));
  });

  it("T06 recovers a partial payment without accepting a new amount, mode, actor, scope or revoked permission", async () => {
    const { payable } = await issued("ARS", true);
    const before = await getAccountBalance(arsAccountId);
    const input = { payableId: payable.id, reviewedBalance: "100", accountId: arsAccountId, paymentDate: day, amount: "40",
      reference: "Partial", paymentMethod: "CASH" as const, idempotencyKey: randomUUID() };
    const payment = await createPayment(input, ctx, projectId);
    const retry = await createPayment({ ...input, idempotencyKey: input.idempotencyKey.toUpperCase(), amount: "40.00" }, ctx, projectId);
    assert.equal(retry.id, payment.id);
    for (const change of [{ amount: "41" }, { payFullBalance: true, amount: undefined }, { reference: "Other" },
      { paymentDate: "2026-11-06" }, { notes: "Other" }, { accountId: usdAccountId }]) {
      await assert.rejects(createPayment({ ...input, ...change }, ctx, projectId), conflict);
    }
    await assert.rejects(createPayment(input, ctx, foreignProjectId), denied);
    await assert.rejects(createPayment(input, { ...ctx, companyId: secondCompanyId }), denied);
    await assert.rejects(createPayment(input, { ...ctx, actorUserId: otherActorId }), denied);
    await assert.rejects(createPayment(input, { ...ctx, tenantId: foreignTenantId, companyId: foreignCompanyId }), denied);
    const where = { userId_tenantId: { tenantId, userId: actorId } };
    try {
      await prisma.userMembership.update({ where, data: { roles: ["VIEWER"] } });
      await assert.rejects(createPayment(input, ctx, projectId), { code: "FORBIDDEN" });
    } finally { await prisma.userMembership.update({ where, data: { roles: ctx.roles } }); }
    const debt = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    assert.equal(debt.status, "PARTIAL");
    assert.equal(debt.paidAmount.toFixed(2), "40.00");
    assert.equal((await getAccountBalance(arsAccountId)).toFixed(2), before.minus(40).toFixed(2));
    assert.equal(await prisma.payment.count({ where: { tenantId, payableId: payable.id } }), 1);
    assert.equal(await prisma.accountMovement.count({ where: { tenantId, sourceType: "PAYMENT", sourceId: payment.id } }), 1);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, action: "payment.confirmed", entityId: payment.id } }), 1);
    const rest = await createPayment({ ...input, reviewedBalance: "60", amount: undefined, payFullBalance: true, idempotencyKey: randomUUID() }, ctx, projectId);
    assert.equal(rest.amount, "60.00");
    assert.equal((await createPayment(input, ctx, projectId)).id, payment.id);
  });

  for (const project of [false, true]) {
    it(`T06 concurrent full payments with one key return one result after cash and debt reach zero (project=${project})`, async () => {
      const { payable } = await issued("ARS", project);
      const account = await prisma.treasuryAccount.create({ data: { tenantId, companyId,
        name: "T06 full " + project, type: "CASH", currency: "ARS", openingBalance: "100" } });
      const input = { payableId: payable.id, reviewedBalance: "100", accountId: account.id, paymentDate: day,
        payFullBalance: true, reference: null, idempotencyKey: randomUUID() };
      const pay = () => createPayment(input, ctx, project ? projectId : undefined);
      const [first, second] = await Promise.all([pay(), pay()]);
      assert.equal(first.id, second.id);
      assert.equal((await pay()).id, first.id);
      await assert.rejects(createPayment({ ...input, payFullBalance: false, amount: "100" }, ctx), conflict);
      assert.equal(await prisma.payment.count({ where: { tenantId, payableId: payable.id } }), 1);
      assert.equal(await prisma.accountMovement.count({ where: { tenantId, accountId: account.id } }), 1);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, action: "payment.confirmed", entityId: first.id } }), 1);
      assert.equal((await getAccountBalance(account.id)).toFixed(2), "0.00");
      await cancelPayment(first.id, ctx, project ? projectId : undefined, "T06 synthetic reversal");
      await assert.rejects(pay(), conflict);
      assert.equal((await getAccountBalance(account.id)).toFixed(2), "100.00");
    });
  }

  it("T06 simultaneous full and partial intents with one key result in one debit and one conflict", async () => {
    const { payable } = await issued();
    const before = await getAccountBalance(arsAccountId);
    const base = { payableId: payable.id, reviewedBalance: "100", accountId: arsAccountId, paymentDate: day, reference: null, idempotencyKey: randomUUID() };
    const results = await Promise.allSettled([
      createPayment({ ...base, amount: "40" }, ctx), createPayment({ ...base, payFullBalance: true }, ctx),
    ]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    for (const r of results) if (r.status === "rejected") assert.ok(conflict(r.reason));
    const expected = results[0].status === "fulfilled" ? "40.00" : "100.00";
    assert.equal((await getAccountBalance(arsAccountId)).toFixed(2), before.minus(expected).toFixed(2));
    assert.equal((await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } })).paidAmount.toFixed(2), expected);
    assert.equal(await prisma.payment.count({ where: { tenantId, payableId: payable.id } }), 1);
  });

  for (const moduleKey of ["AP", "PROCUREMENT"] as const) {
    it(`T20 expense rolls back when ${moduleKey} is disabled while waiting to register`, async () => {
      const linked = moduleKey === "PROCUREMENT";
      const order = linked ? await prisma.purchaseOrder.create({ data: {
        tenantId, companyId, projectId, supplierContactId: supplierId, number: 8060,
        issueDate: new Date(day), status: "CONFIRMED", subtotal: "100", totalAmount: "100", totalAmountArs: "100",
        lines: { create: { wbsNodeId: wbsId, description: "T20 expense", unit: "u",
          quantity: "1", unitPrice: "100", lineSubtotal: "100", lineTotal: "100" } },
      }, include: { lines: true } }) : null;
      const input = registerApExpenseSchema.parse({
        supplierContactId: supplierId, issueDate: day, dueDate: day, invoiceLetter: "A", iibbPerceptionRate: "0",
        idempotencyKey: randomUUID(), projectId: order?.projectId, purchaseOrderId: order?.id,
        lines: [{ description: "T20 expense", quantity: "1", unitPrice: "100", wbsNodeId: order?.lines[0]?.wbsNodeId,
          purchaseOrderLineId: order?.lines[0]?.id }],
        payNow: linked ? { accountId: arsAccountId, paymentDate: day, payFullBalance: true, idempotencyKey: randomUUID() } : undefined,
      });
      const run = () => registerApExpense(input, ctx);
      const read = () => Promise.all([
        prisma.supplierInvoice.count({ where: { tenantId, idempotencyKey: input.idempotencyKey } }),
        prisma.payable.count({ where: { tenantId } }),
        prisma.payment.count({ where: { tenantId } }),
        prisma.accountMovement.count({ where: { tenantId } }),
        prisma.auditLog.count({ where: { tenantId, action: "supplier_invoice.registered_expense" } }),
      ]);
      const before = await read();
      try {
        await assertRevokedWhileWaiting(run,
          tx => tx.tenantModuleSetting.create({ data: { tenantId, moduleKey, isEnabled: false } }),
          linked
            ? Prisma.sql`SELECT pg_backend_pid() AS pid FROM treasury_accounts WHERE id = ${arsAccountId} FOR UPDATE`
            : Prisma.sql`SELECT pg_backend_pid() AS pid FROM contacts WHERE id = ${supplierId} FOR UPDATE`);
        assert.deepEqual(await read(), before);
      } finally {
        await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey } });
      }
      const registered = await run();
      assert.equal(registered.primaryEntityType, linked ? "Payment" : "SupplierInvoice");
      assert.deepEqual(await run(), registered);
      assert.equal((await read())[0], 1);
    });
  }

  it("T06 expense retries preserve the original invoice notes and internal notes", async () => {
    const input = registerApExpenseSchema.parse({
      supplierContactId: supplierId, issueDate: day, dueDate: day, invoiceLetter: "A", iibbPerceptionRate: "0",
      idempotencyKey: randomUUID(), lines: [{ description: "T06 expense", quantity: "1", unitPrice: "100" }],
      notes: "Original invoice note", internalNotes: "Original internal note",
    });
    const result = await registerApExpense(input, ctx);
    for (const field of ["notes", "internalNotes"]) {
      await assert.rejects(registerApExpense({ ...input, [field]: "Changed note" }, ctx), conflict);
      await assert.rejects(registerApExpense({ ...input, [field]: null }, ctx), conflict);
    }
    assert.deepEqual(await registerApExpense(input, ctx), result);
    assert.deepEqual(await prisma.supplierInvoice.findMany({
      where: { tenantId, idempotencyKey: input.idempotencyKey }, select: { notes: true, internalNotes: true },
    }), [{ notes: input.notes, internalNotes: input.internalNotes }]);
  });

  it("T06 pay-now registration and standalone payment are distinct, including historical composite payments", async () => {
    for (const full of [true, false]) {
      const input = registerApExpenseSchema.parse({
        supplierContactId: supplierId, issueDate: day, dueDate: day, invoiceLetter: "A", iibbPerceptionRate: "0",
        idempotencyKey: randomUUID(), lines: [{ description: "T06 expense", quantity: "1", unitPrice: "100" }],
        payNow: { accountId: arsAccountId, paymentDate: day, payFullBalance: full, amount: full ? undefined : "40", idempotencyKey: randomUUID() },
      });
      const result = await registerApExpense(input, ctx);
      const payment = await prisma.payment.findUniqueOrThrow({ where: { id: result.primaryEntityId } });
      assert.equal((await registerApExpense(input, ctx)).primaryEntityId, result.primaryEntityId);
      const changed = { ...input, payNow: { ...input.payNow!, payFullBalance: !full, amount: full ? "100" : undefined } };
      await assert.rejects(registerApExpense(changed, ctx), conflict);
      await assert.rejects(registerApExpense({ ...input, payNow: undefined }, ctx), conflict);
      await assert.rejects(createPayment({ ...input.payNow!, payableId: payment.payableId, reviewedBalance: "100" }, ctx), conflict);
      // Simulate the exact event shape of a composite registration before T06.
      const invoice = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: payment.supplierInvoiceId } });
      await prisma.auditLog.updateMany({ where: { tenantId, entityId: invoice.id, action: "supplier_invoice.registered_expense" },
        data: { after: { number: invoice.number, issued: true, paid: true } } });
      await prisma.auditLog.updateMany({ where: { tenantId, entityId: payment.id, action: "payment.confirmed" },
        data: { after: { number: invoice.number, payableId: payment.payableId } } });
      assert.equal((await registerApExpense(input, ctx)).primaryEntityId, result.primaryEntityId);
      if (!full) await assert.rejects(registerApExpense(changed, ctx), conflict);
      assert.equal(await prisma.payment.count({ where: { tenantId, payableId: payment.payableId } }), 1);
    }
  });

  it("T06 a later standalone payment cannot become an immediate payment on an invoice retry", async () => {
    const input = registerApExpenseSchema.parse({
      supplierContactId: supplierId, issueDate: day, dueDate: day, invoiceLetter: "A", iibbPerceptionRate: "0",
      idempotencyKey: randomUUID(), lines: [{ description: "T06 separate", quantity: "1", unitPrice: "100" }],
    });
    const expense = await registerApExpense(input, ctx);
    const payable = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: expense.primaryEntityId } });
    const payNow = { accountId: arsAccountId, paymentDate: day, payFullBalance: true, reference: null, idempotencyKey: randomUUID() };
    await createPayment({ ...payNow, payableId: payable.id, reviewedBalance: payable.originalAmount.toFixed(2) }, ctx);
    assert.deepEqual(await registerApExpense(input, ctx), expense);
    await assert.rejects(registerApExpense({ ...input, payNow }, ctx), conflict);
  });
});
