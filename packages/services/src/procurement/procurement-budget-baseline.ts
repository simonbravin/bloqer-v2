import { Prisma, prisma } from "@bloqer/database";
import { can, isGlobalUnit } from "@bloqer/domain";
import { ServiceError } from "../types";
import type { ServiceContext } from "../types";
import { companyScopeFilter } from "../company-scope";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { needQtyFromApuLineExact } from "../materials/material-commitment-pure";
import { normalizeProductUnit } from "../inventory/product-unit";
import { requireProjectAccess } from "../security/access";
import { canViewSubcontractsArea } from "../subcontracts/subcontract-access";
import { assertTenantModuleEnabledWithGate, getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { canViewProcurementProjectArea } from "./procurement-access";
import { requestQuoteAuditFilter } from "./procurement-audit";
import { loadWbsCostExposure } from "./purchase-order-budget-balance";
import { pickPurchaseMaterial } from "./purchase-variance-pure";

type DbClient = Prisma.TransactionClient | typeof prisma;

export type SuggestedApuRef = {
  description: string;
  unit: string;
  unitCost: string;
};

export type BudgetLineBaseline = {
  currency: string | null;
  unitCost: Prisma.Decimal | null;
  unit: string | null;
  quantity: Prisma.Decimal | null;
  /** Same-unit purchasable APU when the line did not match one (display only). */
  suggestedApu?: SuggestedApuRef | null;
};

function suggestedApuForUnmatched(
  purchasable: AnalysisLineRow[],
  lineUnit: string,
): SuggestedApuRef | null {
  const unit = lineUnit.trim().toLowerCase();
  if (!unit) return null;
  const sameUnit = purchasable.filter((l) => l.unit.trim().toLowerCase() === unit);
  if (sameUnit.length !== 1) return null;
  const hit = sameUnit[0]!;
  return {
    description: hit.description,
    unit: hit.unit,
    unitCost: hit.unitCost.toFixed(4),
  };
}

type AnalysisLineRow = {
  productId: string | null;
  description: string;
  unit: string;
  unitCost: Prisma.Decimal;
  coefficient: Prisma.Decimal;
  totalCost: Prisma.Decimal;
  partidaQuantity: Prisma.Decimal | null;
  isLumpSum: boolean;
};

type CostItemDirectFields = {
  unit: string | null;
  quantity: Prisma.Decimal;
  unitCostDirect: Prisma.Decimal;
};

/**
 * When the WBS item has no purchasable MATERIAL APU, use CostItem.unitCostDirect
 * (costo dir. /u of the partida — labor/equipment/sub included) as the purchase referential.
 */
export function fallbackBudgetFromCostItem(item: CostItemDirectFields): BudgetLineBaseline {
  return {
    currency: null,
    unitCost: item.unitCostDirect.greaterThan(0) ? item.unitCostDirect : null,
    unit: item.unit?.trim() ? item.unit : null,
    quantity: item.quantity,
  };
}

/**
 * When no APU insumo matches the PO line: use CostItem $/u only if that unit is
 * comparable (not a lump-sum `gl` total). Keep `unit: gl` so variance can skip
 * the false UNIT_MISMATCH of un/kg vs global.
 */
export function unmatchedPurchaseLineBaseline(item: CostItemDirectFields): BudgetLineBaseline {
  if (isGlobalUnit(item.unit)) {
    return {
      currency: null,
      unitCost: null,
      unit: item.unit,
      quantity: item.quantity,
    };
  }
  return fallbackBudgetFromCostItem(item);
}

function physicalPurchaseNeed(line: AnalysisLineRow, itemQuantity: Prisma.Decimal): Prisma.Decimal {
  return needQtyFromApuLineExact({ ...line, itemQuantity });
}

function assertBaselineGraph(item: { budgetId: string; wbsNode: { budgetId: string }; analysisLines: Array<{ budgetId: string }> }): void {
  if (item.budgetId !== item.wbsNode.budgetId || item.analysisLines.some((line) => line.budgetId !== item.budgetId)) {
    throw new ServiceError("CONFLICT", "La partida y su análisis de costo tienen relaciones presupuestarias inconsistentes");
  }
}

type PurchaseLineMatch = {
  productId?: string | null;
  description: string;
  unit: string;
  costAnalysisLineId?: string | null;
};

const baselineItemSelect = {
  wbsNodeId: true,
  budgetId: true,
  updatedAt: true,
  wbsNode: { select: { budgetId: true, budget: { select: { currency: true } } } },
  unit: true,
  quantity: true,
  unitCostDirect: true,
  analysisLines: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true, budgetId: true, category: true, productId: true, description: true,
      unit: true, unitCost: true, coefficient: true, totalCost: true,
      partidaQuantity: true, isLumpSum: true, updatedAt: true,
    },
  },
} satisfies Prisma.CostItemSelect;

/**
 * Explicit APU hint (including LAB/EQ) takes precedence. Without a hint, match
 * a MATERIAL resource by productId → desc+unit → desc, then CostItem ([BR-PUR-011]).
 */
function resolvePurchaseLineBaseline(
  item: Prisma.CostItemGetPayload<{ select: typeof baselineItemSelect }> | null,
  match: PurchaseLineMatch,
): BudgetLineBaseline {
  if (!item) return { currency: null, unitCost: null, unit: null, quantity: null };
  assertBaselineGraph(item);
  const currency = item.wbsNode.budget.currency;

  if (match.costAnalysisLineId) {
    const byId = item.analysisLines.find((l) => l.id === match.costAnalysisLineId);
    if (byId) {
      const need = physicalPurchaseNeed(byId, item.quantity);
      return {
        currency,
        unitCost: byId.unitCost,
        unit: byId.unit || null,
        quantity: need,
      };
    }
    throw new ServiceError("CONFLICT", "El insumo APU no pertenece a la partida EDT seleccionada");
  }

  // Explicit LAB/EQ hints above retain their own resource; fallback stays MATERIAL.
  const materials = item.analysisLines.filter((line) => line.category === "MATERIAL");
  const purchasable = materials.filter(
    (l) =>
      !l.isLumpSum &&
      !isGlobalUnit(l.unit) &&
      physicalPurchaseNeed(l, item.quantity).gt(0),
  );

  const line = pickPurchaseMaterial(purchasable, match) ?? pickPurchaseMaterial(materials, match);
  if (!line) {
    return {
      ...unmatchedPurchaseLineBaseline(item),
      currency,
      suggestedApu: suggestedApuForUnmatched(purchasable, match.unit),
    };
  }

  const need = physicalPurchaseNeed(line, item.quantity);

  return {
    currency,
    unitCost: line.unitCost,
    unit: line.unit || null,
    quantity: need,
  };
}

export async function budgetBaselineForPurchaseLine(
  wbsNodeId: string, match: PurchaseLineMatch, db: DbClient = prisma,
): Promise<BudgetLineBaseline> {
  const item = await db.costItem.findFirst({ where: { wbsNodeId }, select: baselineItemSelect });
  return resolvePurchaseLineBaseline(item, match);
}

export function samePurchaseUnit(documentUnit: string, budgetUnit: string | null | undefined): boolean {
  const unit = normalizeProductUnit(documentUnit);
  return unit !== "" && budgetUnit != null && unit === normalizeProductUnit(budgetUnit);
}

type RequestSnapshotLine = PurchaseLineMatch & {
  id: string;
  purchaseRequestId: string;
  createdAt: Date;
  wbsNodeId: string | null;
  costAnalysisLine: { unit: string; updatedAt: Date } | null;
  budgetUnitCostSnapshot: Prisma.Decimal | null;
};

/** A historical row has no source-unit snapshot. An economic edit after capture
 * (D-088) cannot establish the captured unit, even if today's spelling matches. */
export async function comparableRequestLineIds(lines: RequestSnapshotLine[], tenantId: string): Promise<Set<string>> {
  const snapshots = [...new Map(lines.filter(line => line.budgetUnitCostSnapshot != null)
    .map(line => [line.id, line])).values()];
  const wbsNodeIds = [...new Set(snapshots.flatMap(line =>
    !line.costAnalysisLineId && line.wbsNodeId ? [line.wbsNodeId] : [],
  ))];
  const items = wbsNodeIds.length
    ? await prisma.costItem.findMany({ where: { wbsNodeId: { in: wbsNodeIds } }, select: baselineItemSelect })
    : [];
  const itemsByWbs = new Map(items.map(item => [item.wbsNodeId, item]));
  const comparable = new Set<string>();
  const laterSources: Array<{ line: RequestSnapshotLine; modified: number }> = [];
  for (const line of snapshots) {
    const item = line.wbsNodeId ? itemsByWbs.get(line.wbsNodeId) : undefined;
    const sourceUnit = line.costAnalysisLineId ? line.costAnalysisLine?.unit : item && resolvePurchaseLineBaseline(item, line).unit;
    if (!samePurchaseUnit(line.unit, sourceUnit)) continue;
    // The fallback depends on all candidates; adding, editing or deleting one
    // also recalculates CostItem. Do not infer a historical match from a newer graph.
    const modified = line.costAnalysisLineId
      ? line.costAnalysisLine!.updatedAt.getTime()
      : item!.analysisLines.reduce((date, apu) => Math.max(date, apu.updatedAt.getTime()), item!.updatedAt.getTime());
    if (modified < line.createdAt.getTime()) comparable.add(line.id);
    else laterSources.push({ line, modified });
  }
  if (!laterSources.length) return comparable;

  // A source can change legitimately while the request is a draft. Use its first
  // audited submission since line creation. A D-126 resubmission preserving old
  // quotes is not evidence of a fresh snapshot.
  const requests = [...new Set(laterSources.map(({ line }) => line.purchaseRequestId))];
  const [submissions, quotes, quoteEvents] = await Promise.all([
    prisma.auditLog.findMany({
      where: { tenantId, entityType: "PurchaseRequest", entityId: { in: requests }, action: "purchase_request.submitted" },
      select: { entityId: true, createdAt: true }, orderBy: { createdAt: "asc" },
    }),
    prisma.procurementQuote.groupBy({ by: ["purchaseRequestId"], where: { tenantId, purchaseRequestId: { in: requests } }, _min: { createdAt: true } }),
    prisma.auditLog.findMany({
      where: requestQuoteAuditFilter(tenantId, requests),
      select: { entityId: true, action: true, createdAt: true, before: true, after: true },
    }),
  ]);
  const firstQuoteByRequest = new Map(quotes.map(quote => [quote.purchaseRequestId, quote._min.createdAt]));
  const deletedQuotes = new Map<string, string>();
  const receivedQuotes = new Map<string, string>();
  for (const event of quoteEvents) {
    const deleted = event.action === "procurement_quote.deleted";
    const payload = deleted ? event.before : event.after;
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || typeof payload.purchaseRequestId !== "string") continue;
    const requestId = payload.purchaseRequestId;
    if (deleted) deletedQuotes.set(event.entityId, requestId);
    else {
      receivedQuotes.set(event.entityId, requestId);
      const first = firstQuoteByRequest.get(requestId);
      if (!first || event.createdAt < first) firstQuoteByRequest.set(requestId, event.createdAt);
    }
  }
  // A deletion alone proves quotation history, but cannot date the receipt.
  const undatedHistory = new Set([...deletedQuotes].flatMap(([quoteId, requestId]) =>
    receivedQuotes.get(quoteId) === requestId ? [] : [requestId],
  ));
  const submittedByRequest = new Map<string, Date[]>();
  for (const submission of submissions) {
    const times = submittedByRequest.get(submission.entityId) ?? [];
    times.push(submission.createdAt);
    submittedByRequest.set(submission.entityId, times);
  }
  for (const { line, modified } of laterSources) {
    const sent = submittedByRequest.get(line.purchaseRequestId)?.find(time => time >= line.createdAt);
    const quote = firstQuoteByRequest.get(line.purchaseRequestId);
    if (sent && modified < sent.getTime() && (!quote || sent < quote) && !undatedHistory.has(line.purchaseRequestId)) {
      comparable.add(line.id);
    }
  }
  return comparable;
}

const wbsCostSelect = {
  budgetId: true, unit: true, quantity: true, unitCostDirect: true, totalCostDirect: true,
  analysisLines: {
    where: { category: "MATERIAL" },
    select: {
      budgetId: true, productId: true, description: true, unitCost: true, coefficient: true,
      totalCost: true, partidaQuantity: true, isLumpSum: true, unit: true,
    },
  },
} satisfies Prisma.CostItemSelect;

/**
 * Aggregated purchasable MATERIAL baseline for a WBS ITEM.
 * Money = Σ totalCost×qty of purchasable lines; unitCost = money/qty when qty>0 (partida $/und ítem).
 * If there is no purchasable MATERIAL money, falls back to CostItem.unitCostDirect.
 * Prefer {@link budgetBaselineForPurchaseLine} for OC/SC line variance (resource units).
 */
export async function budgetBaselineForWbs(
  wbsNodeId: string,
  db: DbClient = prisma,
): Promise<BudgetLineBaseline> {
  const item = await db.costItem.findFirst({
    where: { wbsNodeId },
    select: { ...wbsCostSelect, wbsNode: { select: { budgetId: true, budget: { select: { currency: true } } } } },
  });
  return resolveWbsBaseline(item, item?.wbsNode.budgetId, item?.wbsNode.budget.currency);
}

function resolveWbsBaseline(
  item: Prisma.CostItemGetPayload<{ select: typeof wbsCostSelect }> | null,
  budgetId: string | undefined,
  currency: string | null = null,
): BudgetLineBaseline {
  if (!item || !budgetId) return { currency: null, unitCost: null, unit: null, quantity: null };
  assertBaselineGraph({ ...item, wbsNode: { budgetId } });
  if (item.analysisLines.length === 0) {
    return { ...fallbackBudgetFromCostItem(item), currency };
  }

  let partidaMoney = new Prisma.Decimal(0);
  for (const l of item.analysisLines) {
    const need = physicalPurchaseNeed(l, item.quantity);
    if (need.lte(0)) continue;
    partidaMoney = partidaMoney.plus(new Prisma.Decimal(l.totalCost).times(item.quantity));
  }

  if (partidaMoney.isZero()) {
    return { ...fallbackBudgetFromCostItem(item), currency };
  }

  const unitCost = item.quantity.gt(0)
    ? partidaMoney.div(item.quantity)
    : partidaMoney;

  return { currency, unitCost, unit: item.unit || null, quantity: item.quantity };
}

/** Material APU unit cost for a WBS ITEM (sum of purchasable MATERIAL analysis lines). */
export async function budgetUnitCostForWbs(
  wbsNodeId: string,
  db: DbClient = prisma,
): Promise<Prisma.Decimal | null> {
  const baseline = await budgetBaselineForWbs(wbsNodeId, db);
  return baseline.unitCost;
}

export async function budgetQuantityForWbs(
  wbsNodeId: string,
  db: DbClient = prisma,
): Promise<Prisma.Decimal | null> {
  const baseline = await budgetBaselineForWbs(wbsNodeId, db);
  return baseline.quantity;
}

export type WbsBudgetReference = {
  wbsNodeId: string;
  code: string;
  name: string;
  budgetUnitCost: string | null;
  budgetUnit: string | null;
  budgetQuantity: string | null;
  /** Budgeted purchasable material total (excludes gl / legacy lump). */
  budgetedMaterialTotal: string | null;
  /** Net committed on CONFIRMED+ POs (lineSubtotal, sin IVA) — comparable a budgetedMaterialTotal. */
  committedOnConfirmedPos: string | null;
  budgetCurrency: string;
  currencyWarning: string | null;
  /** Net WBS budget − accrued − open commitments − pending PO (BR-PUR-011). */
  availableSaldo: string | null;
  wouldExceedBudget: boolean;
};

type PendingOrder = {
  excludePurchaseOrderId?: string;
  pendingCurrency?: string | null;
  pendingSubtotals?: ReadonlyMap<string, Prisma.Decimal>;
};

const ZERO = new Prisma.Decimal(0);

/** Bulk read for the picker and the submission/approval checks. The AP and
 * subcontract layers are never approximated with zero when access is limited. */
export async function getWbsBudgetReferences(
  wbsNodeIds: readonly string[],
  projectId: string,
  ctx: ServiceContext,
  db: DbClient = prisma,
  pending: PendingOrder = {},
): Promise<Map<string, WbsBudgetReference>> {
  if (!canViewProcurementProjectArea(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permiso de consulta de Compras");
  const refs = new Map<string, WbsBudgetReference>();
  const ids = [...new Set(wbsNodeIds)];
  if (!ids.length) return refs;
  const [project, gate] = await Promise.all([requireProjectAccess(projectId, ctx), getTenantModuleGate(ctx, db)]);
  assertTenantModuleEnabledWithGate(gate, "PROCUREMENT");
  const context = { ...ctx, companyId: ctx.companyId ?? project.companyId };
  const nodes = await db.wbsNode.findMany({
    where: {
      id: { in: ids }, type: "ITEM",
      budget: { projectId, tenantId: ctx.tenantId, ...companyScopeFilter(context), status: { in: ["APPROVED", "CLOSED"] } },
    },
    select: {
      id: true, budgetId: true, code: true, name: true,
      budget: { select: { currency: true, companyId: true } },
      costItem: { select: wbsCostSelect },
    },
  });
  if (nodes.length !== ids.length) throw new ServiceError("NOT_FOUND", "Ítem EDT no encontrado");
  const canReadCosts = gate.isEnabled("AP") && can(ctx.roles, "VIEW", "AP") &&
    gate.isEnabled("SUBCONTRACTS") && canViewSubcontractsArea(ctx.roles);
  const scopes = new Map<string | null, typeof nodes>();
  for (const node of nodes) {
    const companyId = context.companyId ?? node.budget.companyId;
    const group = scopes.get(companyId) ?? [];
    group.push(node);
    scopes.set(companyId, group);
  }

  for (const [companyId, group] of scopes) {
    const unavailable = !companyId
      ? "Elegí una empresa para consultar el saldo de la partida."
      : !canReadCosts ? "No se puede consultar el saldo completo con los permisos y módulos actuales." : null;
    const costs = companyId && canReadCosts
      ? await loadWbsCostExposure(new Map(group.map((node) => [node.id, node.budget.currency])),
        projectId, { ...ctx, companyId }, db, pending.excludePurchaseOrderId)
      : null;
    for (const node of group) {
      const { costItem, budget } = node;
      const baseline = resolveWbsBaseline(costItem, node.budgetId, budget.currency);
      const { unitCost, quantity } = baseline;
      const materialBudget = unitCost && quantity ? unitCost.times(quantity) : null;
      const cost = costs?.get(node.id);
      const pendingAmount = pending.pendingSubtotals?.get(node.id) ?? ZERO;
      const comparable = Boolean(budget.currency) && (cost?.comparable ?? true) &&
        (pendingAmount.isZero() || pending.pendingCurrency === budget.currency);
      const warning = unavailable ?? (comparable ? null :
        "El saldo de la partida no se puede calcular porque el presupuesto, los compromisos y los costos no tienen una moneda comparable.");
      // Keep the material APU reference for prices. The WBS balance covers all
      // categories against totalCostDirect, exactly as the cost-control row.
      const balance = costItem && !warning
        ? costItem.totalCostDirect.minus(cost?.exposure ?? ZERO).minus(pendingAmount)
        : null;
      refs.set(node.id, {
        wbsNodeId: node.id,
        code: node.code,
        name: node.name,
        budgetUnitCost: unitCost?.toFixed(4) ?? null,
        budgetUnit: baseline.unit,
        budgetQuantity: quantity?.toFixed(4) ?? null,
        budgetedMaterialTotal: materialBudget != null ? serializeMoneyDecimal(materialBudget) : null,
        committedOnConfirmedPos: warning ? null : serializeMoneyDecimal(cost?.poCommitted ?? ZERO),
        budgetCurrency: budget.currency,
        currencyWarning: warning,
        availableSaldo: balance === null ? null : serializeMoneyDecimal(balance),
        wouldExceedBudget: balance?.lt(0) ?? false,
      });
    }
  }
  return refs;
}

/** Single-item adapter for callers with a scoped user context. */
export async function getWbsBudgetReference(
  wbsNodeId: string,
  tenantId: string,
  options?: {
    excludePurchaseOrderId?: string;
    pendingLineSubtotal?: string;
    pendingCurrency?: string | null;
    /** @deprecated Use pendingLineSubtotal (neto). */
    pendingLineTotal?: string;
    db?: DbClient;
    ctx?: ServiceContext;
  },
): Promise<WbsBudgetReference> {
  const ctx = options?.ctx;
  if (!options || !ctx || ctx.tenantId !== tenantId) throw new ServiceError("FORBIDDEN", "Se requiere el contexto de la obra");
  const db = options.db ?? prisma;
  const node = await db.wbsNode.findFirst({
    where: { id: wbsNodeId, budget: { tenantId, ...companyScopeFilter(ctx) } },
    select: { budget: { select: { projectId: true } } },
  });
  if (!node) throw new ServiceError("NOT_FOUND", "Ítem EDT no encontrado");
  const raw = options.pendingLineSubtotal ?? options.pendingLineTotal;
  const refs = await getWbsBudgetReferences([wbsNodeId], node.budget.projectId, ctx, db, {
    excludePurchaseOrderId: options.excludePurchaseOrderId,
    pendingCurrency: options.pendingCurrency,
    pendingSubtotals: raw ? new Map([[wbsNodeId, new Prisma.Decimal(raw)]]) : undefined,
  });
  return refs.get(wbsNodeId)!;
}

export function assertWbsRequiredOnLines(
  lines: Array<{ wbsNodeId?: string | null }>,
): void {
  for (const line of lines) {
    if (!line.wbsNodeId) {
      throw new ServiceError(
        "VALIDATION",
        "Cada línea de compra debe imputar a un ítem EDT del presupuesto (gastos generales: usar partida de indirectos).",
      );
    }
  }
}
