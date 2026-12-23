import { AiQuotaError } from "../ai/ai-quota-policy";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFakeAiProvider, type SupplierInvoiceDocumentExtraction } from "@bloqer/ai";
import { ServiceError, type ServiceContext } from "../types";
import { buildSupplierInvoiceDocumentPreview, previewSupplierInvoiceDocument } from "./supplier-invoice-document-preview.service";

// Entirely synthetic evidence. No database connection, provider network or real document.
const document: SupplierInvoiceDocumentExtraction = {
  documentKind: "INVOICE", supplierName: "Proveedor de prueba", supplierTaxId: null,
  fiscalReference: "FIXTURE-001", invoiceLetter: "A", issueDate: "2026-11-19", dueDate: null,
  currency: "ARS", pricesIncludeTax: false, iibbPerceptionRate: "0", iibbPerceptionAmount: "0.00",
  subtotal: "100.00", taxTotal: "21.00", total: "121.00", hasUnsupportedTaxes: false,
  lines: [{ description: "Material sintético", quantity: "1", unitPrice: "100", taxRate: "21", discountPercent: "0" }],
};
const ctx: ServiceContext = {
  actorUserId: "00000000-0000-0000-0000-000000000001", tenantId: "00000000-0000-0000-0000-000000000002",
  companyId: "00000000-0000-0000-0000-000000000003", roles: ["OWNER"],
};
const projectId = "00000000-0000-0000-0000-000000000004";
const input = { projectId: null, mimeType: "application/pdf", bytes: Buffer.from("%PDF-1.4\nSYNTHETIC FIXTURE ONLY\n%%EOF") };

function fakeDependencies() {
  const calls: string[] = [];
  const provider = createFakeAiProvider({ turns: [{ kind: "text", text: JSON.stringify(document) }] });
  provider.capabilities.supportsVision = true;
  provider.capabilities.supportsStructuredOutput = true;
  const generate = provider.generateResponse;
  provider.generateResponse = async (request) => { calls.push("generate"); return generate(request); };
  return {
    calls,
    admit: async () => {}, enabled: () => true,
    assertModule: async (context: ServiceContext) => { assert.equal(context, ctx); calls.push("module"); },
    assertProject: async (id: string, context: ServiceContext) => {
      assert.equal(id, projectId); assert.equal(context, ctx); calls.push("project");
      return { id, tenantId: ctx.tenantId, companyId: ctx.companyId, country: "AR", status: "ACTIVE" as const };
    },
    resolveCompany: async () => { calls.push("company"); return ctx.companyId!; },
    assertReader: async (_actor: ServiceContext, _site: string | null, review: boolean) => { calls.push(review ? "review" : "reader"); },
    canMatchIssuer: async () => true,
    provider: () => { calls.push("provider"); return provider; },
    config: () => ({ enabled: true, providerId: "fake", model: "fake", timeoutMs: 1_000, maxToolCalls: 1, maxAgentTurns: 1, maxOutputTokens: 1_000 }),
  };
}

describe("ephemeral invoice preview verdict", () => {
  it("accepts fiscal notes and enabled foreign currencies in verified intake and requests manual ratification", () => {
    for (const documentKind of ["INVOICE", "CREDIT_NOTE", "DEBIT_NOTE"] as const) {
      const data = { ...document, documentKind, currency: "USD" };
      const result = buildSupplierInvoiceDocumentPreview(data, true);
      assert.equal(result.canApply, true);
      assert.ok(result.reviewReasons.some(reason => reason.includes("tipo de cambio")));
      assert.equal(result.reviewReasons.some(reason => reason.includes("factura emitida")), documentKind !== "INVOICE");
      assert.equal(buildSupplierInvoiceDocumentPreview(data).canApply, false);
    }
    assert.equal(buildSupplierInvoiceDocumentPreview({ ...document, currency: null }, true).canApply, false);
    assert.equal(buildSupplierInvoiceDocumentPreview({ ...document, documentKind: "OTHER" }, true).canApply, false);
    assert.equal(buildSupplierInvoiceDocumentPreview({ ...document, pricesIncludeTax: null }, true).canApply, false);
    assert.equal(buildSupplierInvoiceDocumentPreview({ ...document, hasUnsupportedTaxes: true }, true).canApply, false);
  });
  it("accepts complete supported evidence, warns about manual payee, due date and fiscal dedupe", () => {
    const preview = buildSupplierInvoiceDocumentPreview(document);
    assert.equal(preview.canApply, true);
    assert.equal(preview.dueDate, null);
    assert.equal(preview.iibbPerceptionRate, "0");
    assert.ok(preview.warnings.some((message) => message.includes("duplicados")));
    assert.ok(preview.reviewReasons.some((message) => message.includes("vencimiento")));
    assert.equal("hasUnsupportedTaxes" in preview, false);
    assert.equal("supplierContactId" in preview, false);
  });

  it("never replaces unknown tax, price basis or discount with defaults", () => {
    const preview = buildSupplierInvoiceDocumentPreview({ ...document, pricesIncludeTax: null,
      iibbPerceptionRate: null, iibbPerceptionAmount: null,
      lines: [{ ...document.lines[0]!, taxRate: null, discountPercent: null }],
    });
    assert.equal(preview.canApply, true);
    assert.equal(preview.iibbPerceptionRate, null);
    assert.equal(preview.lines[0]?.taxRate, null);
    assert.equal(preview.lines[0]?.discountPercent, null);
    assert.equal(preview.blockingReasons.length, 0);
    assert.ok(preview.reviewReasons.length >= 5);
  });

  it("blocks unsupported documents, currency, identified unsupported taxes and empty lines", () => {
    for (const patch of [
      { documentKind: "CREDIT_NOTE" }, { documentKind: "DEBIT_NOTE" }, { documentKind: "OTHER" },
      { currency: "USD" }, { currency: null }, { hasUnsupportedTaxes: true }, { lines: [] },
    ] as Partial<SupplierInvoiceDocumentExtraction>[]) {
      assert.equal(buildSupplierInvoiceDocumentPreview({ ...document, ...patch }).canApply, false);
    }
  });

  it("allows human completion of missing headers and unknown tax presence without inventing them", () => {
    const preview = buildSupplierInvoiceDocumentPreview({ ...document, issueDate: null, invoiceLetter: null, hasUnsupportedTaxes: null });
    assert.equal(preview.canApply, true);
    assert.equal(preview.issueDate, null);
    assert.equal(preview.invoiceLetter, null);
    assert.ok(preview.reviewReasons.some((reason) => reason.includes("otros impuestos")));
  });

  it("missing dates/descriptions/printed amounts cannot hide a verifiable mismatch", () => {
    for (const patch of [
      { issueDate: null, total: "122.00" },
      { invoiceLetter: null, subtotal: "99.00" },
      { total: null, taxTotal: "20.00" },
      { iibbPerceptionRate: null, iibbPerceptionAmount: null, subtotal: "99.00" },
      { lines: [{ ...document.lines[0]!, description: null }], total: "122.00" },
      { lines: [{ ...document.lines[0]!, quantity: null, taxRate: null }], total: "122.00" },
    ] as Partial<SupplierInvoiceDocumentExtraction>[]) {
      assert.equal(buildSupplierInvoiceDocumentPreview({ ...document, ...patch }).canApply, false);
    }
  });

  it("missing printed totals stay missing and require comparison by the user", () => {
    const preview = buildSupplierInvoiceDocumentPreview({ ...document, subtotal: null, taxTotal: null, total: null });
    assert.equal(preview.canApply, true);
    assert.equal(preview.total, null);
    assert.ok(preview.reviewReasons.some((reason) => reason.includes("cotejar el total")));
  });

  it("compares with the AP decimal kernel, allowing one cent only and never balancing", () => {
    const withinTolerance = buildSupplierInvoiceDocumentPreview({ ...document, total: "121.01" });
    assert.equal(withinTolerance.canApply, true);
    assert.ok(withinTolerance.warnings.some((warning) => warning.includes("centavo")));
    const mismatch = buildSupplierInvoiceDocumentPreview({ ...document, total: "121.02" });
    assert.equal(mismatch.canApply, false);
    assert.equal(mismatch.total, "121.02");
    assert.equal(mismatch.lines.length, 1);
    assert.match(mismatch.blockingReasons.join(" "), /total/);
    assert.equal(buildSupplierInvoiceDocumentPreview({ ...document, subtotal: "100.02" }).canApply, false);
    assert.equal(buildSupplierInvoiceDocumentPreview({ ...document, taxTotal: "21.02" }).canApply, false);
    assert.equal(buildSupplierInvoiceDocumentPreview({ ...document, iibbPerceptionAmount: "0.02" }).canApply, false);
  });

  it("uses gross prices and IIBB math when explicitly evidenced", () => {
    const preview = buildSupplierInvoiceDocumentPreview({ ...document, pricesIncludeTax: true,
      iibbPerceptionRate: "3", iibbPerceptionAmount: "3.00", total: "124.00",
      lines: [{ ...document.lines[0]!, unitPrice: "121" }],
    });
    assert.equal(preview.canApply, true);
  });

  it("blocks C/E IVA discrepancies, zero quantity and out-of-range discounts", () => {
    for (const patch of [
      { invoiceLetter: "C" }, { invoiceLetter: "E" },
      { lines: [{ ...document.lines[0]!, quantity: "0" }] },
      { lines: [{ ...document.lines[0]!, discountPercent: "100.01" }] },
    ] as Partial<SupplierInvoiceDocumentExtraction>[]) assert.equal(buildSupplierInvoiceDocumentPreview({ ...document, ...patch }).canApply, false);
  });
});

describe("invoice preview authorization and file boundary (fake only)", () => {
  it("authorizes project and company before calling provider, returns no persistent id", async () => {
    const dependencies = fakeDependencies();
    const preview = await previewSupplierInvoiceDocument({ ...input, projectId }, ctx, dependencies);
    assert.deepEqual(dependencies.calls, ["module", "project", "company", "reader", "reader", "provider", "generate", "reader"]);
    assert.equal(preview.canApply, true);
    assert.equal("id" in preview, false);
  });

  it("matches only after structured extraction and leaves manual review possible if the directory fails", async () => {
    const d = fakeDependencies();
    const matched = await previewSupplierInvoiceDocument(input, ctx, { ...d, matchIssuer: async (source, project, scope) => {
      assert.deepEqual(d.calls.slice(-2), ["generate", "reader"]);
      assert.equal(source.supplierName, document.supplierName);
      assert.equal(scope, ctx);
      assert.equal(project, null);
      return { decision: "select", candidates: [{ id: "verified", basis: "legal" }] };
    } });
    assert.equal(matched.supplierMatch?.candidates[0]?.id, "verified");
    assert.equal(d.calls.at(-1), "reader");
    const fallback = await previewSupplierInvoiceDocument(input, ctx, {
      ...fakeDependencies(), matchIssuer: async () => { throw new Error("Synthetic failure"); },
    });
    assert.equal(fallback.supplierMatch, undefined);
    assert.equal(fallback.canApply, true);
    assert.ok(fallback.reviewReasons.some(message => message.includes("Directorio")));
  });

  it("T33 stops reading on a stale company or revocation before the provider, before matching or before release", async () => {
    const mismatch = fakeDependencies();
    mismatch.resolveCompany = async () => "another-company";
    await assert.rejects(previewSupplierInvoiceDocument(input, ctx, mismatch), { code: "CONFLICT" });
    assert.equal(mismatch.calls.includes("provider"), false);
    for (const failAt of [1, 2, 3, 4]) {
      const d = fakeDependencies();
      let checks = 0, matches = 0;
      d.assertReader = async (actor, site, review) => {
        assert.equal(actor, ctx);
        assert.equal(site, projectId);
        assert.equal(review, false);
        if (++checks === failAt) throw new ServiceError("FORBIDDEN", "Sin acceso");
      };
      await assert.rejects(previewSupplierInvoiceDocument({ ...input, projectId }, ctx, { ...d,
        matchIssuer: async () => {
          matches++;
          return { decision: "select", candidates: [{ id: "verified", basis: "legal" }] };
        },
      }), { code: "FORBIDDEN" });
      assert.equal(d.calls.includes("generate"), failAt > 2);
      assert.equal(matches, failAt === 4 ? 1 : 0);
    }
  });

  it("T33 keeps direct AP available without Directory candidates and checks chat review sources throughout", async () => {
    for (const forChat of [false, true]) {
      const d = fakeDependencies();
      const preview = await previewSupplierInvoiceDocument({ ...input, forChat }, ctx, { ...d, matchIssuer: async () => undefined });
      assert.equal(preview.supplierMatch, undefined);
      assert.equal(d.calls.filter(call => call === (forChat ? "review" : "reader")).length, 4);
      assert.equal(preview.canApply, true);
    }
    const direct = await previewSupplierInvoiceDocument({ ...input, projectId }, ctx, {
      ...fakeDependencies(), canMatchIssuer: async () => false,
      matchIssuer: async () => ({ decision: "select", candidates: [{ id: "hidden", basis: "tax" }] }),
    });
    assert.equal(direct.canApply, true);
    assert.equal(direct.supplierMatch, undefined);
    await assert.rejects(previewSupplierInvoiceDocument(input, ctx, {
      ...fakeDependencies(), matchIssuer: async () => { throw new ServiceError("FORBIDDEN", "Cambio de permisos"); },
    }), { code: "FORBIDDEN" });
  });

  it("stops before authorization/provider if disabled or scope is malformed", async () => {
    const dependencies = fakeDependencies();
    await assert.rejects(previewSupplierInvoiceDocument(input, ctx, { ...dependencies, enabled: () => false }), /no está habilitada/);
    await assert.rejects(previewSupplierInvoiceDocument({ ...input, projectId: "not-an-id" }, ctx, dependencies), /Proyecto inválido/);
    assert.deepEqual(dependencies.calls, []);
  });

  it("denies missing session, AP permissions and corporate scope for project-only role before provider", async () => {
    for (const context of [{ ...ctx, actorUserId: "" }, { ...ctx, roles: ["VIEWER"] as ServiceContext["roles"] },
      { ...ctx, roles: ["PROCUREMENT"] as ServiceContext["roles"] }]) {
      const dependencies = fakeDependencies();
      dependencies.assertModule = async () => { dependencies.calls.push("module"); };
      await assert.rejects(previewSupplierInvoiceDocument(input, context, dependencies), (error: unknown) => error instanceof ServiceError && ["UNAUTHORIZED", "FORBIDDEN"].includes(error.code));
      assert.equal(dependencies.calls.includes("provider"), false);
    }
  });

  it("never calls provider after module, cross-tenant/company, ACL or inactive-project denial", async () => {
    for (const boundary of ["module", "project", "company"] as const) {
      const dependencies = fakeDependencies();
      const deny = async (): Promise<never> => { throw new ServiceError("FORBIDDEN", `Denied ${boundary}`); };
      if (boundary === "module") dependencies.assertModule = deny;
      if (boundary === "project") dependencies.assertProject = deny;
      if (boundary === "company") dependencies.resolveCompany = deny;
      await assert.rejects(previewSupplierInvoiceDocument({ ...input, projectId }, ctx, dependencies), /Denied/);
      assert.equal(dependencies.calls.includes("provider"), false);
    }
  });

  it("rejects MIME spoofing, oversized/empty files and unsupported formats before provider", async () => {
    for (const patch of [
      { bytes: Buffer.from("<html>not a PDF</html>") }, { bytes: Buffer.alloc(0) },
      { bytes: Buffer.alloc(3 * 1024 * 1024 + 1) }, { mimeType: "image/svg+xml" },
      { mimeType: "image/png" },
    ]) {
      const dependencies = fakeDependencies();
      await assert.rejects(previewSupplierInvoiceDocument({ ...input, ...patch }, ctx, dependencies), (error: unknown) => error instanceof ServiceError && error.code === "VALIDATION");
      assert.equal(dependencies.calls.includes("provider"), false);
    }
  });
});

it("invalid inputs do not consume quota and shared denial prevents provider work", async () => {
  const d = fakeDependencies(); let admissions = 0;
  d.admit = async () => { admissions++; throw new AiQuotaError(8); };
  await assert.rejects(previewSupplierInvoiceDocument({ ...input, bytes: Buffer.alloc(0) }, ctx, d), { code: "VALIDATION" });
  assert.equal(admissions, 0);
  await assert.rejects(previewSupplierInvoiceDocument(input, ctx, d), { code: "AI_QUOTA_EXCEEDED" });
  assert.equal(admissions, 1); assert.equal(d.calls.includes("generate"), false);
});
