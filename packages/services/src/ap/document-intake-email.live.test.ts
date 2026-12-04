import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it, mock } from "node:test";
import { prisma } from "@bloqer/database";
import { DOCUMENT_INTAKE_MAX_BYTES, type DocumentIntakeReview } from "@bloqer/validators";
import { handleDocumentIntakeEmailWebhook } from "../communications/document-intake-email-webhook-http";
import { archiveDocument, getDocumentFileBytes, restoreDocument } from "../documents/document.service";
import { extractPdfSearchPages } from "../documents/extract-pdf-pages";
import { assertAuditDatabaseIdentity } from "../testing/audit-fixture";
import { withSyntheticStorageObjects } from "../testing/storage-signing-fixture";
import type { ServiceContext } from "../types";
import { assertDocumentIntakeEmailRoute } from "./document-intake-email-access";
import { getCompletedDocumentIntakeEmailAttachment, InvalidDocumentIntakeEmailOriginal, receiveDocumentIntakeEmailAttachment } from "./document-intake-email.service";
import { finalizeDocumentIntake, getDocumentIntake, listDocumentIntakes, prepareDocumentIntake, saveDocumentIntakeReview, setDocumentIntakeDiscarded } from "./document-intake.service";

const tenantId = randomUUID(), companyA = randomUUID(), companyB = randomUUID(), supplierId = randomUUID();
const routeA = { tenantId, companyId: companyA, actorUserId: randomUUID() };
const routeB = { tenantId, companyId: companyB, actorUserId: randomUUID() };
const operator: ServiceContext = { tenantId, companyId: companyA, actorUserId: randomUUID(), roles: ["FINANCE"] };
const users = [routeA.actorUserId, routeB.actorUserId, operator.actorUserId];

// One-page output of the synthetic invoice fixture in packages/ai/evals.
const originalPdf = Buffer.from(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>
endobj
4 0 obj
<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>
endobj
5 0 obj
<< /Length 250 >>
stream
BT /F1 12 Tf 40 800 Td
(BLOQER DEMO - INGRESO DOCUMENTAL) Tj
0 -24 Td (ORIGINAL SINTETICO - SIN VALIDEZ FISCAL) Tj
0 -24 Td (Proveedor de prueba - Factura C 0001-00001001) Tj
0 -24 Td (Detalle: 1 insumo de muestra) Tj
0 -24 Td (Total: ARS 1,01) Tj
ET
endstream
endobj
xref
0 6
0000000000 65535 f\x20
0000000009 00000 n\x20
0000000058 00000 n\x20
0000000115 00000 n\x20
0000000241 00000 n\x20
0000000311 00000 n\x20
trailer
<< /Size 6 /Root 1 0 R >>
startxref
612
%%EOF
`, "ascii");

function syntheticAttachment() {
  return { emailId: randomUUID(), attachmentId: randomUUID(), originalFileName: "original sintético.pdf", mimeType: "application/pdf" as const,
    bytes: originalPdf };
}

async function withLocalObjects(run: (afterNextPut: (callback: () => Promise<void>) => void) => Promise<void>) {
  await withSyntheticStorageObjects(async objects => {
    let afterPut: (() => Promise<void>) | null = null;
    const stub = mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      assert.match(url.hostname, /\.r2\.cloudflarestorage\.com$/);
      assert.equal(init?.method, "PUT");
      assert.equal(init?.redirect, "error");
      assert.ok(init.body instanceof Uint8Array);
      const headers = new Headers(init.headers);
      assert.equal(headers.get("if-none-match"), "*");
      assert.equal(headers.get("content-length"), String(init.body.byteLength));
      assert.equal(headers.get("content-type"), "application/pdf");
      const signed = url.searchParams.get("X-Amz-SignedHeaders")?.split(";");
      for (const name of ["content-type", "content-length", "if-none-match"]) assert.ok(signed?.includes(name));
      const segments = url.pathname.split("/").map(decodeURIComponent);
      const start = segments.indexOf(tenantId);
      assert.ok(start >= 1);
      const key = segments.slice(start).join("/");
      if (objects.has(key)) return new Response(null, { status: 412 });
      objects.set(key, Buffer.from(init.body));
      const callback = afterPut;
      afterPut = null;
      await callback?.();
      return new Response(null, { status: 200 });
    });
    try { await run(callback => { afterPut = callback; }); }
    finally { stub.mock.restore(); }
  });
}

function financialCounts() {
  const where = { tenantId };
  return Promise.all([prisma.supplierInvoice.count({ where }), prisma.payable.count({ where }), prisma.payment.count({ where }),
    prisma.accountMovement.count({ where }), prisma.journalEntry.count({ where }), prisma.stockMovement.count({ where })]);
}

function signedRequest(body: string, secret: Buffer) {
  const id = randomUUID(), timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secret).update([id, timestamp, body].join(".")).digest("base64");
  return new Request("https://demo.example.invalid/api/integrations/document-intake/email", { method: "POST", body,
    headers: { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": "v1," + signature } });
}

describe("I1 inbound email stages durable originals in corporate AP on disposable SQL", { skip: process.env.BLOQER_AUDIT_LIVE !== "1", concurrency: false }, () => {
  let verified = false;
  before(async () => {
    for (const raw of [process.env.DATABASE_URL, process.env.DIRECT_URL]) assert.equal(new URL(raw!).hostname, "127.0.0.1");
    await assertAuditDatabaseIdentity(prisma);
    verified = true;
    await prisma.tenant.create({ data: { id: tenantId, name: "Synthetic email intake", slug: "qa-email-" + tenantId } });
    await prisma.company.createMany({ data: [companyA, companyB].map(id => ({ id, tenantId, name: "Synthetic email receiving company", country: "AR" })) });
    await prisma.user.createMany({ data: users.map(id => ({ id, status: "ACTIVE", email: id + "@example.invalid" })) });
    await prisma.userMembership.createMany({ data: [routeA, routeB, operator].map(({ actorUserId, companyId }) =>
      ({ tenantId, userId: actorUserId, companyId, status: "ACTIVE", roles: ["FINANCE"] })) });
    await prisma.contact.create({ data: { id: supplierId, tenantId, legalName: "Synthetic email supplier", country: "AR", taxIdType: "CUIT", taxId: "30123456789" } });
    await prisma.contactRole.create({ data: { contactId: supplierId, tenantId, role: "SUPPLIER" } });
  });
  after(async () => {
    try {
      if (verified) await prisma.$transaction(async tx => {
        const where = { tenantId };
        await tx.notification.deleteMany({ where });
        await tx.auditLog.deleteMany({ where });
        await tx.documentIntakeItem.deleteMany({ where });
        await tx.documentAttachment.deleteMany({ where });
        await tx.supplierInvoiceLine.deleteMany({ where: { invoice: { tenantId } } });
        await tx.supplierInvoice.deleteMany({ where });
        await tx.contactRole.deleteMany({ where });
        await tx.contact.deleteMany({ where });
        await tx.userMembership.deleteMany({ where });
        await tx.company.deleteMany({ where });
        await tx.tenant.deleteMany({ where: { id: tenantId } });
        await tx.user.deleteMany({ where: { id: { in: users } } });
      });
    } finally { await prisma.$disconnect(); }
  });

  it("signed delivery stages available originals while another download retries; replay skips completed originals", async () => {
    await withLocalObjects(async () => {
      const file = syntheticAttachment(), malformedId = randomUUID(), delayedId = randomUUID();
      // This PNG has the leading magic expected by the provider, but its remaining bytes do not identify a PNG.
      const truncated = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
      const parts = [{ id: delayedId, filename: "diferido.pdf", content_type: file.mimeType },
        { id: malformedId, filename: "truncado.png", content_type: "image/png" },
        { id: file.attachmentId, filename: file.originalFileName, content_type: file.mimeType }];
      const to = "ingresos-a@demo.example.invalid";
      const secret = randomBytes(32);
      const body = JSON.stringify({ type: "email.received", data: { email_id: file.emailId, message_id: "<replay@demo.example.invalid>",
        created_at: new Date().toISOString(), to: [to], cc: [], bcc: [], attachments: parts.map(part => ({ ...part, content_disposition: "attachment" })) } });
      let originalsDownloaded = 0;
      let delayedAvailable = false;
      const dependencies = { getConfig: () => ({ signingSecret: "whsec_" + secret.toString("base64"), apiKey: "synthetic-fixture-only", routes: [{ ...routeA, address: to }] }),
        fetchImpl: async (input: URL | string | Request, init?: RequestInit) => {
          const url = new URL(input instanceof Request ? input.url : input);
          const part = parts.find(one => url.pathname.endsWith("/" + one.id));
          assert.ok(part);
          const bytes = part.id === malformedId ? truncated : file.bytes;
          if (url.hostname === "api.resend.com") {
            assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic-fixture-only");
            if (part.id === delayedId && !delayedAvailable) return new Response(null, { status: 503 });
            return Response.json({ object: "attachment", ...part, size: bytes.length, download_url: "https://original.example.invalid/" + part.id });
          }
          assert.equal(url.hostname, "original.example.invalid");
          assert.equal(new Headers(init?.headers).has("authorization"), false);
          if (part.id === file.attachmentId) originalsDownloaded++;
          return new Response(new Uint8Array(bytes));
        } };
      const before = await financialCounts();
      const partial = await handleDocumentIntakeEmailWebhook(signedRequest(body, secret), dependencies);
      assert.equal(partial.status, 503);
      assert.equal(partial.headers.get("Retry-After"), "60");
      assert.equal(await getCompletedDocumentIntakeEmailAttachment(routeA, file.emailId, delayedId), null);
      assert.equal((await getCompletedDocumentIntakeEmailAttachment(routeA, file.emailId, file.attachmentId))?.disposition, "received");
      delayedAvailable = true;
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await handleDocumentIntakeEmailWebhook(signedRequest(body, secret), dependencies);
        assert.equal(response.status, 204);
        assert.equal(await response.text(), "");
      }
      assert.equal(originalsDownloaded, 1);
      assert.equal((await getCompletedDocumentIntakeEmailAttachment(routeA, file.emailId, delayedId))?.disposition, "received");
      const receipt = await getCompletedDocumentIntakeEmailAttachment(routeA, file.emailId, file.attachmentId);
      assert.equal(receipt?.disposition, "received");
      assert.equal(await getCompletedDocumentIntakeEmailAttachment(routeA, file.emailId, malformedId), null);
      const inbox = await listDocumentIntakes(operator, { projectId: null, filter: "pending" });
      const intake = inbox.data.find(row => row.id === receipt?.intakeId);
      assert.ok(intake?.source?.verified);
      assert.equal(intake.hasReview, false);
      assert.equal(intake.resultInvoiceId, null);
      const original = await getDocumentFileBytes(intake.source.id, operator);
      assert.equal(original.originalFileName, file.originalFileName);
      assert.deepEqual(original.body, file.bytes);
      const pages = await extractPdfSearchPages(original.body);
      assert.equal(pages.length, 1);
      assert.match(pages[0]!, /ORIGINAL SINTETICO - SIN VALIDEZ FISCAL/);
      assert.match(pages[0]!, /Total: ARS 1,01/);
      const audit = await prisma.auditLog.findMany({ where: { tenantId, entityId: intake.id, action: "document_intake.created" } });
      assert.equal(audit.length, 1);
      assert.equal(audit[0]?.actorUserId, routeA.actorUserId);
      assert.equal((audit[0]?.after as { origin?: string }).origin, "EMAIL");
      assert.equal(JSON.stringify(audit[0]?.after).includes("replay@"), false);
      assert.deepEqual(await financialCounts(), before);
    });
  });

  it("conditional storage handles a lost response, concurrent deliveries and separate company aliases with identical provider IDs", async () => {
    await withLocalObjects(async afterNextPut => {
      const file = syntheticAttachment();
      afterNextPut(async () => { throw new Error("Lost synthetic PUT response"); });
      await assert.rejects(receiveDocumentIntakeEmailAttachment(routeA, file), /Reintentá la entrega/);
      assert.equal(await getCompletedDocumentIntakeEmailAttachment(routeA, file.emailId, file.attachmentId), null);
      const [first, second, other] = await Promise.all([
        receiveDocumentIntakeEmailAttachment(routeA, file),
        receiveDocumentIntakeEmailAttachment(routeA, { ...file, emailId: file.emailId.toUpperCase(), attachmentId: file.attachmentId.toUpperCase() }),
        receiveDocumentIntakeEmailAttachment(routeB, file),
      ]);
      assert.deepEqual(first, second);
      assert.equal(first.disposition, "received");
      assert.notEqual(first.intakeId, other.intakeId);
      assert.notEqual(first.documentId, other.documentId);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: first.documentId, action: "document.upload_confirmed" } }), 1);
      assert.equal(await prisma.auditLog.count({ where: { tenantId, entityId: first.intakeId, action: "document_intake.created" } }), 1);
      const otherInbox = await listDocumentIntakes({ ...routeB, roles: ["FINANCE"] });
      assert.ok(otherInbox.data.some(row => row.id === other.intakeId));
      assert.ok(otherInbox.data.every(row => row.id !== first.intakeId));
      await assert.rejects(getDocumentIntake(other.intakeId, operator), { code: "NOT_FOUND" });
      await assert.rejects(receiveDocumentIntakeEmailAttachment(routeA, { ...file, bytes: Buffer.from(file.bytes.toString().replace("ORIGINAL", "OTHERPDF")) }), { code: "CONFLICT" });
      await assert.rejects(receiveDocumentIntakeEmailAttachment(routeA, { ...file, originalFileName: "different.pdf" }), { code: "CONFLICT" });
      const savedDoc = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: first.documentId } });
      assert.equal(savedDoc.contentSha256, createHash("sha256").update(file.bytes).digest("hex"));
    });
  });

  it("revalidates actor, membership, company, tenant and AP; revoking privileges after PUT prevents its confirmation", async () => {
    const file = syntheticAttachment();
    const where = { userId_tenantId: { userId: routeA.actorUserId, tenantId } };
    await assert.rejects(assertDocumentIntakeEmailRoute({ ...routeA, actorUserId: "" }), { code: "FORBIDDEN" });
    await assert.rejects(assertDocumentIntakeEmailRoute({ ...routeB, actorUserId: routeA.actorUserId }), { code: "FORBIDDEN" });
    await assert.rejects(assertDocumentIntakeEmailRoute({ ...routeA, tenantId: randomUUID() }), { code: "FORBIDDEN" });
    await prisma.userMembership.update({ where, data: { companyId: null } });
    try {
      await assert.rejects(assertDocumentIntakeEmailRoute(routeA), { code: "FORBIDDEN" });
      await prisma.company.update({ where: { id: companyB }, data: { status: "INACTIVE" } });
      try { await assertDocumentIntakeEmailRoute(routeA); await assert.rejects(assertDocumentIntakeEmailRoute(routeB), { code: "FORBIDDEN" }); }
      finally { await prisma.company.update({ where: { id: companyB }, data: { status: "ACTIVE" } }); }
    } finally { await prisma.userMembership.update({ where, data: { companyId: companyA } }); }
    await prisma.user.update({ where: { id: routeA.actorUserId }, data: { status: "INACTIVE" } });
    try { await assert.rejects(assertDocumentIntakeEmailRoute(routeA), { code: "FORBIDDEN" }); }
    finally { await prisma.user.update({ where: { id: routeA.actorUserId }, data: { status: "ACTIVE" } }); }
    await prisma.userMembership.update({ where, data: { roles: ["PROJECT_FINANCE"] } });
    try { await assert.rejects(receiveDocumentIntakeEmailAttachment(routeA, file), { code: "FORBIDDEN" }); }
    finally { await prisma.userMembership.update({ where, data: { roles: ["FINANCE"] } }); }
    await prisma.tenant.update({ where: { id: tenantId }, data: { status: "SUSPENDED" } });
    try { await assert.rejects(assertDocumentIntakeEmailRoute(routeA), { code: "FORBIDDEN" }); }
    finally { await prisma.tenant.update({ where: { id: tenantId }, data: { status: "ACTIVE" } }); }
    const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "AP", isEnabled: false } });
    try { await assert.rejects(receiveDocumentIntakeEmailAttachment(routeA, file), { code: "FORBIDDEN" }); }
    finally { await prisma.tenantModuleSetting.delete({ where: { id: gate.id } }); }
    await withLocalObjects(async afterNextPut => {
      const whereDoc = { tenantId, companyId: companyA, originalFileName: "revocado.pdf" };
      const attachment = { ...file, originalFileName: whereDoc.originalFileName };
      afterNextPut(async () => { await prisma.userMembership.update({ where, data: { status: "INACTIVE" } }); });
      try {
        await assert.rejects(receiveDocumentIntakeEmailAttachment(routeA, attachment), { code: "FORBIDDEN" });
        assert.equal((await prisma.documentAttachment.findFirstOrThrow({ where: whereDoc })).status, "UPLOADING");
      } finally { await prisma.userMembership.update({ where, data: { status: "ACTIVE" } }); }
      const resumed = await receiveDocumentIntakeEmailAttachment({ ...routeA, actorUserId: operator.actorUserId }, attachment);
      assert.equal(resumed.disposition, "received");
      assert.equal(await prisma.notification.count({ where: { tenantId, linkedEntityType: "DOCUMENT_INTAKE_ITEM", linkedEntityId: resumed.intakeId } }), 0);
    });
  });

  it("respects human archival, discard and finalization and preserves the immutable original after replay", async () => {
    await withLocalObjects(async () => {
      const discardedFile = syntheticAttachment();
      const first = await receiveDocumentIntakeEmailAttachment(routeA, discardedFile);
      await setDocumentIntakeDiscarded({ id: first.intakeId, expectedVersion: 0 }, true, operator);
      const discarded = { ...first, disposition: "discarded" };
      assert.deepEqual(await receiveDocumentIntakeEmailAttachment(routeA, discardedFile), discarded);
      assert.deepEqual(await getCompletedDocumentIntakeEmailAttachment(routeA, discardedFile.emailId, discardedFile.attachmentId), discarded);

      const file = syntheticAttachment();
      const second = await receiveDocumentIntakeEmailAttachment(routeA, file);
      await archiveDocument(second.documentId, operator);
      assert.deepEqual(await getCompletedDocumentIntakeEmailAttachment(routeA, file.emailId, file.attachmentId), second);
      assert.deepEqual(await receiveDocumentIntakeEmailAttachment(routeA, file), second);
      assert.equal((await prisma.documentAttachment.findUniqueOrThrow({ where: { id: second.documentId } })).status, "ARCHIVED");
      await restoreDocument(second.documentId, operator);
      const review: DocumentIntakeReview = { version: 1, invoice: { supplierContactId: supplierId, issueDate: "2026-11-30", dueDate: "2026-12-30",
        invoiceLetter: "C", pricesIncludeTax: false, iibbPerceptionRate: "0", purchaseOrderId: null, notes: "Cargada por el operador de prueba",
        lines: [{ description: "SYNTHETIC / SIN VALIDEZ FISCAL", quantity: "1", unitPrice: "1.01", taxRate: "0", discountPct: "0", costType: "MATERIAL" }] },
        fiscalReference: { text: "ORIGINAL SINTÉTICO", issuerCuit: "30-12345678-9", pointOfSale: "1", voucherNumber: "1001", confirmed: true } };
      const saved = await saveDocumentIntakeReview({ id: second.intakeId, expectedVersion: 0, review }, operator);
      const finalized = await finalizeDocumentIntake({ id: second.intakeId, expectedVersion: saved.reviewVersion }, operator);
      const counts = await financialCounts();
      const replay = { ...second, disposition: "finalized" };
      assert.deepEqual(await getCompletedDocumentIntakeEmailAttachment(routeA, file.emailId, file.attachmentId), replay);
      assert.deepEqual(await receiveDocumentIntakeEmailAttachment(routeA, file), replay);
      const doc = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: second.documentId } });
      assert.equal(doc.linkedEntityType, "SUPPLIER_INVOICE");
      assert.equal(doc.linkedEntityId, finalized.invoiceId);
      assert.deepEqual((await getDocumentFileBytes(second.documentId, operator)).body, file.bytes);
      assert.deepEqual(await financialCounts(), counts);
    });
  });

  it("rejects invalid inputs before creating the intake and keeps manual origin separate", async () => {
    const before = await prisma.documentIntakeItem.count({ where: { tenantId } });
    const file = syntheticAttachment();
    for (const candidate of [{ ...file, mimeType: "image/jpeg" as const }, { ...file, bytes: new Uint8Array() },
      { ...file, bytes: new Uint8Array(DOCUMENT_INTAKE_MAX_BYTES + 1) }, { ...file, originalFileName: "../original.pdf" },
      { ...file, originalFileName: "original.dwg" }]) {
      await assert.rejects(receiveDocumentIntakeEmailAttachment(routeA, candidate), InvalidDocumentIntakeEmailOriginal);
    }
    assert.equal(await prisma.documentIntakeItem.count({ where: { tenantId } }), before);
    const forged = { idempotencyKey: randomUUID(), origin: "EMAIL" };
    await assert.rejects(prepareDocumentIntake(forged, operator), { code: "VALIDATION" });
    const manual = await prepareDocumentIntake({ idempotencyKey: randomUUID() }, operator);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, entityId: manual.id, action: "document_intake.created" } });
    assert.equal((audit.after as { origin?: string }).origin, undefined);
  });
});
