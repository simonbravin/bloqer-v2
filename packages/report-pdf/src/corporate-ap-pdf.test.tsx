import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import { fiscalDocumentKindLabel } from "@bloqer/domain";
import type { ServiceContext } from "@bloqer/services";
import { safeReportFilename } from "./filename.service";
import { MAX_PROJECT_REPORT_PDF_ROWS } from "./pdf/pdf-export.types";
import { buildPdfFilterLine } from "./pdf/pdf-filter-line";
import { renderReportPdfToBuffer } from "./pdf/pdf-renderer.service";
import { ProjectSimpleTablePdfDocument } from "./pdf/project-simple-table-pdf";
import { AgingReportPdfDocument } from "./pdf/aging-pdf";
import { readPdfPage } from "./testing/read-pdf-page";

const ctx: ServiceContext = { tenantId: "tenant", actorUserId: "user", companyId: null, roles: ["OWNER"] };

function load(path: string, dependencies: Record<string, unknown>) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(code, { exports, require: (name: string) => dependencies[name] ?? {} });
  return exports;
}

/** Keep the real PDF, including branding. Substitute only the list, database and logo reads. */
function exporters(count: number, session: ServiceContext) {
  const branding = load("./branding/pdf-branding.service.ts", {
    "@bloqer/database": { prisma: {
      tenant: { findFirst: async () => ({ name: "Organización", companies: [{ name: "Empresa predeterminada" }] }) },
      user: { findUnique: async () => ({ name: "Usuario" }) },
      company: { findFirst: async ({ where }: { where: { id: string; tenantId: string } }) => {
        assert.equal(where.tenantId, session.tenantId);
        assert.equal(where.id, session.companyId);
        return where.id === "north" ? { name: "Norte" } : null;
      } },
    } },
    "@bloqer/services": { formatAuditActorLabel: () => "Usuario", getTenantLogoDataUri: async () => null },
  });
  const read = async (filters: { search: string }, scope: ServiceContext) => {
    assert.equal(scope, session);
    assert.equal(filters.search, "Hierros");
    return Array.from({ length: count }, (_, index) => ({
      companyName: index % 2 ? "Sur SA" : "Norte SA", supplierName: "Hierros",
      supplierInvoiceCode: "FP-10001", code: "FP-10001", status: "OPEN", issueDate: "2026-12-01",
      dueDate: "2026-12-15", balanceDue: "100.01", totalAmount: "100.01", currency: "ARS",
    }));
  };
  return load("./report-pdf-export.service.tsx", {
    "react/jsx-runtime": jsxRuntime,
    "@bloqer/domain": { fiscalDocumentKindLabel },
    "@bloqer/services": {
      readCompanyPayablesForExport: read,
      readCompanySupplierInvoicesForExport: read,
      getPayableAgingReport: async () => ({
        asOfDate: "2026-12-15", byCurrency: { ARS: { totalBalance: "200.02", totalOverdue: "0.00" } },
        rows: [{ contactName: "Hierros", currency: "ARS", items: ["Norte SA", "Sur SA"].map(companyName => ({
          companyName, invoiceNumber: 10001, projectName: "Sin obra", dueDate: "2026-12-15", balanceDue: "100.01", status: "OPEN",
        })) }],
      }),
    },
    "./pdf/aging-pdf": { AgingReportPdfDocument },
    "./branding/pdf-branding.service": branding,
    "./filename.service": { safeReportFilename },
    "./pdf/pdf-export.types": { MAX_PROJECT_REPORT_PDF_ROWS },
    "./pdf/pdf-filter-line": { buildPdfFilterLine },
    "./pdf/pdf-renderer.service": { renderReportPdfToBuffer },
    "./pdf/project-simple-table-pdf": { ProjectSimpleTablePdfDocument },
  }) as typeof import("./report-pdf-export.service");
}

for (const [method, total, format] of [
  ["exportCompanyPayablesPdf", 501, "CSV"],
  ["exportCompanySupplierInvoicesPdf", 101, "Excel"],
] as const) {
  test(`T25 ${method} identifies companies and reports omitted rows against all ${total} results`, async () => {
    const { buffer } = await exporters(total, ctx)[method]({ search: "Hierros" }, ctx);
    const page = await readPdfPage(buffer);
    assert.match(page, /Consolidadodeempresas.*Sinobra/);
    assert.match(page, /Búsqueda:Hierros/);
    assert.match(page, /NorteSA/);
    assert.match(page, /SurSA/);
    assert.doesNotMatch(page, /Empresapredeterminada/);
    assert.ok(page.includes(`${total}registrosencontrados`));
    assert.ok(page.includes(`${total - MAX_PROJECT_REPORT_PDF_ROWS}filasomitidas`));
    assert.ok(page.includes(`Exportá${format}`));
  });
}

test("T25 AP aging PDF labels both companies next to identical supplier numbers", async () => {
  const { buffer } = await exporters(2, ctx).exportPayableAgingPdf({ corporateOnly: true }, ctx);
  const page = await readPdfPage(buffer);
  assert.match(page, /Consolidadodeempresas/);
  assert.match(page, /NorteSA/);
  assert.match(page, /SurSA/);
  assert.doesNotMatch(page, /Empresapredeterminada/);
});

test("T25 a scoped PDF never substitutes the first tenant company when the active company is unavailable", async () => {
  for (const companyId of ["north", "inactive"]) {
    const session = { ...ctx, companyId };
    const { buffer } = await exporters(0, session).exportCompanyPayablesPdf({ search: "Hierros" }, session);
    const page = await readPdfPage(buffer);
    assert.match(page, /Sinobra.*0registrosencontrados/);
    assert.doesNotMatch(page, /Empresapredeterminada|Consolidadodeempresas|filasomitidas/);
    assert.equal(page.includes("Norte"), companyId === "north");
  }
});
