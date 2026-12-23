import assert from "node:assert/strict";
import { test } from "node:test";
import { canRemoveStaged, receiptStorageKey } from "./whatsapp-invoice-staging";

const now = new Date();
const scope = { tenantId: "tenant", companyId: "company", projectId: "site" };
const sha256 = "a".repeat(64);
const media = { mimeType: "application/pdf", sizeBytes: 2048 };
const receipt = {
  ...scope, ...media, sha256, id: "receipt", linkId: "link", userId: "owner", connectionId: "connection",
  mediaId: "123", providerMessageId: "message", payloadHash: "b".repeat(64), intakeId: "intake",
  createdAt: now, updatedAt: now, occurredAt: now, storedAt: now, discardedAt: null, finalizedAt: null,
  createdBy: "owner", updatedBy: null,
};
const doc = {
  ...scope, ...media, id: "document", contentSha256: sha256, uploadedBy: "owner",
  status: "ACTIVE", storageProvider: "R2", storageKey: "tenant/site/document/original.pdf",
  linkedEntityType: "DOCUMENT_INTAKE_ITEM", linkedEntityId: "intake",
} as const;
const item = {
  ...scope, id: "intake", declaredSourceSha256: sha256, createdBy: "owner",
  sourceDocumentId: "document", resultInvoiceId: null, sourceDocument: doc,
};

test("T36 only a committed discard releases an unassigned receipt, with or without storedAt", () => {
  const pending = { ...receipt, intakeId: null, projectId: null, intake: null };
  assert.equal(receiptStorageKey(pending), "tenant/whatsapp-invoices/company/link/receipt");
  for (const row of [pending, { ...pending, storedAt: null, sizeBytes: null }]) {
    assert.equal(canRemoveStaged(row), false);
    assert.equal(canRemoveStaged({ ...row, discardedAt: now }), true);
    assert.equal(canRemoveStaged({ ...row, discardedAt: now, intakeId: "other" }), false);
  }
});

test("T36 the replacement must be verified, private to the same scope and independent of staging", () => {
  assert.equal(canRemoveStaged({ ...receipt, intake: item }), true);
  for (const changes of [{ tenantId: "other" }, { companyId: "other" }, { projectId: null }, { createdBy: "other" },
    { id: "other" }, { sourceDocumentId: "other" }, { resultInvoiceId: "other" }, { declaredSourceSha256: null }]) {
    assert.equal(canRemoveStaged({ ...receipt, intake: { ...item, ...changes } }), false);
  }
  for (const changes of [{ tenantId: "other" }, { companyId: "other" }, { projectId: null }, { uploadedBy: "other" },
    { status: "UPLOADING" as const }, { contentSha256: null }, { storageKey: receiptStorageKey(receipt) },
    { storageKey: "tenant/site/other/original.pdf" }, { linkedEntityId: "other" }, { sizeBytes: 8 }]) {
    assert.equal(canRemoveStaged({ ...receipt, intake: { ...item, sourceDocument: { ...doc, ...changes } } }), false);
  }
  assert.equal(canRemoveStaged({ ...receipt, finalizedAt: now, intake: { ...item, resultInvoiceId: "invoice",
    sourceDocument: { ...doc, linkedEntityType: "SUPPLIER_INVOICE", linkedEntityId: "invoice", status: "ARCHIVED" } } }), true);
});
