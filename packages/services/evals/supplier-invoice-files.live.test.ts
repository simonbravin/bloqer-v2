import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AiProviderError, createOpenAiProvider, getBloqerAiEnv, isSupplierInvoicePreviewEnabled,
} from "@bloqer/ai";
import { previewSupplierInvoiceDocument } from "../src/ap/supplier-invoice-document-preview.service";
import { invoiceSamples } from "./supplier-invoice-samples";

// Opt-in eval only, outside src. No file arguments, tenant data, SQL, storage or draft creation.
// Only authorization and quota reads are isolated. Use production sniffing, provider,
// response parsing, and AP's comparison with calculated line and header amounts.
test("review one synthetic PDF and one distinct JPEG via the configured invoice reader", { timeout: 145_000 }, async t => {
  const env = process.env;
  assert.equal(env.BLOQER_AI_LIVE, "1", "Explicit live evaluation required");
  assert.ok(!env.CI && !env.VERCEL && env.APP_ENV === "test" && env.NODE_ENV !== "production");
  assert.ok(!env.OPENAI_BASE_URL && !env.BLOQER_AI_BASE_URL && !env.OPENAI_LOG);
  assert.ok(isSupplierInvoicePreviewEnabled());
  const config = getBloqerAiEnv();
  assert.ok(config.openaiApiKey && config.providerId === "openai" && env.BLOQER_AI_MODEL?.trim());
  const provider = createOpenAiProvider({ apiKey: config.openaiApiKey, maxRetries: 0 });
  const ctx = { actorUserId: "demo", companyId: "demo", tenantId: "demo", roles: ["OWNER" as const] };
  const files = await invoiceSamples();
  let requests = 0;
  const generate = provider.generateResponse.bind(provider);
  provider.generateResponse = async request => {
    assert.ok(++requests <= files.length);
    const start = performance.now();
    const response = await generate(request);
    t.diagnostic(JSON.stringify({ model: config.model, ms: Math.round(performance.now() - start),
      inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens }));
    return response;
  };
  const differences: string[] = [];
  for (const file of files) {
    const photo = file.mimeType === "image/jpeg";
    t.diagnostic(file.name);
    const result = await previewSupplierInvoiceDocument({ projectId: null, mimeType: file.mimeType, bytes: file.bytes }, ctx, {
      enabled: isSupplierInvoicePreviewEnabled,
      assertModule: async () => {}, assertProject: async () => assert.fail("unexpected project"),
      resolveCompany: async () => ctx.companyId, assertReader: async () => {}, admit: async () => {},
      config: () => config, provider: () => provider,
    }).catch(error => { throw new Error(error instanceof AiProviderError ? "Reader failed: " + error.code : "Preview failed"); });
    const expected = photo
      ? { letter: "A", supplier: "Cantera Modelo SRL", ref: "0002-00001234", issue: "2026-12-16", due: "2026-12-30",
          description: "Arena lavada", qty: "3", price: "12500", rate: "21", net: "37500", tax: "7875", total: "45375" }
      : { letter: "C", supplier: "Proveedor Demo Piloto", ref: "0001-00000042", issue: "2026-11-20", due: "2026-12-20",
          description: "Insumo demo", qty: "2", price: "100", rate: "0", net: "200", tax: "0", total: "200" };
    const line = result.lines[0];
    const failed: string[] = [];
    const compare = (field: string, actual: unknown, reference: unknown) => {
      if (actual !== reference) failed.push(field);
    };
    compare("canApply", result.canApply, true);
    compare("kind", result.documentKind, "INVOICE");
    compare("letter", result.invoiceLetter, expected.letter);
    compare("supplier", result.supplierName, expected.supplier);
    compare("taxId", result.supplierTaxId, null);
    compare("reference", result.fiscalReference, expected.ref);
    compare("issue", result.issueDate, expected.issue);
    compare("due", result.dueDate, expected.due);
    compare("currency", result.currency, "ARS");
    compare("pricesIncludeTax", result.pricesIncludeTax, false);
    compare("lineCount", result.lines.length, 1);
    compare("description", line?.description, expected.description);
    for (const [label, value, reference] of [
      ["quantity", line?.quantity, expected.qty], ["price", line?.unitPrice, expected.price],
      ["taxRate", line?.taxRate, expected.rate], ["discount", line?.discountPercent, "0"],
      ["subtotal", result.subtotal, expected.net], ["tax", result.taxTotal, expected.tax],
      ["iibbRate", result.iibbPerceptionRate, "0"], ["iibb", result.iibbPerceptionAmount, "0"],
      ["total", result.total, expected.total],
    ] as const) compare(label, value?.replace(/\.0+$/, ""), reference);
    t.diagnostic(JSON.stringify({ file: file.name, differences: failed, warnings: result.reviewReasons.length }));
    differences.push(...failed.map(label => file.name + " / " + label));
  }
  assert.equal(requests, 2);
  assert.deepEqual(differences, []);
});
