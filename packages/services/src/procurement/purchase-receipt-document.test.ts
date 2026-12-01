import { AiQuotaError } from "../ai/ai-quota-policy";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeAiProvider, type PurchaseReceiptDocumentExtraction } from "@bloqer/ai";
import { ServiceError, type ServiceContext } from "../types";
import { buildPurchaseReceiptDocumentPreview, previewPurchaseReceiptDocument } from "./purchase-receipt-document.service";

const fields: PurchaseReceiptDocumentExtraction = { documentKind: "DELIVERY_NOTE", supplierName: "Fixture", documentNumber: "R-1", receiptDate: null,
  lines: [{ description: "Material", quantity: "2.0000", unit: "un" }, { description: "Dudoso", quantity: null, unit: null }] };
const ctx: ServiceContext = { tenantId: "tenant", companyId: "company", actorUserId: "user", roles: ["OWNER"] };
const projectId = "00000000-0000-4000-8000-000000000001", purchaseOrderId = "00000000-0000-4000-8000-000000000002";
const input = { projectId, purchaseOrderId, mimeType: "application/pdf", bytes: new Uint8Array(Buffer.from("%PDF-1.7 fixture")) };
function fixture() {
  let calls = 0;
  const provider = createFakeAiProvider(); provider.capabilities.supportsVision = true; provider.capabilities.supportsStructuredOutput = true;
  provider.generateResponse = async request => { calls++; assert.equal(request.tools, undefined); return { message: { role: "assistant", content: JSON.stringify(fields) }, finishReason: "stop", usage: {} }; };
  type Deps = NonNullable<Parameters<typeof previewPurchaseReceiptDocument>[2]>;
  const order = { tenantId: ctx.tenantId, companyId: ctx.companyId, projectId, status: "CONFIRMED" } as Awaited<ReturnType<Deps["order"]>>;
  const deps: Deps = { admit: async () => {}, enabled: () => true, module: async () => {},
    order: async (id, scope) => { assert.equal(id, purchaseOrderId); assert.equal(scope, ctx); return order; },
    company: async (id, tenantId) => { assert.equal(id, order.companyId); assert.equal(tenantId, ctx.tenantId); return id; },
    project: async (id, scope) => { assert.equal(id, projectId); assert.equal(scope.companyId, order.companyId); return { id, tenantId: ctx.tenantId, companyId: ctx.companyId!, status: "ACTIVE", country: "AR" }; },
    sniff: async () => {}, provider: () => provider, config: () => ({ enabled: true, providerId: "fake", model: "test", timeoutMs: 5000, maxToolCalls: 0, maxAgentTurns: 1, maxOutputTokens: 6000 }) };
  return { deps, order, calls: () => calls };
}

test("receipt evidence retains unknown date/quantity, blocks other documents and validates Decimal quantities again", () => {
  const preview = buildPurchaseReceiptDocumentPreview(fields);
  assert.equal(preview.receiptDate, null); assert.equal(preview.lines[1]!.quantity, null);
  assert.equal(preview.lines[0]!.quantity, "2.0000"); assert.equal(preview.lines.length, 2);
  assert.equal(preview.blockingReasons.length, 0); assert.ok(preview.warnings.some(warning => warning.includes("campo quedará vacío")));
  for (const documentKind of [null, "OTHER"] as const) assert.ok(buildPurchaseReceiptDocumentPreview({ ...fields, documentKind }).blockingReasons.length);
  assert.ok(buildPurchaseReceiptDocumentPreview({ ...fields, lines: [] }).blockingReasons.length);
  for (const quantity of ["-1", "NaN", "Infinity", "1e3", "0.00001"]) assert.throws(() => buildPurchaseReceiptDocumentPreview({ ...fields, lines: [{ ...fields.lines[0]!, quantity }] }));
  assert.ok(buildPurchaseReceiptDocumentPreview({ ...fields, lines: [{ ...fields.lines[0]!, quantity: "0" }] }).warnings.some(warning => warning.includes("cantidad cero")));
});

test("receipt preview checks session, role, module, tenant/company/project and receivable state before sending a file", async () => {
  const f = fixture();
  await assert.rejects(previewPurchaseReceiptDocument(input, ctx, { ...f.deps, enabled: () => false }));
  await assert.rejects(previewPurchaseReceiptDocument(input, { ...ctx, actorUserId: "" }, f.deps));
  await assert.rejects(previewPurchaseReceiptDocument(input, { ...ctx, roles: ["VIEWER"] }, f.deps));
  await assert.rejects(previewPurchaseReceiptDocument({ ...input, purchaseOrderId: "bad" }, ctx, f.deps));
  for (const boundary of ["module", "order", "company", "project"] as const) await assert.rejects(previewPurchaseReceiptDocument(input, ctx, { ...f.deps, [boundary]: async () => { throw new ServiceError("FORBIDDEN", "Denied"); } }));
  await assert.rejects(previewPurchaseReceiptDocument(input, ctx, { ...f.deps, company: async () => null }));
  for (const field of ["tenantId", "companyId", "projectId"] as const) {
    const original = f.order[field]; f.order[field] = "foreign";
    await assert.rejects(previewPurchaseReceiptDocument(input, ctx, f.deps)); f.order[field] = original;
  }
  for (const status of ["DRAFT", "APPROVED", "RECEIVED", "CANCELLED"] as const) {
    f.order.status = status; await assert.rejects(previewPurchaseReceiptDocument(input, ctx, f.deps));
  }
  assert.equal(f.calls(), 0);
  for (const status of ["CONFIRMED", "PARTIALLY_RECEIVED"] as const) {
    f.order.status = status; assert.equal((await previewPurchaseReceiptDocument(input, ctx, f.deps)).receiptDate, null);
  }
  assert.equal(f.calls(), 2);
});

test("receipt preview rejects unsupported MIME, oversize, sniff mismatch and abort before provider use", async () => {
  const f = fixture();
  for (const override of [{ mimeType: "text/html" }, { bytes: new Uint8Array() }, { bytes: new Uint8Array(3 * 1024 * 1024 + 1) }, { signal: AbortSignal.abort() }]) await assert.rejects(previewPurchaseReceiptDocument({ ...input, ...override }, ctx, f.deps));
  await assert.rejects(previewPurchaseReceiptDocument(input, ctx, { ...f.deps, sniff: async () => { throw new ServiceError("VALIDATION", "Mismatch"); } }));
  assert.equal(f.calls(), 0);
});

test("invalid inputs do not consume quota and shared denial prevents provider work", async () => {
  const f = fixture(); let admissions = 0;
  f.deps.admit = async () => { admissions++; throw new AiQuotaError(10); };
  await assert.rejects(previewPurchaseReceiptDocument({ ...input, bytes: new Uint8Array() }, ctx, f.deps), { code: "VALIDATION" });
  assert.equal(admissions, 0);
  await assert.rejects(previewPurchaseReceiptDocument(input, ctx, f.deps), { code: "AI_QUOTA_EXCEEDED" });
  assert.equal(admissions, 1); assert.equal(f.calls(), 0);
});
