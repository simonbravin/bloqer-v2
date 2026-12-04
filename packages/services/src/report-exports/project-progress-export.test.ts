import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { sendReportByEmailInputSchema, projectScheduledReportKeySchema } from "@bloqer/validators";
import { buildProjectProgressExportSheets } from "./project-progress-export-pure";
import { projectProgressExportFixture } from "./project-progress-export.fixture";
import { buildXlsxWorkbook } from "./xlsx-export.service";

test("progress workbook preserves exact money, opening balances and reporting bases", () => {
  const sheets = buildProjectProgressExportSheets(projectProgressExportFixture());
  assert.equal(sheets.length, 5);
  assert.ok(
    sheets[0]!.rows.some(
      (r) => r[0] === "Certificado anterior al período" && r[1] === "1000000.00",
    ),
  );
  assert.ok(sheets[0]!.rows.some((r) => r[0] === "Cobrado sobre facturado" && r[1] === "66.1157"));
  assert.equal(sheets[1]!.rows[0]![9], "50.0000");
  const detail = sheets[1]!;
  assert.equal(detail.rows[0]![detail.headers.indexOf("Tarea vinculada")], "Hormigonado");
  assert.equal(detail.rows[0]![detail.headers.indexOf("Desvío físico menos plan (pp)")], "-10.0000");
  assert.equal(detail.rows[0]![detail.headers.indexOf("Por ejecutar (%)")], "35.0000");
  const wb = XLSX.read(buildXlsxWorkbook(sheets), { type: "buffer" });
  assert.deepEqual(wb.SheetNames, [
    "Resumen",
    "Partidas",
    "Evolución",
    "Pendientes",
    "Criterios y avisos",
  ]);
  assert.ok(wb.Sheets.Resumen);
});

test("unavailable sections omit confidential columns and absent measurements stay blank", () => {
  const report = projectProgressExportFixture();
  for (const key of Object.keys(report.financial) as (keyof typeof report.financial)[])
    report.financial[key] = null;
  for (const point of report.series) {
    point.certified = point.invoiced = point.collected = null;
    point.costAccrued = point.costExposure = point.costPaid = null;
  }
  report.physical.pct = null;
  report.physical.observedPct = null;
  report.sourceAccess.schedule = false;
  report.sourceAccess.jobsite = false;
  report.rows[0]!.physicalPct = null;
  report.sectionsExcluded = ["Costos: sin permisos"];
  // Deliberately retain row amounts to verify column filtering is based on the authorized section.
  const sheets = buildProjectProgressExportSheets(report);
  assert.ok(!sheets[1]!.headers.includes("Devengado"));
  assert.ok(!sheets[1]!.headers.includes("Tarea vinculada"));
  assert.ok(!sheets[1]!.headers.includes("Desvío físico menos plan (pp)"));
  assert.ok(!sheets[1]!.headers.includes("Cantidad certificada"));
  assert.ok(!sheets[2]!.headers.includes("Facturado acumulado"));
  assert.ok(!sheets[2]!.headers.includes("Devengado acumulado"));
  assert.ok(!sheets[0]!.rows.some((r) => r[0] === "Venta presupuestada"));
  assert.ok(!sheets[0]!.rows.some((r) => r[0] === "Tareas atrasadas"));
  assert.ok(sheets[0]!.rows.some((r) => r[0] === "Partidas sin medición" && r[1] === ""));
  assert.ok(
    sheets[0]!.preamble?.some(
      (r) => r[0] === "Última medición aprobada" && r[1] === "Fuente no disponible",
    ),
  );
  assert.equal(sheets[1]!.rows[0]![5], "");
  assert.equal(sheets[1]!.rows[0]![sheets[1]!.headers.indexOf("Por ejecutar (%)")], "");
  assert.ok(sheets[4]!.rows.some((r) => r[1] === "Costos: sin permisos"));
});

test("weekly XLSX stores percentages and signed variances as numbers and missing evidence as a blank", () => {
  const report = projectProgressExportFixture();
  report.rows[0]!.physicalRemainingPct = "0.0000";
  report.rows[1]!.variancePp = null;
  const sheets = buildProjectProgressExportSheets(report);
  const detail = sheets.find((sheet) => sheet.sheetName === "Partidas")!;
  const worksheet = XLSX.read(buildXlsxWorkbook(sheets), { cellNF: true }).Sheets.Partidas!;
  const cell = (header: string, index = 0) =>
    worksheet[XLSX.utils.encode_cell({
      r: detail.preamble!.length + 2 + index,
      c: detail.headers.indexOf(header),
    })];
  for (const header of ["Físico (%)", "Plan vigente (%)", "Por ejecutar (%)"]) {
    assert.equal(cell(header).t, "n");
    assert.equal(cell(header).z, "0.0000%");
  }
  assert.equal(cell("Físico (%)").v, 0.65);
  assert.equal(cell("Físico (%)").w, "65.0000%");
  assert.equal(cell("Plan vigente (%)").v, 0.75);
  assert.equal(cell("Por ejecutar (%)").v, 0);
  const variance = cell("Desvío físico menos plan (pp)");
  assert.equal(variance.t, "n");
  assert.equal(variance.z, "0.0000");
  assert.equal(variance.v, -10);
  assert.equal(cell("Desvío físico menos plan (pp)", 1), undefined);
  assert.equal(cell("EDT").t, "s");
});

test("progress exports preserve current schedule values and the direct sales source", () => {
  const report = projectProgressExportFixture();
  report.schedule.progressPct = "32.0000";
  report.schedule.totalTasks = 4;
  report.schedule.completedTasks = 1;
  report.excludedDirectSalesHref = "/proyectos/proyecto/facturas";
  const sheets = buildProjectProgressExportSheets(report);
  assert.ok(
    sheets[0]!.rows.some((r) => r[0] === "Real · cronograma completo actual" && r[1] === "32.0000"),
  );
  assert.ok(sheets[0]!.rows.some((r) => r[0] === "Tareas actuales" && r[1] === "4"));
  assert.ok(sheets[0]!.rows.some((r) => r[0] === "Tareas completadas" && r[1] === "1"));
  assert.ok(
    sheets[4]!.rows.some(
      (r) => r[0] === "Acceso a ventas directas" && r[1] === report.excludedDirectSalesHref,
    ),
  );
});

test("historical series remain exportable when the last cut is not comparable", () => {
  const report = projectProgressExportFixture();
  report.financial.invoiced = report.financial.collected = null;
  report.financial.budgetCost =
    report.financial.costAccrued =
    report.financial.costExposure =
    report.financial.costPaid =
      null;
  const last = report.series.at(-1)!;
  last.invoiced = last.collected = last.costAccrued = last.costExposure = last.costPaid = null;
  const sheets = buildProjectProgressExportSheets(report);
  const series = sheets[2]!;
  assert.equal(series.rows[0]![series.headers.indexOf("Facturado acumulado")], "2420000.00");
  assert.equal(series.rows[0]![series.headers.indexOf("Exposición acumulada")], "4500000.00");
  assert.equal(series.rows.at(-1)![series.headers.indexOf("Facturado acumulado")], "");
});

test("progress report is registered for scheduling and manual attachments require a project", () => {
  assert.equal(projectScheduledReportKeySchema.parse("PROJECT_PROGRESS"), "PROJECT_PROGRESS");
  const input = {
    reportType: "PROJECT_PROGRESS",
    format: "pdf",
    recipientEmail: "reports@example.com",
  };
  assert.equal(sendReportByEmailInputSchema.safeParse(input).success, false);
  assert.equal(
    sendReportByEmailInputSchema.safeParse({
      ...input,
      projectId: "11111111-1111-4111-8111-111111111111",
    }).success,
    true,
  );
});

test("known actual costs remain exportable when a budget base is incomplete", () => {
  const report = projectProgressExportFixture();
  report.financial.budgetCost = null;
  report.financial.costAccruedPct = null;
  const sheets = buildProjectProgressExportSheets(report);
  assert.ok(sheets[1]!.headers.includes("Devengado"));
  assert.ok(sheets[0]!.rows.some((r) => r[0] === "Costo devengado" && r[1] === "5500000.00"));
  assert.ok(!sheets[0]!.rows.some((r) => r[0] === "Costo presupuestado"));
});
