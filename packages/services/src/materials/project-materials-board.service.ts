import { loadPurchaseOrderClosureProjection } from "../procurement/purchase-order-closure-read";
import { Prisma, prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import {
  addCalendarDays,
  calendarPartsInTimeZone,
  formatCalendarDate,
  PRODUCT_TIMEZONE,
} from "@bloqer/utils";
import { isMaterialsFieldShortage, uniqueRelatedId } from "./materials-field";
import { needQtyFromApuLineExact } from "./material-commitment-pure";
import { companyScopeFilter } from "../company-scope";
import { requireProjectAccess } from "../security/access";
import { compareWbsCodes } from "../budget/wbs-code-rules";
import { canViewProjectCostControlReport, canViewProjectScheduleArea } from "../project/project-nav-guards";
import { canViewProcurementProjectArea, canViewPurchaseRequests } from "../procurement/procurement-access";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceContext, ServiceError } from "../types";
import { resolveApprovedBudgetForProject } from "../reports/report-budget-resolve";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import {
  MATERIAL_ORDERED_PO_STATUSES,
  MATERIAL_ORDERED_PR_STATUSES,
} from "./material-commitment-pure";

export type MaterialsBoardWindow = "this_week" | "next_14_days" | "month" | "all";

export type MaterialsBoardFilters = {
  budgetId?: string;
  window?: MaterialsBoardWindow;
  wbsNodeId?: string;
  search?: string;
};

export type MaterialsBoardRow = {
  rowKey: string;
  wbsNodeId: string;
  wbsCode: string;
  wbsName: string;
  /** APU line id when the row maps 1:1 to a CostAnalysisLine ([D-068]). */
  costAnalysisLineId: string | null;
  productId: string | null;
  description: string;
  unit: string | null;
  productSku: string | null;
  needQty: string;
  needCost: string;
  orderedQty: string;
  receivedQty: string;
  consumedQty: string;
  shortfallQty: string | null;
  /** max(0, ordered − received). Derived; not warehouse stock. */
  pendingReceiptQty: string | null;
  /** Inclusive product-TZ dates from linked schedule items; null if unscheduled. */
  requiredStart: string | null;
  requiredEnd: string | null;
  missingProduct: boolean;
  unscheduled: boolean;
  overCommitted: boolean;
  /** Set only when exactly one ordered PR line matches this APU id. Never by name. */
  relatedPurchaseRequestId: string | null;
  relatedPurchaseRequestNumber: number | null;
  /** Set only when exactly one ordered PO line matches this APU id. Never by name. */
  relatedPurchaseOrderId: string | null;
  relatedPurchaseOrderNumber: number | null;
};

export type MaterialsBoardReport = {
  type: "REPORT";
  projectId: string;
  budgetId: string;
  budgetName: string;
  currency: string;
  window: MaterialsBoardWindow;
  windowStart: string | null;
  windowEnd: string | null;
  rows: MaterialsBoardRow[];
  totals: {
    needCost: string;
    orderedQty: string;
    receivedQty: string;
    consumedQty: string;
    shortfallRows: number | null;
  };
  warnings: string[];
};

export type MaterialsBoardEmpty = { type: "NO_APPROVED_BUDGETS" };

export type MaterialsBoardResult = MaterialsBoardReport | MaterialsBoardEmpty;

const ZERO = new Prisma.Decimal(0);
const ORDERED_PO_STATUSES = MATERIAL_ORDERED_PO_STATUSES;
const ORDERED_PR_STATUSES = MATERIAL_ORDERED_PR_STATUSES;

/** Inclusive calendar day → UTC midnight (stable for date-only schedule overlap). */
function calendarDayStartUtc(isoDate: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, 0, 0, 0, 0));
}

function calendarDayEndUtc(isoDate: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, 23, 59, 59, 999));
}

/** Windows in product TZ (America/Argentina/Buenos_Aires) — avoids UTC off-by-one. */
function resolveWindow(window: MaterialsBoardWindow): { start: Date | null; end: Date | null } {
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
  // month (calendar month in product TZ)
  const startIso = `${today.year}-${String(today.month).padStart(2, "0")}-01`;
  const nextMonth = addCalendarDays(
    { year: today.year, month: today.month, day: 1 },
    32,
  );
  const lastOfMonth = addCalendarDays(
    { year: nextMonth.year, month: nextMonth.month, day: 1 },
    -1,
  );
  return {
    start: calendarDayStartUtc(startIso),
    end: calendarDayEndUtc(formatCalendarDate(lastOfMonth)),
  };
}

function normalizeDesc(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function rowKey(wbsNodeId: string, productId: string | null, description: string, unit?: string | null): string {
  return `${wbsNodeId}::${productId ?? `d:${normalizeDesc(description)}`}::u:${normalizeDesc(unit ?? "")}`;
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

export async function getProjectMaterialsBoard(
  projectId: string,
  filters: MaterialsBoardFilters,
  ctx: ServiceContext,
): Promise<MaterialsBoardResult> {
  if (!canViewProjectCostControlReport(ctx.roles) && !can(ctx.roles, "VIEW", "PROJECTS")) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver materiales del proyecto");
  }

  const gate = await getTenantModuleGate(ctx);
  if (!gate.isEnabled("BUDGETS") || !gate.isEnabled("PROJECTS")) {
    throw new ServiceError("FORBIDDEN", "Presupuestos o proyectos deshabilitados");
  }

  const project = await requireProjectAccess(projectId, ctx);

  const budget = await resolveApprovedBudgetForProject(projectId, filters.budgetId, ctx);
  if (!budget) return { type: "NO_APPROVED_BUDGETS" };

  const window = filters.window ?? "next_14_days";
  const { start: winStart, end: winEnd } = resolveWindow(window);
  const warnings: string[] = [];
  const canReadRequests = gate.isEnabled("PROCUREMENT") && canViewPurchaseRequests(ctx.roles);
  const canReadOrders = gate.isEnabled("PROCUREMENT") && canViewProcurementProjectArea(ctx.roles);
  const canReadInventory = gate.isEnabled("INVENTORY") && can(ctx.roles, "VIEW", "INVENTORY");
  const canReadSchedule = gate.isEnabled("SCHEDULE") && canViewProjectScheduleArea(ctx.roles);
  const complete = canReadRequests && canReadOrders;
  if (!complete) warnings.push("Cobertura de pedidos incompleta. Verificá con Compras cuánto falta pedir.");
  if (!canReadInventory) warnings.push("Inventario no disponible: no se consulta el consumo de materiales.");
  if (!canReadSchedule) warnings.push("Cronograma no disponible: no se consultan fechas de necesidad.");

  const wbsLeaves = await prisma.wbsNode.findMany({
    where: {
      budgetId: budget.id,
      type: "ITEM",
      ...(filters.wbsNodeId ? { id: filters.wbsNodeId } : {}),
    },
    select: { id: true, code: true, name: true },
    orderBy: { code: "asc" },
  });

  const costItems = await prisma.costItem.findMany({
    where: { budgetId: budget.id, wbsNode: { budgetId: budget.id, type: "ITEM" } },
    select: {
      wbsNodeId: true,
      quantity: true,
      analysisLines: {
        where: { budgetId: budget.id, category: "MATERIAL" },
        select: {
          id: true,
          productId: true,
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
    rowKey: string;
    wbsNodeId: string;
    costAnalysisLineId: string | null;
    productId: string | null;
    description: string;
    unit: string | null;
    needQty: Prisma.Decimal;
    needCost: Prisma.Decimal;
    orderedQty: Prisma.Decimal;
    receivedQty: Prisma.Decimal;
    consumedQty: Prisma.Decimal;
  };

  const map = new Map<string, Agg>();
  const byApuId = new Map<string, Agg>();

  for (const item of costItems) {
    for (const line of item.analysisLines) {
      // [D-047] recurso: partidaQuantity; lump legacy / unit `gl`: no necesidad física
      const needQty = needQtyFromApuLineExact({
        partidaQuantity: line.partidaQuantity,
        coefficient: line.coefficient,
        itemQuantity: item.quantity,
        isLumpSum: line.isLumpSum,
        unit: line.unit,
      });
      // Non-purchasable lines must not appear as material need rows.
      if (needQty.isZero()) continue;
      const key = rowKey(item.wbsNodeId, line.productId, line.description, line.unit);
      const needCost = new Prisma.Decimal(line.totalCost).mul(item.quantity);
      const prev = map.get(key);
      if (prev) {
        prev.needQty = prev.needQty.add(needQty);
        prev.needCost = prev.needCost.add(needCost);
        // Ambiguous merge → drop single APU hint.
        if (prev.costAnalysisLineId !== line.id) {
          prev.costAnalysisLineId = null;
        }
        byApuId.set(line.id, prev);
      } else {
        const row: Agg = {
          rowKey: key,
          wbsNodeId: item.wbsNodeId,
          costAnalysisLineId: line.id,
          productId: line.productId,
          description: line.description,
          unit: line.unit,
          needQty,
          needCost,
          orderedQty: ZERO,
          receivedQty: ZERO,
          consumedQty: ZERO,
        };
        map.set(key, row);
        byApuId.set(line.id, row);
      }
    }
  }

  const ensureRow = (
    wbsNodeId: string,
    productId: string | null,
    description: string,
    costAnalysisLineId?: string | null,
    unit?: string | null,
  ): Agg => {
    // Prefer exact APU match when present.
    let incompatibleUnit = false;
    if (costAnalysisLineId) {
      const row = byApuId.get(costAnalysisLineId);
      if (row?.wbsNodeId === wbsNodeId) {
        if (!unit?.trim() || normalizeDesc(row.unit ?? "") === normalizeDesc(unit)) return row;
        incompatibleUnit = true;
        warnings.push("Hay cantidades con una unidad distinta a su insumo APU; se muestran separadas y no cubren su necesidad.");
      }
    }
    if (!incompatibleUnit) {
      const candidates = [...map.values()].filter((row) =>
        row.wbsNodeId === wbsNodeId &&
        (productId ? row.productId === productId : !row.productId && normalizeDesc(row.description) === normalizeDesc(description)) &&
        (!unit?.trim() || normalizeDesc(row.unit ?? "") === normalizeDesc(unit)),
      );
      if (candidates.length === 1) return candidates[0]!;
      if (candidates.length > 1) warnings.push("Hay pedidos o consumos sin una unidad inequívoca; no se reparten entre insumos.");
    }
    const key = rowKey(wbsNodeId, productId, description, unit) + (incompatibleUnit ? "::unlinked" : "");
    let row = map.get(key);
    if (!row) {
      row = {
        rowKey: key,
        wbsNodeId,
        costAnalysisLineId: null,
        productId,
        description,
        unit: unit?.trim() || null,
        needQty: ZERO,
        needCost: ZERO,
        orderedQty: ZERO,
        receivedQty: ZERO,
        consumedQty: ZERO,
      };
      map.set(key, row);
    }
    return row;
  };

  const [prLines, poLines, consumptions, scheduleLinks] = await Promise.all([
    canReadRequests ? prisma.purchaseRequestLine.findMany({
      where: {
        purchaseRequest: {
          projectId,
          tenantId: ctx.tenantId,
          // PurchaseRequest.companyId is NOT NULL.
          ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
          status: { in: [...ORDERED_PR_STATUSES] },
        },
        // Unawarded SC lines = still "pedido". Awarded lines counted via active PO lines below.
        awardedPurchaseOrderId: null,
        wbsNodeId: { not: null },
        wbsNode: { budgetId: budget.id },
        OR: [
          { costType: "MATERIAL" },
          { costType: null, costAnalysisLine: { category: "MATERIAL" } },
        ],
      },
      select: {
        wbsNodeId: true,
        costAnalysisLineId: true,
        productId: true,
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
        wbsNodeId: { not: null },
        wbsNode: { budgetId: budget.id },
        OR: [
          // Financially committed POs (pre-existing).
          { purchaseOrder: { status: { in: [...ORDERED_PO_STATUSES] } } },
          // Active SC awards not yet CONFIRMED+ ([BR-PUR-024]) — avoid false shortfall / Pedir duplicado.
          {
            AND: [
              { purchaseRequestLineId: { not: null } },
              { isActiveAward: true },
            ],
          },
        ],
        AND: [
          {
            OR: [
              { costType: "MATERIAL" },
              { costType: null, costAnalysisLine: { category: "MATERIAL" } },
            ],
          },
        ],
      },
      select: {
        id: true,
        wbsNodeId: true,
        costAnalysisLineId: true,
        productId: true,
        description: true,
        unit: true,
        quantity: true,
        receivedQuantity: true,
        purchaseOrder: { select: { id: true, number: true } },
      },
    }) : Promise.resolve([]),
    canReadInventory
      ? prisma.stockMovement.findMany({
          where: {
            projectId,
            tenantId: ctx.tenantId,
            // StockMovement.companyId is NOT NULL.
            ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
            status: "CONFIRMED",
            type: "OUT",
            sourceType: "CONSUMPTION",
            wbsNodeId: { not: null },
            wbsNode: { budgetId: budget.id },
            product: { tenantId: ctx.tenantId, ...companyScopeFilter(ctx) },
          },
          select: {
            wbsNodeId: true,
            productId: true,
            notes: true,
            quantity: true,
            product: { select: { unit: true } },
          },
        })
      : Promise.resolve([]),
    canReadSchedule
      ? prisma.scheduleItemWbsLink.findMany({
          where: {
            tenantId: ctx.tenantId,
            wbsNode: { budgetId: budget.id },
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

  const prIdsByCal = new Map<string, string[]>();
  const prNumberById = new Map<string, number>();
  const poIdsByCal = new Map<string, string[]>();
  const poNumberById = new Map<string, number>();

  for (const line of prLines) {
    if (!line.wbsNodeId) continue;
    const row = ensureRow(
      line.wbsNodeId,
      line.productId,
      line.description,
      line.costAnalysisLineId,
      line.unit,
    );
    row.orderedQty = row.orderedQty.add(line.quantity);
    if (line.costAnalysisLineId && row.costAnalysisLineId === line.costAnalysisLineId) {
      const list = prIdsByCal.get(line.costAnalysisLineId) ?? [];
      list.push(line.purchaseRequest.id);
      prIdsByCal.set(line.costAnalysisLineId, list);
      prNumberById.set(line.purchaseRequest.id, line.purchaseRequest.number);
    }
  }
  const closures = await loadPurchaseOrderClosureProjection(ctx.tenantId, poLines.map(l => l.purchaseOrder.id));
  for (const originalLine of poLines) {
    const line = { ...originalLine, quantity: closures.lines.get(originalLine.id)?.retainedQuantity ?? originalLine.quantity };
    if (!line.wbsNodeId) continue;
    const row = ensureRow(
      line.wbsNodeId,
      line.productId,
      line.description,
      line.costAnalysisLineId,
      line.unit,
    );
    row.orderedQty = row.orderedQty.add(line.quantity);
    row.receivedQty = row.receivedQty.add(line.receivedQuantity);
    if (line.costAnalysisLineId && row.costAnalysisLineId === line.costAnalysisLineId) {
      const list = poIdsByCal.get(line.costAnalysisLineId) ?? [];
      list.push(line.purchaseOrder.id);
      poIdsByCal.set(line.costAnalysisLineId, list);
      poNumberById.set(line.purchaseOrder.id, line.purchaseOrder.number);
    }
  }
  for (const sm of consumptions) {
    if (!sm.wbsNodeId) continue;
    const noteParts = sm.notes?.split(" · ") ?? [];
    const desc = noteParts.length >= 2 ? noteParts[1]! : "Consumo";
    const row = ensureRow(sm.wbsNodeId, sm.productId, desc, null, sm.product.unit);
    row.consumedQty = row.consumedQty.add(sm.quantity);
  }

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
      if (
        rangesOverlap(
          link.scheduleItem.startDate,
          link.scheduleItem.endDate,
          winStart,
          winEnd,
        )
      ) {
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

  let rows: MaterialsBoardRow[] = [];
  for (const agg of map.values()) {
    const meta = wbsMeta.get(agg.wbsNodeId);
    if (!meta) continue;
    if (filters.wbsNodeId && agg.wbsNodeId !== filters.wbsNodeId) continue;

    const unscheduled = !wbsScheduled.has(agg.wbsNodeId);
    // Scheduled WBS must overlap the window; unscheduled stay visible (flagged "sin fecha").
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

    const shortfall = Prisma.Decimal.max(ZERO, agg.needQty.sub(agg.orderedQty));
    const pendingReceipt = Prisma.Decimal.max(ZERO, agg.orderedQty.sub(agg.receivedQty));
    const required = wbsRequired.get(agg.wbsNodeId);
    const relatedPrId = agg.costAnalysisLineId
      ? uniqueRelatedId(prIdsByCal.get(agg.costAnalysisLineId) ?? [])
      : null;
    const relatedPoId = agg.costAnalysisLineId
      ? uniqueRelatedId(poIdsByCal.get(agg.costAnalysisLineId) ?? [])
      : null;
    rows.push({
      rowKey: agg.rowKey,
      wbsNodeId: agg.wbsNodeId,
      wbsCode: meta.code,
      wbsName: meta.name,
      costAnalysisLineId: agg.costAnalysisLineId,
      productId: agg.productId,
      productSku: null,
      description: agg.description,
      unit: agg.unit,
      needQty: agg.needQty.toFixed(4),
      needCost: serializeMoneyDecimal(agg.needCost),
      orderedQty: agg.orderedQty.toFixed(4),
      receivedQty: agg.receivedQty.toFixed(4),
      consumedQty: agg.consumedQty.toFixed(4),
      shortfallQty: complete ? shortfall.toFixed(4) : null,
      pendingReceiptQty: complete ? pendingReceipt.toFixed(4) : null,
      // Schedule dates are PostgreSQL DATE values represented at UTC midnight.
      requiredStart: required ? required.start.toISOString().slice(0, 10) : null,
      requiredEnd: required ? required.end.toISOString().slice(0, 10) : null,
      missingProduct: !agg.productId,
      unscheduled,
      overCommitted: agg.orderedQty.greaterThan(agg.needQty) && agg.needQty.greaterThan(0),
      relatedPurchaseRequestId: relatedPrId,
      relatedPurchaseRequestNumber: relatedPrId ? (prNumberById.get(relatedPrId) ?? null) : null,
      relatedPurchaseOrderId: relatedPoId,
      relatedPurchaseOrderNumber: relatedPoId ? (poNumberById.get(relatedPoId) ?? null) : null,
    });
  }

  // Natural sort: 1.9 antes de 4.1 antes de 10, no orden lexicográfico ([D-098]).
  rows = rows.sort(
    (a, b) =>
      compareWbsCodes(a.wbsCode, b.wbsCode) ||
      a.description.localeCompare(b.description, "es"),
  );

  const productIds = [...new Set(rows.map((r) => r.productId).filter((id): id is string => Boolean(id)))];
  // Aggregate by the original product internally. Never pass a private id to the
  // request link or its UI key when the inventory selector cannot return it.
  const productCompanyId = ctx.companyId ?? project.companyId;
  const products = canReadInventory && productIds.length > 0
    ? await prisma.product.findMany({
        where: {
          id: { in: productIds }, tenantId: ctx.tenantId,
          ...(productCompanyId ? companyScopeFilter({ ...ctx, companyId: productCompanyId }) : { companyId: null }),
        },
        select: { id: true, sku: true },
      })
    : [];
  const skuById = new Map(products.map((p) => [p.id, p.sku]));
  for (const [index, row] of rows.entries()) {
    if (!row.productId) continue;
    if (skuById.has(row.productId)) {
      row.productSku = skuById.get(row.productId) ?? null;
    } else {
      row.productId = null;
      row.rowKey = `${row.wbsNodeId}::resource:${row.costAnalysisLineId ?? index}`;
      row.missingProduct = true;
    }
  }

  const totNeed = rows.reduce((s, r) => s.add(r.needCost), ZERO);
  const totOrd = rows.reduce((s, r) => s.add(r.orderedQty), ZERO);
  const totRec = rows.reduce((s, r) => s.add(r.receivedQty), ZERO);
  const totCons = rows.reduce((s, r) => s.add(r.consumedQty), ZERO);

  return {
    type: "REPORT",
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
      receivedQty: totRec.toFixed(4),
      consumedQty: totCons.toFixed(4),
      shortfallRows: complete ? rows.filter(isMaterialsFieldShortage).length : null,
    },
    warnings: [...new Set(warnings)],
  };
}
