import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { addDecimal, contractMeasurementAmount } from "@bloqer/utils";
import {
  contractBlockMatchesPeriod,
  previewContractSheetXlsx,
  reconcileContractMeasurementXlsx,
} from "../certification/contract-sheet-import";

export const pilotAmount = "12000000.00";
const periods = [
  ["Agosto 2026", "2026-08", "F", "1200000.00"],
  ["Septiembre 2026", "2026-09", "K", "2520000.00"],
  ["Octubre 2026", "2026-10", "P", "3180000.00"],
  ["Noviembre 2026", "2026-11", "U", "5100000.00"],
] as const;

// Exercise two text codes that collide if converted to numbers, and one item without an EDT match.
const items = [
  {
    code: "13.1",
    name: "Revestimiento de muros",
    unit: "m2",
    qty: 120,
    price: "50000",
    weight: 50,
    progress: [20, 30, 25, 25],
  },
  {
    code: "13.10",
    name: "Zócalos terminados",
    unit: "ml",
    qty: 80,
    price: "45000",
    weight: 30,
    progress: [0, 20, 30, 50],
  },
  {
    code: "14.1",
    name: "Pruebas de recepción",
    unit: "un",
    qty: 3,
    price: "800000",
    weight: 20,
    progress: [0, 0, 25, 75],
  },
];

function book(sheetName: string, rows: unknown[][]) {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["!cols"] = Array.from({ length: rows[1]!.length }, (_, i) => ({ wch: i === 1 ? 32 : 21 }));
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
  return XLSX.write(workbook, { bookType: "xlsx", type: "buffer", compression: true }) as Buffer;
}

/** Small round-trip fixture. All money is written as decimal text in the document's locale. */
export function contractSheetPilotBooks() {
  const pct = (n: number) => String(n) + " %";
  const amount = (weight: number) =>
    contractMeasurementAmount(pilotAmount, String(weight)).replace(".", ",");
  const quote: unknown[][] = [
    ["Ampliación Demo Sur • oferta sintética en ARS"],
    [
      "N°",
      "Rubros e ítems",
      "Unidad",
      "Cantidad",
      "Valor unitario del ítem",
      "Incidencia ítems",
      "Valor del ítem",
      "Valor del rubro",
    ],
  ];
  const acts: unknown[][] = [
    ["Ampliación Demo Sur • mediciones sintéticas en ARS"],
    [
      null,
      null,
      null,
      null,
      null,
      ...periods.flatMap(([label]) => [label, null, null, null, null]),
    ],
    [
      "Código",
      "Descripción",
      "Incidencia ítems",
      "Valor del ítem",
      "Valor del rubro",
      ...periods.flatMap(() => [
        "Ejecutado anterior",
        "Ejecutado actual",
        "Ejecutado acumulado",
        "Incidencia mensual",
        "Incidencia acumulada",
      ]),
    ],
  ];
  const blank = [null, null, null];
  const totalByPeriod = periods.map(() => 0);
  for (const [index, item] of items.entries()) {
    if (index === 0 || index === 2) {
      const heading = index === 0 ? ["13", "Terminaciones"] : ["14", "Recepción"];
      const subtotal = amount(index === 0 ? 80 : 20);
      quote.push([...heading, ...blank, null, null, subtotal]);
      acts.push([...heading, null, null, subtotal]);
    }
    const { code, name, unit, qty, price, weight, progress } = item;
    quote.push([code, name, unit, qty, price, pct(weight), amount(weight)]);
    let cumulative = 0;
    const blocks = progress.flatMap((value, i) => {
      const previous = cumulative;
      cumulative += value;
      totalByPeriod[i] = totalByPeriod[i]! + value * weight;
      return [
        pct(previous),
        pct(value),
        pct(cumulative),
        pct((value * weight) / 100),
        pct((cumulative * weight) / 100),
      ];
    });
    acts.push([code, name, pct(weight), amount(weight), null, ...blocks]);
  }
  quote.push(["TOTAL", null, ...blank, null, null, amount(100)]);
  let accumulated = 0;
  acts.push([
    "TOTAL",
    null,
    null,
    null,
    amount(100),
    ...totalByPeriod.flatMap((weight) => {
      accumulated += weight;
      return [...blank, pct(weight / 100), pct(accumulated / 100)];
    }),
  ]);
  const offer = book("Oferta", quote),
    measurements = book("Mediciones", acts);
  const preview = previewContractSheetXlsx(offer, { expectedAmount: pilotAmount });
  assert.deepEqual(preview.errors, []);
  assert.deepEqual(preview.warnings, []);
  assert.equal(preview.itemAmountTotal, pilotAmount);
  assert.deepEqual(
    preview.items.map((item) => item.code),
    items.map((item) => item.code),
  );
  let history = preview.items.map((item, i) => ({
    ...item,
    contractItemId: "a0000300-0000-4000-8000-00000000000" + (i + 1),
    previousPct: "0",
    previousPhysicalPct: "0",
  }));
  let total = "0";
  for (const [label, month, blockStartColumn, expected] of periods) {
    const preview = reconcileContractMeasurementXlsx(measurements, {
      blockStartColumn,
      expectedAmount: pilotAmount,
      items: history,
    });
    assert.deepEqual(preview.errors, []);
    assert.deepEqual(preview.warnings, []);
    assert.equal(preview.selectedBlock.label, label);
    assert.ok(contractBlockMatchesPeriod(label, month + "-01", month + "-28"));
    assert.equal(preview.periodAmount, expected);
    total = addDecimal(total, expected);
    history = history.map((item, i) => ({ ...item, previousPct: preview.items[i]!.cumulativePct }));
  }
  assert.ok(history.every((item) => item.previousPct === "100.0000"));
  assert.equal(contractMeasurementAmount(total, "100"), pilotAmount);
  return { offer, measurements };
}
