import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyApuToPurchaseRequestLine,
  apuCommitmentHintText,
  changeRequestWbs,
  buildLinesFromApuShortfalls,
  computeApuCoverage,
  computeApuLineEstimatedAmount,
  createEmptyPurchaseRequestLine,
  formatApuCoverageHint,
  mergeApuShortfallLines,
  preparePurchaseRequestLinesForSubmit,
  selectedApuIds,
  sumPurchaseRequestApuEstimates,
  validatePurchaseRequestLines,
  type PurchaseRequestApuLine,
  type PurchaseRequestLineDraft,
} from "./purchase-request-form-lines";

const WBS = "11111111-1111-4111-8111-111111111111";

const apuA: PurchaseRequestApuLine = {
  id: "apu-a",
  description: "Cemento",
  unit: "tn",
  unitCost: "120000.0000",
  productId: null,
  quantity: "5",
  needQty: "10",
  orderedQty: "5",
  shortfallQty: "5",
};

const apuB: PurchaseRequestApuLine = {
  id: "apu-b",
  description: "Arena",
  unit: "m3",
  unitCost: "8000.0000",
  productId: null,
  quantity: "0",
  needQty: "20",
  orderedQty: "20",
  shortfallQty: "0",
};

const apuC: PurchaseRequestApuLine = {
  id: "apu-c",
  description: "Hierro",
  unit: "kg",
  unitCost: "1500.0000",
  productId: null,
  quantity: "100",
  shortfallQty: "100",
};

function line(overrides: Partial<PurchaseRequestLineDraft> = {}): PurchaseRequestLineDraft {
  return {
    rowKey: overrides.rowKey ?? "row-1",
    costAnalysisLineId: null,
    description: "",
    quantity: "1",
    unit: "",
    productId: null,
    ...overrides,
  };
}

test("computeApuCoverage counts selected and remaining shortfalls", () => {
  const coverage = computeApuCoverage([apuA, apuB, apuC], [
    line({ costAnalysisLineId: "apu-a", description: "Cemento", quantity: "5" }),
  ]);
  assert.equal(coverage.totalApuCount, 3);
  assert.equal(coverage.selectedApuCount, 1);
  assert.equal(coverage.remainingApuCount, 2);
  assert.equal(coverage.remainingWithShortfallCount, 1);
  assert.equal(coverage.allSelected, false);
});

test("formatApuCoverageHint messages", () => {
  assert.match(
    formatApuCoverageHint(computeApuCoverage([apuA, apuC], [])) ?? "",
    /2 insumos APU más/,
  );
  assert.match(
    formatApuCoverageHint(computeApuCoverage([apuA, apuC], [])) ?? "",
    /2 con faltante/,
  );
  assert.equal(
    formatApuCoverageHint(
      computeApuCoverage([apuA], [line({ costAnalysisLineId: "apu-a", description: "x", quantity: "1" })]),
    ),
    "Están todos los insumos APU de esta partida en la solicitud.",
  );
  assert.equal(
    formatApuCoverageHint(computeApuCoverage([], [])),
    "Sin insumos APU en esta partida. Escribí lo que necesitás.",
  );
});

test("an explicit missing shortfall wins over any old quantity and is excluded from Agregar faltantes", () => {
  const hidden: PurchaseRequestApuLine = { ...apuA, id: "apu-hidden", quantity: "10", shortfallQty: null, unitCost: "" };
  const selected = applyApuToPurchaseRequestLine(createEmptyPurchaseRequestLine(), hidden);
  assert.equal(selected.quantity, "");
  assert.equal(computeApuCoverage([hidden], []).remainingWithShortfallCount, 0);
  const added = mergeApuShortfallLines([hidden, apuA], []);
  assert.deepEqual(added.map(l => l.costAnalysisLineId), [apuA.id]);
  assert.match(apuCommitmentHintText(hidden, String, String), /Cantidad a definir/);
  assert.doesNotMatch(apuCommitmentHintText(hidden, String, String), /Pedido|Faltante 10/);
  assert.equal(preparePurchaseRequestLinesForSubmit([selected], WBS, "bolsa", [hidden]).ok, false);
  const manual = preparePurchaseRequestLinesForSubmit([{ ...selected, quantity: "2.5" }], WBS, "bolsa", [hidden]);
  assert.ok(manual.ok);
  assert.equal(manual.lines[0]?.quantity, "2.5");
  assert.equal(manual.lines[0]?.costAnalysisLineId, hidden.id);
});

test("applyApu prefills shortfall quantity", () => {
  const next = applyApuToPurchaseRequestLine(createEmptyPurchaseRequestLine(), apuA);
  assert.equal(next.costAnalysisLineId, "apu-a");
  assert.equal(next.description, "Cemento");
  assert.equal(next.quantity, "5");
  assert.equal(next.unit, "tn");
});

test("computeApuLineEstimatedAmount multiplies qty by APU unit cost", () => {
  assert.equal(computeApuLineEstimatedAmount("5", "120000.0000"), "600000.00");
  assert.equal(computeApuLineEstimatedAmount("1", ""), null);
});

test("only shows complete estimates with matching resource units", () => {
  const a = line({ costAnalysisLineId: "apu-a", quantity: "5", unit: " TN " });
  const b = line({ rowKey: "row-2", costAnalysisLineId: "apu-c", quantity: "2", unit: "kg" });
  assert.equal(sumPurchaseRequestApuEstimates([a, b], [apuA, apuC]), "603000.00");
  assert.equal(sumPurchaseRequestApuEstimates([a, { ...b, unit: "m3" }], [apuA, apuC]), null);
  assert.equal(sumPurchaseRequestApuEstimates([a, line({ description: "Varios" })], [apuA]), null);
  assert.equal(sumPurchaseRequestApuEstimates([a, b], [apuA]), null);
  assert.equal(applyApuToPurchaseRequestLine(createEmptyPurchaseRequestLine(), apuB).quantity, "");
  assert.equal(sumPurchaseRequestApuEstimates([{ ...a, quantity: "1" }, { ...b, quantity: "1" }],
    [{ ...apuA, unitCost: "0.0050" }, { ...apuC, unitCost: "0.0050" }]), "0.01");
});

test("changing the budget item preserves typed work and detaches both old links", () => {
  const a = line({ description: "Cemento", costAnalysisLineId: "apu-a", productId: "old", quantity: "5", unit: "tn" });
  const b = line({ rowKey: "manual", description: "Varios", quantity: "2", unit: "kg" });
  const next = changeRequestWbs([a, b], "m3", false);
  assert.deepEqual(next, [{ ...a, costAnalysisLineId: null, productId: null }, b]);
  assert.equal(changeRequestWbs([line({ unit: "" })], "m3", true)[0]?.unit, "");
  assert.equal(changeRequestWbs([line({ unit: "" })], "m3", false)[0]?.unit, "m3");
  assert.equal(changeRequestWbs([line({ description: "Otro", unit: "" })], "m3", false)[0]?.unit, "un");
  const labor = applyApuToPurchaseRequestLine(line({}), { ...apuA, category: "LABOR" });
  assert.equal(changeRequestWbs([labor], "m3", false)[0]?.costType, "LABOR");
});

test("buildLinesFromApuShortfalls skips selected and zero shortfall", () => {
  const existing = [line({ costAnalysisLineId: "apu-a", description: "Cemento", quantity: "5" })];
  const added = buildLinesFromApuShortfalls([apuA, apuB, apuC], existing);
  assert.equal(added.length, 1);
  assert.equal(added[0]?.costAnalysisLineId, "apu-c");
  assert.equal(added[0]?.quantity, "100");
});

test("mergeApuShortfallLines replaces blank-only draft and drops stray blank rows", () => {
  const fromBlank = mergeApuShortfallLines([apuA, apuC], [line()]);
  assert.equal(fromBlank.length, 2);
  assert.equal(fromBlank[0]?.costAnalysisLineId, "apu-a");

  const mixed = mergeApuShortfallLines(
    [apuA, apuC],
    [
      line({ costAnalysisLineId: "apu-a", description: "Cemento", quantity: "5" }),
      line({ rowKey: "blank" }),
    ],
  );
  assert.equal(mixed.length, 2);
  assert.equal(mixed[1]?.costAnalysisLineId, "apu-c");
});

test("a partially entered request line survives adding shortfalls and cannot disappear on submit", () => {
  const complete = applyApuToPurchaseRequestLine(line(), apuA);
  for (const incomplete of [
    line({ rowKey: "manual", quantity: "2.5000", description: " " }),
    line({ rowKey: "catalog", productId: "product" }),
  ]) {
    const draft = [complete, incomplete];
    assert.equal(sumPurchaseRequestApuEstimates(draft, [apuA]), null);
    const merged = mergeApuShortfallLines([apuA, apuC], draft);
    assert.equal(merged[1], incomplete);
    assert.equal(merged[2]?.costAnalysisLineId, apuC.id);
    assert.deepEqual(preparePurchaseRequestLinesForSubmit(merged, WBS, "un"), {
      ok: false, error: "Completá la descripción en cada línea",
    });
  }
});

test("validate rejects duplicate APU and empty submit", () => {
  assert.equal(
    validatePurchaseRequestLines([line()]),
    "Agregá al menos un material",
  );
  assert.equal(
    validatePurchaseRequestLines([
      line({ costAnalysisLineId: "apu-a", description: "A", quantity: "1" }),
      line({ rowKey: "row-2", costAnalysisLineId: "apu-a", description: "B", quantity: "2" }),
    ]),
    "No podés repetir el mismo insumo APU en la solicitud",
  );
});

test("preparePurchaseRequestLinesForSubmit builds payload", () => {
  const prepared = preparePurchaseRequestLinesForSubmit(
    [
      line({ costAnalysisLineId: "apu-a", description: "Cemento", quantity: "5", unit: "tn" }),
      line({ rowKey: "row-2" }),
    ],
    WBS,
    "un",
    [apuA],
  );
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  assert.equal(prepared.lines.length, 1);
  assert.equal(prepared.lines[0]?.wbsNodeId, WBS);
  assert.equal(prepared.lines[0]?.costAnalysisLineId, "apu-a");
  assert.equal(prepared.lines[0]?.sortOrder, 0);
  assert.equal(prepared.lines[0]?.lineType, "MATERIAL");
});

test("preparePurchaseRequestLinesForSubmit uses SERVICE + LABOR costType for labor APU", () => {
  const laborApu: PurchaseRequestApuLine = {
    id: "apu-lab",
    description: "Ayudante",
    unit: "hs",
    unitCost: "5000.0000",
    productId: null,
    quantity: "8",
    category: "LABOR",
  };
  const prepared = preparePurchaseRequestLinesForSubmit(
    [line({ costAnalysisLineId: "apu-lab", description: "Ayudante", quantity: "8", unit: "hs" })],
    WBS,
    "hs",
    [laborApu],
  );
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  assert.equal(prepared.lines[0]?.lineType, "SERVICE");
  assert.equal(prepared.lines[0]?.costType, "LABOR");
});

test("preparePurchaseRequestLinesForSubmit uses defaultCostType without APU", () => {
  const prepared = preparePurchaseRequestLinesForSubmit(
    [line({ description: "Cuadrilla", quantity: "10", unit: "hs" })],
    WBS,
    "hs",
    [],
    { defaultCostType: "LABOR" },
  );
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  assert.equal(prepared.lines[0]?.lineType, "SERVICE");
  assert.equal(prepared.lines[0]?.costType, "LABOR");
});

test("preparePurchaseRequestLinesForSubmit prefers line costType on edit", () => {
  const prepared = preparePurchaseRequestLinesForSubmit(
    [line({ description: "Equipo", quantity: "2", unit: "d", costType: "EQUIPMENT" })],
    WBS,
    "d",
    [],
    { defaultCostType: "LABOR" },
  );
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  assert.equal(prepared.lines[0]?.lineType, "SERVICE");
  assert.equal(prepared.lines[0]?.costType, "EQUIPMENT");
});

test("selectedApuIds collects bound lines", () => {
  assert.deepEqual(
    [...selectedApuIds([
      line({ costAnalysisLineId: "apu-a" }),
      line({ rowKey: "r2", costAnalysisLineId: "apu-c" }),
    ])].sort(),
    ["apu-a", "apu-c"],
  );
});
