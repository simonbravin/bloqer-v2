import { addDecimal, multiplyDecimal, roundMoney, roundQty } from "@bloqer/utils";

/** Minimal APU shape for form helpers (matches WbsApuOption). */
export type PurchaseRequestApuLine = {
  id: string;
  description: string;
  unit: string;
  /** APU unit cost (resource $/u), not whole WBS item cost. */
  unitCost: string;
  productId: string | null;
  quantity: string | null;
  needQty?: string | null;
  orderedQty?: string | null;
  shortfallQty?: string | null;
  /** CostCategory of the APU line (MATERIAL / LABOR / EQUIPMENT). */
  category?: string | null;
};

export type PurchaseRequestLineDraft = {
  rowKey: string;
  costAnalysisLineId: string | null;
  description: string;
  quantity: string;
  unit: string;
  productId: string | null;
  /** Preserved on edit for free-text lines without APU ([D-099]). */
  costType?: PurchaseRequestSubmitLine["costType"];
};

export type PurchaseRequestSubmitLine = {
  wbsNodeId: string;
  lineType: "MATERIAL" | "SERVICE" | "OTHER";
  productId: string | null;
  costAnalysisLineId: string | null;
  description: string;
  unit: string;
  quantity: string;
  sortOrder: number;
  costType?: "MATERIAL" | "LABOR" | "EQUIPMENT" | "SUBCONTRACT" | "OTHER" | null;
};

export type ApuCoverage = {
  totalApuCount: number;
  selectedApuCount: number;
  remainingApuCount: number;
  remainingWithShortfallCount: number;
  allSelected: boolean;
  hasApuCatalog: boolean;
};

export function createPurchaseRequestLineKey(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `pr-line-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createEmptyPurchaseRequestLine(defaultUnit = ""): PurchaseRequestLineDraft {
  return {
    rowKey: createPurchaseRequestLineKey(),
    costAnalysisLineId: null,
    description: "",
    quantity: "1",
    unit: defaultUnit,
    productId: null,
  };
}

export function createPurchaseRequestLineFromInitial(initial: {
  description?: string;
  quantity?: string;
  productId?: string;
  costAnalysisLineId?: string;
  unit?: string;
}): PurchaseRequestLineDraft {
  return {
    rowKey: createPurchaseRequestLineKey(),
    costAnalysisLineId: initial.costAnalysisLineId ?? null,
    description: initial.description ?? "",
    quantity: initial.quantity ?? "1",
    unit: initial.unit ?? "",
    productId: initial.productId ?? null,
  };
}

export function isPositiveQtyString(raw: string | null | undefined): boolean {
  if (raw == null || raw === "") return false;
  try {
    const s = roundQty(raw);
    return s !== "0.0000" && !s.startsWith("-");
  } catch {
    return false;
  }
}

/** Null means incomplete coverage. Only old options that omit shortfallQty use quantity. */
export function apuQuantityHint(apu: PurchaseRequestApuLine): string | null {
  return apu.shortfallQty === undefined ? apu.quantity : apu.shortfallQty;
}

export function apuPrefillQuantity(apu: PurchaseRequestApuLine): string {
  const raw = apuQuantityHint(apu);
  return raw != null && isPositiveQtyString(raw) ? raw : "";
}

export function apuHasShortfall(apu: PurchaseRequestApuLine): boolean {
  return isPositiveQtyString(apuQuantityHint(apu));
}

/** Line budget estimate = qty × APU unit cost (2 dp). */
export function computeApuLineEstimatedAmount(quantity: string, unitCost: string | null | undefined): string | null {
  if (unitCost == null || unitCost === "" || !isPositiveQtyString(quantity)) return null;
  try {
    return roundMoney(multiplyDecimal(quantity, unitCost));
  } catch {
    return null;
  }
}

/** D-130. Normalize spelling only; a different unit cannot use this price. */
export function matchesRequestUnit(unit: string, apu: PurchaseRequestApuLine): boolean {
  return Boolean(unit.trim()) && unit.trim().toLowerCase() === apu.unit.trim().toLowerCase();
}

/** Keep the manual work but detach the previous budget's references. */
export function changeRequestWbs(lines: PurchaseRequestLineDraft[], unit: string, fromAudio: boolean) {
  return lines.map((line) => ({
    ...line,
    unit: fromAudio
      ? line.unit
      : isBlankPurchaseRequestLine(line) && line.quantity === "1" && !line.unit
        ? unit
        : line.unit || "un",
    costAnalysisLineId: null,
    productId: null,
  }));
}

/** A missing or incompatible reference must not turn a subtotal into a total. */
export function sumPurchaseRequestApuEstimates(
  lines: PurchaseRequestLineDraft[],
  apuLines: PurchaseRequestApuLine[],
): string | null {
  const apuById = new Map(apuLines.map((a) => [a.id, a]));
  let total: string | null = null;
  for (const line of lines) {
    if (isBlankPurchaseRequestLine(line)) continue;
    const apu = line.costAnalysisLineId && apuById.get(line.costAnalysisLineId);
    if (!apu || !matchesRequestUnit(line.unit, apu)) return null;
    if (!isPositiveQtyString(line.quantity) || !apu.unitCost) return null;
    const lineAmount = multiplyDecimal(line.quantity, apu.unitCost);
    total = total == null ? lineAmount : addDecimal(total, lineAmount);
  }
  return total === null ? null : roundMoney(total);
}

export function selectedApuIds(lines: PurchaseRequestLineDraft[]): Set<string> {
  const ids = new Set<string>();
  for (const line of lines) {
    if (line.costAnalysisLineId) ids.add(line.costAnalysisLineId);
  }
  return ids;
}

export function computeApuCoverage(apuLines: PurchaseRequestApuLine[], lines: PurchaseRequestLineDraft[]): ApuCoverage {
  const totalApuCount = apuLines.length;
  const selected = selectedApuIds(lines);
  const selectedApuCount = apuLines.filter((a) => selected.has(a.id)).length;
  const remaining = apuLines.filter((a) => !selected.has(a.id));
  const remainingWithShortfallCount = remaining.filter(apuHasShortfall).length;
  return {
    totalApuCount,
    selectedApuCount,
    remainingApuCount: remaining.length,
    remainingWithShortfallCount,
    allSelected: totalApuCount > 0 && selectedApuCount >= totalApuCount,
    hasApuCatalog: totalApuCount > 0,
  };
}

export function formatApuCoverageHint(coverage: ApuCoverage): string | null {
  if (!coverage.hasApuCatalog) {
    return "Sin insumos APU en esta partida. Escribí lo que necesitás.";
  }
  if (coverage.allSelected) {
    return "Están todos los insumos APU de esta partida en la solicitud.";
  }
  if (coverage.remainingApuCount <= 0) return null;
  const rest = coverage.remainingApuCount;
  const withShort = coverage.remainingWithShortfallCount;
  if (withShort > 0) {
    return `Hay ${rest} insumo${rest === 1 ? "" : "s"} APU más en esta partida (${withShort} con faltante).`;
  }
  return `Hay ${rest} insumo${rest === 1 ? "" : "s"} APU más en esta partida.`;
}

export function applyApuToPurchaseRequestLine(
  line: PurchaseRequestLineDraft,
  apu: PurchaseRequestApuLine | null | undefined,
): PurchaseRequestLineDraft {
  if (!apu) {
    return {
      ...line,
      costAnalysisLineId: null,
      productId: null,
    };
  }
  return {
    ...line,
    costAnalysisLineId: apu.id,
    costType:
      apu.category === "LABOR" || apu.category === "EQUIPMENT" || apu.category === "MATERIAL"
        ? apu.category
        : line.costType,
    description: apu.description,
    unit: apu.unit,
    productId: apu.productId,
    quantity: apuPrefillQuantity(apu),
  };
}

export function isBlankPurchaseRequestLine(line: PurchaseRequestLineDraft): boolean {
  // An untouched placeholder starts with one unit. Keep entered quantities and
  // catalog references for validation even if the description is still missing.
  const quantity = line.quantity.trim();
  return !line.costAnalysisLineId && !line.productId && !line.description.trim() && (!quantity || quantity === "1");
}

export function buildLinesFromApuShortfalls(
  apuLines: PurchaseRequestApuLine[],
  existingLines: PurchaseRequestLineDraft[],
  defaultUnit = "",
): PurchaseRequestLineDraft[] {
  const used = selectedApuIds(existingLines);
  return apuLines
    .filter((a) => !used.has(a.id) && apuHasShortfall(a))
    .map((apu) => applyApuToPurchaseRequestLine(createEmptyPurchaseRequestLine(defaultUnit), apu));
}

/** Append shortfall APUs; drop blank rows unless the user already started non-blank lines. */
export function mergeApuShortfallLines(
  apuLines: PurchaseRequestApuLine[],
  existingLines: PurchaseRequestLineDraft[],
  defaultUnit = "",
): PurchaseRequestLineDraft[] {
  const added = buildLinesFromApuShortfalls(apuLines, existingLines, defaultUnit);
  if (added.length === 0) return existingLines;
  const nonBlank = existingLines.filter((l) => !isBlankPurchaseRequestLine(l));
  if (nonBlank.length === 0) return added;
  return [...nonBlank, ...added];
}

export function availableApuLinesForRow(
  apuLines: PurchaseRequestApuLine[],
  lines: PurchaseRequestLineDraft[],
  rowKey: string,
): PurchaseRequestApuLine[] {
  const current = lines.find((l) => l.rowKey === rowKey)?.costAnalysisLineId ?? null;
  const usedElsewhere = new Set(
    lines.filter((l) => l.rowKey !== rowKey && l.costAnalysisLineId).map((l) => l.costAnalysisLineId!),
  );
  return apuLines.filter((a) => a.id === current || !usedElsewhere.has(a.id));
}

export function validatePurchaseRequestLines(lines: PurchaseRequestLineDraft[]): string | null {
  const substantive = lines.filter((l) => !isBlankPurchaseRequestLine(l));
  if (substantive.length === 0) {
    return "Agregá al menos un material";
  }
  for (const line of substantive) {
    if (!line.description.trim()) {
      return "Completá la descripción en cada línea";
    }
    if (!isPositiveQtyString(line.quantity)) {
      return "La cantidad debe ser mayor a cero en cada línea";
    }
  }
  const apuIds = substantive.map((l) => l.costAnalysisLineId).filter((id): id is string => Boolean(id));
  if (new Set(apuIds).size !== apuIds.length) {
    return "No podés repetir el mismo insumo APU en la solicitud";
  }
  return null;
}

export function preparePurchaseRequestLinesForSubmit(
  lines: PurchaseRequestLineDraft[],
  wbsNodeId: string,
  budgetUnit: string,
  apuCatalog: PurchaseRequestApuLine[] = [],
  opts?: {
    /** When line has no APU category (free text), inherit board/prefill costType. */
    defaultCostType?: PurchaseRequestSubmitLine["costType"];
  },
): { ok: true; lines: PurchaseRequestSubmitLine[] } | { ok: false; error: string } {
  const validationError = validatePurchaseRequestLines(lines);
  if (validationError) return { ok: false, error: validationError };

  const apuById = new Map(apuCatalog.map((a) => [a.id, a]));
  const substantive = lines.filter((l) => !isBlankPurchaseRequestLine(l));
  const fallbackType = opts?.defaultCostType ?? undefined;
  return {
    ok: true,
    lines: substantive.map((line, i) => {
      const apu = line.costAnalysisLineId ? apuById.get(line.costAnalysisLineId) : undefined;
      const category = apu?.category ?? line.costType ?? fallbackType ?? undefined;
      const isServiceNature = category === "LABOR" || category === "EQUIPMENT";
      const costType =
        category === "MATERIAL" ||
        category === "LABOR" ||
        category === "EQUIPMENT" ||
        category === "SUBCONTRACT" ||
        category === "OTHER"
          ? category
          : undefined;
      return {
        wbsNodeId,
        lineType: (isServiceNature ? "SERVICE" : "MATERIAL") as PurchaseRequestSubmitLine["lineType"],
        productId: line.productId,
        costAnalysisLineId: line.costAnalysisLineId,
        description: line.description.trim(),
        unit: line.unit.trim() || budgetUnit || "un",
        quantity: line.quantity,
        sortOrder: i,
        ...(costType ? { costType } : {}),
      };
    }),
  };
}

/** Commitment hint text for a line bound to an APU. */
export function apuCommitmentHintText(
  apu: PurchaseRequestApuLine,
  formatQty: (raw: string | null | undefined) => string,
  formatUnit: (unit: string) => string,
): string {
  const shortfall = apuQuantityHint(apu);
  if (shortfall == null) return "Cantidad a definir. Verificá cuánto falta pedir e ingresá la cantidad a mano.";
  const u = formatUnit(apu.unit);
  if (apu.needQty != null || apu.orderedQty != null) {
    return `Necesidad ${formatQty(apu.needQty)} · Pedido ${formatQty(apu.orderedQty)} · Faltante ${formatQty(shortfall)} ${u}`;
  }
  return `Ref. APU: ${formatQty(apu.quantity)} ${u}`;
}
