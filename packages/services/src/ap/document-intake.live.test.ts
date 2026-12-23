import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Prisma, prisma, type Payable } from "@bloqer/database";
import type { SupplierInvoiceCaptureScope } from "./supplier-invoice-capture";
import type { InvoiceChatReading } from "./supplier-invoice-chat.service";
import type { DocumentIntakeFiscalReview, DocumentIntakeReview, DocumentIntakeSource } from "@bloqer/validators";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { withSyntheticStorageObjects } from "../testing/storage-signing-fixture";
import { clearProjectAccessModeCache } from "../security/access";
import { getDocumentDownloadUrl, getDocumentFileBytes } from "../documents/document.service";
import { issueSupplierInvoice, updateSupplierInvoice } from "./supplier-invoice.service";
import { issueSupplierCreditNote, issueSupplierDebitNote } from "./credit-debit-note.service";
import { outstandingPayableBalance } from "../finance/obligation-balance";
import { prepareDocumentIntake, saveDocumentIntakeReview, getDocumentIntake, recoverDocumentIntake,
  finalizeDocumentIntake, setDocumentIntakeDiscarded, resumeDocumentIntakeUpload,
  confirmDocumentIntakeSource, previewDocumentIntakeMatches, listDocumentIntakes, listIntakeParentInvoices,
  assertDocumentIntakeReadingSource } from "./document-intake.service";
import type { ServiceContext } from "../types";
import type { InvoiceReadPreview } from "./supplier-invoice-document-preview.service";
import { confirmChatInvoice, findInvoiceChatAttempt, invoiceChatContext, invoiceChatDestinations, reviewChatInvoice,
  sealInvoiceChatReading, startInvoiceChatUpload } from "./supplier-invoice-chat.service";

describe("D-154 durable intake on disposable SQL", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  const tenantId = randomUUID(), companyId = randomUUID(), otherCompany = randomUUID(), supplierId = randomUUID();
  const hiddenProjectId = randomUUID();
  const owner: ServiceContext = { tenantId, companyId, actorUserId: randomUUID(), roles: ["OWNER"] };
  const colleague: ServiceContext = { ...owner, actorUserId: randomUUID() };
  const otherOwner: ServiceContext = { ...owner, companyId: otherCompany, actorUserId: randomUUID() };
  const restricted: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["PROJECT_FINANCE"] };
  const viewer: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["VIEWER"] };
  const pm: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["PROJECT_MANAGER"] };
  const finance: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["FINANCE"] };
  const procurement: ServiceContext = { ...owner, actorUserId: randomUUID(), roles: ["PROCUREMENT"] };
  const actors = [owner, colleague, otherOwner, restricted, viewer, pm, finance, procurement];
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
    await prisma.user.createMany({ data: actors.map(actor => ({ id: actor.actorUserId, name: "Synthetic intake actor", status: "ACTIVE", email: `${actor.actorUserId}@example.invalid` })) });
    await prisma.userMembership.createMany({ data: actors.map(actor => ({ userId: actor.actorUserId, tenantId, companyId: actor.companyId, roles: actor.roles, status: "ACTIVE" })) });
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

  it("chat checks the current member, worksite and company before giving out a destination or a read receipt", async () => {
    const identity = { tenantId, activeCompanyId: companyId, actorUserId: procurement.actorUserId };
    const scope = { ...identity, companyId, projectId: hiddenProjectId };
    assert.deepEqual(await invoiceChatDestinations(identity, procurement), []);
    await assert.rejects(invoiceChatContext(scope, procurement));
    await assert.rejects(invoiceChatContext({ ...scope, projectId: null }, procurement));
    await assert.rejects(invoiceChatContext({ ...scope, actorUserId: pm.actorUserId }, pm));
    const allowed = { ...scope, actorUserId: owner.actorUserId };
    assert.equal((await invoiceChatContext(allowed, owner)).companyId, companyId);
    const choices = await invoiceChatDestinations(allowed, owner);
    assert.ok(choices.some(row => row.scope.projectId === hiddenProjectId));
    assert.ok(choices.every(row => row.scope.companyId === companyId));
    const disabled = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "BUDGETS", isEnabled: false } });
    try {
      const corporate = { ...allowed, projectId: null };
      assert.deepEqual((await invoiceChatDestinations(allowed, owner)).map(row => row.scope), [corporate]);
      assert.equal((await invoiceChatContext(corporate, owner)).companyId, companyId);
      await assert.rejects(invoiceChatContext(allowed, owner), { code: "FORBIDDEN" });
    } finally { await prisma.tenantModuleSetting.delete({ where: { id: disabled.id } }); }
    await assert.rejects(invoiceChatContext({ ...allowed, companyId: otherCompany }, owner));
    await assert.rejects(invoiceChatContext({ ...allowed, activeCompanyId: null }, owner));
    await assert.rejects(invoiceChatContext({ ...allowed, tenantId: foreignTenantId }, owner));
    // A stale OWNER role carried by a request must not restore the revoked AP permission.
    await assert.rejects(invoiceChatContext({ ...scope, actorUserId: viewer.actorUserId }, { ...viewer, roles: ["OWNER"] }));
  });

  it("chat proves the buyer, file, actor and version, then creates only one draft even if confirmation is repeated", async () => {
    const oldSecret = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = randomUUID();
    try {
      await withSyntheticStorageObjects(async objects => {
        const scope = { tenantId, companyId, activeCompanyId: companyId, projectId: null, actorUserId: owner.actorUserId };
        await prisma.company.update({ where: { id: companyId }, data: { fiscalId: "30-88888888-1" } });
        const bytes = Buffer.from("%PDF-1.7\nSYNTHETIC CHAT " + tenantId + "\n%%EOF");
        const source = { originalFileName: "chat.pdf", mimeType: "application/pdf", sizeBytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex") };
        const preview = { documentKind: "INVOICE", supplierName: null, supplierTaxId: null, buyerTaxId: "30888888881",
          currency: "ARS", invoiceLetter: "C", fiscalReference: null, issueDate: null, dueDate: null, pricesIncludeTax: false,
          iibbPerceptionRate: null, iibbPerceptionAmount: null, subtotal: null, taxTotal: null, total: null, lines: [],
          canApply: true, warnings: [], blockingReasons: [], reviewReasons: [] } satisfies InvoiceReadPreview;
        const count = () => prisma.supplierInvoice.count({ where: { tenantId } });
        const before = await count();
        await assert.rejects(sealInvoiceChatReading(scope, { ...preview, buyerTaxId: "30777777771" }, bytes, owner), /CUIT del comprador/);
        const absent = await sealInvoiceChatReading(scope, { ...preview, buyerTaxId: null }, bytes, owner);
        assert.equal(absent.reading?.buyer, "review");
        const { reading, preview: safe } = await sealInvoiceChatReading(scope, preview, bytes, owner);
        assert.ok(reading);
        assert.equal(reading.buyer, "match");
        assert.ok(!("buyerTaxId" in safe));
        await assert.rejects(startInvoiceChatUpload(scope, reading, { ...source, sha256: "a".repeat(64) }, owner));
        await assert.rejects(startInvoiceChatUpload({ ...scope, projectId: hiddenProjectId }, reading, source, owner));
        const start = await startInvoiceChatUpload(scope, reading, source, owner);
        assert.ok(start.upload);
        const attachment = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: start.upload.documentId } });
        objects.set(attachment.storageKey, bytes);
        const values = { ...review("178232"), version: 3, documentKind: "INVOICE", currency: "ARS", fxRate: "1",
          parentInvoiceId: null } satisfies DocumentIntakeFiscalReview;
        const input = { id: start.id, expectedVersion: 0, review: values, fullReview: false };
        await assert.rejects(startInvoiceChatUpload(scope, absent.reading!, source, owner), /empresa compradora/);
        assert.equal(await prisma.documentIntakeItem.count({ where: { tenantId, idempotencyKey: absent.reading!.key } }), 0);
        const unchecked = await startInvoiceChatUpload(scope, absent.reading!, source, owner, true);
        await assert.rejects(reviewChatInvoice(scope, absent.reading!, { ...input, id: unchecked.id }, owner), /empresa compradora/);
        const saved = await reviewChatInvoice(scope, reading, input, owner);
        assert.ok(saved.confirmation);
        assert.equal(saved.totals.total, "20.25");
        assert.deepEqual((await reviewChatInvoice(scope, reading, input, owner)).confirmation, saved.confirmation);
        assert.equal(await count(), before);
        await assert.rejects(confirmChatInvoice(scope, reading, { ...saved.confirmation, id: randomUUID() }, owner));
        await assert.rejects(confirmChatInvoice(scope, reading, { ...saved.confirmation, version: 2 }, owner));
        await assert.rejects(confirmChatInvoice({ ...scope, actorUserId: colleague.actorUserId }, reading, saved.confirmation, colleague));
        const updated = await reviewChatInvoice(scope, reading, { ...input, expectedVersion: saved.version,
          review: { ...values, invoice: { ...values.invoice, notes: "Revisada" } } }, owner);
        assert.ok(updated.confirmation);
        await assert.rejects(confirmChatInvoice(scope, reading, saved.confirmation, owner));
        await prisma.userMembership.update({ where: { userId_tenantId: { userId: owner.actorUserId, tenantId } }, data: { roles: ["VIEWER"] } });
        try { await assert.rejects(confirmChatInvoice(scope, reading, updated.confirmation, owner)); }
        finally { await prisma.userMembership.update({ where: { userId_tenantId: { userId: owner.actorUserId, tenantId } }, data: { roles: owner.roles } }); }
        assert.equal(await count(), before);
        const token = updated.confirmation;
        const results = await Promise.all([1, 2].map(() => confirmChatInvoice(scope, reading, token, owner)));
        assert.equal(results[0]!.invoiceId, results[1]!.invoiceId);
        assert.equal(await count(), before + 1);
        const draft = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: results[0]!.invoiceId } });
        assert.equal(draft.status, "DRAFT");
        assert.equal(draft.companyId, companyId);
        assert.equal(draft.projectId, null);
        assert.equal((await getDocumentIntake(start.id, owner)).source?.verified, true);
      });
    } finally {
      if (oldSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = oldSecret;
      await prisma.company.update({ where: { id: companyId }, data: { fiscalId: null } });
    }
  });

  /** Actual chat boundary with isolated SQL. No model, external storage or session secrets. */
  async function withChatFile(run: (fixture: {
    upload: (actor: ServiceContext, projectId?: string | null) => Promise<{
      scope: SupplierInvoiceCaptureScope; reading: InvoiceChatReading; id: string; source: DocumentIntakeSource; preview: InvoiceReadPreview;
    }>;
    bytes: Buffer;
  }) => Promise<void>) {
    const secret = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = randomUUID();
    try {
      await withSyntheticStorageObjects(async objects => {
        const bytes = Buffer.from("%PDF-1.7\nLOCAL CHAT AUDIT " + randomUUID() + "\n%%EOF");
        const source = { originalFileName: "audit.pdf", mimeType: "application/pdf", sizeBytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex") } satisfies DocumentIntakeSource;
        async function upload(actor: ServiceContext, projectId: string | null = null) {
          const scope = { tenantId, companyId: actor.companyId ?? companyId, activeCompanyId: actor.companyId, projectId,
            actorUserId: actor.actorUserId };
          const preview: InvoiceReadPreview = {
            documentKind: "INVOICE", currency: "ARS", invoiceLetter: "C", fiscalReference: null,
            issueDate: "2026-11-30", dueDate: "2026-12-30", supplierName: "Synthetic supplier",
            supplierTaxId: "30123456789", buyerTaxId: null, pricesIncludeTax: false, iibbPerceptionRate: "0",
            iibbPerceptionAmount: "0", subtotal: "20.25", taxTotal: "0", total: "20.25", lines: [
              { description: "LOCAL", quantity: "2", unitPrice: "10.125", taxRate: "0", discountPercent: "0" },
            ], canApply: true, blockingReasons: [], warnings: [], reviewReasons: [],
          };
          const { reading } = await sealInvoiceChatReading(scope, preview, bytes, actor);
          assert.ok(reading);
          const start = await startInvoiceChatUpload(scope, reading, source, actor, true);
          assert.ok(start.upload);
          const attachment = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: start.upload.documentId } });
          objects.set(attachment.storageKey, bytes);
          return { scope, reading, id: start.id, source, preview };
        }
        await run({ upload, bytes });
      });
    } finally {
      if (secret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = secret;
    }
  }

  function chatReview(id: string, number: string, wbsNodeId?: string) {
    const base = review(number);
    if (wbsNodeId) base.invoice.lines[0]!.wbsNodeId = wbsNodeId;
    return { id, fullReview: false, expectedVersion: 0, buyerReviewed: true,
      review: { ...base, version: 3, currency: "ARS", fxRate: "1", documentKind: "INVOICE", parentInvoiceId: null } satisfies DocumentIntakeFiscalReview };
  }

  it("chat retries a lost response at upload, review and confirmation, including simultaneous intake recovery", async () => {
    await withChatFile(async ({ upload }) => {
      const { id, scope, reading, source } = await upload(owner);
      assert.equal((await startInvoiceChatUpload(scope, reading, source, owner, true)).id, id);
      const input = chatReview(id, "631201");
      const saved = await reviewChatInvoice(scope, reading, input, owner);
      assert.ok(saved.confirmation);
      const resumed = await startInvoiceChatUpload(scope, reading, source, owner, true);
      assert.equal(resumed.id, id);
      assert.equal(resumed.upload, null);
      const restored = await reviewChatInvoice(scope, reading, input, owner);
      assert.deepEqual(restored.confirmation, saved.confirmation);
      assert.equal(restored.version, 1);
      const [a, b] = await Promise.all([
        confirmChatInvoice(scope, reading, saved.confirmation, owner),
        finalizeDocumentIntake({ id, expectedVersion: 1 }, colleague),
      ]);
      const retry = await confirmChatInvoice(scope, reading, saved.confirmation, owner);
      assert.equal(retry.replayed, true);
      assert.equal(retry.invoiceId, a.invoiceId);
      assert.equal(retry.invoiceId, b.invoiceId);
      assert.equal((await recoverDocumentIntake(reading.key, owner))?.resultInvoiceId, a.invoiceId);
      await assert.rejects(startInvoiceChatUpload(scope, reading, source, owner, true));
      assert.equal(await prisma.documentIntakeItem.count({ where: { tenantId, idempotencyKey: reading.key } }), 1);
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, companyId, fiscalVoucherNumber: "631201" } }), 1);
      assert.equal(await prisma.documentAttachment.count({ where: { tenantId, linkedEntityId: a.invoiceId } }), 1);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: id, action: "document_intake.finalized" } }), 1);
      assert.equal(await prisma.payable.count({ where: { tenantId, supplierInvoiceId: a.invoiceId } }), 0);
    });
  });

  it("T30 chat recovers a historical key while signatures remain bound to the actual reading", async () => {
    await withChatFile(async ({ upload }) => {
      const { id, scope, reading, source } = await upload(owner);
      const legacyKey = reading.key.toUpperCase();
      await prisma.documentIntakeItem.update({ where: { id }, data: { idempotencyKey: legacyKey } });
      assert.equal((await findInvoiceChatAttempt(scope, { key: reading.key }, owner))?.id, id);
      assert.equal((await findInvoiceChatAttempt({ ...scope, actorUserId: colleague.actorUserId }, { key: reading.key }, colleague)), null);
      if (legacyKey !== reading.key) {
        await assert.rejects(startInvoiceChatUpload(scope, { ...reading, key: legacyKey }, source, owner, true), { code: "CONFLICT" });
      }
      assert.equal((await startInvoiceChatUpload(scope, reading, source, owner, true)).id, id);
      const saved = await reviewChatInvoice(scope, reading, chatReview(id, "631230"), owner);
      assert.ok(saved.confirmation);
      const draft = await confirmChatInvoice(scope, reading, saved.confirmation, owner);
      assert.equal((await findInvoiceChatAttempt(scope, { key: reading.key }, owner))?.invoiceId, draft.invoiceId);
      assert.equal((await recoverDocumentIntake(legacyKey, owner))?.resultInvoiceId, draft.invoiceId);
      assert.equal(await prisma.documentIntakeItem.count({ where: { tenantId,
        idempotencyKey: { equals: reading.key, mode: "insensitive" } } }), 1);
    });
  });

  it("chat leaves a saved cost analysis link in the full document editor", async () => {
    await withChatFile(async ({ upload, bytes }) => {
      const { id, scope, reading, preview } = await upload(owner);
      const input = chatReview(id, "631231");
      const saved = await reviewChatInvoice(scope, reading, input, owner);
      const review: DocumentIntakeFiscalReview = input.review;
      review.invoice.lines[0]!.costAnalysisLineId = randomUUID();
      await saveDocumentIntakeReview({ id, expectedVersion: saved.version, review }, owner);
      await assert.rejects(sealInvoiceChatReading(scope, preview, bytes, owner, id), /Ingreso documental/);
      assert.deepEqual((await getDocumentIntake(id, owner)).review, review);
    });
  });

  it("chat can resume a lost review from the same original, without exposing the attempt to other users or sites", async t => {
    await withChatFile(async ({ upload, bytes }) => {
      const { scope, reading, source, preview, id } = await upload(owner);
      const lookup = { sha256: source.sha256 };
      assert.equal((await findInvoiceChatAttempt(scope, lookup, owner))?.verified, false);
      const otherActor = { ...scope, actorUserId: colleague.actorUserId };
      const otherSite = { ...scope, projectId: hiddenProjectId };
      for (const query of [lookup, { key: reading.key }]) {
        assert.equal(await findInvoiceChatAttempt(otherActor, query, colleague), null);
        assert.equal(await findInvoiceChatAttempt(otherSite, query, owner), null);
        await assert.rejects(findInvoiceChatAttempt(scope, query, colleague));
        await assert.rejects(findInvoiceChatAttempt({ ...scope, tenantId: foreignTenantId }, query, owner));
      }
      await assert.rejects(sealInvoiceChatReading(otherActor, preview, bytes, colleague, id));
      await assert.rejects(sealInvoiceChatReading(otherSite, preview, bytes, owner, id));
      await assert.rejects(sealInvoiceChatReading(scope, preview, Buffer.from("different bytes"), owner, id));
      const input = chatReview(id, "631204");
      const saved = await reviewChatInvoice(scope, reading, input, owner);
      assert.ok(saved.confirmation);
      const prior = await findInvoiceChatAttempt(scope, lookup, owner);
      assert.ok(prior?.verified);
      assert.equal(prior.id, id);
      const clock = t.mock.method(Date, "now", () => reading.expires + 1);
      try {
        await assert.rejects(confirmChatInvoice(scope, reading, saved.confirmation, owner), /venció/);
        assert.equal((await findInvoiceChatAttempt(scope, { key: reading.key }, owner))?.invoiceId, null);
        const resumed = await sealInvoiceChatReading(scope, preview, bytes, owner, prior.id);
        assert.ok(resumed.reading && resumed.resume);
        assert.equal(resumed.reading.key, reading.key);
        assert.equal(resumed.resume.version, 1);
        assert.deepEqual(resumed.resume.review, (await getDocumentIntake(id, owner)).review);
        const ready = await startInvoiceChatUpload(scope, resumed.reading, source, owner, true);
        assert.deepEqual(ready, { id, upload: null });
        const next = await reviewChatInvoice(scope, resumed.reading, { ...input, expectedVersion: resumed.resume.version }, owner);
        assert.ok(next.confirmation);
        const result = await confirmChatInvoice(scope, resumed.reading, next.confirmation, owner);
        assert.equal((await findInvoiceChatAttempt(scope, { key: reading.key }, owner))?.invoiceId, result.invoiceId);
        assert.equal((await findInvoiceChatAttempt(scope, lookup, owner))?.invoiceId, result.invoiceId);
        await assert.rejects(sealInvoiceChatReading(scope, preview, bytes, owner, id));
        assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, fiscalVoucherNumber: "631204" } }), 1);
      } finally { clock.mock.restore(); }
    });
  });

  it("chat enforces company and worksite on a shared project, and rechecks membership and modules at confirmation", async () => {
    const project = await prisma.project.create({ data: { tenantId, companyId: null, name: "Shared chat pilot",
      code: "CHAT-SHARED", status: "ACTIVE", country: "AR", clientContactId: supplierId } });
    const userId = procurement.actorUserId;
    const membership = await prisma.projectMembership.create({ data: { tenantId, projectId: project.id, userId } });
    const node = async (projectId: string, company: string | null, versionNumber: number) => {
      const budget = await prisma.budget.create({ data: { tenantId, companyId: company, projectId, versionNumber, status: versionNumber === 1 ? "APPROVED" : "CLOSED", name: "Chat",
        wbsNodes: { create: { type: "ITEM", code: "1", name: "Synthetic item" } } }, include: { wbsNodes: true } });
      return budget.wbsNodes[0]!.id;
    };
    const local = await node(project.id, null, 1);
    const other = await node(project.id, otherCompany, 2);
    const hidden = await node(hiddenProjectId, companyId, 100);
    clearProjectAccessModeCache();
    await withChatFile(async ({ upload, bytes }) => {
      const { scope, reading, source, preview, id } = await upload(procurement, project.id);
      const where = { userId_tenantId: { tenantId, userId } };
      const second = { ...procurement, companyId: otherCompany };
      const secondScope = { ...scope, companyId: otherCompany, activeCompanyId: otherCompany };
      await prisma.userMembership.update({ where, data: { companyId: otherCompany } });
      try {
        assert.equal((await invoiceChatContext(secondScope, second)).companyId, otherCompany);
        assert.equal(await findInvoiceChatAttempt(secondScope, { sha256: source.sha256 }, second), null);
        assert.equal(await findInvoiceChatAttempt(secondScope, { key: reading.key }, second), null);
        await assert.rejects(sealInvoiceChatReading(secondScope, preview, bytes, second, id));
        await assert.rejects(reviewChatInvoice(secondScope, reading, chatReview(id, "631205", local), second));
      } finally { await prisma.userMembership.update({ where, data: { companyId } }); }
      let version = 0;
      for (const wrong of [other, hidden]) {
        const saved = await reviewChatInvoice(scope, reading, { ...chatReview(id, "631205", wrong), expectedVersion: version }, procurement);
        version = saved.version;
        assert.ok(saved.confirmation);
        await assert.rejects(confirmChatInvoice(scope, reading, saved.confirmation, procurement));
        assert.equal((await getDocumentIntake(id, procurement)).resultInvoiceId, null);
      }
      const correct = await reviewChatInvoice(scope, reading, { ...chatReview(id, "631205", local), expectedVersion: version }, procurement);
      const token = correct.confirmation;
      assert.ok(token);
      const current = () => confirmChatInvoice(scope, reading, token, procurement);
      await revokeWhileWaiting(id, current, { disableModule: "BUDGETS" });
      for (const moduleKey of ["PROJECTS", "PROCUREMENT", "BUDGETS"]) {
        const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey, isEnabled: false } });
        try {
          assert.deepEqual(await invoiceChatDestinations(scope, procurement), []);
          await assert.rejects(current(), { code: "FORBIDDEN" });
          const recover = () => findInvoiceChatAttempt(scope, { key: reading.key }, procurement);
          if (moduleKey === "BUDGETS") {
            assert.equal((await recover())?.id, id);
            assert.equal((await getDocumentIntake(id, procurement)).reviewVersion, correct.version);
          } else {
            await assert.rejects(recover(), { code: "FORBIDDEN" });
          }
        }
        finally { await prisma.tenantModuleSetting.delete({ where: { id: gate.id } }); }
      }
      await prisma.projectMembership.delete({ where: { id: membership.id } });
      await assert.rejects(current());
      await assert.rejects(findInvoiceChatAttempt(scope, { key: reading.key }, procurement));
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, fiscalVoucherNumber: "631205" } }), 0);
      await prisma.projectMembership.create({ data: { tenantId, projectId: project.id, userId } });
      const result = await current();
      assert.deepEqual(await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: result.invoiceId },
        select: { companyId: true, projectId: true, status: true } }), { companyId, projectId: project.id, status: "DRAFT" });
    });
  });

  it("chat uses the effective company of a private site for global users with no active company", async () => {
    const where = { userId_tenantId: { tenantId, userId: colleague.actorUserId } };
    await prisma.userMembership.update({ where, data: { companyId: null } });
    const global = { ...colleague, companyId: null };
    try {
      await withChatFile(async ({ upload }) => {
        const { id, scope, reading, source } = await upload(global, hiddenProjectId);
        const choices = await invoiceChatDestinations(scope, global);
        assert.ok(choices.some(c => c.scope.projectId === hiddenProjectId && c.scope.companyId === companyId));
        assert.ok(choices.every(c => c.scope.projectId !== null && c.projectName.indexOf("CHAT-SHARED") === -1));
        const privateBudget = await prisma.budget.create({ data: { tenantId, projectId: hiddenProjectId, companyId, versionNumber: 101,
          name: "Private chat", status: "APPROVED", wbsNodes: { create: { type: "ITEM", code: "1", name: "Private" } } }, include: { wbsNodes: true } });
        const own = privateBudget.wbsNodes[0]!;
        const saved = await reviewChatInvoice(scope, reading, chatReview(id, "631206", own.id), global);
        assert.ok(saved.confirmation);
        const created = await confirmChatInvoice(scope, reading, saved.confirmation, global);
        assert.equal((await findInvoiceChatAttempt(scope, { sha256: source.sha256 }, global))?.invoiceId, created.invoiceId);
        assert.equal(created.projectId, hiddenProjectId);
      });
    } finally { await prisma.userMembership.update({ where, data: { companyId } }); }
  });

  it("chat rechecks the active company, role and modules for a pending confirmation and a lost response", async () => {
    await withChatFile(async ({ upload }) => {
      const { id, scope, reading } = await upload(owner);
      const { confirmation } = await reviewChatInvoice(scope, reading, chatReview(id, "631202"), owner);
      assert.ok(confirmation);
      const current = () => confirmChatInvoice(scope, reading, confirmation, owner);
      const membership = { userId_tenantId: { tenantId, userId: owner.actorUserId } };
      const user = { id: owner.actorUserId };
      await prisma.user.update({ where: user, data: { status: "SUSPENDED" } });
      try {
        await assert.rejects(invoiceChatDestinations(scope, owner));
        await assert.rejects(invoiceChatContext(scope, owner));
        await assert.rejects(findInvoiceChatAttempt(scope, { key: reading.key }, owner));
        await assert.rejects(current());
      } finally { await prisma.user.update({ where: user, data: { status: "ACTIVE" } }); }
      for (const key of ["DIRECTORY", "AP"]) {
        const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: key, isEnabled: false } });
        try { await assert.rejects(current()); }
        finally { await prisma.tenantModuleSetting.delete({ where: { id: gate.id } }); }
      }
      await prisma.userMembership.update({ where: membership, data: { companyId: otherCompany } });
      try {
        await assert.rejects(current());
        await assert.rejects(confirmChatInvoice({ ...scope, companyId: otherCompany, activeCompanyId: otherCompany }, reading,
          confirmation, { ...owner, companyId: otherCompany }));
      } finally { await prisma.userMembership.update({ where: membership, data: { companyId } }); }
      assert.equal((await getDocumentIntake(id, owner)).resultInvoiceId, null);
      const finalized = await current();
      await prisma.userMembership.update({ where: membership, data: { roles: ["VIEWER"] } });
      try { await assert.rejects(current()); }
      finally { await prisma.userMembership.update({ where: membership, data: { roles: owner.roles } }); }
      assert.equal((await current()).invoiceId, finalized.invoiceId);
    });
  });

  const originalLock = (id: string) => Prisma.sql`SELECT pg_backend_pid() AS pid FROM document_attachments WHERE id = ${id} FOR UPDATE`;
  async function revokeWhileWaiting(id: string | null, action: () => Promise<unknown>, options: {
    lock?: Prisma.Sql; roles?: ServiceContext["roles"]; disableModule?: "DIRECTORY" | "PROCUREMENT" | "BUDGETS" | "PROJECTS";
  } = {}) {
    const membership = { userId_tenantId: { tenantId, userId: owner.actorUserId } };
    const read = () => id ? prisma.documentIntakeItem.findUniqueOrThrow({ where: { id }, include: { sourceDocument: true } }) : null;
    const before = await read();
    let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
    let settingId: string | undefined;
    try {
      await prisma.$transaction(async tx => {
        const [blocker] = await tx.$queryRaw<Array<{ pid: number }>>(options.lock ??
          Prisma.sql`SELECT pg_backend_pid() AS pid FROM document_intake_items WHERE id = ${id} FOR UPDATE`);
        assert.ok(blocker);
        outcome = Promise.allSettled([action()]);
        const deadline = Date.now() + 8_000;
        while (true) {
          const [state] = await prisma.$queryRaw<Array<{ waiting: boolean }>>`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
          if (state?.waiting) break;
          assert.ok(Date.now() < deadline, "the intake operation did not reach its row lock");
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        if (options.disableModule) {
          const setting = await tx.tenantModuleSetting.create({ data: { tenantId, moduleKey: options.disableModule, isEnabled: false } });
          settingId = setting.id;
        } else {
          await tx.userMembership.update({ where: membership, data: { roles: options.roles ?? ["VIEWER"] } });
        }
      }, { timeout: 15_000 });
      assert.ok(outcome);
      const [attempt] = await outcome;
      assert.deepEqual(await read(), before, "the item and any original must remain unchanged after revocation");
      assert.ok(attempt?.status === "rejected");
      assert.equal(attempt.reason.code, "FORBIDDEN");
      if (id) assert.equal(await prisma.documentAttachment.count({ where: { tenantId, linkedEntityType: "DOCUMENT_INTAKE_ITEM", linkedEntityId: id } }),
        before?.sourceDocumentId && !before.resultInvoiceId ? 1 : 0);
    } finally {
      if (outcome) await outcome;
      if (settingId) await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, id: settingId } });
      if (!options.disableModule) await prisma.userMembership.update({ where: membership, data: { roles: owner.roles } });
    }
  }

  it("chat requires active editing access after waiting for the original and can resume the same unverified upload", async () => {
    await withChatFile(async ({ upload, bytes }) => {
      const { id, scope, reading, preview, source } = await upload(owner);
      const document = await prisma.documentAttachment.findFirstOrThrow({ where: { tenantId, linkedEntityId: id } });
      const review = chatReview(id, "631207");
      await revokeWhileWaiting(id, () => reviewChatInvoice(scope, reading, review, owner), { lock: originalLock(document.id) });
      const item = await getDocumentIntake(id, owner);
      assert.equal(item.reviewVersion, 0);
      assert.equal(item.source?.verified, false);
      const recovered = await sealInvoiceChatReading(scope, preview, bytes, owner, id);
      assert.ok(recovered.reading);
      assert.equal(recovered.reading.key, reading.key);
      assert.equal(recovered.resume?.version, 0);
      assert.equal(recovered.resume?.review, null);
      const retry = await startInvoiceChatUpload(scope, recovered.reading, source, owner, true);
      assert.equal(retry.id, id);
      assert.equal(retry.upload?.documentId, document.id);
      const saved = await reviewChatInvoice(scope, recovered.reading, review, owner);
      assert.ok(saved.confirmation);
      assert.equal(saved.version, 1);
      assert.equal((await getDocumentIntake(id, owner)).resultInvoiceId, null);
    });
  });

  it("chat must reject a revoked editor after waiting for the intake lock, without adopting the original", async () => {
    await withChatFile(async ({ upload }) => {
      const { id, scope, reading } = await upload(owner);
      const saved = await reviewChatInvoice(scope, reading, chatReview(id, "631203"), owner);
      const token = saved.confirmation;
      assert.ok(token);
      await revokeWhileWaiting(id, () => confirmChatInvoice(scope, reading, token, owner));
      await revokeWhileWaiting(id, () => findInvoiceChatAttempt(scope, { key: reading.key }, owner));
      await revokeWhileWaiting(id, () => reviewChatInvoice(scope, reading, chatReview(id, "631203"), owner));
    });
  });

  it("AG-CI T10 rejects an editor revoked at the intake or supplier lock without an original, then permits one authorized draft", async () => {
    const key = randomUUID();
    const { id } = await prepareDocumentIntake({ idempotencyKey: key }, owner);
    const saved = await saveDocumentIntakeReview({ id, expectedVersion: 0, review: review() }, owner);
    const input = { id, expectedVersion: saved.reviewVersion };
    const invoices = () => prisma.supplierInvoice.count({ where: { tenantId } });
    const before = await invoices();
    await revokeWhileWaiting(id, () => finalizeDocumentIntake(input, owner));
    await revokeWhileWaiting(id, () => finalizeDocumentIntake(input, owner), {
      lock: Prisma.sql`SELECT pg_backend_pid() AS pid FROM contacts WHERE id = ${supplierId} FOR UPDATE`,
    });
    assert.equal(await invoices(), before);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: id, action: "document_intake.finalized" } }), 0);
    const result = await finalizeDocumentIntake(input, colleague);
    assert.equal(result.replayed, false);
    await revokeWhileWaiting(id, () => finalizeDocumentIntake(input, owner), { roles: ["PROCUREMENT"] });
    await revokeWhileWaiting(id, () => recoverDocumentIntake(key, owner), { roles: ["PROCUREMENT"] });
    const where = { userId_tenantId: { tenantId, userId: owner.actorUserId } };
    await prisma.userMembership.update({ where, data: { roles: ["VIEWER"] } });
    try {
      const replay = await finalizeDocumentIntake(input, owner);
      assert.equal(replay.replayed, true);
      assert.equal(replay.invoiceId, result.invoiceId);
      assert.equal((await recoverDocumentIntake(key, owner))?.resultInvoiceId, result.invoiceId);
    } finally { await prisma.userMembership.update({ where, data: { roles: owner.roles } }); }
    assert.equal(await invoices(), before + 1);
  });

  it("AG-CI T10 rechecks preparation, review, discard, reopen and recovery under the lock", async () => {
    const input = { idempotencyKey: randomUUID() };
    await revokeWhileWaiting(null, () => prepareDocumentIntake(input, owner), {
      lock: Prisma.sql`SELECT pg_backend_pid() AS pid FROM companies WHERE id = ${companyId} FOR NO KEY UPDATE`,
    });
    assert.equal(await recoverDocumentIntake(input.idempotencyKey, owner), null);
    const { id } = await prepareDocumentIntake(input, owner);
    const save = { id, expectedVersion: 0, review: review() };
    await revokeWhileWaiting(id, () => saveDocumentIntakeReview(save, owner));
    const saved = await saveDocumentIntakeReview(save, owner);
    const discard = { id, expectedVersion: saved.reviewVersion };
    await revokeWhileWaiting(id, () => setDocumentIntakeDiscarded(discard, true, owner));
    const discarded = await setDocumentIntakeDiscarded(discard, true, colleague);
    const reopen = { id, expectedVersion: discarded.reviewVersion };
    await revokeWhileWaiting(id, () => setDocumentIntakeDiscarded(reopen, false, owner));
    await setDocumentIntakeDiscarded(reopen, false, colleague);
    await revokeWhileWaiting(id, () => getDocumentIntake(id, owner), { roles: ["PROCUREMENT"] });
    const where = { userId_tenantId: { tenantId, userId: owner.actorUserId } };
    await prisma.userMembership.update({ where, data: { roles: ["VIEWER"] } });
    try {
      const recovered = await recoverDocumentIntake(input.idempotencyKey, owner);
      assert.equal(recovered?.canEdit, false);
      assert.deepEqual(recovered?.review, saved.review);
    } finally { await prisma.userMembership.update({ where, data: { roles: owner.roles } }); }
  });

  it("AG-CI T10 rejects stale company, membership, account and tenant on ordinary intake", async () => {
    const input = { idempotencyKey: randomUUID() };
    const { id } = await prepareDocumentIntake(input, owner);
    const membership = { userId_tenantId: { tenantId, userId: owner.actorUserId } };
    const denied = async () => {
      await assert.rejects(recoverDocumentIntake(input.idempotencyKey, owner), { code: "FORBIDDEN" });
      await assert.rejects(getDocumentIntake(id, owner), { code: "FORBIDDEN" });
      await assert.rejects(listDocumentIntakes(owner), { code: "FORBIDDEN" });
      await assert.rejects(saveDocumentIntakeReview({ id, expectedVersion: 0, review: review() }, owner), { code: "FORBIDDEN" });
    };
    for (const data of [{ companyId: otherCompany }, { companyId: null }, { status: "INACTIVE" as const }]) {
      await prisma.userMembership.update({ where: membership, data });
      try { await denied(); }
      finally { await prisma.userMembership.update({ where: membership, data: { companyId, status: "ACTIVE" } }); }
    }
    await prisma.user.update({ where: { id: owner.actorUserId }, data: { status: "SUSPENDED" } });
    try { await denied(); }
    finally { await prisma.user.update({ where: { id: owner.actorUserId }, data: { status: "ACTIVE" } }); }
    await prisma.tenant.update({ where: { id: tenantId }, data: { status: "SUSPENDED" } });
    try { await denied(); }
    finally { await prisma.tenant.update({ where: { id: tenantId }, data: { status: "ACTIVE" } }); }
    await prisma.company.update({ where: { id: companyId }, data: { status: "INACTIVE" } });
    try { await denied(); }
    finally { await prisma.company.update({ where: { id: companyId }, data: { status: "ACTIVE" } }); }
    assert.equal((await recoverDocumentIntake(input.idempotencyKey, owner))?.reviewVersion, 0);
  });

  it("AG-CI T10 requires current project access even when the new role can still edit AP", async () => {
    const { id } = await prepareDocumentIntake({ projectId: hiddenProjectId, idempotencyKey: randomUUID() }, owner);
    const save = { id, expectedVersion: 0, review: review() };
    await revokeWhileWaiting(id, () => saveDocumentIntakeReview(save, owner), { roles: ["PROCUREMENT"] });
    const assignment = await prisma.projectMembership.create({ data: { tenantId, projectId: hiddenProjectId, userId: procurement.actorUserId } });
    try {
      assert.equal((await saveDocumentIntakeReview(save, procurement)).reviewVersion, 1);
    } finally { await prisma.projectMembership.delete({ where: { id: assignment.id } }); }
    await assert.rejects(getDocumentIntake(id, procurement), { code: "FORBIDDEN" });
    assert.equal((await getDocumentIntake(id, owner)).reviewVersion, 1);
  });

  async function webOriginal(objects: Map<string, Buffer>) {
    const bytes = Buffer.from("%PDF-1.7\nSYNTHETIC INTAKE ORIGINAL " + randomUUID() + "\n%%EOF");
    const source = { originalFileName: "original.pdf", mimeType: "application/pdf", sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex") } satisfies DocumentIntakeSource;
    const key = randomUUID();
    const item = await prepareDocumentIntake({ idempotencyKey: key, source }, owner);
    assert.ok(item.source);
    const original = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: item.source.id } });
    objects.set(original.storageKey, bytes);
    return { id: item.id, key, original, bytes };
  }

  it("AG-CI T10 requires Directory for ordinary review and creation, preserving the original, read access and replay", async () => {
    await withSyntheticStorageObjects(async objects => {
      const { id, key, original, bytes } = await webOriginal(objects);
      const save = { id, expectedVersion: 0, review: review() };
      await revokeWhileWaiting(id, () => saveDocumentIntakeReview(save, owner), { disableModule: "DIRECTORY" });
      const saved = await saveDocumentIntakeReview(save, owner);
      const input = { id, expectedVersion: saved.reviewVersion };
      const directory = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "DIRECTORY", isEnabled: false } });
      try {
        assert.equal((await resumeDocumentIntakeUpload(id, colleague)).documentId, original.id);
        assert.ok((await confirmDocumentIntakeSource(id, colleague)).source?.verified);
        assert.deepEqual((await getDocumentFileBytes(original.id, owner)).body, bytes);
        assert.deepEqual((await recoverDocumentIntake(key, owner))?.review, saved.review);
        await assert.rejects(saveDocumentIntakeReview({ ...input, review: review() }, owner), { code: "FORBIDDEN" });
        await assert.rejects(finalizeDocumentIntake(input, owner), { code: "FORBIDDEN" });
      } finally { await prisma.tenantModuleSetting.delete({ where: { id: directory.id } }); }
      await revokeWhileWaiting(id, () => finalizeDocumentIntake(input, owner), {
        lock: originalLock(original.id), disableModule: "DIRECTORY",
      });
      await revokeWhileWaiting(id, () => finalizeDocumentIntake(input, owner), {
        lock: Prisma.sql`SELECT pg_backend_pid() AS pid FROM contacts WHERE id = ${supplierId} FOR UPDATE`, disableModule: "DIRECTORY",
      });
      const purchasing = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "PROCUREMENT", isEnabled: false } });
      try {
        const next = await saveDocumentIntakeReview({ ...input, review: review() }, colleague);
        const final = { id, expectedVersion: next.reviewVersion };
        const draft = await finalizeDocumentIntake(final, colleague);
        assert.equal(draft.replayed, false);
        const disabled = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "DIRECTORY", isEnabled: false } });
        try {
          assert.equal((await finalizeDocumentIntake(final, owner)).invoiceId, draft.invoiceId);
          assert.equal((await recoverDocumentIntake(key, owner))?.resultInvoiceId, draft.invoiceId);
        } finally { await prisma.tenantModuleSetting.delete({ where: { id: disabled.id } }); }
      } finally { await prisma.tenantModuleSetting.delete({ where: { id: purchasing.id } }); }
    });
  });

  it("T35 and T10 recheck every worksite review module and permission after a wait, preserving authorized recovery", async () => {
    const project = await prisma.project.create({ data: { tenantId, companyId, name: "Review sources", code: "INTAKE-SOURCES",
      status: "ACTIVE", country: "AR", clientContactId: supplierId } });
    const projectId = project.id;
    const budget = await prisma.budget.create({ data: { tenantId, companyId, projectId, versionNumber: 1,
      name: "Review sources", status: "APPROVED", wbsNodes: { create: { type: "ITEM", code: "1", name: "Synthetic item" } } },
      include: { wbsNodes: true } });
    // The replacement role keeps AP editing and worksite membership, but lacks Procurement.
    await prisma.projectMembership.create({ data: { tenantId, projectId, userId: owner.actorUserId } });
    const key = randomUUID();
    const { id } = await prepareDocumentIntake({ projectId, idempotencyKey: key }, owner);
    const values = review();
    values.invoice.lines[0]!.wbsNodeId = budget.wbsNodes[0]!.id;
    const save = { id, expectedVersion: 0, review: values };
    const required = ["DIRECTORY", "PROCUREMENT", "PROJECTS", "BUDGETS"] as const;
    for (const disableModule of required) {
      await revokeWhileWaiting(id, () => saveDocumentIntakeReview(save, owner), { disableModule });
    }
    await revokeWhileWaiting(id, () => saveDocumentIntakeReview(save, owner), { roles: ["TREASURER"] });
    const saved = await saveDocumentIntakeReview(save, owner);
    const input = { id, expectedVersion: saved.reviewVersion };
    for (const disableModule of required) {
      await revokeWhileWaiting(id, () => finalizeDocumentIntake(input, owner), { disableModule });
    }
    await revokeWhileWaiting(id, () => finalizeDocumentIntake(input, owner), {
      lock: Prisma.sql`SELECT pg_backend_pid() AS pid FROM contacts WHERE id = ${supplierId} FOR UPDATE`, disableModule: "BUDGETS",
    });
    await revokeWhileWaiting(id, () => finalizeDocumentIntake(input, owner), { roles: ["TREASURER"] });
    const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "PROCUREMENT", isEnabled: false } });
    try {
      assert.deepEqual((await recoverDocumentIntake(key, colleague))?.review, saved.review);
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, projectId } }), 0);
    } finally { await prisma.tenantModuleSetting.delete({ where: { id: gate.id } }); }
    const draft = await finalizeDocumentIntake(input, colleague);
    assert.equal(draft.projectId, projectId);
    assert.equal(draft.replayed, false);
  });

  it("AG-CI T10 keeps the pending original through revocation at resume, hash rejection, confirmation and adoption", async () => {
    await withSyntheticStorageObjects(async objects => {
      const { id, original, bytes } = await webOriginal(objects);
      await revokeWhileWaiting(id, () => resumeDocumentIntakeUpload(id, owner));
      const lock = originalLock(original.id);
      const wrong = Buffer.from(bytes.toString().replace("ORIGINAL", "MODIFIED"));
      objects.set(original.storageKey, wrong);
      await revokeWhileWaiting(id, () => confirmDocumentIntakeSource(id, owner), { lock });
      assert.deepEqual(objects.get(original.storageKey), wrong);
      objects.set(original.storageKey, bytes);
      await revokeWhileWaiting(id, () => confirmDocumentIntakeSource(id, owner), { lock });
      assert.equal((await confirmDocumentIntakeSource(id, colleague)).source?.verified, true);
      const saved = await saveDocumentIntakeReview({ id, expectedVersion: 0, review: review() }, owner);
      const input = { id, expectedVersion: saved.reviewVersion };
      await revokeWhileWaiting(id, () => finalizeDocumentIntake(input, owner), { lock });
      const draft = await finalizeDocumentIntake(input, colleague);
      assert.equal((await getDocumentIntake(id, owner)).resultInvoiceId, draft.invoiceId);
      assert.deepEqual((await getDocumentFileBytes(original.id, owner)).body, bytes);
    });
  });

  it("AG-CI T16 disabled AP prevents pending intake downloads but preserves an issued invoice original", async () => {
    await withSyntheticStorageObjects(async objects => {
      const history = await webOriginal(objects);
      await confirmDocumentIntakeSource(history.id, owner);
      const saved = await saveDocumentIntakeReview({ id: history.id, expectedVersion: 0, review: review() }, owner);
      const invoice = await finalizeDocumentIntake({ id: history.id, expectedVersion: saved.reviewVersion }, owner);
      await issueSupplierInvoice(invoice.invoiceId, owner, null);
      const { id, original, bytes } = await webOriginal(objects);
      assert.equal((await confirmDocumentIntakeSource(id, owner)).source?.verified, true);
      assert.ok(await getDocumentDownloadUrl(original.id, owner));
      assert.deepEqual((await getDocumentFileBytes(original.id, owner)).body, bytes);
      const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "AP", isEnabled: false } });
      try {
        await assert.rejects(getDocumentIntake(id, owner), { code: "FORBIDDEN" });
        await assert.rejects(getDocumentDownloadUrl(original.id, owner), { code: "NOT_FOUND" });
        await assert.rejects(getDocumentDownloadUrl(original.id, owner, { disposition: "inline" }), { code: "NOT_FOUND" });
        await assert.rejects(getDocumentFileBytes(original.id, owner), { code: "NOT_FOUND" });
        assert.ok(await getDocumentDownloadUrl(history.original.id, owner));
        assert.deepEqual((await getDocumentFileBytes(history.original.id, owner)).body, history.bytes);
      } finally { await prisma.tenantModuleSetting.delete({ where: { id: gate.id } }); }
      assert.ok(await getDocumentDownloadUrl(original.id, colleague));
      assert.deepEqual((await getDocumentFileBytes(original.id, colleague)).body, bytes);
    });
  });

  it("T38 pins the original upload, recovery and confirmation to the selected destination, including corporate", async () => {
    await withSyntheticStorageObjects(async objects => {
      const { id, key, original } = await webOriginal(objects);
      assert.equal(await recoverDocumentIntake(key, owner, hiddenProjectId), null);
      assert.equal(await recoverDocumentIntake(key, otherOwner, null), null);
      for (const read of [resumeDocumentIntakeUpload, confirmDocumentIntakeSource]) {
        await assert.rejects(read(id, owner, undefined, hiddenProjectId), { code: "NOT_FOUND" });
        await assert.rejects(read(id, otherOwner, undefined, null), { code: "NOT_FOUND" });
      }
      assert.equal((await prisma.documentAttachment.findUniqueOrThrow({ where: { id: original.id } })).status, "UPLOADING");
      assert.equal((await recoverDocumentIntake(key, colleague, null))?.id, id);
      assert.equal((await resumeDocumentIntakeUpload(id, colleague, undefined, null)).documentId, original.id);
      assert.equal((await confirmDocumentIntakeSource(id, colleague, undefined, null)).source?.verified, true);
      const projectKey = randomUUID();
      const intake = await prepareDocumentIntake({ projectId: hiddenProjectId, idempotencyKey: projectKey }, owner);
      assert.equal(await recoverDocumentIntake(projectKey, owner, null), null);
      assert.equal(await recoverDocumentIntake(projectKey, owner, randomUUID()), null);
      assert.equal((await recoverDocumentIntake(projectKey, owner, hiddenProjectId))?.id, intake.id);
      const mismatch = { code: "NOT_FOUND" };
      const command = { id: intake.id, expectedVersion: 0 };
      await assert.rejects(getDocumentIntake(intake.id, owner, undefined, null), mismatch);
      await assert.rejects(saveDocumentIntakeReview({ ...command, review: review() }, owner, undefined, null), mismatch);
      await assert.rejects(finalizeDocumentIntake(command, owner, undefined, null), mismatch);
      await assert.rejects(setDocumentIntakeDiscarded(command, true, owner, null), mismatch);
      await assert.rejects(previewDocumentIntakeMatches(intake.id, review(), owner, null), mismatch);
      assert.equal((await getDocumentIntake(intake.id, owner, undefined, hiddenProjectId)).reviewVersion, 0);
    });
  });

  it("T30 concurrent tabs prepare and confirm one intake regardless of UUID casing", async () => {
    const key = "ab" + randomUUID().slice(2), batch = "cd" + randomUUID().slice(2);
    const [first, second] = await Promise.all([
      prepareDocumentIntake({ idempotencyKey: key.toUpperCase(), batchKey: batch.toUpperCase() }, owner),
      prepareDocumentIntake({ idempotencyKey: key, batchKey: batch }, colleague),
    ]);
    assert.equal(first.id, second.id);
    const stored = await prisma.documentIntakeItem.findUniqueOrThrow({ where: { id: first.id } });
    assert.equal(stored.idempotencyKey, key);
    assert.equal(stored.batchKey, batch);
    const recovered = await recoverDocumentIntake(key.toUpperCase(), owner, null);
    assert.equal(recovered?.id, first.id);
    assert.equal(await recoverDocumentIntake(key.toUpperCase(), otherOwner, null), null);
    assert.equal(await recoverDocumentIntake(key.toUpperCase(), owner, hiddenProjectId), null);
    await assert.rejects(prepareDocumentIntake({ idempotencyKey: key.toUpperCase(), batchKey: batch }, otherOwner), { code: "CONFLICT" });
    await assert.rejects(prepareDocumentIntake({ idempotencyKey: key.toUpperCase(), batchKey: batch, projectId: hiddenProjectId }, owner), { code: "CONFLICT" });
    const saved = await saveDocumentIntakeReview({ id: first.id, expectedVersion: 0, review: review() }, owner);
    const command = { id: first.id, expectedVersion: saved.reviewVersion };
    const [a, b] = await Promise.all([finalizeDocumentIntake(command, owner), finalizeDocumentIntake(command, colleague)]);
    assert.equal(a.invoiceId, b.invoiceId);
    assert.notEqual(a.replayed, b.replayed);
    assert.equal((await recoverDocumentIntake(key.toUpperCase(), colleague))?.resultInvoiceId, a.invoiceId);
    assert.equal((await finalizeDocumentIntake(command, owner)).invoiceId, a.invoiceId);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: first.id, action: "document_intake.finalized" } }), 1);
    assert.equal(await prisma.documentIntakeItem.count({ where: { tenantId, idempotencyKey: { equals: key, mode: "insensitive" } } }), 1);
    assert.equal(await prisma.payable.count({ where: { tenantId, supplierInvoiceId: a.invoiceId } }), 0);
  });

  it("T30 mixed-case historical keys and batches replay without rewriting or guessing an ambiguous result", async () => {
    const key = "aB" + randomUUID().slice(2), batchKey = "cD" + randomUUID().slice(2);
    const legacy = await prisma.documentIntakeItem.create({ data: {
      tenantId, companyId, idempotencyKey: key, batchKey, createdBy: owner.actorUserId, updatedBy: owner.actorUserId,
    } });
    const retry = { idempotencyKey: key.toLowerCase(), batchKey: batchKey.toUpperCase() };
    assert.equal((await prepareDocumentIntake(retry, owner)).id, legacy.id);
    assert.equal((await recoverDocumentIntake(key.toUpperCase(), owner, null))?.id, legacy.id);
    assert.deepEqual((await listDocumentIntakes(owner, { batchKey: batchKey.toLowerCase() })).data.map(item => item.id), [legacy.id]);
    assert.equal((await prisma.documentIntakeItem.findUniqueOrThrow({ where: { id: legacy.id } })).idempotencyKey, key);
    const saved = await saveDocumentIntakeReview({ id: legacy.id, expectedVersion: 0, review: review() }, owner);
    const draft = await finalizeDocumentIntake({ id: legacy.id, expectedVersion: saved.reviewVersion }, owner);
    const duplicate = await prisma.documentIntakeItem.create({ data: {
      tenantId, companyId, idempotencyKey: key.toUpperCase(), batchKey, createdBy: owner.actorUserId, updatedBy: owner.actorUserId,
    } });
    await assert.rejects(prepareDocumentIntake(retry, owner), { code: "CONFLICT" });
    await assert.rejects(recoverDocumentIntake(key, owner), { code: "CONFLICT" });
    const again = await saveDocumentIntakeReview({ id: duplicate.id, expectedVersion: 0, review: review() }, owner);
    await assert.rejects(finalizeDocumentIntake({ id: duplicate.id, expectedVersion: again.reviewVersion }, owner), { code: "CONFLICT" });
    assert.equal((await finalizeDocumentIntake({ id: legacy.id, expectedVersion: saved.reviewVersion }, owner)).invoiceId, draft.invoiceId);
    assert.equal((await getDocumentIntake(duplicate.id, owner)).resultInvoiceId, null);
  });

  it("T30 racing companies never claim each other's intake or create a second entry", async () => {
    const key = "ab" + randomUUID().slice(2);
    const results = await Promise.allSettled([prepareDocumentIntake({ idempotencyKey: key }, owner),
      prepareDocumentIntake({ idempotencyKey: key.toUpperCase() }, otherOwner)]);
    const winner = results.find(result => result.status === "fulfilled");
    const denied = results.find(result => result.status === "rejected");
    assert.ok(winner && denied);
    assert.equal(denied.reason.code, "CONFLICT");
    const [a, b] = await Promise.all([recoverDocumentIntake(key.toUpperCase(), owner), recoverDocumentIntake(key, otherOwner)]);
    assert.equal(a?.id, results[0].status === "fulfilled" ? winner.value.id : undefined);
    assert.equal(b?.id, results[1].status === "fulfilled" ? winner.value.id : undefined);
  });

  it("concurrent prepare and cross-device recovery preserve one immutable intent", async () => {
    const input = { idempotencyKey: randomUUID(), batchKey: randomUUID() };
    const [one, two] = await Promise.all([prepareDocumentIntake(input, owner), prepareDocumentIntake(input, colleague)]);
    assert.equal(one.id, two.id);
    assert.equal((await recoverDocumentIntake(input.idempotencyKey, colleague))?.id, one.id);
    await assert.rejects(prepareDocumentIntake({ ...input, batchKey: randomUUID() }, owner), { code: "CONFLICT" });
    await assert.rejects(prepareDocumentIntake(input, otherOwner), { code: "CONFLICT" });
    await assert.rejects(getDocumentIntake(one.id, { ...owner, tenantId: randomUUID() }), { code: "NOT_FOUND" });
    await assert.rejects(getDocumentIntake(one.id, otherOwner), { code: "NOT_FOUND" });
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
