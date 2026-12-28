import { utils } from "xlsx";
import { Prisma } from "@bloqer/database";
import {
  addDecimal,
  compareDecimal,
  multiplyDecimal,
  roundMoney,
  roundQty,
  roundRatePct,
  roundToDecimals,
} from "@bloqer/utils";
import {
  isBudgetDecimalWithinStorage,
  publishContractSheetSchema,
  saveContractMeasurementSchema,
  type SaveContractMeasurementInput,
} from "@bloqer/validators";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { ServiceError, type ServiceContext } from "../types";
import { authorizeCertification } from "./certification-scope";
import { getContractMeasurementSheet } from "./contract-measurement.service";
import { checkSheetDistribution, contractPeriodAmount } from "./contract-sheet-calc";
import {
  address,
  decimalCell,
  invalid,
  label,
  normalized,
  readContractWorkbook,
  type WorkbookSource,
} from "./contract-sheet-import-source";

export { previewContractCertificatePdf } from "./contract-sheet-import-pdf";

export type ContractImportIssue = { cell: string | null; message: string };
export type ContractSheetPreviewItem = {
  code: string;
  name: string;
  unit: string;
  quantity: string;
  incidencePct: string;
  amount: string;
  groupCode?: string;
  groupName?: string;
  sourceRow: number;
};
export type ContractMeasurementPreviewItem = {
  code: string;
  name: string;
  incidencePct: string;
  amount: string;
  sourceRow: number;
  previousPct: string;
  periodPct: string;
  cumulativePct: string;
  periodAmount: string;
};
export type ContractSheetPreviewOptions = { sheetName?: string; expectedAmount?: string };
export type ContractMeasurementPreviewOptions = ContractSheetPreviewOptions & {
  /** Excel column containing the previous measurement. Labels need not be unique. */
  blockStartColumn?: string;
  items?: ReadonlyArray<{
    code: string;
    name?: string;
    incidencePct: string;
    amount: string;
    previousPct?: string;
  }>;
};

function headers(source: WorkbookSource) {
  for (let row = 1; row <= Math.min(source.endRow, 60); row++) {
    const cells = Array.from({ length: source.endColumn + 1 }, (_, index) =>
      normalized(label(source.cell(row, index))),
    );
    const find = (pattern: RegExp) => cells.findIndex((value) => pattern.test(value));
    const code = find(/^(N|NRO|CODIGO|ITEM)$/);
    const name = find(/^(RUBROS? E ITEMS?|DESCRIPCION|DENOMINACION|PARTIDA)$/);
    const incidence = find(/^(?:DE )?(?:INC|INCIDENCIA)(?: DEL?)?(?: ITEMS?)?$/);
    const amount = find(/^(?:VALOR|IMPORTE|MONTO|PRECIO)(?: TOTAL)?(?: DEL)?(?: ITEMS?)?$/);
    if ([code, name, incidence, amount].some((c) => c < 0)) continue;
    const groupAmount = find(/^(?:VALOR|IMPORTE|MONTO)(?: DEL)? RUBRO$/);
    const quantity = find(/^(CANTIDAD|CANT)$/);
    const unit = find(/^(UNIDAD|UNIDAD DE MEDIDA|UN|UM|U M)$/);
    const unitPrice = find(/^(?:(?:VALOR|PRECIO) UNITARIO(?: DEL ITEM)?|P U|PU)$/);
    return { row, cells, code, name, incidence, amount, groupAmount, quantity, unit, unitPrice };
  }
  invalid("No se encontró una cabecera con código, descripción, incidencia e importe de partida.");
}

function decimalInput(value: string) {
  if (
    typeof value !== "string" ||
    !/^\d{1,14}(?:\.\d{1,12})?$/.test(value) ||
    !isBudgetDecimalWithinStorage(value)
  ) {
    invalid("El importe o porcentaje de referencia no es válido.");
  }
  return value;
}

const weighted = (base: string, pct: string) => multiplyDecimal(multiplyDecimal(base, pct), "0.01");
const sum = (values: string[]) => values.reduce((a, b) => addDecimal(a, b), "0");

/** Read both supported templates without writing to the operational budget or applying formulas. */
function readRows(source: WorkbookSource, options: ContractSheetPreviewOptions) {
  const { cell, sheetName } = source;
  const h = headers(source);
  const errors: ContractImportIssue[] = [];
  const warnings: ContractImportIssue[] = [];
  const rows: Array<Omit<ContractSheetPreviewItem, "unit" | "quantity">> = [];
  const seen = new Set<string>();
  let group: { groupCode: string; groupName: string } | undefined;
  let total: { row: number; column: number; amount: string } | undefined;
  for (let row = h.row + 1; row <= source.endRow; row++) {
    const codeCell = cell(row, h.code);
    const code = String(codeCell?.w ?? codeCell?.v ?? "").trim();
    const nameCell = cell(row, h.name);
    const name = label(nameCell);
    const amountCell = cell(row, h.amount);
    const incidenceCell = cell(row, h.incidence);
    const categoryAmount = cell(row, h.groupAmount);
    if (
      codeCell?.t === "e" ||
      nameCell?.t === "e" ||
      codeCell?.f?.includes("[") ||
      nameCell?.f?.includes("[")
    ) {
      errors.push({
        cell: address(row, h.code),
        message: "Revisá las fórmulas de código y descripción.",
      });
      continue;
    }
    // Some templates include a second incidence check below the grand total.
    if (
      total &&
      !code &&
      !name &&
      !label(amountCell) &&
      !label(categoryAmount) &&
      incidenceCell?.f
    ) {
      const check = decimalCell(incidenceCell, true);
      if (!check || roundRatePct(check) !== "100.0000") {
        warnings.push({
          cell: address(row, h.incidence),
          message: "El control de incidencias del archivo difiere de 100 %.",
        });
      }
      continue;
    }
    const summary = /^(TOTAL|TOTALES)( |$)/.test(normalized(code || name));
    if (summary || (!code && !name && label(categoryAmount))) {
      const column = label(categoryAmount) ? h.groupAmount : h.amount;
      const amount = decimalCell(cell(row, column));
      if (!amount || total) {
        errors.push({
          cell: address(row, column),
          message: "Total contractual inválido o repetido. Revisá la hoja.",
        });
      } else total = { row, column, amount: roundMoney(amount) };
      continue;
    }
    if (
      !label(amountCell) &&
      !label(incidenceCell) &&
      !label(cell(row, h.quantity)) &&
      !label(cell(row, h.unit)) &&
      !amountCell?.f &&
      !incidenceCell?.f
    ) {
      if ((!code && !name) || /^SON PESOS\b/.test(normalized(code || name))) continue;
      if (code && name && (label(categoryAmount) || !code.includes("."))) {
        if (!seen.has(code)) {
          seen.add(code);
          group = { groupCode: code, groupName: name };
          continue;
        }
      }
    }
    const at = address(row, h.code);
    if (!code || !name || seen.has(code)) {
      errors.push({
        cell: at,
        message: "Falta código o descripción, o el código ya existe en el archivo.",
      });
      continue;
    }
    seen.add(code);
    if (codeCell?.t === "n" && !Number.isInteger(codeCell.v)) {
      warnings.push({
        cell: at,
        message: "Código numérico. Confirmá que conserve ceros finales o ingresalo como texto.",
      });
    }
    const rawAmount = decimalCell(amountCell);
    const rawPct = decimalCell(incidenceCell, true);
    if (!rawAmount || !rawPct) {
      errors.push({
        cell: address(row, !rawAmount ? h.amount : h.incidence),
        message:
          "Revisá importe e incidencia. Usá valores no negativos o fórmulas con resultado guardado.",
      });
      continue;
    }
    rows.push({
      ...group,
      code,
      name,
      sourceRow: row,
      amount: roundMoney(rawAmount),
      incidencePct: roundRatePct(rawPct),
    });
  }
  const expected =
    options.expectedAmount === undefined ? null : roundMoney(decimalInput(options.expectedAmount));
  const contractAmount = total?.amount ?? expected;
  const totalCell = total ? address(total.row, total.column) : null;
  if (!rows.length) errors.push({ cell: null, message: "No se identificaron partidas medibles." });
  if (!contractAmount || compareDecimal(contractAmount, "0") <= 0) {
    errors.push({
      cell: totalCell,
      message:
        "Falta el monto adjudicado. Indicá el importe del contrato para cotejar la planilla.",
    });
  } else if (expected && contractAmount !== expected) {
    errors.push({
      cell: totalCell,
      message: "El total de la planilla difiere del importe contractual vigente.",
    });
  }
  const itemAmountTotal = roundMoney(sum(rows.map((item) => item.amount)));
  const incidenceTotalPct = roundRatePct(sum(rows.map((item) => item.incidencePct)));
  if (incidenceTotalPct !== "100.0000")
    errors.push({ cell: null, message: "Las incidencias de las partidas deben sumar 100 %." });
  if (contractAmount) {
    for (const row of rows) {
      if (roundMoney(weighted(contractAmount, row.incidencePct)) !== row.amount) {
        warnings.push({
          cell: address(row.sourceRow, h.amount),
          message:
            "Precio total distinto de la incidencia aplicada al contrato. Confirmá el criterio de valuación.",
        });
      }
    }
    if (itemAmountTotal !== contractAmount) {
      warnings.push({
        cell: totalCell,
        message: compareDecimal(itemAmountTotal, contractAmount) > 0
          ? "La suma de partidas a centavos supera el contrato. Revisá la diferencia antes de publicar. No se podrá certificar el 100 % si el acumulado excede el monto adjudicado."
          : "La suma de partidas a centavos difiere del contrato. Revisá la diferencia antes de confirmar.",
      });
    }
  }
  return {
    h,
    rows,
    total,
    result: { sheetName, contractAmount, itemAmountTotal, incidenceTotalPct, errors, warnings },
  };
}

export function previewContractSheetXlsx(
  bytes: Uint8Array,
  options: ContractSheetPreviewOptions = {},
) {
  const source = readContractWorkbook(bytes, options.sheetName);
  const { h, rows, result } = readRows(source, options);
  if (h.unit < 0 || h.quantity < 0)
    invalid("La cotización debe indicar unidad y cantidad por partida.");
  const items: ContractSheetPreviewItem[] = [];
  for (const row of rows) {
    const unitCell = source.cell(row.sourceRow, h.unit);
    const unit = unitCell?.t === "s" && !unitCell.f?.includes("[") ? label(unitCell) : "";
    const quantity = decimalCell(source.cell(row.sourceRow, h.quantity));
    if (!unit || !quantity || compareDecimal(roundQty(quantity), "0") <= 0) {
      result.errors.push({
        cell: address(row.sourceRow, !unit ? h.unit : h.quantity),
        message: "Indicá la unidad y una cantidad mayor a cero.",
      });
      continue;
    }
    const unitPrice = source.cell(row.sourceRow, h.unitPrice);
    if (label(unitPrice) || unitPrice?.f) {
      const price = decimalCell(unitPrice);
      const at = address(row.sourceRow, h.unitPrice);
      if (!price)
        result.errors.push({ cell: at, message: "Revisá el precio unitario de la partida." });
      else if (roundMoney(multiplyDecimal(price, quantity)) !== row.amount) {
        result.warnings.push({
          cell: at,
          message: "Cantidad por precio unitario difiere del total del ítem.",
        });
      }
    }
    items.push({ ...row, unit, quantity: roundQty(quantity) });
  }
  if (result.contractAmount && !result.errors.length) {
    const parsed = publishContractSheetSchema.shape.items.safeParse(items);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const item = typeof issue.path[0] === "number" ? items[issue.path[0]] : null;
        result.errors.push({
          cell: item ? address(item.sourceRow, h.code) : null,
          message: item
            ? "Revisá la extensión del código, el nombre, la unidad y los números de la partida."
            : "La cantidad de partidas excede el límite de la planilla contractual.",
        });
      }
    } else {
      try {
        checkSheetDistribution(parsed.data, new Prisma.Decimal(result.contractAmount));
      } catch (error) {
        if (!(error instanceof ServiceError)) throw error;
        result.errors.push({ cell: null, message: error.message });
      }
    }
  }
  const difference = result.contractAmount
    ? serializeMoneyDecimal(new Prisma.Decimal(result.contractAmount).minus(result.itemAmountTotal))
    : null;
  return { ...result, items, difference };
}

export function previewContractMeasurementXlsx(
  bytes: Uint8Array,
  options: ContractMeasurementPreviewOptions = {},
) {
  const source = readContractWorkbook(bytes, options.sheetName);
  const { h, rows, total, result } = readRows(source, options);
  const { errors, warnings, contractAmount } = result;
  if (rows.length > 2000)
    invalid("El acta excede el límite de partidas de una planilla contractual.");
  const blocks = h.cells.flatMap((name, c) => {
    if (
      !name.endsWith("ANTERIOR") ||
      !/(ACTUAL|PERIODO|MES)$/.test(h.cells[c + 1] ?? "") ||
      !/ACUMULAD[AO]$/.test(h.cells[c + 2] ?? "")
    )
      return [];
    return [{ startColumn: utils.encode_col(c), label: label(source.cell(h.row - 1, c)) }];
  });
  if (!blocks.length) invalid("Faltan las columnas de medición anterior, del período y acumulada.");
  for (const block of blocks) {
    if (
      !block.label ||
      blocks.filter((other) => normalized(other.label) === normalized(block.label)).length > 1
    ) {
      warnings.push({
        cell: block.startColumn + Math.max(1, h.row - 1),
        message: "Período sin rótulo o repetido. Confirmá el bloque de medición.",
      });
    }
  }
  const selectedBlock =
    blocks.find((block) => block.startColumn === options.blockStartColumn?.trim().toUpperCase()) ??
    null;
  const items: ContractMeasurementPreviewItem[] = [];
  if (!selectedBlock) {
    if (options.blockStartColumn !== undefined)
      invalid("La columna indicada no corresponde al inicio de un período.");
    return {
      ...result,
      blocks,
      selectedBlock,
      items,
      periodAmount: null,
      periodIncidencePct: null,
      amountByIncidence: null,
    };
  }
  const col = utils.decode_col(selectedBlock.startColumn);
  const precedingBlock = blocks[blocks.indexOf(selectedBlock) - 1];
  const priorCol = precedingBlock ? utils.decode_col(precedingBlock.startColumn) + 2 : null;
  for (let r = 1; r < h.row - 1; r++) {
    const heading = normalized(label(source.cell(r, h.code)));
    if (
      heading.startsWith("ACTA DE MEDICION") &&
      !heading.includes(normalized(selectedBlock.label))
    ) {
      warnings.push({
        cell: address(r, h.code),
        message:
          "El encabezado del acta difiere del bloque elegido. Confirmá el período con el documento de origen.",
      });
    }
  }
  const expected = new Map(options.items?.map((item) => [item.code, item]));
  if (options.items && expected.size !== options.items.length)
    invalid("La referencia contractual contiene códigos repetidos.");
  const hasMonthly = h.cells[col + 3]?.includes("INCIDENCIA MENSUAL");
  const hasCumulative = h.cells[col + 4]?.includes("INCIDENCIA ACUMULADA");
  const checkWeight = (row: number, column: number, computed: string) => {
    const stored = decimalCell(source.cell(row, column), true);
    if (stored == null || roundToDecimals(stored, 10) !== roundToDecimals(computed, 10)) {
      warnings.push({
        cell: address(row, column),
        message:
          "La incidencia guardada difiere del cálculo por partida. Revisá la fórmula original.",
      });
    }
  };
  for (const row of rows) {
    const r = row.sourceRow;
    const previous = decimalCell(source.cell(r, col), true);
    const current = decimalCell(source.cell(r, col + 1), true);
    const cumulative = decimalCell(source.cell(r, col + 2), true);
    if (!previous || !current || !cumulative) {
      errors.push({
        cell: address(r, !previous ? col : !current ? col + 1 : col + 2),
        message: "Falta un porcentaje válido de 0 a 100. Un dato vacío no equivale a cero.",
      });
      continue;
    }
    const [previousPct, periodPct, cumulativePct] = [
      roundRatePct(previous),
      roundRatePct(current),
      roundRatePct(cumulative),
    ] as const;
    if (roundRatePct(addDecimal(previousPct, periodPct)) !== cumulativePct) {
      errors.push({
        cell: address(r, col + 2),
        message: "El acumulado no coincide con el anterior más el período.",
      });
    }
    if (priorCol !== null) {
      const priorBlockPct = decimalCell(source.cell(r, priorCol), true);
      if (!priorBlockPct || roundRatePct(priorBlockPct) !== previousPct) {
        warnings.push({
          cell: address(r, col),
          message: "El anterior no coincide con el acumulado del bloque precedente.",
        });
      }
    }
    const ref = expected.get(row.code);
    if (options.items) {
      if (
        !ref ||
        row.amount !== roundMoney(decimalInput(ref.amount)) ||
        row.incidencePct !== roundRatePct(decimalInput(ref.incidencePct))
      ) {
        errors.push({
          cell: address(r, h.code),
          message: "Partida ausente o con distinto importe o incidencia en el contrato.",
        });
      } else {
        if (ref.name && normalized(ref.name) !== normalized(row.name)) {
          warnings.push({
            cell: address(r, h.name),
            message: "La descripción difiere de la partida contractual.",
          });
        }
        if (
          ref.previousPct != null &&
          previousPct !== roundRatePct(decimalInput(ref.previousPct))
        ) {
          errors.push({
            cell: address(r, col),
            message: "El anterior difiere del certificado. Conciliá el historial antes de emitir.",
          });
        }
      }
      expected.delete(row.code);
    }
    const periodWeight = weighted(row.incidencePct, periodPct);
    if (hasMonthly) checkWeight(r, col + 3, periodWeight);
    if (hasCumulative) checkWeight(r, col + 4, weighted(row.incidencePct, cumulativePct));
    const amount = contractPeriodAmount(
      new Prisma.Decimal(row.amount),
      new Prisma.Decimal(periodPct),
    );
    items.push({
      ...row,
      previousPct,
      periodPct,
      cumulativePct,
      periodAmount: serializeMoneyDecimal(amount),
    });
  }
  for (const item of expected.values())
    errors.push({ cell: null, message: `Falta la partida contractual ${item.code} en el acta.` });
  // D-168: each line uses its awarded amount. The weighted calculation is a separate cross-check.
  const monthly = sum(items.map((item) => weighted(item.incidencePct, item.periodPct)));
  const accumulated = sum(items.map((item) => weighted(item.incidencePct, item.cumulativePct)));
  if (total && hasMonthly) checkWeight(total.row, col + 3, monthly);
  if (total && hasCumulative) checkWeight(total.row, col + 4, accumulated);
  const periodAmount = errors.length
    ? null
    : roundMoney(sum(items.map((item) => item.periodAmount)));
  const amountByIncidence =
    contractAmount && !errors.length ? roundMoney(weighted(contractAmount, monthly)) : null;
  if (amountByIncidence && periodAmount !== amountByIncidence) {
    warnings.push({
      cell: null,
      message:
        "El cálculo por incidencias y la suma de las partidas difieren. No se redistribuyeron centavos.",
    });
  }
  return {
    ...result,
    blocks,
    selectedBlock,
    items,
    periodAmount,
    amountByIncidence,
    periodIncidencePct: errors.length ? null : roundRatePct(monthly),
  };
}

export type ContractMeasurementReviewOptions = ContractSheetPreviewOptions & {
  blockStartColumn: string;
  expectedAmount: string;
  items: ReadonlyArray<{
    contractItemId: string;
    code: string;
    name: string;
    amount: string;
    incidencePct: string;
    previousPct: string;
    previousPhysicalPct: string;
  }>;
  reviewed?: ReadonlyArray<{ contractItemId: string; periodPct: string; physicalPct: string }>;
};

/**
 * Pass the authorized rows from getContractMeasurementSheet. No line is pre-approved.
 * Return only explicitly reviewed changes. Unselected draft rows are never marked for deletion.
 * The save service must still check scope, revision, source and limits under its project lock.
 */
export function reconcileContractMeasurementXlsx(
  bytes: Uint8Array,
  options: ContractMeasurementReviewOptions,
) {
  const preview = previewContractMeasurementXlsx(bytes, options);
  if (!preview.selectedBlock) invalid("Elegí el bloque de medición del acta.");
  const byId = new Map(options.items.map((item) => [item.contractItemId, item]));
  const reviewed = new Map(options.reviewed?.map((row) => [row.contractItemId, row]));
  if (
    byId.size !== options.items.length ||
    reviewed.size !== (options.reviewed?.length ?? 0) ||
    [...reviewed.keys()].some((id) => !byId.has(id))
  )
    invalid("Hay partidas repetidas o fuera de la planilla.");

  const sourceByCode = new Map(preview.items.map((item) => [item.code, item]));
  const messages = new Map<number, string[]>();
  for (const issue of [...preview.errors, ...preview.warnings]) {
    if (!issue.cell) continue;
    const row = utils.decode_cell(issue.cell).r + 1;
    messages.set(row, [...(messages.get(row) ?? []), issue.message]);
  }
  const proposals: SaveContractMeasurementInput["rows"] = [];
  const review = options.items.map((item) => {
    const source = sourceByCode.get(item.code) ?? null;
    const issues = source
      ? (messages.get(source.sourceRow) ?? [])
      : ["Falta una medición válida en el acta."];
    const selection = reviewed.get(item.contractItemId);
    const physicalPct = selection?.physicalPct;
    const hasProgress = !!source && compareDecimal(source.periodPct, "0") > 0;
    if (selection) {
      if (physicalPct === undefined || !source || !hasProgress)
        invalid("Confirmá un avance físico y una medición económica positiva.");
      if (compareDecimal(decimalInput(selection.periodPct), source.periodPct) !== 0) {
        throw new ServiceError(
          "CONFLICT",
          "Cambió el porcentaje revisado. Volvé a comparar el acta.",
        );
      }
      proposals.push({
        contractItemId: item.contractItemId,
        included: true,
        previousPct: item.previousPct,
        periodPct: source.periodPct,
        physicalPct,
      });
    }
    return {
      contractItemId: item.contractItemId,
      code: item.code,
      previousPct: item.previousPct,
      previousPhysicalPct: item.previousPhysicalPct,
      source,
      issues,
      physicalPct: physicalPct ?? null,
      needsReview: issues.length > 0 || (hasProgress && physicalPct === undefined),
    };
  });
  const proposedRows: SaveContractMeasurementInput["rows"] = [];
  if (proposals.length && !preview.errors.length) {
    const parsed = saveContractMeasurementSchema.shape.rows.safeParse(proposals);
    if (!parsed.success) invalid("Revisá los identificadores y los porcentajes confirmados.");
    for (const row of parsed.data) {
      const item = byId.get(row.contractItemId)!;
      if (
        !row.included ||
        compareDecimal(addDecimal(decimalInput(item.previousPhysicalPct), row.physicalPct), "100") >
          0
      ) {
        invalid(`El avance físico de ${item.code} supera 100 %.`);
      }
      proposedRows.push(row);
    }
  }
  return { ...preview, selectedBlock: preview.selectedBlock, review, proposedRows };
}

export type ContractMeasurementImportOptions = Pick<
  ContractMeasurementReviewOptions,
  "sheetName" | "blockStartColumn" | "reviewed"
> & { expectedRevision?: string };

const months = [
  "ENERO",
  "FEBRERO",
  "MARZO",
  "ABRIL",
  "MAYO",
  "JUNIO",
  "JULIO",
  "AGOSTO",
  "SEPTIEMBRE",
  "OCTUBRE",
  "NOVIEMBRE",
  "DICIEMBRE",
];

/** Compare the chosen monthly block, not the filename or the first month found anywhere in the file. */
export function contractBlockMatchesPeriod(title: string, start: string, end: string) {
  const parts = normalized(title)
    .replace(/\bSETIEMBRE\b/g, "SEPTIEMBRE")
    .split(" ");
  const labels = parts.filter((part) => months.includes(part));
  const years = parts.filter((part) => /^\d{4}$/.test(part));
  if (labels.length !== 1 || years.length !== 1) return false;
  const month = String(months.indexOf(labels[0]!) + 1).padStart(2, "0");
  return [start, end].every((date) => date.slice(0, 7) === years[0] + "-" + month);
}

/**
 * Read-only integration. Scope and history come from the authorized draft, never the upload.
 * The operator must return both economic and physical percentages for every selected item.
 * A valid proposedInput still requires a separate explicit saveContractMeasurement call.
 */
export async function reviewContractMeasurementImport(
  certificationId: string,
  bytes: Uint8Array,
  options: ContractMeasurementImportOptions,
  ctx: ServiceContext,
) {
  await authorizeCertification(ctx, "EDIT");
  const sheet = await getContractMeasurementSheet(certificationId, ctx);
  if (sheet.status !== "DRAFT")
    throw new ServiceError("CONFLICT", "Solo se puede conciliar un borrador.");
  if (
    (options.reviewed?.length || options.expectedRevision !== undefined) &&
    options.expectedRevision !== sheet.revision
  ) {
    throw new ServiceError("CONFLICT", "El borrador cambió. Volvé a revisar el archivo.");
  }
  const result = reconcileContractMeasurementXlsx(bytes, {
    ...options,
    expectedAmount: sheet.amount,
    items: sheet.rows,
  });
  if (!contractBlockMatchesPeriod(result.selectedBlock.label, sheet.periodStart, sheet.periodEnd)) {
    result.errors.push({
      cell: null,
      message:
        "No se pudo vincular el mes elegido con el período del borrador. Revisá la selección o medí manualmente.",
    });
    result.periodAmount = null;
    result.periodIncidencePct = null;
    result.amountByIncidence = null;
  }
  const proposedRows = result.errors.length ? [] : result.proposedRows;
  const proposedInput = proposedRows.length
    ? saveContractMeasurementSchema.parse({
        certificationId,
        expectedRevision: sheet.revision,
        rows: proposedRows,
      })
    : null;
  const selectedAmount = proposedInput
    ? roundMoney(
        sum(
          result.review.flatMap((row) =>
            row.physicalPct !== null && row.source ? [row.source.periodAmount] : [],
          ),
        ),
      )
    : null;
  return {
    ...result,
    proposedRows,
    proposedInput,
    selectedAmount,
    revision: sheet.revision,
    periodStart: sheet.periodStart,
    periodEnd: sheet.periodEnd,
    contractSheetId: sheet.contractSheetId,
    currency: sheet.currency,
    sheetWarnings: sheet.warnings,
  };
}
