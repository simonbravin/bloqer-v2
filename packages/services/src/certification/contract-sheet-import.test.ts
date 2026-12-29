import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import * as XLSX from "xlsx";
import { DOCUMENT_INTAKE_MAX_BYTES, saveContractMeasurementSchema } from "@bloqer/validators";
import { ServiceError } from "../types";
import {
  contractBlockMatchesPeriod,
  previewContractCertificatePdf,
  previewContractMeasurementXlsx,
  previewContractSheetXlsx,
  reconcileContractMeasurementXlsx,
} from "./contract-sheet-import";
import { readCertificateEvidence } from "./contract-sheet-import-pdf";

function xlsx(rows: unknown[][], edit?: (sheet: XLSX.WorkSheet, book: XLSX.WorkBook) => void) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(structuredClone(rows));
  XLSX.utils.book_append_sheet(book, sheet, "Oferta");
  edit?.(sheet, book);
  return XLSX.write(book, { type: "buffer", bookType: "xlsx", compression: true }) as Buffer;
}

const pct = (value: number) => ({ t: "n", v: value, z: "0.00%" });
const quote = [
  ["Presupuesto adjudicado"],
  [
    "N°",
    "Rubros e ítems",
    "Unidad",
    "Cantidad",
    "Valor unitario del ítem",
    "% de Inc. del Item",
    "Valor del ítem",
    "Valor del rubro",
  ],
  [1, "Rubro", null, null, null, null, null, 100.02],
  ["1.1", "Partida A", "gl", 3, 16.67, pct(0.5), 50.01],
  ["1.10", "Partida B", "u", "1,00", "$ 50,01", "50,00 %", "50,01"],
  [null, null, null, null, null, null, null, 100.02],
  ["SON PESOS: ..."],
  [null, null, null, null, null, { ...pct(1), f: "SUM(F4:F5)" }],
];
const columns = [
  "% ejecutado anterior",
  "% ejecutado actual",
  "% ejecutado acumulado",
  "% incidencia mensual",
  "% incidencia acumulada",
];
const month = [pct(0.2), pct(0.5), pct(0.7), pct(0.25), pct(0.35)];
const nextMonth = [pct(0.7), pct(0.1), pct(0.8), pct(0.05), pct(0.4)];
const measurements = [
  ["Acta de medición N°1 - Enero"],
  [null, null, null, null, null, "Febrero", null, null, null, null, "Febrero"],
  [
    "Código",
    "Descripción",
    "Incidencia ítems",
    "Valor del ítem",
    "Valor del rubro",
    ...columns,
    ...columns,
  ],
  [1, "Rubro", null, null, 100.02],
  ["1.1", "Partida A", pct(0.5), 50.01, null, ...month, ...nextMonth],
  ["1.10", "Partida B", pct(0.5), 50.01, null, ...month, ...nextMonth],
  [
    null,
    null,
    null,
    null,
    100.02,
    null,
    null,
    null,
    pct(0.5),
    pct(0.7),
    null,
    null,
    null,
    pct(0.1),
    pct(0.8),
  ],
];

test("imports contractual items only, retaining code text, source row, group and decimal values", () => {
  const result = previewContractSheetXlsx(xlsx(quote), { expectedAmount: "100.02" });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.incidenceTotalPct, "100.0000");
  assert.equal(result.itemAmountTotal, "100.02");
  assert.equal(result.difference, "0.00");
  assert.deepEqual(
    result.items.map((item) => item.code),
    ["1.1", "1.10"],
  );
  assert.deepEqual(result.items[1], {
    code: "1.10",
    name: "Partida B",
    quantity: "1.0000",
    unit: "u",
    groupCode: "1",
    groupName: "Rubro",
    incidencePct: "50.0000",
    amount: "50.01",
    sourceRow: 5,
  });
});

test("literal percent signs in Excel formats do not scale a numeric measurement twice", () => {
  for (const z of ['0.000"%"', "0.000\\%", '0.000"%";[Red]-0.000"%";0.000%']) {
    const bytes = xlsx(measurements, (sheet) => {
      sheet.F5 = { t: "n", v: 0, z };
      sheet.G5 = { t: "n", v: 0.05, z };
      sheet.H5 = { t: "n", v: 0.05, z };
    });
    const result = previewContractMeasurementXlsx(bytes, { blockStartColumn: "F" });
    assert.equal(result.items[0]?.periodPct, "0.0500", z);
    assert.equal(result.items[0]?.periodAmount, "0.03");
  }
});

test("text percentages never interpret three fractional digits as thousands in a quote", () => {
  const result = previewContractSheetXlsx(
    xlsx(quote, (sheet) => {
      sheet.F4 = { t: "s", v: "50.000 %" };
      sheet.F5 = { t: "s", v: "50,000" };
    }),
  );
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.items.map((row) => row.incidencePct), ["50.0000", "50.0000"]);
});

test("flags distribution differences without creating a balancing item or overwriting the stated amount", () => {
  const result = previewContractSheetXlsx(
    xlsx(quote, (sheet) => {
      sheet.H6.v = 100.03;
    }),
    { expectedAmount: "100.01" },
  );
  assert.equal(result.contractAmount, "100.03");
  assert.equal(result.itemAmountTotal, "100.02");
  assert.equal(result.difference, "0.01");
  assert.equal(result.items.length, 2);
  assert.ok(result.errors.some((issue) => issue.cell === "H6"));
  assert.ok(result.warnings.some((issue) => issue.cell === "H6"));
});

test("rejects duplicate codes, invalid quantities, formula errors and incidence over 100 percent", () => {
  for (const [cell, replacement] of [
    ["A5", { t: "s", v: "1.1" }],
    ["D5", { t: "n", v: -1 }],
    ["G5", { t: "e", v: 7 }],
    ["F5", pct(1.1)],
    ["F5", { t: "s", v: "0.050.000 %" }],
    ["F5", { t: "s", v: "0,050.00 %" }],
    ["F5", { t: "s", v: "100.001 %" }],
    ["G5", { t: "n", f: "'[Otro.xlsx]Hoja1'!A1", v: 50.01 }],
  ] as const) {
    const result = previewContractSheetXlsx(
      xlsx(quote, (sheet) => {
        sheet[cell] = replacement;
      }),
    );
    assert.ok(
      result.errors.some((issue) => issue.cell === cell),
      cell,
    );
  }
});

test("requires an unambiguous sheet, an XLSX signature and a bounded source", () => {
  const compound = xlsx(quote, (_, book) =>
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Otra"]]), "Otra"),
  );
  assert.throws(() => previewContractSheetXlsx(compound), /Elegí una hoja/);
  assert.equal(previewContractSheetXlsx(compound, { sheetName: "Oferta" }).items.length, 2);
  for (const bytes of [
    Buffer.from("A,B,C"),
    Buffer.alloc(DOCUMENT_INTAKE_MAX_BYTES + 1),
    compound.subarray(0, 12),
  ]) {
    assert.throws(
      () => previewContractSheetXlsx(bytes),
      (e) => e instanceof ServiceError && e.code === "VALIDATION",
    );
  }
  assert.throws(() => previewContractMeasurementXlsx(xlsx(quote)), /Faltan las columnas/);
  assert.throws(() => previewContractSheetXlsx(xlsx(measurements)), /unidad y cantidad/);
});

test("requires the physical block position and surfaces conflicting and duplicated period labels", () => {
  const bytes = xlsx(measurements);
  const preview = previewContractMeasurementXlsx(bytes);
  assert.deepEqual(
    preview.blocks.map((b) => b.startColumn),
    ["F", "K"],
  );
  assert.equal(preview.selectedBlock, null);
  assert.equal(preview.periodAmount, null);
  assert.deepEqual(preview.items, []);
  assert.ok(preview.warnings.some((issue) => issue.cell === "K2"));
  assert.throws(
    () => previewContractMeasurementXlsx(bytes, { blockStartColumn: "G" }),
    /inicio de un período/,
  );
  const later = previewContractMeasurementXlsx(bytes, { blockStartColumn: "K" });
  assert.equal(later.items[0]?.periodPct, "10.0000");
  assert.ok(later.warnings.some((issue) => issue.cell === "A1"));
});

test("recomputes inconsistent monthly formulas and values each line at its awarded amount (D-168)", () => {
  const items = previewContractSheetXlsx(xlsx(quote)).items.map((row) => ({
    ...row,
    previousPct: "20.0000",
  }));
  const bytes = xlsx(measurements, (sheet) => {
    sheet.I5 = { ...pct(0), f: "G5*0" };
  });
  const result = previewContractMeasurementXlsx(bytes, { blockStartColumn: "F", items });
  assert.deepEqual(result.errors, []);
  assert.equal(result.items[0]?.previousPct, "20.0000");
  assert.equal(result.items[0]?.periodPct, "50.0000");
  assert.equal(result.items[0]?.cumulativePct, "70.0000");
  assert.equal(result.items[0]?.periodAmount, "25.01");
  assert.equal(result.periodAmount, "50.02");
  assert.equal(result.amountByIncidence, "50.01");
  assert.equal(result.periodIncidencePct, "50.0000");
  assert.ok(result.warnings.some((issue) => issue.cell === "I5"));
  assert.ok(result.warnings.some((issue) => issue.message.includes("centavos")));
});

test("mismatched previous, inconsistent cumulative, missing percentages and changed contractual prices prevent a valid total", () => {
  const items = previewContractSheetXlsx(xlsx(quote)).items.map((row) => ({
    ...row,
    previousPct: "30",
  }));
  const bytes = xlsx(measurements, (sheet) => {
    sheet.H5.v = 0.8;
    sheet.D5.v = 80;
    delete sheet.G6;
  });
  const result = previewContractMeasurementXlsx(bytes, { blockStartColumn: "F", items });
  assert.equal(result.periodAmount, null);
  for (const cell of ["H5", "A5", "G6"])
    assert.ok(result.errors.some((issue) => issue.cell === cell));
  const mismatched = previewContractMeasurementXlsx(xlsx(measurements), {
    blockStartColumn: "F",
    items,
  });
  assert.ok(mismatched.errors.some((issue) => issue.cell === "F5"));
  assert.equal(mismatched.periodAmount, null);
});

function measurementReference() {
  const items = previewContractSheetXlsx(xlsx(quote)).items.map((item) => ({
    ...item,
    contractItemId: randomUUID(),
    previousPct: "20.0000",
    previousPhysicalPct: "80.0000",
  }));
  return { blockStartColumn: "F", expectedAmount: "100.02", items };
}

test("text percentages keep their scale from XLSX to the reviewed measurement and its amount", () => {
  const options = measurementReference();
  const first = options.items[0]!;
  first.previousPct = "0.0250";
  for (const sep of [".", ","]) {
    const bytes = xlsx(measurements, (sheet) => {
      sheet.F5 = { t: "s", v: "0" + sep + "025" };
      sheet.G5 = { t: "s", v: "0" + sep + "050%" };
      sheet.H5 = { t: "s", v: "0" + sep + "075 %" };
      sheet.I5 = { t: "s", v: "0" + sep + "025 %" };
    });
    const preview = previewContractMeasurementXlsx(bytes, { blockStartColumn: "F" });
    assert.equal(preview.items[0]?.periodPct, "0.0500");
    assert.equal(preview.items[0]?.periodAmount, "0.03");
    assert.ok(!preview.warnings.some((w) => w.cell === "I5"));
    const confirmed = reconcileContractMeasurementXlsx(bytes, {
      ...options,
      reviewed: [{ contractItemId: first.contractItemId, periodPct: "0.05", physicalPct: "0" }],
    });
    assert.deepEqual(confirmed.errors, []);
    const proposed = confirmed.proposedRows[0];
    assert.ok(proposed?.included);
    assert.equal(proposed.periodPct, "0.0500");
  }
});

test("reconciliation requires explicit item and physical confirmation and never deletes unselected draft lines", () => {
  const bytes = xlsx(measurements);
  const options = measurementReference();
  const result = reconcileContractMeasurementXlsx(bytes, options);
  assert.deepEqual(result.proposedRows, []);
  assert.ok(result.review.every((item) => item.needsReview && item.physicalPct === null));
  const contractItemId = options.items[0]!.contractItemId;
  const selected = reconcileContractMeasurementXlsx(bytes, {
    ...options,
    reviewed: [{ contractItemId, periodPct: "50", physicalPct: "0" }],
  });
  assert.deepEqual(selected.proposedRows, [
    {
      contractItemId,
      included: true,
      previousPct: "20.0000",
      periodPct: "50.0000",
      physicalPct: "0",
    },
  ]);
  assert.ok(
    saveContractMeasurementSchema.safeParse({
      certificationId: randomUUID(),
      expectedRevision: new Date().toISOString(),
      rows: selected.proposedRows,
    }).success,
  );
  assert.equal(selected.review[0]?.needsReview, false);
  assert.equal(selected.review[1]?.needsReview, true);
});

test("reconciliation rejects repeated or foreign identifiers and guards both cumulative percentages", () => {
  const bytes = xlsx(measurements);
  const options = measurementReference();
  const item = options.items[0]!;
  const good = { contractItemId: item.contractItemId, periodPct: "50", physicalPct: "20" };
  for (const reviewed of [
    [good, good],
    [{ ...good, contractItemId: randomUUID() }],
    [{ ...good, physicalPct: "20.0001" }],
    [{ ...good, physicalPct: "" }],
    [{ ...good, physicalPct: "-1" }],
    [{ ...good, periodPct: "51" }],
  ]) {
    assert.throws(
      () => reconcileContractMeasurementXlsx(bytes, { ...options, reviewed }),
      ServiceError,
    );
  }
  const mismatch = reconcileContractMeasurementXlsx(bytes, {
    ...options,
    reviewed: [good],
    items: options.items.map((ref) => ({ ...ref, previousPct: "70.0000" })),
  });
  assert.deepEqual(mismatch.proposedRows, []);
  assert.ok(mismatch.review[0]?.issues.some((text) => text.includes("anterior")));
});

test("monthly import cannot silently select a different month, year or a period spanning two blocks", () => {
  const month = "Medición N° 7 - Setiembre 2027";
  assert.ok(contractBlockMatchesPeriod(month, "2027-09-01", "2027-09-30"));
  assert.equal(contractBlockMatchesPeriod(month, "2027-08-01", "2027-09-30"), false);
  assert.equal(contractBlockMatchesPeriod(month, "2026-09-01", "2026-09-30"), false);
  assert.equal(contractBlockMatchesPeriod("Septiembre", "2027-09-01", "2027-09-30"), false);
  assert.equal(
    contractBlockMatchesPeriod("Agosto y septiembre 2027", "2027-09-01", "2027-09-30"),
    false,
  );
});

test("PDF evidence keeps stockpiling and authority budget distinct from execution and contract", async () => {
  const evidence = readCertificateEvidence([
    "CERTIFICADO DE ACOPIO\nMonto Presupuesto Oficial: $ 2.000,00\nMonto Total Contrato : $ 1.000,00\n" +
      "1.10\nTarea en\ndos líneas $ 500,00 50,00% 0,00% 30,00% 0,00% 150,00 0,00",
    "TOTAL DEL PRESENTE CERTIFICADO $ 150,00",
  ]);
  assert.equal(evidence.isStockpiling, true);
  assert.equal(evidence.contractAmount, "1000.00");
  assert.equal(evidence.certificateAmount, "150.00");
  assert.deepEqual(evidence.items, [
    {
      sourcePage: 1,
      code: "1.10",
      name: "Tarea en dos líneas",
      amount: "500.00",
      incidencePct: "50.0000",
      cumulativePct: "0.0000",
      stockpilingPct: "30.0000",
      stockpilingDiscountPct: "0.0000",
    },
  ]);
  assert.equal(
    readCertificateEvidence(["Monto Presupuesto Oficial: $ 2.000,00"]).contractAmount,
    null,
  );
  await assert.rejects(() => previewContractCertificatePdf(Buffer.from("otro formato")), /PDF/);
});
