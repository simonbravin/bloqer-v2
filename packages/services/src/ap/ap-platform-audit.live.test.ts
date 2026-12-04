/** Maintained AG-09 SQL regressions. Never writes before effective isolated-DB verification. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { prisma } from "@bloqer/database";
import { createSupplierInvoiceSchema, registerApExpenseSchema, createJournalEntrySchema } from "@bloqer/validators";
import { cancelJournalEntry, createJournalEntryAsAutomation, postJournalEntry, reversePostedJournalEntry, updateJournalEntry } from "../accounting/journal-entry.service";
import { listPostedJournalBook } from "../accounting/accounting-reports.service";
import { getJournalEntrySourceLink } from "../accounting/journal-entry-source-link.service";
import { closeFinancialPeriod, reopenFinancialPeriod } from "../finance/period-lock.service";
import { getAccountBalance } from "../treasury/balance.service";
import { closeTreasuryAccount, createTreasuryAccount } from "../treasury/treasury-account.service";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { ServiceError, type ServiceContext } from "../types";
import { createSupplierInvoice, issueSupplierInvoice, updateSupplierInvoice, cancelSupplierInvoice, getCompanySupplierInvoiceById, listCompanySupplierInvoices } from "./supplier-invoice.service";
import { createPayment, cancelPayment } from "./payment.service";
import { getCompanyPayableById } from "./payable.service";
import { registerApExpense } from "./register-ap-expense.service";
import { createSupplierCreditNoteFromInvoice, createSupplierDebitNoteFromInvoice, issueSupplierCreditNote, issueSupplierDebitNote, cancelSupplierCreditNote } from "./credit-debit-note.service";

const invalid = (error: unknown) => error instanceof ServiceError && error.code === "VALIDATION";
const conflict = (error: unknown) => error instanceof ServiceError && error.code === "CONFLICT";
const denied = (error: unknown) => error instanceof ServiceError && ["FORBIDDEN", "NOT_FOUND", "CONFLICT"].includes(error.code);

describe("AG-09 AP on isolated SQL", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  const tenantId = randomUUID(), foreignTenantId = randomUUID(), companyId = randomUUID(), secondCompanyId = randomUUID(), foreignCompanyId = randomUUID();
  const actorId = randomUUID(), supplierId = randomUUID(), foreignSupplierId = randomUUID();
  const usdAccountId = randomUUID(), arsAccountId = randomUUID(), projectId = randomUUID(), foreignProjectId = randomUUID();
  const budgetId = randomUUID(), foreignBudgetId = randomUUID(), wbsId = randomUUID(), foreignWbsId = randomUUID();
  const debitAccountId = randomUUID(), creditAccountId = randomUUID();
  const ctx: ServiceContext = { tenantId, companyId, actorUserId: actorId, roles: ["OWNER"] };
  const day = "2026-11-05";
  let verified = false;
  before(async () => {
    await assertAuditDatabaseIdentity(prisma); verified = true;
    await prisma.$transaction(async tx => {
      await tx.tenant.createMany({ data: [tenantId, foreignTenantId].map(id => ({ id, name: "Synthetic AG09 AP", slug: "audit-ap-" + id })) });
      await tx.company.createMany({ data: [
        { id: companyId, tenantId, name: "Synthetic AP A", ivaCondition: "RESPONSIBLE_INSCRIPTO" },
        { id: secondCompanyId, tenantId, name: "Synthetic AP B" },
        { id: foreignCompanyId, tenantId: foreignTenantId, name: "Synthetic foreign AP" },
      ] });
      await tx.user.create({ data: { id: actorId, email: "audit-ap-" + actorId + "@example.test" } });
      await tx.userMembership.create({ data: { tenantId, companyId, userId: actorId, roles: ["OWNER"] } });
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
        await tx.user.delete({ where: { id: actorId } });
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
    const payment = await createPayment({ payableId: s.payable.id, accountId: arsAccountId, paymentDate: day,
      amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx);
    const journal = await createJournalEntryAsAutomation(journalInput(payment.id), ctx, companyId);
    return { ...s, payment, journal };
  }
  const setAccounting = (isEnabled: boolean) => prisma.tenantModuleSetting.update({ where: { tenantId_moduleKey: { tenantId, moduleKey: "ACCOUNTING" } }, data: { isEnabled } });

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
      await updateSupplierInvoice(draft.id, { dueDate: "2026-12-08", notes: "Vencimiento verificado" }, { ...ctx, roles: ["TREASURER"] }, projectId);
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
    const s = await issued("USD"), idempotencyKey = randomUUID();
    const input = { payableId: s.payable.id, accountId: usdAccountId, paymentDate: day, amount: "40", fxRate: "1250.123456", idempotencyKey, reference: null };
    const payment = await createPayment(input, ctx);
    assert.equal(payment.fxRate, "1250.123456"); assert.equal(payment.amountArs, "50004.94");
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
  });
  it("missing FX is a rollback and cannot create cash or change balance", async () => {
    const s = await issued("USD");
    await assert.rejects(() => createPayment({ payableId: s.payable.id, accountId: usdAccountId, paymentDate: day, amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx), invalid);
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
      payableId: expense.payable.id,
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
    await createPayment({ payableId: s.payable.id, accountId: arsAccountId, paymentDate: day, amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx);
    const note = await createSupplierCreditNoteFromInvoice({ parentSupplierInvoiceId: s.invoiceId }, ctx);
    await issueSupplierCreditNote(note.id, ctx);
    await prisma.payable.update({ where: { id: s.payable.id }, data: { status: "OPEN" } });
    const read = await getCompanyPayableById(s.payable.id, ctx);
    assert.equal(read.paidAmount, "40.00"); assert.equal(read.creditedAmount, "60.00"); assert.equal(read.balanceDue, "0.00");
    await cancelSupplierCreditNote(note.id, ctx, undefined, "Synthetic credit reversal");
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
    await assert.rejects(() => createPayment({ payableId: payable.id, accountId: arsAccountId, paymentDate: day,
      amount: "10", idempotencyKey: randomUUID(), reference: null }, ctx), conflict);
    assert.equal(await prisma.payment.count({ where: { payableId: payable.id } }), 0);
  });
  it("direct spend threshold includes the final IIBB perception", async () => {
    await prisma.companyProcurementSettings.update({ where: { companyId }, data: { purchaseRequestRequiredAboveArs: "1000" } });
    const input = registerApExpenseSchema.parse({ projectId, supplierContactId: supplierId, issueDate: day, dueDate: "2026-12-05", currency: "ARS", invoiceLetter: "A", iibbPerceptionRate: "3",
      lines: [{ description: "Synthetic threshold", quantity: "1", unitPrice: "980", taxRate: "0", wbsNodeId: wbsId }], idempotencyKey: randomUUID() });
    try {
      await assert.rejects(() => registerApExpense(input, { ...ctx, roles: ["PROCUREMENT"] }), conflict);
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, idempotencyKey: input.idempotencyKey } }), 0);
      const lower = { ...input, idempotencyKey: randomUUID(), lines: input.lines.map(line => ({ ...line, unitPrice: "970" })) };
      await registerApExpense(lower, { ...ctx, roles: ["PROCUREMENT"] });
    } finally {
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
    const other = { ...ctx, companyId: secondCompanyId };
    const [a, b] = await Promise.all([issued(), issued("ARS", false, other)]);
    const account = await prisma.treasuryAccount.create({ data: { tenantId, companyId: null, name: "Synthetic constrained shared cash", type: "CASH", currency: "ARS", openingBalance: "150" } });
    const results = await Promise.allSettled([a, b].map((s, index) => createPayment({ payableId: s.payable.id,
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
    const payment = await createPayment({ payableId: s.payable.id, accountId: arsAccountId, paymentDate: day, amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx);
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
    await assert.rejects(() => createPayment({ payableId: s.payable.id, accountId: arsAccountId, paymentDate: day,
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
});
