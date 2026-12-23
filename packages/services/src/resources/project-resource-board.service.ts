import { loadPurchaseOrderClosureProjection } from "../procurement/purchase-order-closure-read";
import { Prisma, prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import {
  addCalendarDays,
  calendarPartsInTimeZone,
  formatCalendarDate,
  PRODUCT_TIMEZONE,
} from "@bloqer/utils";
import { uniqueRelatedId } from "../materials/materials-field";
import { needQtyFromApuLineExact } from "../materials/material-commitment-pure";
import { companyScopeFilter } from "../company-scope";
import { requireProjectAccess } from "../security/access";
import {
  MATERIAL_ORDERED_PO_STATUSES,
  MATERIAL_ORDERED_PR_STATUSES,
} from "../materials/material-commitment-pure";
import { compareWbsCodes } from "../budget/wbs-code-rules";
import { canViewProjectCostControlReport, canViewProjectScheduleArea } from "../project/project-nav-guards";
import { canViewProcurementProjectArea, canViewPurchaseRequests } from "../procurement/procurement-access";
import { getTenantModuleGate, type TenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceContext, ServiceError } from "../types";
import { listApprovedBudgetsForProject, resolveApprovedBudgetForProject } from "../reports/report-budget-resolve";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import {
  asCostCategory,
  isMistypedMaterialOnResourceBoard,
  isResourceBoardCategory,
  resourceFallbackRowKey,
  resourceRowKey,
  RESOURCE_BOARD_LABELS_ES,
  type ResourceBoardCategory,
} from "./resource-board-pure";

export type ResourceBoardWindow = "this_week" | "next_14_days" | "month" | "all";

export type ResourceBoardFilters = {
  budgetId?: string;
  window?: ResourceBoardWindow;
  wbsNodeId?: string;
  search?: string;
  /** Skip cronograma links (EDT drilldown qty-only path). */
  skipSchedule?: boolean;
};

export type ResourceBoardRow = {
  rowKey: string;
  wbsNodeId: string;
  wbsCode: string;
  wbsName: string;
  costAnalysisLineId: string | null;
  description: string;
  unit: string | null;
  needQty: string;
  needCost: string;
  orderedQty: string;
  /** Visible SC quantities can be partial if awarded lines have moved to inaccessible OCs. */
  ordersAvailable: boolean;
  invoicesAvailable: boolean;
  /** Net fiscal quantity: INVOICE + DEBIT_NOTE - CREDIT_NOTE ([D-123]). */
  invoicedQty: string;
  shortfallQty: string | null;
  requiredStart: string | null;
  requiredEnd: string | null;
  unscheduled: boolean;
  overCommitted: boolean;
  relatedPurchaseRequestId: string | null;
  relatedPurchaseRequestNumber: number | null;
  relatedPurchaseOrderId: string | null;
  relatedPurchaseOrderNumber: number | null;
  relatedSupplierInvoiceId: string | null;
  relatedSupplierInvoiceNumber: number | null;
};

export type ResourceBoardReport = {
  type: "REPORT";
  costCategory: ResourceBoardCategory;
  categoryLabel: string;
  projectId: string;
  budgetId: string;
  budgetName: string;
  currency: string;
  window: ResourceBoardWindow;
  windowStart: string | null;
  windowEnd: string | null;
  rows: ResourceBoardRow[];
  totals: {
    needCost: string;
    orderedQty: string;
    invoicedQty: string;
    shortfallRows: number | null;
  };
  warnings: string[];
};

export type ResourceBoardEmpty = { type: "NO_APPROVED_BUDGETS"; costCategory: ResourceBoardCategory };

export type ResourceBoardResult = ResourceBoardReport | ResourceBoardEmpty;

const ZERO = new Prisma.Decimal(0);
const ORDERED_PO_STATUSES = MATERIAL_ORDERED_PO_STATUSES;
const ORDERED_PR_STATUSES = MATERIAL_ORDERED_PR_STATUSES;

function calendarDayStartUtc(isoDate: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, 0, 0, 0, 0));
}

function calendarDayEndUtc(isoDate: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, 23, 59, 59, 999));
}

function resolveWindow(window: ResourceBoardWindow): { start: Date | null; end: Date | null } {
  if (window === "all") return { start: null, end: null };
  const now = new Date();
  const today = calendarPartsInTimeZone(now, PRODUCT_TIMEZONE);
  const todayIso = formatCalendarDate(today);

  if (window === "this_week") {
    const wd = new Intl.DateTimeFormat("en-US", {
      timeZone: PRODUCT_TIMEZONE,
      weekday: "short",
    }).format(now);
    const dayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    const mondayOffset = ((dayMap[wd] ?? 0) + 6) % 7;
    const startParts = addCalendarDays(today, -mondayOffset);
    const endParts = addCalendarDays(startParts, 6);
    return {
      start: calendarDayStartUtc(formatCalendarDate(startParts)),
      end: calendarDayEndUtc(formatCalendarDate(endParts)),
    };
  }
  if (window === "next_14_days") {
    const endParts = addCalendarDays(today, 13);
    return {
      start: calendarDayStartUtc(todayIso),
      end: calendarDayEndUtc(formatCalendarDate(endParts)),
    };
  }
  const startIso = `${today.year}-${String(today.month).padStart(2, "0")}-01`;
  const nextMonth = addCalendarDays({ year: today.year, month: today.month, day: 1 }, 32);
  const lastOfMonth = addCalendarDays({ year: nextMonth.year, month: nextMonth.month, day: 1 }, -1);
  return {
    start: calendarDayStartUtc(startIso),
    end: calendarDayEndUtc(formatCalendarDate(lastOfMonth)),
  };
}

function rangesOverlap(
  aStart: Date | null,
  aEnd: Date | null,
  bStart: Date,
  bEnd: Date,
): boolean {
  if (!aStart && !aEnd) return true;
  const s = aStart ?? aEnd!;
  const e = aEnd ?? aStart!;
  return s <= bEnd && e >= bStart;
}

function coverageAmounts(agg: { needQty: Prisma.Decimal; orderedQty: Prisma.Decimal; invoicedQty: Prisma.Decimal }) {
  const covered = Prisma.Decimal.max(agg.orderedQty, agg.invoicedQty);
  return { covered, shortfall: Prisma.Decimal.max(ZERO, agg.needQty.sub(covered)) };
}

/** D-109/D-123. Both callers resolve the authorized project budgets before aggregating. */
async function loadResourceCoverage(
  projectId: string,
  costCategory: ResourceBoardCategory,
  budgetIds: string[],
  scopeWbsId: string | undefined,
  ctx: ServiceContext,
  gate: TenantModuleGate,
  warnings: string[],
) {
  const category = asCostCategory(costCategory);
  const canReadRequests = gate.isEnabled("PROCUREMENT") && canViewPurchaseRequests(ctx.roles);
  const canReadOrders = gate.isEnabled("PROCUREMENT") && canViewProcurementProjectArea(ctx.roles);
  const canReadInvoices = gate.isEnabled("AP") && can(ctx.roles, "VIEW", "AP");
  if (!canReadRequests || !canReadOrders) warnings.push("Cobertura de pedidos incompleta: no tenés disponibles todas las fuentes de compras.");

  const costItems = await prisma.costItem.findMany({
    where: {
      budgetId: { in: budgetIds },
      wbsNode: {
        budgetId: { in: budgetIds },
        type: "ITEM",
        ...(scopeWbsId ? { id: scopeWbsId } : {}),
      },
    },
    select: {
      budgetId: true,
      wbsNode: { select: { budgetId: true } },
      wbsNodeId: true,
      quantity: true,
      analysisLines: {
        where: { budgetId: { in: budgetIds }, category },
        select: {
          id: true,
          budgetId: true,
          description: true,
          coefficient: true,
          totalCost: true,
          partidaQuantity: true,
          isLumpSum: true,
          unit: true,
        },
      },
    },
  });

  type Agg = {
    wbsNodeId: string;
    costAnalysisLineId: string | null;
    description: string;
    unit: string | null;
    needQty: Prisma.Decimal;
    needCost: Prisma.Decimal;
    orderedQty: Prisma.Decimal;
    invoicedQty: Prisma.Decimal;
  };

  const map = new Map<string, Agg>();
  const byApuId = new Map<string, Agg>();
  const fallbackCounts = new Map<string, string[]>();

  for (const item of costItems) {
    if (item.wbsNode.budgetId !== item.budgetId || item.analysisLines.some((line) => line.budgetId !== item.budgetId)) {
      throw new ServiceError("CONFLICT", "La partida y sus recursos pertenecen a distintos presupuestos.");
    }
    for (const line of item.analysisLines) {
      const needQty = needQtyFromApuLineExact({
        partidaQuantity: line.partidaQuantity,
        coefficient: line.coefficient,
        itemQuantity: item.quantity,
        isLumpSum: line.isLumpSum,
        unit: line.unit,
      });
      if (needQty.isZero()) continue;
      const needCost = new Prisma.Decimal(line.totalCost).mul(item.quantity);
      const key = resourceRowKey(item.wbsNodeId, line.id, line.description);
      const agg: Agg = {
        wbsNodeId: item.wbsNodeId,
        costAnalysisLineId: line.id,
        description: line.description,
        unit: line.unit,
        needQty,
        needCost,
        orderedQty: ZERO,
        invoicedQty: ZERO,
      };
      map.set(key, agg);
      byApuId.set(line.id, agg);
      const fb = resourceFallbackRowKey(item.wbsNodeId, line.description);
      const list = fallbackCounts.get(fb) ?? [];
      list.push(line.id);
      fallbackCounts.set(fb, list);
    }
  }

  const uniqueFallback = new Map<string, string>();
  for (const [fb, ids] of fallbackCounts) {
    if (ids.length === 1) uniqueFallback.set(fb, ids[0]!);
  }

  const resolveAgg = (
    wbsNodeId: string,
    description: string,
    costAnalysisLineId: string | null,
    unit?: string | null,
  ): Agg | null => {
    if (costAnalysisLineId) {
      const hit = byApuId.get(costAnalysisLineId);
      if (hit?.wbsNodeId === wbsNodeId && (!unit?.trim() || hit.unit?.trim().toLowerCase() === unit.trim().toLowerCase())) return hit;
      return null;
    }
    const fb = resourceFallbackRowKey(wbsNodeId, description);
    const apuId = uniqueFallback.get(fb);
    if (apuId) {
      const hit = byApuId.get(apuId);
      if (hit && (!unit?.trim() || hit.unit?.trim().toLowerCase() === unit.trim().toLowerCase())) return hit;
    }
    return null;
  };

  const ensureUnlinked = (
    wbsNodeId: string,
    description: string,
    unit?: string | null,
  ): Agg => {
    const key = resourceRowKey(wbsNodeId, null, description) + `::u:${unit?.trim().toLowerCase() ?? ""}`;
    let row = map.get(key);
    if (!row) {
      row = {
        wbsNodeId,
        costAnalysisLineId: null,
        description,
        unit: unit?.trim() || null,
        needQty: ZERO,
        needCost: ZERO,
        orderedQty: ZERO,
        invoicedQty: ZERO,
      };
      map.set(key, row);
    }
    return row;
  };

  const ensureOrphan = (
    wbsNodeId: string,
    description: string,
    costAnalysisLineId: string | null,
    unit?: string | null,
  ): Agg => {
    const existing = resolveAgg(wbsNodeId, description, costAnalysisLineId, unit);
    if (existing) return existing;
    if (costAnalysisLineId && byApuId.has(costAnalysisLineId)) warnings.push("Hay pedidos con una unidad distinta a su insumo APU; se muestran separados y no cubren su necesidad.");
    return ensureUnlinked(wbsNodeId, description, unit);
  };

  const [prLines, poLines, invoiceLines] = await Promise.all([
    canReadRequests ? prisma.purchaseRequestLine.findMany({
      where: {
        purchaseRequest: {
          projectId,
          tenantId: ctx.tenantId,
          // PurchaseRequest.companyId is NOT NULL.
          ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
          status: { in: [...ORDERED_PR_STATUSES] },
        },
        // Partial awards replace only their own SC line, never the entire request.
        awardedPurchaseOrderId: null,
        wbsNode: { budgetId: { in: budgetIds } },
        wbsNodeId: scopeWbsId ? scopeWbsId : { not: null },
        OR: [
          { costType: category },
          { costType: null, costAnalysisLine: { category } },
        ],
      },
      select: {
        wbsNodeId: true,
        costAnalysisLineId: true,
        costType: true,
        lineType: true,
        description: true,
        unit: true,
        quantity: true,
        purchaseRequest: { select: { id: true, number: true } },
      },
    }) : Promise.resolve([]),
    canReadOrders ? prisma.purchaseOrderLine.findMany({
      where: {
        purchaseOrder: {
          projectId,
          tenantId: ctx.tenantId,
          // PurchaseOrder.companyId is NOT NULL.
          ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
          status: { not: "CANCELLED" },
        },
        wbsNode: { budgetId: { in: budgetIds } },
        wbsNodeId: scopeWbsId ? scopeWbsId : { not: null },
        OR: [
          { purchaseOrder: { status: { in: [...ORDERED_PO_STATUSES] } } },
          { purchaseRequestLineId: { not: null }, isActiveAward: true },
        ],
        AND: [{ OR: [{ costType: category }, { costType: null, costAnalysisLine: { category } }] }],
      },
      select: {
        id: true,
        wbsNodeId: true,
        costAnalysisLineId: true,
        costType: true,
        description: true,
        unit: true,
        quantity: true,
        purchaseOrder: { select: { id: true, number: true } },
        purchaseRequestLine: {
          select: { lineType: true, costAnalysisLineId: true },
        },
      },
    }) : Promise.resolve([]),
    canReadInvoices
      ? prisma.supplierInvoiceLine.findMany({
          where: {
            invoice: {
              projectId,
              tenantId: ctx.tenantId,
              // SupplierInvoice.companyId is NOT NULL.
              ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
              status: "ISSUED",
              // Subcontract cert invoices are always SUB — exclude for safety.
              subcontractCertificationId: null,
            },
            wbsNodeId: scopeWbsId ? scopeWbsId : { not: null },
            wbsNode: { budgetId: { in: budgetIds } },
            OR: [
              { costType: category },
              { costType: null, costAnalysisLine: { budgetId: { in: budgetIds }, category } },
              // Own type/APU takes precedence ([D-110]); inherit OC only if both
              // are absent, so a LABOR PO cannot reclassify an EQUIPMENT invoice.
              {
                AND: [
                  { costType: null },
                  { costAnalysisLineId: null },
                  {
                    purchaseOrderLine: {
                      purchaseOrder: { projectId, tenantId: ctx.tenantId, ...(ctx.companyId ? { companyId: ctx.companyId } : {}) },
                      OR: [{ costType: category }, { costType: null, costAnalysisLine: { category } }],
                    },
                  },
                ],
              },
            ],
          },
          select: {
            wbsNodeId: true,
            description: true,
            quantity: true,
            costAnalysisLineId: true,
            purchaseOrderLineId: true,
            purchaseOrderLine: {
              select: {
                costAnalysisLineId: true, description: true, wbsNodeId: true, unit: true,
                purchaseOrder: { select: { projectId: true, tenantId: true, companyId: true } },
              },
            },
            invoice: { select: { id: true, number: true, documentKind: true, companyId: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  if (!canReadInvoices) {
    warnings.push("AP no disponible: no se consulta la cantidad facturada neta.");
  }

  const prIdsByCal = new Map<string, string[]>();
  const prNumberById = new Map<string, number>();
  const poIdsByCal = new Map<string, string[]>();
  const poNumberById = new Map<string, number>();
  const invIdsByCal = new Map<string, string[]>();
  const invNumberById = new Map<string, number>();
  const poLineToApu = new Map<string, string | null>();

  for (const line of prLines) {
    if (!line.wbsNodeId) continue;
    if (
      isMistypedMaterialOnResourceBoard({
        boardCategory: costCategory,
        costType: line.costType,
        lineType: line.lineType,
        costAnalysisLineId: line.costAnalysisLineId,
      })
    ) {
      continue;
    }
    let apuId = line.costAnalysisLineId;
    if (apuId && !byApuId.has(apuId)) apuId = null;
    const row = ensureOrphan(line.wbsNodeId, line.description, apuId, line.unit);
    row.orderedQty = row.orderedQty.add(line.quantity);
    if (row.costAnalysisLineId) {
      const list = prIdsByCal.get(row.costAnalysisLineId) ?? [];
      list.push(line.purchaseRequest.id);
      prIdsByCal.set(row.costAnalysisLineId, list);
      prNumberById.set(line.purchaseRequest.id, line.purchaseRequest.number);
    }
  }

  const closures = await loadPurchaseOrderClosureProjection(ctx.tenantId, poLines.map(l => l.purchaseOrder.id));
  for (const originalLine of poLines) {
    const line = { ...originalLine, quantity: closures.lines.get(originalLine.id)?.retainedQuantity ?? originalLine.quantity };
    if (!line.wbsNodeId) continue;
    const prLine = line.purchaseRequestLine;
    if (
      isMistypedMaterialOnResourceBoard({
        boardCategory: costCategory,
        costType: line.costType,
        lineType: prLine?.lineType ?? null,
        costAnalysisLineId: line.costAnalysisLineId ?? prLine?.costAnalysisLineId ?? null,
      })
    ) {
      continue;
    }
    let apuId = line.costAnalysisLineId;
    if (apuId && !byApuId.has(apuId)) apuId = null;
    const row = ensureOrphan(line.wbsNodeId, line.description, apuId, line.unit);
    row.orderedQty = row.orderedQty.add(line.quantity);
    // Only propagate a board-valid APU id to invoices — not a description fuzzy match.
    poLineToApu.set(line.id, apuId);
    if (row.costAnalysisLineId) {
      const list = poIdsByCal.get(row.costAnalysisLineId) ?? [];
      list.push(line.purchaseOrder.id);
      poIdsByCal.set(row.costAnalysisLineId, list);
      poNumberById.set(line.purchaseOrder.id, line.purchaseOrder.number);
    }
  }

  for (const line of invoiceLines) {
    if (!line.wbsNodeId) continue;
    const linkedPo = line.purchaseOrderLine;
    const ownedPo = linkedPo && linkedPo.wbsNodeId === line.wbsNodeId &&
      linkedPo.purchaseOrder.tenantId === ctx.tenantId &&
      linkedPo.purchaseOrder.projectId === projectId &&
      linkedPo.purchaseOrder.companyId === line.invoice.companyId &&
      (!ctx.companyId || linkedPo.purchaseOrder.companyId === ctx.companyId) ? linkedPo : null;
    const poHint =
      line.purchaseOrderLineId != null && ownedPo
        ? (poLineToApu.get(line.purchaseOrderLineId) ??
          ownedPo.costAnalysisLineId ??
          null)
        : null;
    const poHintRow = poHint ? byApuId.get(poHint) : null;
    const fromPo = poHintRow?.wbsNodeId === line.wbsNodeId &&
      (!ownedPo?.unit?.trim() || poHintRow.unit?.trim().toLowerCase() === ownedPo.unit.trim().toLowerCase()) ? poHint : null;
    // Prefer explicit APU hint ([D-110]), else OC APU — only if that APU is already
    // on this board (same CostCategory). Never invent a row keyed by a foreign APU.
    const apuId = line.costAnalysisLineId ?? fromPo;
    const candidate = apuId ? byApuId.get(apuId) : null;
    // Invoice lines have no unit column: their explicit APU identifies the unit.
    // A linked PO supplies an independent unit, which must agree when present.
    const unit = ownedPo?.unit?.trim() || candidate?.unit || null;
    const compatible = candidate?.wbsNodeId === line.wbsNodeId &&
      (!unit?.trim() || candidate.unit?.trim().toLowerCase() === unit.trim().toLowerCase());
    const desc = ownedPo?.description ?? line.description;
    // Never attribute an invoice/note by description, even if it matches an APU.
    const row = compatible ? candidate : ensureUnlinked(line.wbsNodeId, desc, unit);
    if (!compatible) {
      warnings.push("Hay facturas o notas sin referencia de recurso y unidad compatibles; se muestran separadas y no cubren la necesidad APU.");
    }
    // [D-123] This fiscal coverage does not represent stock or physical progress.
    const netQuantity = line.invoice.documentKind === "CREDIT_NOTE" ? line.quantity.negated() : line.quantity;
    row.invoicedQty = row.invoicedQty.add(netQuantity);
    if (row.costAnalysisLineId) {
      const list = invIdsByCal.get(row.costAnalysisLineId) ?? [];
      list.push(line.invoice.id);
      invIdsByCal.set(row.costAnalysisLineId, list);
      invNumberById.set(line.invoice.id, line.invoice.number);
    }
  }

  return {
    map, prIdsByCal, prNumberById, poIdsByCal, poNumberById, invIdsByCal, invNumberById,
    complete: canReadRequests && canReadOrders && canReadInvoices,
    canReadOrders, canReadInvoices,
  };
}

type ResourceOrderHint = { needQty: string; orderedQty: string; shortfallQty: string | null };

/** Quantity-only hints for SC/OC. Share the board's attribution without loading schedules or exposing invoice data. */
export async function getResourceOrderHints(
  projectId: string,
  categories: ReadonlySet<ResourceBoardCategory>,
  ctx: ServiceContext,
): Promise<Map<string, ResourceOrderHint>> {
  const result = new Map<string, ResourceOrderHint>();
  if (!categories.size) return result;
  const gate = await getTenantModuleGate(ctx);
  if (!gate.isEnabled("PROCUREMENT") || !canViewPurchaseRequests(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin acceso a las necesidades de compra.");
  }
  const budgets = await listApprovedBudgetsForProject(projectId, ctx);
  if (!budgets.length) return result;
  const ids = budgets.map((budget) => budget.id);
  // Bounded by the two resource types, never by the number of WBS lines or budget versions.
  const coverages = await Promise.all([...categories].filter(isResourceBoardCategory).map((category) =>
    loadResourceCoverage(projectId, category, ids, undefined, ctx, gate, []),
  ));
  for (const { map, complete } of coverages) {
    for (const agg of map.values()) {
      if (!agg.costAnalysisLineId) continue;
      result.set(agg.costAnalysisLineId, {
        needQty: agg.needQty.toFixed(4),
        orderedQty: agg.orderedQty.toFixed(4),
        // Never suggest an amount that assumes inaccessible AP or order coverage is zero.
        shortfallQty: complete ? coverageAmounts(agg).shortfall.toFixed(4) : null,
      });
    }
  }
  return result;
}

/**
 * Operational board for APU LABOR / EQUIPMENT lines ([D-099]).
 * Quantities only — dollars live in EDT. Coverage = max(ordered, net invoiced).
 */
export async function getProjectResourceBoard(
  projectId: string,
  costCategory: ResourceBoardCategory,
  filters: ResourceBoardFilters,
  ctx: ServiceContext,
): Promise<ResourceBoardResult> {
  if (!isResourceBoardCategory(costCategory)) {
    throw new ServiceError("VALIDATION", "El tipo de recurso debe ser Mano de obra o Equipos");
  }
  if (!canViewProjectCostControlReport(ctx.roles) && !can(ctx.roles, "VIEW", "PROJECTS")) {
    throw new ServiceError(
      "FORBIDDEN",
      `Sin permisos para ver ${RESOURCE_BOARD_LABELS_ES[costCategory].toLowerCase()} del proyecto`,
    );
  }

  const gate = await getTenantModuleGate(ctx);
  if (!gate.isEnabled("BUDGETS") || !gate.isEnabled("PROJECTS")) {
    throw new ServiceError("FORBIDDEN", "Presupuestos o proyectos deshabilitados");
  }

  await requireProjectAccess(projectId, ctx);

  // When filtering by WBS without budgetId, resolve the budget that owns that node
  // (multi-budget projects [D-002] — latest APPROVED alone would miss the item).
  let budgetIdHint = filters.budgetId;
  if (!budgetIdHint && filters.wbsNodeId) {
    const wbs = await prisma.wbsNode.findFirst({
      where: {
        id: filters.wbsNodeId,
        type: "ITEM",
        budget: { projectId, tenantId: ctx.tenantId, ...companyScopeFilter(ctx), status: { in: ["APPROVED", "CLOSED"] } },
      },
      select: { budgetId: true },
    });
    budgetIdHint = wbs?.budgetId;
  }

  const budget = await resolveApprovedBudgetForProject(projectId, budgetIdHint, ctx);
  if (!budget) return { type: "NO_APPROVED_BUDGETS", costCategory };

  // skipSchedule is qty-only (EDT drilldown); forcing `all` avoids empty schedule ⇒ false "in window".
  const window = filters.skipSchedule ? "all" : (filters.window ?? "next_14_days");
  const { start: winStart, end: winEnd } = resolveWindow(window);
  const warnings: string[] = [];
  const canReadSchedule = gate.isEnabled("SCHEDULE") && canViewProjectScheduleArea(ctx.roles);
  if (!canReadSchedule && !filters.skipSchedule) warnings.push("Cronograma no disponible: no se consultan fechas de necesidad.");
  const scopeWbsId = filters.wbsNodeId;

  const [coverage, wbsLeaves, scheduleLinks] = await Promise.all([
    loadResourceCoverage(projectId, costCategory, [budget.id], scopeWbsId, ctx, gate, warnings),
    prisma.wbsNode.findMany({
      where: {
        budgetId: budget.id,
        type: "ITEM",
        ...(scopeWbsId ? { id: scopeWbsId } : {}),
      },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
    }),
    canReadSchedule && !filters.skipSchedule
      ? prisma.scheduleItemWbsLink.findMany({
          where: {
            tenantId: ctx.tenantId,
            wbsNode: { budgetId: budget.id },
            ...(scopeWbsId ? { wbsNodeId: scopeWbsId } : {}),
            scheduleItem: {
              tenantId: ctx.tenantId,
              schedule: { projectId, tenantId: ctx.tenantId },
              status: { not: "CANCELLED" },
            },
          },
          select: {
            wbsNodeId: true,
            scheduleItem: { select: { startDate: true, endDate: true } },
          },
        })
      : Promise.resolve([]),
  ]);
  const { map, prIdsByCal, prNumberById, poIdsByCal, poNumberById, invIdsByCal, invNumberById } = coverage;
  const wbsRequired = new Map<string, { start: Date; end: Date }>();
  const wbsInWindow = new Set<string>();
  const wbsScheduled = new Set<string>();
  if (winStart && winEnd) {
    for (const link of scheduleLinks) {
      const start = link.scheduleItem.startDate;
      const end = link.scheduleItem.endDate;
      if (start || end) {
        wbsScheduled.add(link.wbsNodeId);
        const s = start ?? end!;
        const e = end ?? start!;
        const prev = wbsRequired.get(link.wbsNodeId);
        if (!prev) wbsRequired.set(link.wbsNodeId, { start: s, end: e });
        else {
          if (s < prev.start) prev.start = s;
          if (e > prev.end) prev.end = e;
        }
      }
      if (rangesOverlap(link.scheduleItem.startDate, link.scheduleItem.endDate, winStart, winEnd)) {
        wbsInWindow.add(link.wbsNodeId);
      }
    }
  } else {
    for (const link of scheduleLinks) {
      wbsInWindow.add(link.wbsNodeId);
      const start = link.scheduleItem.startDate;
      const end = link.scheduleItem.endDate;
      if (start || end) {
        wbsScheduled.add(link.wbsNodeId);
        const s = start ?? end!;
        const e = end ?? start!;
        const prev = wbsRequired.get(link.wbsNodeId);
        if (!prev) wbsRequired.set(link.wbsNodeId, { start: s, end: e });
        else {
          if (s < prev.start) prev.start = s;
          if (e > prev.end) prev.end = e;
        }
      }
    }
  }

  if (window !== "all" && scheduleLinks.length === 0) {
    warnings.push(
      "Sin tareas de cronograma vinculadas a EDT: se muestran todas las partidas (bucket sin fecha).",
    );
  }

  const wbsMeta = new Map(wbsLeaves.map((w) => [w.id, w]));
  const search = filters.search?.trim().toLowerCase();

  let rows: ResourceBoardRow[] = [];
  for (const agg of map.values()) {
    const meta = wbsMeta.get(agg.wbsNodeId);
    if (!meta) continue;
    if (filters.wbsNodeId && agg.wbsNodeId !== filters.wbsNodeId) continue;

    const unscheduled = !wbsScheduled.has(agg.wbsNodeId);
    const inWindow =
      window === "all" ||
      scheduleLinks.length === 0 ||
      wbsInWindow.has(agg.wbsNodeId) ||
      unscheduled;
    if (!inWindow) continue;

    if (
      search &&
      !meta.code.toLowerCase().includes(search) &&
      !meta.name.toLowerCase().includes(search) &&
      !agg.description.toLowerCase().includes(search)
    ) {
      continue;
    }

    const { covered, shortfall } = coverageAmounts(agg);
    const required = wbsRequired.get(agg.wbsNodeId);
    const relatedPrId = agg.costAnalysisLineId
      ? uniqueRelatedId(prIdsByCal.get(agg.costAnalysisLineId) ?? [])
      : null;
    const relatedPoId = agg.costAnalysisLineId
      ? uniqueRelatedId(poIdsByCal.get(agg.costAnalysisLineId) ?? [])
      : null;
    const relatedInvId = agg.costAnalysisLineId
      ? uniqueRelatedId(invIdsByCal.get(agg.costAnalysisLineId) ?? [])
      : null;

    rows.push({
      rowKey: resourceRowKey(agg.wbsNodeId, agg.costAnalysisLineId, agg.description) +
        (agg.costAnalysisLineId ? "" : `::u:${agg.unit?.trim().toLowerCase() ?? ""}`),
      wbsNodeId: agg.wbsNodeId,
      wbsCode: meta.code,
      wbsName: meta.name,
      costAnalysisLineId: agg.costAnalysisLineId,
      description: agg.description,
      unit: agg.unit,
      needQty: agg.needQty.toFixed(4),
      needCost: serializeMoneyDecimal(agg.needCost),
      orderedQty: agg.orderedQty.toFixed(4),
      ordersAvailable: coverage.canReadOrders,
      invoicesAvailable: coverage.canReadInvoices,
      invoicedQty: agg.invoicedQty.toFixed(4),
      shortfallQty: coverage.complete ? shortfall.toFixed(4) : null,
      // Schedule dates are PostgreSQL DATE values represented at UTC midnight.
      requiredStart: required ? required.start.toISOString().slice(0, 10) : null,
      requiredEnd: required ? required.end.toISOString().slice(0, 10) : null,
      unscheduled,
      overCommitted: covered.greaterThan(agg.needQty) && agg.needQty.greaterThan(0),
      relatedPurchaseRequestId: relatedPrId,
      relatedPurchaseRequestNumber: relatedPrId ? (prNumberById.get(relatedPrId) ?? null) : null,
      relatedPurchaseOrderId: relatedPoId,
      relatedPurchaseOrderNumber: relatedPoId ? (poNumberById.get(relatedPoId) ?? null) : null,
      relatedSupplierInvoiceId: relatedInvId,
      relatedSupplierInvoiceNumber: relatedInvId ? (invNumberById.get(relatedInvId) ?? null) : null,
    });
  }

  rows = rows.sort(
    (a, b) =>
      compareWbsCodes(a.wbsCode, b.wbsCode) ||
      a.description.localeCompare(b.description, "es"),
  );

  const totNeed = rows.reduce((s, r) => s.add(r.needCost), ZERO);
  const totOrd = rows.reduce((s, r) => s.add(r.orderedQty), ZERO);
  const totInv = rows.reduce((s, r) => s.add(r.invoicedQty), ZERO);

  return {
    type: "REPORT",
    costCategory,
    categoryLabel: RESOURCE_BOARD_LABELS_ES[costCategory],
    projectId,
    budgetId: budget.id,
    budgetName: budget.name,
    currency: budget.currency,
    window,
    windowStart: winStart?.toISOString().slice(0, 10) ?? null,
    windowEnd: winEnd?.toISOString().slice(0, 10) ?? null,
    rows,
    totals: {
      needCost: serializeMoneyDecimal(totNeed),
      orderedQty: totOrd.toFixed(4),
      invoicedQty: totInv.toFixed(4),
      shortfallRows: coverage.complete ? rows.filter(row => row.shortfallQty != null && new Prisma.Decimal(row.shortfallQty).gt(0)).length : null,
    },
    warnings: [...new Set(warnings)],
  };
}

/** Lightweight commitments for EDT drilldown (need / ordered / invoiced / shortfall). */
export async function getResourceApuCommitmentsForWbs(
  projectId: string,
  wbsNodeId: string,
  costCategory: ResourceBoardCategory,
  ctx: ServiceContext,
): Promise<
  Array<{
    costAnalysisLineId: string;
    description: string;
    unit: string;
    needQty: string;
    orderedQty: string;
    invoicedQty: string | null;
    shortfallQty: string | null;
    overCommitted: boolean;
  }>
> {
  // Scoped to one WBS + skip cronograma — avoids two full-project board loads in drilldown.
  const board = await getProjectResourceBoard(
    projectId,
    costCategory,
    { window: "all", wbsNodeId, skipSchedule: true },
    ctx,
  );
  if (board.type !== "REPORT") return [];
  return board.rows
    .filter((r) => r.costAnalysisLineId != null && r.wbsNodeId === wbsNodeId)
    .map((r) => ({
      costAnalysisLineId: r.costAnalysisLineId!,
      description: r.description,
      unit: r.unit ?? "",
      needQty: r.needQty,
      orderedQty: r.orderedQty,
      invoicedQty: r.invoicesAvailable ? r.invoicedQty : null,
      shortfallQty: r.shortfallQty,
      overCommitted: r.overCommitted,
    }));
}

/** Convenience wrappers for UI routes. */
export async function getProjectLaborBoard(
  projectId: string,
  filters: ResourceBoardFilters,
  ctx: ServiceContext,
): Promise<ResourceBoardResult> {
  return getProjectResourceBoard(projectId, "LABOR", filters, ctx);
}

export async function getProjectEquipmentBoard(
  projectId: string,
  filters: ResourceBoardFilters,
  ctx: ServiceContext,
): Promise<ResourceBoardResult> {
  return getProjectResourceBoard(projectId, "EQUIPMENT", filters, ctx);
}
