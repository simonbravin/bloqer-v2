import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { prisma, type Payable } from "@bloqer/database";
import type { DocumentIntakeFiscalReview, DocumentIntakeReview } from "@bloqer/validators";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { withSyntheticStorageObjects } from "../testing/storage-signing-fixture";
import { clearProjectAccessModeCache } from "../security/access";
import { getDocumentFileBytes } from "../documents/document.service";
import { issueSupplierInvoice, updateSupplierInvoice } from "./supplier-invoice.service";
import { issueSupplierCreditNote, issueSupplierDebitNote } from "./credit-debit-note.service";
import { outstandingPayableBalance } from "../finance/obligation-balance";
import { prepareDocumentIntake, saveDocumentIntakeReview, getDocumentIntake, recoverDocumentIntake,
  finalizeDocumentIntake, setDocumentIntakeDiscarded, resumeDocumentIntakeUpload,
  confirmDocumentIntakeSource, previewDocumentIntakeMatches, listDocumentIntakes, listIntakeParentInvoices,
  assertDocumentIntakeReadingSource } from "./document-intake.service";
import type { ServiceContext } from "../types";

describe("D-154 durable intake on disposable SQL", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  const tenantId = randomUUID(), companyId = randomUUID(), otherCompany = randomUUID(), supplierId = randomUUID();
  const hiddenProjectId = randomUUID();
  const owner: ServiceContext = { tenantId, companyId, actorUserId: randomUUID(), roles: ["OWNER"] };
  const colleague: ServiceContext = { ...owner, actorUserId: randomUUID() };
  const restricted: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["PROJECT_FINANCE"] };
  const viewer: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["VIEWER"] };
  const pm: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["PROJECT_MANAGER"] };
  const finance: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["FINANCE"] };
  const procurement: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["PROCUREMENT"] };
  const actors = [owner, colleague, restricted, viewer, pm, finance, procurement];
  const foreignTenantId = randomUUID(), foreignSupplierId = randomUUID();
  let verified = false;
  const review = (number = randomUUID().replace(/\D/g, "").padEnd(12, "1")): DocumentIntakeReview => ({ version: 1,
    invoice: { supplierContactId: supplierId, issueDate: "2026-11-30", dueDate: "2026-12-30", invoiceLetter: "C",
      pricesIncludeTax: false, iibbPerceptionRate: "0", purchaseOrderId: null, notes: "SYNTHETIC INTAKE",
      lines: [{ description: "SYNTHETIC / SIN VALIDEZ FISCAL", quantity: "2", unitPrice: "10.125", taxRate: "0", discountPct: "0", costType: "MATERIAL" }] },
    fiscalReference: { text: "ORIGINAL SINTÉTICO", issuerCuit: "30-12345678-9", pointOfSale: "00001", voucherNumber: number, confirmed: true } });
  before(async () => {
    await assertAuditDatabaseIdentity(prisma); verified = true; clearProjectAccessModeCache();
    await prisma.tenant.create({ data: { id: tenantId, name: "Synthetic intake", slug: `audit-intake-${tenantId}`, projectAccessMode: "MEMBERSHIP_SCOPED" } });
    await prisma.tenant.create({ data: { id: foreignTenantId, name: "Foreign synthetic intake", slug: `audit-intake-${foreignTenantId}` } });
    await prisma.contact.create({ data: { id: foreignSupplierId, tenantId: foreignTenantId, legalName: "PRIVATE FOREIGN SUPPLIER", country: "AR" } });
    await prisma.company.createMany({ data: [companyId, otherCompany].map(id => ({ id, tenantId, name: "Synthetic intake company", country: "AR" })) });
    await prisma.user.createMany({ data: actors.map(actor => ({ id: actor.actorUserId, name: "Synthetic intake actor", email: `${actor.actorUserId}@example.invalid` })) });
    await prisma.userMembership.createMany({ data: actors.map(actor => ({ userId: actor.actorUserId, tenantId, companyId, roles: actor.roles, status: "ACTIVE" })) });
    await prisma.contact.create({ data: { id: supplierId, tenantId, legalName: "Synthetic supplier", country: "AR", taxIdType: "CUIT", taxId: "30123456789" } });
    await prisma.contactRole.create({ data: { contactId: supplierId, tenantId, role: "SUPPLIER" } });
    await prisma.project.create({ data: { id: hiddenProjectId, tenantId, companyId, name: "Restricted synthetic project", code: "INTAKE-HIDDEN",
      clientContactId: supplierId, country: "AR", status: "ACTIVE" } });
  });
  after(async () => {
    try {
      if (!verified) return;
      await prisma.$transaction(async tx => {
        await tx.notification.deleteMany({ where: { tenantId } });
        await tx.auditLog.deleteMany({ where: { tenantId } });
        await tx.documentIntakeItem.deleteMany({ where: { tenantId } });
        await tx.documentAttachment.deleteMany({ where: { tenantId } });
        await tx.documentFolder.deleteMany({ where: { tenantId } });
        await tx.payableCreditApplication.deleteMany({ where: { tenantId } });
        await tx.payable.deleteMany({ where: { tenantId } });
        await tx.journalEntry.deleteMany({ where: { tenantId } });
        await tx.supplierInvoiceLine.deleteMany({ where: { invoice: { tenantId } } });
        await tx.supplierInvoice.deleteMany({ where: { tenantId } });
        await tx.purchaseOrder.deleteMany({ where: { tenantId } });
        await tx.wbsNode.deleteMany({ where: { budget: { tenantId } } });
        await tx.budget.deleteMany({ where: { tenantId } });
        await tx.projectMembership.deleteMany({ where: { tenantId } });
        await tx.project.deleteMany({ where: { tenantId } });
        await tx.contactRole.deleteMany({ where: { tenantId } });
        await tx.contact.deleteMany({ where: { tenantId } });
        await tx.userMembership.deleteMany({ where: { tenantId } });
        await tx.company.deleteMany({ where: { tenantId } });
        await tx.tenant.delete({ where: { id: tenantId } });
        await tx.contact.deleteMany({ where: { tenantId: foreignTenantId } });
        await tx.tenant.delete({ where: { id: foreignTenantId } });
        await tx.user.deleteMany({ where: { id: { in: actors.map(actor => actor.actorUserId) } } });
      }, { timeout: 30_000 });
    } finally { clearProjectAccessModeCache(); await prisma.$disconnect(); }
  });

  it("concurrent prepare and cross-device recovery preserve one immutable intent", async () => {
    const input = { idempotencyKey: randomUUID(), batchKey: randomUUID() };
    const [one, two] = await Promise.all([prepareDocumentIntake(input, owner), prepareDocumentIntake(input, colleague)]);
    assert.equal(one.id, two.id);
    assert.equal((await recoverDocumentIntake(input.idempotencyKey, colleague))?.id, one.id);
    await assert.rejects(prepareDocumentIntake({ ...input, batchKey: randomUUID() }, owner), { code: "CONFLICT" });
    await assert.rejects(prepareDocumentIntake(input, { ...owner, companyId: otherCompany }), { code: "CONFLICT" });
    await assert.rejects(getDocumentIntake(one.id, { ...owner, tenantId: randomUUID() }), { code: "NOT_FOUND" });
    await assert.rejects(getDocumentIntake(one.id, { ...owner, companyId: otherCompany }), { code: "NOT_FOUND" });
  });

  it("optimistic reviews and discard/reopen never overwrite another device", async () => {
    const item = await prepareDocumentIntake({ idempotencyKey: randomUUID() }, owner);
    const results = await Promise.allSettled([owner, colleague].map(ctx => saveDocumentIntakeReview({ id: item.id, expectedVersion: 0, review: review() }, ctx)));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const current = await getDocumentIntake(item.id, colleague);
    assert.equal(current.reviewVersion, 1);
    const discarded = await setDocumentIntakeDiscarded({ id: item.id, expectedVersion: 1 }, true, owner);
    await assert.rejects(finalizeDocumentIntake({ id: item.id, expectedVersion: discarded.reviewVersion }, owner), { code: "CONFLICT" });
    const reopened = await setDocumentIntakeDiscarded({ id: item.id, expectedVersion: discarded.reviewVersion }, false, colleague);
    assert.equal(reopened.discardedAt, null); assert.deepEqual(reopened.review, current.review);
    await assert.rejects(saveDocumentIntakeReview({ id: item.id, expectedVersion: 1, review: review() }, owner), { code: "CONFLICT" });
  });

  it("lost finalization response and simultaneous retry return one DRAFT even after later edits", async () => {
    const item = await prepareDocumentIntake({ idempotencyKey: randomUUID() }, owner);
    const saved = await saveDocumentIntakeReview({ id: item.id, expectedVersion: 0, review: review() }, owner);
    const [one, two] = await Promise.all([owner, colleague].map(ctx => finalizeDocumentIntake({ id: item.id, expectedVersion: saved.reviewVersion }, ctx)));
    assert.ok(one && two);
    assert.equal(one.invoiceId, two.invoiceId); assert.equal(Number(one.replayed) + Number(two.replayed), 1);
    const stored = await prisma.documentIntakeItem.findUniqueOrThrow({ where: { id: item.id } });
    assert.equal(stored.reviewPayload, null); assert.match(stored.submittedPayloadHash!, /^[a-f0-9]{64}$/);
    const invoice = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: one.invoiceId } });
    assert.equal(invoice.status, "DRAFT"); assert.equal(invoice.totalAmount.toFixed(2), "20.25");
    assert.equal(await prisma.payable.count({ where: { tenantId, supplierInvoiceId: invoice.id } }), 0);
    await updateSupplierInvoice(invoice.id, { notes: "Edited after creation" }, owner);
    const retry = await finalizeDocumentIntake({ id: item.id, expectedVersion: saved.reviewVersion }, colleague);
    assert.equal(retry.invoiceId, invoice.id);
    const readerReplay = await finalizeDocumentIntake({ id: item.id, expectedVersion: saved.reviewVersion }, viewer);
    assert.equal(readerReplay.invoiceId, invoice.id); assert.equal(readerReplay.replayed, true);
    assert.equal((await prisma.documentIntakeItem.findUniqueOrThrow({ where: { id: item.id } })).submittedPayloadHash, stored.submittedPayloadHash);
    assert.equal((await recoverDocumentIntake((await prisma.documentIntakeItem.findUniqueOrThrow({ where: { id: item.id } })).idempotencyKey, owner))?.resultInvoiceId, invoice.id);
    await assert.rejects(finalizeDocumentIntake({ id: item.id, expectedVersion: 0 }, owner), { code: "CONFLICT" });
  });

  it("invalid AP finalization rolls back without clearing the saved review", async () => {
    const item = await prepareDocumentIntake({ idempotencyKey: randomUUID() }, owner);
    const invalid = review(); invalid.invoice.supplierContactId = randomUUID();
    const saved = await saveDocumentIntakeReview({ id: item.id, expectedVersion: 0, review: invalid }, owner);
    const beforeCount = await prisma.supplierInvoice.count({ where: { tenantId } });
    await assert.rejects(finalizeDocumentIntake({ id: item.id, expectedVersion: saved.reviewVersion }, owner));
    const recovered = await getDocumentIntake(item.id, owner);
    assert.equal(recovered.resultInvoiceId, null); assert.deepEqual(recovered.review, invalid);
    assert.equal(await prisma.supplierInvoice.count({ where: { tenantId } }), beforeCount);
  });

  it("reference warnings normalize leading zeroes, do not block, and letter edits invalidate confirmation", async () => {
    const first = await prepareDocumentIntake({ idempotencyKey: randomUUID() }, owner);
    const values = review("00012345678901234567890123456789");
    const saved = await saveDocumentIntakeReview({ id: first.id, expectedVersion: 0, review: values }, owner);
    const result = await finalizeDocumentIntake({ id: first.id, expectedVersion: saved.reviewVersion }, owner);
    const second = await prepareDocumentIntake({ idempotencyKey: randomUUID() }, owner);
    values.fiscalReference.pointOfSale = "1"; values.fiscalReference.voucherNumber = "12345678901234567890123456789";
    const warning = await previewDocumentIntakeMatches(second.id, values, owner);
    assert.ok(warning.matches.some(match => match.id === result.invoiceId));
    const secondSaved = await saveDocumentIntakeReview({ id: second.id, expectedVersion: 0, review: values }, owner);
    const secondResult = await finalizeDocumentIntake({ id: second.id, expectedVersion: secondSaved.reviewVersion }, owner);
    assert.notEqual(secondResult.invoiceId, result.invoiceId); assert.ok(secondResult.warnings?.matches.length);
    await updateSupplierInvoice(result.invoiceId, { invoiceLetter: "B" }, owner);
    const updated = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: result.invoiceId } });
    assert.equal(updated.fiscalReferenceReviewedAt, null); assert.equal(updated.fiscalReferenceReviewedBy, null);
  });

  it("hidden projects and other companies never contribute fiscal matches", async () => {
    const values = review("9898989898");
    await prisma.supplierInvoice.create({ data: { tenantId, companyId, projectId: hiddenProjectId, supplierContactId: supplierId,
      number: 5000, issueDate: new Date("2026-11-30"), dueDate: new Date("2026-12-30"), invoiceLetter: "C",
      fiscalIssuerCuit: "30123456789", fiscalPointOfSale: "1", fiscalVoucherNumber: "9898989898",
      fiscalReferenceReviewedAt: new Date(), fiscalReferenceReviewedBy: owner.actorUserId } });
    const project = await prisma.project.create({ data: { tenantId, companyId, name: "Visible synthetic project", code: "INTAKE-VISIBLE", status: "ACTIVE", country: "AR", clientContactId: supplierId } });
    await prisma.projectMembership.create({ data: { tenantId, projectId: project.id, userId: restricted.actorUserId } });
    await assert.rejects(prepareDocumentIntake({ idempotencyKey: randomUUID(), projectId: project.id }, restricted), { code: "FORBIDDEN" });
    const item = await prepareDocumentIntake({ idempotencyKey: randomUUID(), projectId: project.id }, owner);
    const warning = await previewDocumentIntakeMatches(item.id, values, restricted);
    assert.deepEqual(warning.matches, []); assert.equal(warning.scopeNotice, "Comprobación limitada a documentos que podés consultar");
    assert.ok((await previewDocumentIntakeMatches(item.id, values, owner)).matches.length);
    assert.ok((await listDocumentIntakes(restricted)).data.every(row => row.projectId === project.id));
  });


  it("readers see saved values in their scope while all pending mutations remain denied", async () => {
    const project = await prisma.project.create({ data: { tenantId, companyId, name: "Role pilot", code: "INTAKE-ROLES", status: "ACTIVE", country: "AR", clientContactId: supplierId } });
    await prisma.projectMembership.createMany({ data: [viewer, pm, restricted, finance, procurement].map(actor => ({
      tenantId, projectId: project.id, userId: actor.actorUserId,
    })) });
    clearProjectAccessModeCache();
    const item = await prepareDocumentIntake({ idempotencyKey: randomUUID(), projectId: project.id }, owner);
    const saved = await saveDocumentIntakeReview({ id: item.id, expectedVersion: 0, review: review() }, owner);
    const hidden = await prepareDocumentIntake({ idempotencyKey: randomUUID(), projectId: hiddenProjectId }, owner);
    const beforeAudits = await prisma.auditLog.count({ where: { tenantId } });
    for (const reader of [viewer, pm, restricted]) {
      const data = await getDocumentIntake(item.id, reader);
      assert.equal(data.canEdit, false);
      assert.deepEqual(data.review, saved.review);
      assert.equal(data.reviewLabels.supplierName, "Synthetic supplier");
      await assert.rejects(saveDocumentIntakeReview({ id: item.id, expectedVersion: saved.reviewVersion, review: review() }, reader), { code: "FORBIDDEN" });
      await assert.rejects(finalizeDocumentIntake({ id: item.id, expectedVersion: saved.reviewVersion }, reader), { code: "FORBIDDEN" });
      await assert.rejects(setDocumentIntakeDiscarded({ id: item.id, expectedVersion: saved.reviewVersion }, true, reader), { code: "FORBIDDEN" });
      await assert.rejects(resumeDocumentIntakeUpload(item.id, reader), { code: "FORBIDDEN" });
      await assert.rejects(confirmDocumentIntakeSource(item.id, reader), { code: "FORBIDDEN" });
      await assert.rejects(getDocumentIntake(hidden.id, reader), { code: "FORBIDDEN" });
      assert.ok(!(await listDocumentIntakes(reader)).data.some(row => row.id === hidden.id));
    }
    assert.equal(await prisma.auditLog.count({ where: { tenantId } }), beforeAudits);
    assert.deepEqual((await getDocumentIntake(item.id, owner)).review, saved.review);
    assert.equal((await getDocumentIntake(item.id, owner)).reviewVersion, saved.reviewVersion);
    assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, projectId: project.id } }), 0);
    let current = saved;
    for (const editor of [finance, procurement]) {
      assert.equal((await getDocumentIntake(item.id, editor)).canEdit, true);
      current = await saveDocumentIntakeReview({ id: item.id, expectedVersion: current.reviewVersion, review: review() }, editor);
    }
    const corporate = await prepareDocumentIntake({ idempotencyKey: randomUUID() }, finance);
    assert.equal((await getDocumentIntake(corporate.id, viewer)).canEdit, false);
    for (const reader of [pm, restricted, procurement]) {
      await assert.rejects(getDocumentIntake(corporate.id, reader), { code: "FORBIDDEN" });
    }
    await prisma.projectMembership.delete({ where: { tenantId_projectId_userId: { tenantId, projectId: project.id, userId: pm.actorUserId } } });
    clearProjectAccessModeCache();
    await assert.rejects(getDocumentIntake(item.id, pm), { code: "FORBIDDEN" });
  });

  it("resolves labels only in the intake tenant, company and project, including shared budgets", async () => {
    const project = await prisma.project.create({ data: { tenantId, companyId, name: "Label pilot", code: "INTAKE-LABELS", status: "ACTIVE", country: "AR", clientContactId: supplierId } });
    const ownBudget = await prisma.budget.create({ data: { tenantId, companyId: null, projectId: project.id, versionNumber: 1, name: "Shared budget",
      wbsNodes: { create: { type: "ITEM", code: "1", name: "Permitted item" } } }, include: { wbsNodes: true } });
    const otherBudget = await prisma.budget.create({ data: { tenantId, companyId: otherCompany, projectId: project.id, versionNumber: 2, name: "PRIVATE COMPANY BUDGET",
      wbsNodes: { create: { type: "ITEM", code: "2", name: "PRIVATE COMPANY ITEM" } } }, include: { wbsNodes: true } });
    const hiddenBudget = await prisma.budget.create({ data: { tenantId, companyId, projectId: hiddenProjectId, versionNumber: 1, name: "PRIVATE PROJECT BUDGET",
      wbsNodes: { create: { type: "ITEM", code: "3", name: "PRIVATE PROJECT ITEM" } } }, include: { wbsNodes: true } });
    const foreignOrder = await prisma.purchaseOrder.create({ data: { tenantId, companyId: otherCompany, projectId: project.id, supplierContactId: supplierId, number: 8800, issueDate: new Date("2026-11-30") } });
    const item = await prepareDocumentIntake({ idempotencyKey: randomUUID(), projectId: project.id }, owner);
    const values = review();
    values.invoice.supplierContactId = foreignSupplierId;
    values.invoice.purchaseOrderId = foreignOrder.id;
    values.invoice.lines = [ownBudget, otherBudget, hiddenBudget].map(budget => ({ ...values.invoice.lines[0]!, wbsNodeId: budget.wbsNodes[0]!.id }));
    const saved = await saveDocumentIntakeReview({ id: item.id, expectedVersion: 0, review: values }, owner);
    assert.equal(saved.reviewLabels.supplierName, null);
    assert.equal(saved.reviewLabels.purchaseOrderCode, null);
    assert.deepEqual(saved.reviewLabels.wbsNames, { [ownBudget.wbsNodes[0]!.id]: "1 · Permitted item" });
    assert.deepEqual(saved.review, values, "The saved partial review remains readable without validating it as a new invoice");
    assert.ok(!JSON.stringify(saved.reviewLabels).includes("PRIVATE"));
  });


  it("fiscal intake retains the original, manual FX and separate AP effects for ARS and USD invoices, credits and debits", async () => {
    await withSyntheticStorageObjects(async objects => {
      for (const currency of ["ARS", "USD"] as const) {
        let parentId: string | null = null;
        const chosenCurrency = currency === "ARS" ? "USD" : "ARS";
        const voucher = currency === "ARS" ? "278621" : "278622";
        for (const kind of ["INVOICE", "CREDIT_NOTE", "DEBIT_NOTE"] as const) {
          const bytes = Buffer.from(`%PDF-1.7\nSYNTHETIC ${kind} ${currency} ${tenantId}\n%%EOF`);
          const source = { originalFileName: `${kind}-${currency}.pdf`, mimeType: "application/pdf" as const, sizeBytes: bytes.length,
            sha256: createHash("sha256").update(bytes).digest("hex") };
          const intake = await prepareDocumentIntake({ idempotencyKey: randomUUID(), source }, finance);
          const attachment = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: intake.source!.id } });
          objects.set(attachment.storageKey, bytes);
          await confirmDocumentIntakeSource(intake.id, finance);
          await assertDocumentIntakeReadingSource(intake.id, null, source.mimeType, bytes, finance);
          await assert.rejects(assertDocumentIntakeReadingSource(intake.id, null, source.mimeType, Buffer.from("wrong"), finance), { code: "CONFLICT" });
          const data = review(voucher);
          const fiscal: DocumentIntakeFiscalReview = { ...data, version: 3, documentKind: kind, parentInvoiceId: parentId, currency,
            fxRate: currency === "ARS" ? "1" : kind === "INVOICE" ? "1234.567891" : "1235.123456",
            invoice: { ...data.invoice, invoiceLetter: currency === "ARS" ? "A" : "B", pricesIncludeTax: kind === "CREDIT_NOTE",
              lines: [{ ...data.invoice.lines[0]!, quantity: kind === "DEBIT_NOTE" ? "2" : "1", taxRate: "21",
                unitPrice: kind === "INVOICE" ? "100" : kind === "CREDIT_NOTE" ? "12.10" : "2.50" }] } };
          if (parentId) {
            const filters = { supplierContactId: supplierId, currency, page: 1, search: "" };
            const parents = await listIntakeParentInvoices(intake.id, filters, finance);
            assert.ok(parents.rows.some(row => row.id === parentId));
            const other = await listIntakeParentInvoices(intake.id, { ...filters, currency: chosenCurrency }, finance);
            assert.ok(!other.rows.some(row => row.id === parentId));
            await assert.rejects(saveDocumentIntakeReview({ id: intake.id, expectedVersion: 0, review: { ...fiscal, currency: chosenCurrency } }, finance), { code: "CONFLICT" });
          }
          const incomplete = await saveDocumentIntakeReview({ id: intake.id, expectedVersion: 0, review: { ...fiscal, fxRate: "" } }, finance);
          await assert.rejects(finalizeDocumentIntake({ id: intake.id, expectedVersion: incomplete.reviewVersion }, finance), { code: "VALIDATION" });
          const saved = await saveDocumentIntakeReview({ id: intake.id, expectedVersion: incomplete.reviewVersion, review: fiscal }, finance);
          assert.deepEqual((await getDocumentIntake(intake.id, colleague)).review, saved.review);
          const result = await finalizeDocumentIntake({ id: intake.id, expectedVersion: saved.reviewVersion }, finance);
          assert.equal((await finalizeDocumentIntake({ id: intake.id, expectedVersion: saved.reviewVersion }, colleague)).invoiceId, result.invoiceId);
          assert.equal(result.warnings?.matches.length, 0);
          const draft = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: result.invoiceId } });
          assert.equal(draft.documentKind, kind); assert.equal(draft.referencedSupplierInvoiceId, parentId);
          assert.equal(draft.currency, currency); assert.equal(draft.fxRate.toFixed(6), currency === "ARS" ? "1.000000" : fiscal.fxRate);
          assert.equal(draft.fiscalVoucherNumber, voucher); assert.equal(draft.status, "DRAFT");
          assert.equal(await prisma.payable.count({ where: { supplierInvoiceId: draft.id } }), 0);
          const linked = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: attachment.id } });
          assert.equal(linked.linkedEntityId, draft.id); assert.equal(linked.contentSha256, source.sha256);
          assert.deepEqual((await getDocumentFileBytes(attachment.id, finance)).body, bytes);
          await updateSupplierInvoice(draft.id, { fiscalReference: { ...fiscal.fiscalReference, text: "REF revisada" } }, finance);
          if (kind === "INVOICE") {
            parentId = draft.id;
            await issueSupplierInvoice(draft.id, finance, null);
          } else if (kind === "CREDIT_NOTE") {
            await issueSupplierCreditNote(draft.id, finance, null);
            assert.equal(await prisma.payable.count({ where: { supplierInvoiceId: draft.id } }), 0);
          } else {
            await issueSupplierDebitNote(draft.id, finance, null);
            const debit = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: draft.id } });
            assert.equal(debit.currency, currency); assert.equal(outstandingPayableBalance(debit).toFixed(2), "6.05");
          }
          const principal: Payable = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: parentId! } });
          assert.equal(principal.originalAmount.toFixed(2), "121.00");
          assert.equal(outstandingPayableBalance(principal).toFixed(2), kind === "INVOICE" ? "121.00" : "108.90");
          assert.equal(principal.currency, currency);
        }
      }
      for (const letter of ["C", "E"] as const) {
        const intake = await prepareDocumentIntake({ idempotencyKey: randomUUID() }, finance);
        const data = review();
        const fiscal: DocumentIntakeFiscalReview = { ...data, version: 3, documentKind: "INVOICE", currency: "USD", fxRate: "1200",
          invoice: { ...data.invoice, invoiceLetter: letter } };
        const saved = await saveDocumentIntakeReview({ id: intake.id, expectedVersion: 0, review: fiscal }, finance);
        const result = await finalizeDocumentIntake({ id: intake.id, expectedVersion: saved.reviewVersion }, finance);
        const draft = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: result.invoiceId } });
        assert.equal(draft.invoiceLetter, letter); assert.equal(draft.taxAmount.toFixed(2), "0.00"); assert.equal(draft.totalAmount.toFixed(2), "20.25");
        const issued = await issueSupplierInvoice(draft.id, finance, null);
        assert.equal(issued.status, "ISSUED"); assert.equal(issued.taxAmount, "0.00"); assert.equal(issued.amountArs, "24300.00");
        const debt = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: issued.id } });
        assert.equal(debt.currency, "USD"); assert.equal(outstandingPayableBalance(debt).toFixed(2), "20.25");
      }
    });
  });

  it("verifies original bytes, resumes as another actor, and adopts the same document atomically", async () => {
    await withSyntheticStorageObjects(async objects => {
      const bytes = Buffer.from("%PDF-1.7\nSYNTHETIC INTAKE ORIGINAL 0001");
      const source = { originalFileName: "original.pdf", mimeType: "application/pdf" as const, sizeBytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex") };
      const item = await prepareDocumentIntake({ idempotencyKey: randomUUID(), source }, owner);
      const earlyReview = await saveDocumentIntakeReview({ id: item.id, expectedVersion: 0, review: review() }, owner);
      await assert.rejects(finalizeDocumentIntake({ id: item.id, expectedVersion: earlyReview.reviewVersion }, owner), { code: "CONFLICT" });
      const pending = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: item.source!.id } });
      objects.set(pending.storageKey, Buffer.from(bytes.toString().replace("0001", "0002")));
      await assert.rejects(confirmDocumentIntakeSource(item.id, colleague), { code: "VALIDATION" });
      const rotated = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: pending.id } });
      assert.notEqual(rotated.storageKey, pending.storageKey);
      const resume = await resumeDocumentIntakeUpload(item.id, colleague);
      assert.equal(resume.documentId, pending.id);
      objects.set(rotated.storageKey, bytes);
      const confirmed = await confirmDocumentIntakeSource(item.id, colleague);
      assert.equal(confirmed.source?.verified, true);
      await confirmDocumentIntakeSource(item.id, colleague);
      const saved = await saveDocumentIntakeReview({ id: item.id, expectedVersion: earlyReview.reviewVersion, review: review() }, colleague);
      const result = await finalizeDocumentIntake({ id: item.id, expectedVersion: saved.reviewVersion }, colleague);
      const doc = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: pending.id } });
      assert.equal(doc.linkedEntityType, "SUPPLIER_INVOICE"); assert.equal(doc.linkedEntityId, result.invoiceId);
      assert.equal(doc.uploadedBy, owner.actorUserId); assert.equal(doc.contentSha256, source.sha256);
      assert.equal(doc.storageKey, rotated.storageKey);
      assert.deepEqual((await getDocumentFileBytes(doc.id, owner)).body, bytes);
      assert.equal((await getDocumentIntake(item.id, colleague)).source?.id, pending.id);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: item.id, action: "document_intake.finalized" } }), 1);
    });
  });
});
