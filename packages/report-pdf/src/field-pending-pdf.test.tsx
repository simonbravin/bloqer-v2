import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import type { ServiceContext } from "@bloqer/services";
import { safeReportFilename } from "./filename.service";
import { FieldPendingPdfDocument } from "./pdf/field-pending-pdf";
import { renderReportPdfToBuffer } from "./pdf/pdf-renderer.service";
import { readPdfPage } from "./testing/read-pdf-page";

test("pending PDF paginates all 123 actions without the generic 90-row truncation", async () => {
  const rows = Array.from({ length: 123 }, (_, i) => ({
    document: `OC-${i}`, type: "Orden de compra", projectCode: "PR-1", projectName: "Obra de prueba",
    stage: "Recibir", status: "Recepción parcial", description: "Proveedor de materiales",
    requestedBy: "Simón", date: "2026-11-27T14:00:00.000Z", overdueDays: "12", currency: "ARS",
    amount: "1234567.89", action: "Recibir",
  }));
  const props = { rows, filterLine: "Compras · Todas las obras autorizadas", branding: {
    tenantName: "Empresa de prueba", companyDisplayName: null, projectLabel: null, generatedByLabel: "Usuario de prueba",
    generatedAtIso: "2026-11-27T14:00:00.000Z", logoDataUri: null,
  } };
  const document = FieldPendingPdfDocument(props);
  assert.equal(document.props.children.length, 7);
  const buffer = await renderReportPdfToBuffer(<FieldPendingPdfDocument {...props} />);
  assert.equal(buffer.subarray(0, 5).toString(), "%PDF-");
  assert.ok((buffer.toString("latin1").match(/\/Type \/Page\b/g)?.length ?? 0) >= 7);
});

test("T18 pending PDFs preserve full companies next to repeated codes and never select a default for global users", async () => {
  const code = ts.transpileModule(readFileSync(new URL("./field-pending-pdf-export.service.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const mode of ["global", "filtered", "empty", "scoped"] as const) {
    const scoped = mode === "scoped";
    const ctx: ServiceContext = { tenantId: "tenant", actorUserId: "actor", companyId: scoped ? "company-b" : null, roles: ["OWNER"] };
    const params = { proyecto: "project", grupo: "compras" };
    const regions = mode === "global" ? ["Norte", "Sur"] : mode === "empty" ? [] : ["Sur"];
    const rows = regions.map(region => ({
      document: "OC-007", company: scoped ? "" : `Constructora de proyectos y obras de infraestructura ${region} SA`,
      type: "Orden de compra", projectCode: "PR-1", projectName: "Obra de prueba", stage: "Facturar",
      status: "Recibida sin factura", description: "Proveedor", action: "Registrar factura", overdueDays: "0",
      date: "2026-11-27T14:00:00.000Z",
    }));
    const dependencies: Record<string, unknown> = {
      "react/jsx-runtime": jsxRuntime,
      "@bloqer/services": { buildFieldPendingExport: async (filters: unknown, session: unknown) => {
        assert.equal(filters, params); assert.equal(session, ctx);
        return { rows, projectId: params.proyecto, filterLine: "Compras" };
      } },
      "./branding/pdf-branding.service": { resolvePdfReportBranding: async (session: unknown, options: { projectId: string }) => {
        assert.equal(session, ctx); assert.equal(options.projectId, params.proyecto);
        return {
          tenantName: "Organización de prueba", companyDisplayName: scoped ? "Constructora Sur SA" : "Empresa predeterminada",
          projectLabel: "PR-1 · Obra de prueba", generatedByLabel: null, generatedAtIso: "2026-11-27T14:00:00.000Z", logoDataUri: null,
        };
      } },
      "./pdf/field-pending-pdf": { FieldPendingPdfDocument },
      "./pdf/pdf-renderer.service": { renderReportPdfToBuffer },
      "./filename.service": { safeReportFilename },
    };
    const exports = {};
    runInNewContext(code, { exports, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; } });
    const api = exports as typeof import("./field-pending-pdf-export.service");
    const result = await api.exportFieldPendingPdf(params, ctx);
    const page = await readPdfPage(result.buffer);
    assert.equal(result.filename, "pendientes.pdf");
    assert.match(page, /PR-1/);
    assert.doesNotMatch(page, /Empresapredeterminada/);
    assert.equal(page.split("OC-007").length - 1, rows.length);
    if (scoped) {
      assert.match(page, /ConstructoraSurSA/);
      assert.doesNotMatch(page, /Empresasautorizadas/);
    } else {
      assert.match(page, /Empresasautorizadas/);
      // React PDF hyphenates long words when the company wraps to a second line.
      const unwrapped = page.replace(/(?<=[a-z])-(?=[a-z])/g, "");
      for (const region of regions) {
        assert.ok(unwrapped.includes(`OC-007Constructoradeproyectosyobrasdeinfraestructura${region}SA`), page);
      }
      if (mode !== "global") assert.doesNotMatch(page, /NorteSA/);
    }
  }
});
