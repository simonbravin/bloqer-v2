import { assertPurchaseOrderBalanceOpen } from "./purchase-order-closure-read";
import { loadDraftReservations } from "./receipt-reservations";
import { closureSnapshotSchema, closureLineSnapshotSchema, type ClosureSnapshot } from "./purchase-order-closure-calc";
import { Prisma, prisma, PurchaseOrder } from "@bloqer/database";
import type { CreatePurchaseOrderInput, ProcurementDocumentReview, UpdatePurchaseOrderInput } from "@bloqer/validators";
import { sortByWbsCode } from "../budget/wbs-code-rules";
import { auditProcurement } from "./procurement-audit";
import { findProcurementDraftReplay, procurementDraftIntent, rejectDraftCollision } from "./procurement-draft";
import { assertProcurementDocumentReview, lockReviewedPurchaseOrder, nextProcurementRevision } from "./procurement-document-review";
import { assertOptimisticRowUpdate } from "../finance/optimistic-lock";
import { assertProcurementTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { ServiceContext, ServiceError } from "../types";
import { companyScopeFilter, isCrossCompany } from "../company-scope";
import { assertOrderIibbRate, calcLine, recalcPurchaseOrderTotals } from "./purchase-order-calc.service";
import { headerTotalsWithIibbPerception } from "../finance/document-header-tax";
import { DEFAULT_IIBB_PERCEPTION_RATE_PCT } from "@bloqer/domain";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import {
  canEditPurchaseOrders,
  canEditPurchaseRequests,
  canUseProcurementInventory,
  canViewProcurementProjectArea,
} from "./procurement-access";
import { PO_INVOICE_LINKABLE_STATUSES } from "./procurement-constants";
import { assertProjectAllowsOperationalMutation, lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { requireProjectAccess } from "../security/access";
import { procurementCompany, procurementCompanyName, procurementDocumentScope } from "./procurement-company";
import { assertCompanyMatchesProject, assertCostAnalysisLineForWbs, assertWbsLineForProject, assertPurchaseOrderRelations, procurementOrderLineScopeInclude, procurementOrderParentScopeInclude, lockProcurementCompanyForNumbering } from "./procurement-wbs";
import {
  computeDominantCostTypeFromApuLines,
  loadWbsDominantCostTypes,
  resolveLineCostType,
} from "../cost-control/cost-type";
import type { CostCategory } from "@bloqer/database";
import { assertContactRoleInTenant } from "../contact/assert-contact-role";
import { assertCurrentProcurementAccess, getCompanyProcurementSettings, getCompanyProcurementSettingsForProject, lockProcurementDocumentSettings } from "./company-procurement-settings.service";
import { assertDirectPoAllowed } from "./procurement-policy.service";
import { computeDocumentFxAmounts } from "../finance/fx-amount.service";
import { indexStoredDocumentLines, resolveInvoiceLineMoney, parseDiscountPct } from "../finance/invoice-line-money";
import {
  serializeMoneyDecimal,
  serializeQtyDecimal,
  serializeRatePctDecimal,
  serializeUnitPriceDecimal,
  serializeFxRateDecimal,
} from "../finance/money-decimal";
import {
  assertPoLinesWithinSelectedQuote,
  onPurchaseOrderCancelledLinkedToRequest,
} from "./purchase-request-to-po.service";
import {
  assertWbsRequiredOnLines,
  budgetBaselineForPurchaseLine,
  getWbsBudgetReferences,
  type WbsBudgetReference,
} from "./procurement-budget-baseline";
import {
  evaluateLineVariance,
  evaluateLineVarianceLenient,
  isComparablePurchaseBaseline,
  resolveBudgetRefKind,
  type BudgetRefKind,
} from "./purchase-variance.service";
import {
  resolveUserDisplayNames,
  userDisplayNameFromMap,
} from "../user/resolve-user-display-names";
import { loadMaterialApuCommitmentByLineId } from "../materials/material-commitment";
import { needQtyFromApuLineExact } from "../materials/material-commitment-pure";
import { getResourceOrderHints } from "../resources/project-resource-board.service";
import { isResourceBoardCategory, type ResourceBoardCategory } from "../resources/resource-board-pure";
import { inventoryProductWhere } from "../inventory/inventory-scope";
import { assertProcurementProducts } from "./procurement-products";
import {
  procurementSearchLimit,
  purchaseOrderSearchStatuses,
  type PurchaseOrderSearch,
} from "./procurement-search";

export {
  submitPurchaseOrder,
  approvePurchaseOrder,
  returnPurchaseOrder,
  confirmPurchaseOrder,
  authorizeAndCommitPurchaseOrder,
  canAuthorizeAndCommitPo,
  willApproveAutoConfirmPo,
} from "./purchase-order-workflow.service";

// ─── View types ───────────────────────────────────────────────────────────────

export type PurchaseOrderLineView = {
  id: string;
  purchaseOrderId: string;
  purchaseRequestLineId: string | null;
  wbsNodeId: string | null;
  wbsNodeCode: string | null;
  wbsNodeName: string | null;
  productId: string | null;
  costAnalysisLineId: string | null;
  costType: string;
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  taxRate: string;
  discountPct: string;
  lineSubtotal: string;
  lineTax: string;
  lineTotal: string;
  receivedQuantity: string;
  remainingQuantity: string;
  closedQuantity?: string;
  retainedQuantity?: string;
  currentLineSubtotal?: string;
  sortOrder: number;
  budgetUnitCostSnapshot: string | null;
  budgetCurrency: string | null;
  currencyComparable: boolean;
  budgetWarning: string | null;
  budgetUnit: string | null;
  budgetRefKind: BudgetRefKind;
  suggestedApu: { description: string; unit: string; unitCost: string } | null;
  varianceTier: string;
  /** Server-only policy inputs. Comparison labels keep their original reporting semantics. */
  storedVarianceTier?: string;
  approvalVarianceTier?: string;
  variancePct: string | null;
  varianceJustification: string | null;
};

export type PurchaseOrderView = Omit<
  PurchaseOrder,
  | "subtotal"
  | "taxAmount"
  | "totalAmount"
  | "totalAmountArs"
  | "fxRate"
  | "iibbPerceptionRate"
  | "iibbPerceptionAmount"
> & {
  subtotal: string;
  taxAmount: string;
  iibbPerceptionRate: string;
  iibbPerceptionAmount: string;
  totalAmount: string;
  totalAmountArs: string;
  fxRate: string;
  code: string;
  supplierName: string;
  companyName?: string | null;
  approvedByName: string | null;
  createdByName: string | null;
  originRequestedByName: string | null;
  lines: PurchaseOrderLineView[];
  balanceClosure?: { id: string; closedAt: string; amounts: ClosureSnapshot } | null;
};

// ─── Serializers ─────────────────────────────────────────────────────────────

function serializeLine(
  l: {
    id: string; purchaseOrderId: string; wbsNodeId: string | null; productId: string | null;
    costAnalysisLineId: string | null;
    costType: CostCategory | null;
    purchaseRequestLineId: string | null;
    description: string; unit: string;
    quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; taxRate: Prisma.Decimal;
    discountPct: Prisma.Decimal;
    lineSubtotal: Prisma.Decimal; lineTax: Prisma.Decimal; lineTotal: Prisma.Decimal;
    receivedQuantity: Prisma.Decimal; sortOrder: number;
    budgetUnitCostSnapshot: Prisma.Decimal | null;
    varianceTier: string;
    variancePct: Prisma.Decimal | null;
    varianceJustification: string | null;
    wbsNode: { code: string; name: string; budget: { currency: string } } | null;
  },
  purchaseCurrency: string,
): PurchaseOrderLineView {
  const remaining = l.quantity.minus(l.receivedQuantity);
  const budgetCurrency = l.wbsNode?.budget.currency ?? null;
  const currencyComparable = Boolean(budgetCurrency && purchaseCurrency && budgetCurrency === purchaseCurrency);
  const priced = l.unitPrice.mul(new Prisma.Decimal(1).minus(l.discountPct.div(100))).gt(0);
  return {
    id:                l.id,
    purchaseOrderId:   l.purchaseOrderId,
    purchaseRequestLineId: l.purchaseRequestLineId ?? null,
    wbsNodeId:         l.wbsNodeId,
    wbsNodeCode:       l.wbsNode?.code ?? null,
    wbsNodeName:       l.wbsNode?.name ?? null,
    productId:         l.productId,
    costAnalysisLineId: l.costAnalysisLineId,
    costType: l.costType ?? "MATERIAL",
    description:       l.description,
    unit:              l.unit,
    quantity:          serializeQtyDecimal(l.quantity),
    unitPrice:         serializeUnitPriceDecimal(l.unitPrice),
    taxRate:           serializeRatePctDecimal(l.taxRate),
    discountPct:       serializeRatePctDecimal(l.discountPct),
    lineSubtotal:      serializeMoneyDecimal(l.lineSubtotal),
    lineTax:           serializeMoneyDecimal(l.lineTax),
    lineTotal:         serializeMoneyDecimal(l.lineTotal),
    receivedQuantity:  serializeQtyDecimal(l.receivedQuantity),
    remainingQuantity: remaining.lessThan(0) ? serializeQtyDecimal(0) : serializeQtyDecimal(remaining),
    sortOrder:         l.sortOrder,
    budgetUnitCostSnapshot: currencyComparable && l.budgetUnitCostSnapshot != null ? serializeUnitPriceDecimal(l.budgetUnitCostSnapshot) : null,
    budgetCurrency,
    currencyComparable,
    budgetWarning: currencyComparable ? null : "La referencia presupuestaria y la compra no tienen una moneda comparable. No se calcula desvío ni se convierte el precio.",
    budgetUnit:        null,
    budgetRefKind:     l.budgetUnitCostSnapshot != null ? "UNIT_PRICE" : "NONE",
    suggestedApu:      null,
    varianceTier:      currencyComparable ? l.varianceTier : priced ? "NO_BUDGET_BASELINE" : "NONE",
    storedVarianceTier: l.varianceTier,
    variancePct:       currencyComparable && l.variancePct != null ? serializeRatePctDecimal(l.variancePct) : null,
    varianceJustification: l.varianceJustification,
  };
}

function serializePO(
  po: PurchaseOrder & {
    supplierContact: { legalName: string; fantasyName: string | null };
    purchaseRequest?: { requestedByUserId: string | null } | null;
    selectedProcurementQuote?: unknown;
    closures?: Array<{ id: string; closedAt: Date; amountsSnapshot: unknown; lines: Array<{ purchaseOrderLineId: string; closedQuantity: Prisma.Decimal; retainedQuantity: Prisma.Decimal; amountsSnapshot: unknown }> }>;
    lines: Array<Parameters<typeof serializeLine>[0]>;
  },
  names: {
    approvedByName: string | null;
    createdByName: string | null;
    originRequestedByName: string | null;
  } = { approvedByName: null, createdByName: null, originRequestedByName: null },
): PurchaseOrderView {
  const supplierName = po.supplierContact.fantasyName ?? po.supplierContact.legalName;
  const { supplierContact, lines, purchaseRequest, selectedProcurementQuote, closures, ...header } = po;
  const active = closures?.[0];
  const closedLines = new Map(active?.lines.map(l => [l.purchaseOrderLineId, l]));
  void supplierContact;
  void selectedProcurementQuote;
  return {
    ...header,
    originRequestedByUserId: po.originRequestedByUserId ?? purchaseRequest?.requestedByUserId ?? null,
    subtotal:    serializeMoneyDecimal(po.subtotal),
    taxAmount:   serializeMoneyDecimal(po.taxAmount),
    iibbPerceptionRate: serializeRatePctDecimal(po.iibbPerceptionRate),
    iibbPerceptionAmount: serializeMoneyDecimal(po.iibbPerceptionAmount),
    totalAmount: serializeMoneyDecimal(po.totalAmount),
    totalAmountArs: serializeMoneyDecimal(po.totalAmountArs),
    fxRate: serializeFxRateDecimal(po.fxRate),
    approvedByName: names.approvedByName,
    createdByName: names.createdByName,
    originRequestedByName: names.originRequestedByName,
    code:        `OC-${String(po.number).padStart(3, "0")}`,
    supplierName,
    balanceClosure: active ? { id: active.id, closedAt: active.closedAt.toISOString(), amounts: closureSnapshotSchema.parse(active.amountsSnapshot) } : null,
    lines: lines.map((line) => {
      const closed = closedLines.get(line.id);
      return { ...serializeLine(line, po.currency), ...(closed ? { remainingQuantity: "0.0000", closedQuantity: closed.closedQuantity.toFixed(4), retainedQuantity: closed.retainedQuantity.toFixed(4), currentLineSubtotal: closureLineSnapshotSchema.parse(closed.amountsSnapshot).retained.subtotal } : {}) };
    }),
  };
}

const lineInclude = {
  orderBy: { sortOrder: "asc" as const },
  include: procurementOrderLineScopeInclude,
};

const poInclude = {
  closures: { where: { reopenedAt: null }, include: { lines: true } },
  ...procurementOrderParentScopeInclude,
  supplierContact: { select: { legalName: true, fantasyName: true, tenantId: true } },
  purchaseRequest: { select: { requestedByUserId: true, tenantId: true, companyId: true, projectId: true } },
  lines: lineInclude,
};

// ─── Resolve company ──────────────────────────────────────────────────────────

function resolveCompanyId(projectCompanyId: string | null, ctx: ServiceContext): string {
  if (isCrossCompany(projectCompanyId, ctx)) {
    throw new ServiceError("CONFLICT", "La empresa activa no coincide con la del proyecto");
  }
  // D-092 already resolves the sole active company in the session.
  const companyId = ctx.companyId ?? projectCompanyId;
  if (!companyId) {
    throw new ServiceError("CONFLICT", "Esta obra compartida requiere un contexto de empresa para crear la orden de compra");
  }
  return companyId;
}

// ─── Linkable PO helper (for SupplierInvoice form) ───────────────────────────

export type LinkablePurchaseOrder = {
  firstConcept?: string;
  totalAmount?: string;
  supplierName: string;
  companyId: string;
  balanceClosed: boolean;
  id: string;
  code: string;
  supplierContactId: string;
  currency: string;
  status: string;
};

/**
 * Purchase orders that can be linked on a supplier invoice (create/edit).
 * Includes fully received OCs — invoicing is the next step after receipt.
 *
 * `includeIds`: always return these project POs (same tenant) even if status is
 * outside the linkable set — used when editing a draft that already points at one.
 */
export async function listLinkablePurchaseOrders(
  projectId: string,
  ctx: ServiceContext,
  opts?: { includeIds?: string[]; invoicePicker?: boolean },
): Promise<LinkablePurchaseOrder[]> {
  await assertProcurementTenantModule(ctx);
  if (!canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para listar órdenes de compra");
  }
  const project = await requireProjectAccess(projectId, ctx);

  const includeIds = [...new Set((opts?.includeIds ?? []).filter(Boolean))];

  const orders = await prisma.purchaseOrder.findMany({
    where: {
      ...procurementDocumentScope(projectId, ctx, project.companyId),
      OR: [
        { status: { in: [...PO_INVOICE_LINKABLE_STATUSES] } },
        ...(includeIds.length > 0 ? [{ id: { in: includeIds } }] : []),
      ],
    },
    select: { id: true, number: true, companyId: true, supplierContactId: true, supplierContact: { select: { tenantId: true, legalName: true } },
      ...(opts?.invoicePicker ? {
        totalAmount: true,
        lines: { orderBy: { sortOrder: "asc" as const }, take: 1, select: { description: true } },
      } : {}),
      currency: true, status: true, closures: { where: { reopenedAt: null }, select: { id: true } } },
    orderBy: { number: "asc" },
  });

  return orders.filter(o => o.supplierContact.tenantId === ctx.tenantId).map((o) => ({
    ...(opts?.invoicePicker ? {
      firstConcept: o.lines[0]?.description,
      totalAmount: serializeMoneyDecimal(o.totalAmount),
    } : {}),
    supplierName: o.supplierContact.legalName,
    companyId: o.companyId,
    id:                o.id,
    code:              `OC-${String(o.number).padStart(3, "0")}`,
    supplierContactId: o.supplierContactId,
    balanceClosed: o.closures.length > 0,
    currency:          o.currency,
    status:            o.status,
  }));
}

// ─── WBS options helper ───────────────────────────────────────────────────────

export type ProcurementApuOption = {
  id: string;
  description: string;
  unit: string;
  unitCost: string;
  productId: string | null;
  /** APU CostCategory ([D-099]). */
  category: string;
  /**
   * Suggest the board shortfall only with complete coverage for this category.
   * LABOR / EQUIPMENT include authorized net invoice quantities ([D-109], [D-123]).
   */
  quantity: string | null;
  /** Budget physical need ([D-047]). */
  needQty: string | null;
  /** Committed demand (CONFIRMED+ OC / SC without OC). */
  orderedQty: string | null;
  /** Null if required data is unavailable. Zero means fully covered. */
  shortfallQty: string | null;
};

export type ProcurementWbsOption = {
  id: string;
  code: string;
  name: string;
  budgetName: string;
  budgetCurrency: string;
  budgetWarning: string | null;
  budgetUnitCost: string | null;
  budgetUnit: string | null;
  /** Direct cost and MATERIAL candidates for the same per-line match as submission (BR-PUR-009). */
  directUnitCost?: string | null;
  materialReferences?: Array<{
    id: string;
    productId: string | null;
    description: string;
    unit: string;
    unitCost: string;
    purchasable: boolean;
  }>;
  availableSaldo: string | null;
  wouldExceedBudget: boolean;
  /** Purchasable MATERIAL / LABOR / EQUIPMENT APU hints under this ITEM ([D-068], [D-109]). */
  apuLines: ProcurementApuOption[];
  /**
   * APU sole CostCategory for this ITEM ([D-099] amend 2026-09).
   *
   * - sole positive category (e.g. baño químico = 100% EQP) → that one.
   * - mixed / empty / all-zero → null (UI defaults to MATERIAL; user picks).
   *
   * Used by the OC/factura line editor to pre-select `costType` when the user
   * picks the partida but does not pick a specific insumo APU.
   */
  dominantCostType: CostCategory | null;
};

export async function listProcurementWbsOptions(
  projectId: string,
  ctx: ServiceContext,
): Promise<ProcurementWbsOption[]> {
  if (!canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para opciones de compra / EDT");
  }
  return readProcurementWbsOptions(projectId, ctx, true);
}

export async function listPurchaseRequestWbsOptions(projectId: string, ctx: ServiceContext) {
  if (!canEditPurchaseRequests(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para preparar solicitudes de compra");
  }
  return readProcurementWbsOptions(projectId, ctx, canViewProcurementProjectArea(ctx.roles));
}

async function selectableApuProducts(ids: Set<string>, ctx: ServiceContext) {
  const visible = new Set<string>();
  if (!ids.size || !canUseProcurementInventory(ctx.roles, await getTenantModuleGate(ctx))) return visible;
  const products = await prisma.product.findMany({
    where: {
      ...inventoryProductWhere(ctx),
      // No company selected in a shared project: never suggest a private product.
      ...(!ctx.companyId ? { companyId: null } : {}),
      status: "ACTIVE",
      id: { in: [...ids] },
    },
    select: { id: true },
  });
  for (const product of products) visible.add(product.id);
  return visible;
}

async function readProcurementWbsOptions(projectId: string, actor: ServiceContext, includePurchaseBalances: boolean): Promise<ProcurementWbsOption[]> {
  await assertProcurementTenantModule(actor);
  const project = await requireProjectAccess(projectId, actor);
  const ctx = { ...actor, companyId: actor.companyId ?? project.companyId };

  const nodes = await prisma.wbsNode.findMany({
    where: {
      type: "ITEM",
      budget: { projectId, tenantId: ctx.tenantId, ...companyScopeFilter(ctx), status: { in: ["APPROVED", "CLOSED"] } },
    },
    select: {
      id: true,
      code: true,
      name: true,
      budgetId: true,
      budget: { select: { name: true, versionNumber: true, currency: true } },
      costItem: {
        select: {
          budgetId: true,
          unit: true,
          quantity: true,
          unitCostDirect: true,
          // We fetch all analysisLines (all categories) so we can compute the
          // dominant CostCategory for the ITEM ([D-099]). Purchasable natures
          // (MATERIAL / LABOR / EQUIPMENT, non lump-sum) are exposed as `apuLines`
          // for Pedir from Materiales / Mano de obra / Equipos ([D-068]).
          analysisLines: {
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: {
              id: true,
              budgetId: true,
              description: true,
              coefficient: true,
              partidaQuantity: true,
              unit: true,
              unitCost: true,
              productId: true,
              category: true,
              totalCost: true,
              isLumpSum: true,
            },
          },
        },
      },
    },
  });

  const ordered = sortByWbsCode(
    nodes,
    (a, b) =>
      a.budget.name.localeCompare(b.budget.name, "es") ||
      a.budget.versionNumber - b.budget.versionNumber,
  );
  if (ordered.some((node) => node.costItem && (node.costItem.budgetId !== node.budgetId ||
      node.costItem.analysisLines.some((line) => line.budgetId !== node.budgetId)))) {
    throw new ServiceError("CONFLICT", "La partida y su análisis de costo tienen relaciones presupuestarias inconsistentes");
  }
  const categories = new Set<ResourceBoardCategory>();
  const products = new Set<string>();
  for (const node of ordered) {
    for (const line of node.costItem?.analysisLines ?? []) {
      if (!line.isLumpSum && isResourceBoardCategory(line.category)) categories.add(line.category);
      if (line.productId) products.add(line.productId);
    }
  }
  const [materials, resources, visibleProducts, refs] = await Promise.all([
    loadMaterialApuCommitmentByLineId(projectId, ctx),
    getResourceOrderHints(projectId, categories, ctx),
    selectableApuProducts(products, ctx),
    includePurchaseBalances
      ? getWbsBudgetReferences(ordered.map((node) => node.id), projectId, ctx)
      : new Map<string, WbsBudgetReference>(),
  ]);
  const visibleProduct = (productId: string | null) =>
    productId && visibleProducts.has(productId) ? productId : null;

  const result: ProcurementWbsOption[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const n = ordered[i]!;
    const ref = refs.get(n.id);
    const allLines = n.costItem?.analysisLines ?? [];
    // Purchasable APU natures for Pedir / OC tipado ([D-068] + [D-099] LAB/EQP boards).
    const purchasableLines = allLines.filter(
      (l) =>
        (l.category === "MATERIAL" || l.category === "LABOR" || l.category === "EQUIPMENT") &&
        !l.isLumpSum,
    );
    result.push({
      id: n.id,
      code: n.code,
      name: n.name,
      budgetName: `${n.budget.name} v${n.budget.versionNumber}`,
      budgetCurrency: n.budget.currency,
      budgetWarning: ref?.currencyWarning ?? null,
      budgetUnitCost: ref?.budgetUnitCost ?? null,
      budgetUnit: ref ? ref.budgetUnit : n.costItem?.unit ?? null,
      ...(includePurchaseBalances && n.costItem ? {
        directUnitCost: n.costItem.unitCostDirect.gt(0) ? serializeUnitPriceDecimal(n.costItem.unitCostDirect) : null,
        materialReferences: allLines.filter((line) => line.category === "MATERIAL").map((line) => ({
          id: line.id,
          description: line.description,
          unit: line.unit,
          unitCost: serializeUnitPriceDecimal(line.unitCost),
          productId: visibleProduct(line.productId),
          purchasable: needQtyFromApuLineExact({ ...line, itemQuantity: n.costItem!.quantity }).gt(0),
        })),
      } : {}),
      availableSaldo: ref?.availableSaldo ?? null,
      wouldExceedBudget: ref?.wouldExceedBudget ?? false,
      dominantCostType: computeDominantCostTypeFromApuLines(allLines),
      apuLines: purchasableLines.map((l) => {
        const c = l.category === "MATERIAL" ? materials.get(l.id) : resources.get(l.id);
        return {
          id: l.id,
          description: l.description,
          unit: l.unit,
          // SC-only users can pick the same item and quantity. Empty means no price reference in the form.
          unitCost: includePurchaseBalances ? serializeUnitPriceDecimal(l.unitCost) : "",
          productId: visibleProduct(l.productId),
          category: l.category,
          // Prefill remaining to buy (0 when fully covered).
          quantity: c?.shortfallQty ?? null,
          needQty: c?.needQty ?? null,
          orderedQty: c?.orderedQty ?? null,
          shortfallQty: c?.shortfallQty ?? null,
        };
      }),
    });
  }
  return result;
}

// ─── Guard ────────────────────────────────────────────────────────────────────

function assertDraft(po: PurchaseOrder): void {
  if (po.status !== "DRAFT") {
    throw new ServiceError("CONFLICT", `La orden de compra en estado "${po.status}" no puede editarse.`);
  }
}

// ─── Read ─────────────────────────────────────────────────────────────────────

async function toPurchaseOrderView(
  po: Prisma.PurchaseOrderGetPayload<{ include: typeof poInclude }>,
): Promise<PurchaseOrderView> {
  // Relation checks run before looking up actor names or exposing joined labels.
  assertPurchaseOrderRelations(po);
  const nameById = await resolveUserDisplayNames([
    po.approvedByUserId,
    po.createdBy,
    po.originRequestedByUserId ?? po.purchaseRequest?.requestedByUserId,
  ]);
  return serializePO(po, {
    approvedByName: userDisplayNameFromMap(nameById, po.approvedByUserId),
    createdByName: userDisplayNameFromMap(nameById, po.createdBy),
    originRequestedByName: userDisplayNameFromMap(nameById, po.originRequestedByUserId ?? po.purchaseRequest?.requestedByUserId),
  });
}

export async function getPurchaseOrderById(id: string, ctx: ServiceContext): Promise<PurchaseOrderView> {
  await assertProcurementTenantModule(ctx);
  if (!canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver órdenes de compra");
  }
  const po = await prisma.purchaseOrder.findUnique({ where: { id }, include: { ...poInclude, company: procurementCompany } });
  if (!po) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  if (po.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(po.companyId, ctx)) throw new ServiceError("FORBIDDEN", "La orden no pertenece a la empresa activa");
  const project = await requireProjectAccess(po.projectId, ctx);
  if (project.companyId && po.companyId !== project.companyId) throw new ServiceError("CONFLICT", "La orden no pertenece a la empresa de la obra");
  const { company, ...document } = po;
  const view = await toPurchaseOrderView(document);
  return hydrateLiveBudgetRefs({ ...view, companyName: procurementCompanyName(company, ctx) }, ctx);
}

/** Keep submitted snapshots for reporting and returns. Approval re-evaluates today's baseline. */
async function hydrateLiveBudgetRefs(
  view: PurchaseOrderView,
  ctx: ServiceContext,
): Promise<PurchaseOrderView> {
  const isDraft = view.status === "DRAFT";
  const settings = isDraft || view.status === "SUBMITTED"
    ? await getCompanyProcurementSettingsForProject(view.projectId, { ...ctx, companyId: view.companyId })
    : null;
  const lines = await Promise.all(
    view.lines.map(async (line) => {
      if (!line.wbsNodeId) return line;
      const baseline = await budgetBaselineForPurchaseLine(line.wbsNodeId, {
        productId: line.productId,
        description: line.description,
        unit: line.unit,
        costAnalysisLineId: line.costAnalysisLineId,
      });
      const comparable = isComparablePurchaseBaseline(line.unit, baseline.unit);
      const budgetCurrency = baseline.currency ?? line.budgetCurrency;
      const currencyComparable = Boolean(budgetCurrency && view.currency && budgetCurrency === view.currency);
      const liveCost =
        comparable && currencyComparable && baseline.unitCost ? serializeUnitPriceDecimal(baseline.unitCost) : null;
      const snapshot = isDraft
        ? liveCost
        : comparable && currencyComparable
          ? line.budgetUnitCostSnapshot ?? liveCost
          : null;
      const budgetRefKind = resolveBudgetRefKind(line.unit, baseline.unit, snapshot);
      const suggestedApu =
        !currencyComparable || budgetRefKind === "UNIT_PRICE" ? null : (baseline.suggestedApu ?? null);

      const displayed = {
        ...line,
        budgetUnitCostSnapshot: snapshot,
        budgetCurrency,
        currencyComparable,
        budgetUnit: baseline.unit,
        budgetRefKind,
        suggestedApu,
      };
      if (!settings) return displayed;
      const evaluate = isDraft ? evaluateLineVarianceLenient : evaluateLineVariance;
      const result = evaluate(
        {
          budgetCurrency: baseline.currency,
          purchaseCurrency: view.currency,
          unit: line.unit,
          unitPrice: line.unitPrice,
          discountPct: line.discountPct,
          budgetUnitCost: liveCost,
          budgetUnit: baseline.unit,
          varianceJustification: line.varianceJustification,
        },
        settings,
      );
      return {
        ...displayed,
        approvalVarianceTier: result.varianceTier,
        ...(isDraft ? {
          variancePct: result.variancePct,
          varianceTier: result.varianceTier,
          varianceUnitMismatch: result.varianceUnitMismatch,
        } : {}),
      };
    }),
  );
  return { ...view, lines };
}

export async function listPurchaseOrdersByProject(
  projectId: string,
  ctx: ServiceContext,
): Promise<PurchaseOrderView[]> {
  return (await readPurchaseOrdersByProject(projectId, ctx)).orders;
}

/** Filter and bound records in SQL; total describes the full matching scope. */
export async function searchPurchaseOrdersByProject(
  projectId: string,
  ctx: ServiceContext,
  search: PurchaseOrderSearch = {},
): Promise<{ orders: PurchaseOrderView[]; total: number }> {
  return readPurchaseOrdersByProject(projectId, ctx, search);
}

async function readPurchaseOrdersByProject(
  projectId: string,
  ctx: ServiceContext,
  search?: PurchaseOrderSearch,
): Promise<{ orders: PurchaseOrderView[]; total: number }> {
  await assertProcurementTenantModule(ctx);
  if (!canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver órdenes de compra");
  }
  const project = await requireProjectAccess(projectId, ctx);
  const take = search ? procurementSearchLimit(search.limit) : undefined;
  const statuses = search ? purchaseOrderSearchStatuses(search) : undefined;
  if (statuses?.length === 0) return { orders: [], total: 0 };
  const where = {
    ...procurementDocumentScope(projectId, ctx, project.companyId),
    ...(statuses ? { status: { in: statuses } } : {}),
    ...(search?.number !== undefined ? { number: search.number } : {}),
    ...(search?.supplier ? { supplierContact: { tenantId: ctx.tenantId, OR: [
      { legalName: { contains: search.supplier, mode: "insensitive" } },
      { fantasyName: { contains: search.supplier, mode: "insensitive" } },
    ] } } : {}),
    ...(search?.pendingReceipt ? { closures: { none: { reopenedAt: null } } } : {}),
  } satisfies Prisma.PurchaseOrderWhereInput;
  const query = {
    where,
    include: { ...poInclude, company: procurementCompany },
    orderBy: { number: "asc" },
    ...(take !== undefined ? { take } : {}),
  } satisfies Prisma.PurchaseOrderFindManyArgs;
  // One snapshot keeps the page and its count consistent during concurrent writes.
  const [orders, total] = search
    ? await prisma.$transaction([
        prisma.purchaseOrder.findMany(query),
        prisma.purchaseOrder.count({ where }),
      ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
    : await prisma.purchaseOrder.findMany(query).then((all) => [all, all.length] as const);
  for (const order of orders) assertPurchaseOrderRelations(order);
  const nameById = await resolveUserDisplayNames(
    orders.flatMap((o) => [o.approvedByUserId, o.createdBy, o.originRequestedByUserId ?? o.purchaseRequest?.requestedByUserId]),
  );
  return { total, orders: orders.map(({ company, ...o }) => ({
    companyName: procurementCompanyName(company, ctx),
    ...serializePO(o, {
      approvedByName: userDisplayNameFromMap(nameById, o.approvedByUserId),
      createdByName: userDisplayNameFromMap(nameById, o.createdBy),
      originRequestedByName: userDisplayNameFromMap(nameById, o.originRequestedByUserId ?? o.purchaseRequest?.requestedByUserId),
    }),
  })) };
}

// ─── Mutations ────────────────────────────────────────────────────────────────

/** Match the active catalog at write time. Historical links remain editable in place. */
type StoredProductLink = { id: string; productId: string | null; wbsNodeId: string | null; costAnalysisLineId: string | null };

function samePurchaseLineMaterial(line: CreatePurchaseOrderInput["lines"][number], previous?: StoredProductLink): boolean {
  return !!previous && previous.productId === (line.productId ?? null) &&
    previous.wbsNodeId === (line.wbsNodeId ?? null) &&
    previous.costAnalysisLineId === (line.costAnalysisLineId ?? null);
}

export async function createPurchaseOrder(
  input: CreatePurchaseOrderInput,
  ctx: ServiceContext,
  expectedCompanyId?: string,
): Promise<PurchaseOrderView> {
  await assertProcurementTenantModule(ctx);
  if (!canEditPurchaseOrders(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para crear órdenes de compra");
  }

  const project = await assertProjectAllowsOperationalMutation(input.projectId, ctx);
  if (input.lines.some((line) => line.purchaseRequestLineId)) {
    throw new ServiceError("CONFLICT", "Una orden directa no puede adjudicar líneas de una solicitud de compra");
  }

  const companyId = resolveCompanyId(project.companyId, ctx);
  // The rendered company is a precondition only. Never use it to choose the write scope.
  if (expectedCompanyId !== undefined && expectedCompanyId !== companyId) {
    throw new ServiceError("CONFLICT", "Cambió la empresa de la orden. Volvé a abrir Nueva OC y verificá la empresa y la obra.");
  }
  await assertCompanyMatchesProject(companyId, input.projectId, ctx.tenantId);
  const documentCtx = { ...ctx, companyId };
  const intent = procurementDraftIntent(input);
  assertWbsRequiredOnLines(input.lines);
  assertOrderIibbRate(input.iibbPerceptionRate);
  let estimatedSubtotal = new Prisma.Decimal(0);
  let estimatedTax = new Prisma.Decimal(0);
  for (const line of input.lines) {
    const qty = new Prisma.Decimal(line.quantity);
    const price = new Prisma.Decimal(line.unitPrice);
    const rate = new Prisma.Decimal(line.taxRate ?? "0");
    const calc = calcLine(qty, price, rate, parseDiscountPct(line.discountPct));
    estimatedSubtotal = estimatedSubtotal.plus(calc.lineSubtotal);
    estimatedTax = estimatedTax.plus(calc.lineTax);
  }
  const estimatedHeader = headerTotalsWithIibbPerception({
    lineSubtotals: [estimatedSubtotal],
    lineTaxes: [estimatedTax],
    iibbPerceptionRate: new Prisma.Decimal(
      input.iibbPerceptionRate ?? DEFAULT_IIBB_PERCEPTION_RATE_PCT,
    ),
  });
  const estimatedTotal = estimatedHeader.totalAmount;
  const fx = computeDocumentFxAmounts(input.currency ?? "ARS", estimatedTotal, input.fxRate ? new Prisma.Decimal(input.fxRate) : null);

  const purchaseOrderId = await prisma.$transaction(async (tx) => {
    const lockedProject = await lockProjectForOperationalMutation(tx, input.projectId, ctx);
    if (resolveCompanyId(lockedProject.companyId, ctx) !== companyId) {
      throw new ServiceError("CONFLICT", "La empresa de la obra cambió. Recargá e intentá de nuevo.");
    }
    await lockProcurementCompanyForNumbering(tx, companyId, ctx.tenantId);
    const company = await tx.company.findFirst({
      where: { id: companyId, tenantId: ctx.tenantId, status: "ACTIVE" },
      select: { id: true },
    });
    if (!company) throw new ServiceError("CONFLICT", "La empresa de la orden de compra no está disponible");
    if (intent) {
      const saved = await findProcurementDraftReplay(tx, ctx, { companyId, projectId: input.projectId }, "PurchaseOrder", intent);
      if (saved) return saved.id;
    }
    // The settings writer takes this same company lock. Re-read the current policy before numbering.
    const settings = await getCompanyProcurementSettings(companyId, documentCtx, tx);
    assertDirectPoAllowed(settings, fx.amountArs, ctx, { emergencyReason: input.emergencyReason });
    const inventory = await assertProcurementProducts(tx, documentCtx, input.lines);
    await assertContactRoleInTenant(input.supplierContactId, "SUPPLIER", ctx.tenantId, { tx });
    const apuCategoryByIdx = new Map<number, CostCategory>();
    for (const [i, line] of input.lines.entries()) {
      await assertWbsLineForProject(line.wbsNodeId, input.projectId, ctx.tenantId, { ctx: documentCtx, db: tx });
      if (line.costAnalysisLineId) apuCategoryByIdx.set(i, await assertCostAnalysisLineForWbs(line.costAnalysisLineId, line.wbsNodeId, ctx.tenantId, { ctx: documentCtx, db: tx }));
    }
    const wbsDominantByCreate = await loadWbsDominantCostTypes([...new Set(input.lines.map((line) => line.wbsNodeId))], ctx.tenantId, tx);
    const maxNum = await tx.purchaseOrder.aggregate({
      where: { tenantId: ctx.tenantId, companyId },
      _max: { number: true },
    });
    const number = (maxNum._max.number ?? 0) + 1;

    const created = await tx.purchaseOrder.create({
      data: {
        ...(intent ? { id: intent.id } : {}),
        tenantId: ctx.tenantId,
        companyId,
        projectId: input.projectId,
        supplierContactId: input.supplierContactId,
        number,
        issueDate: new Date(input.issueDate),
        expectedDeliveryDate: input.expectedDeliveryDate
          ? new Date(input.expectedDeliveryDate)
          : null,
        currency: input.currency ?? "ARS",
        fxRate: fx.fxRate,
        totalAmountArs: fx.amountArs,
        iibbPerceptionRate: new Prisma.Decimal(input.iibbPerceptionRate ?? DEFAULT_IIBB_PERCEPTION_RATE_PCT),
        notes: input.notes ?? null,
        internalNotes: input.internalNotes ?? null,
        emergencyReason: input.emergencyReason?.trim() || null,
        originRequestedByUserId: ctx.actorUserId,
        createdBy: ctx.actorUserId,
        updatedBy: ctx.actorUserId,
      },
    }).catch(rejectDraftCollision);

    for (let i = 0; i < input.lines.length; i++) {
      const line = input.lines[i]!;
      const qty = new Prisma.Decimal(line.quantity);
      const price = new Prisma.Decimal(line.unitPrice);
      const rate = new Prisma.Decimal(line.taxRate ?? "0");
      const { lineSubtotal, lineTax, lineTotal } = calcLine(
        qty,
        price,
        rate,
        parseDiscountPct(line.discountPct),
      );
      const baseline = await budgetBaselineForPurchaseLine(
        line.wbsNodeId,
        {
          productId: line.productId,
          description: line.description,
          unit: line.unit ?? "",
          costAnalysisLineId: line.costAnalysisLineId,
        },
        tx,
      );
      const costType = resolveLineCostType({
        costType: line.costType ?? null,
        apuCategory: apuCategoryByIdx.get(i) ?? null,
        wbsDominantCostType: line.wbsNodeId ? wbsDominantByCreate.get(line.wbsNodeId) ?? null : null,
      });
      await tx.purchaseOrderLine.create({
        data: {
          purchaseOrderId: created.id,
          wbsNodeId: line.wbsNodeId,
          productId: line.productId ?? null,
          costAnalysisLineId: line.costAnalysisLineId ?? null,
          costType,
          description: line.description,
          unit: line.unit ?? "",
          quantity: qty,
          unitPrice: price,
          taxRate: rate,
          discountPct: parseDiscountPct(line.discountPct),
          lineSubtotal,
          lineTax,
          lineTotal,
          budgetUnitCostSnapshot: isComparablePurchaseBaseline(line.unit ?? "", baseline.unit) && Boolean(baseline.currency) && baseline.currency === (input.currency ?? "ARS")
            ? baseline.unitCost
            : null,
          varianceJustification: line.varianceJustification?.trim() || null,
          sortOrder: line.sortOrder ?? 0,
        },
      });
    }

    await recalcPurchaseOrderTotals(tx, created.id);

    await auditProcurement(
      ctx,
      "purchase_order.created",
      "PurchaseOrder",
      created.id,
      { projectId: created.projectId, companyId: created.companyId },
      { after: { number: created.number, ...(intent ? { requestHash: intent.requestHash } : {}) }, tx },
    );
    await assertCurrentProcurementAccess(tx, created, ctx, { budget: true, inventory });
    return created.id;
  }, { maxWait: 10_000, timeout: 30_000 });

  // The display graph is read after commit, without holding the numbering/project locks.
  const po = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id: purchaseOrderId, tenantId: ctx.tenantId, companyId, projectId: input.projectId, createdBy: ctx.actorUserId },
    include: poInclude,
  });
  return toPurchaseOrderView(po);
}

export async function updatePurchaseOrder(
  id: string,
  input: UpdatePurchaseOrderInput,
  ctx: ServiceContext,
  review: ProcurementDocumentReview,
): Promise<PurchaseOrderView> {
  await assertProcurementTenantModule(ctx);
  if (!canEditPurchaseOrders(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para editar órdenes de compra");
  }

  const existing = await prisma.purchaseOrder.findUnique({ where: { id }, include: poInclude });
  if (!existing) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  if (existing.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(existing.companyId, ctx)) throw new ServiceError("FORBIDDEN", "La orden no pertenece a la empresa activa");
  await assertProjectAllowsOperationalMutation(existing.projectId, ctx);
  assertPurchaseOrderRelations(existing);
  assertDraft(existing);
  assertOrderIibbRate(input.iibbPerceptionRate ?? existing.iibbPerceptionRate);
  if (!existing.purchaseRequestId && input.lines?.some((line) => line.purchaseRequestLineId)) {
    throw new ServiceError("CONFLICT", "Una orden directa no puede adjudicar líneas de una solicitud de compra");
  }

  if (input.supplierContactId) {
    await assertContactRoleInTenant(input.supplierContactId, "SUPPLIER", ctx.tenantId);
    if (
      existing.purchaseRequestId &&
      input.supplierContactId !== existing.supplierContactId
    ) {
      throw new ServiceError(
        "CONFLICT",
        "No se puede cambiar el proveedor de una OC generada desde solicitud de compra",
      );
    }
  }

  if (input.lines) {
    assertWbsRequiredOnLines(input.lines);
    for (let i = 0; i < input.lines.length; i++) {
      const line = input.lines[i]!;
      await assertWbsLineForProject(line.wbsNodeId, existing.projectId, ctx.tenantId, { ctx: { ...ctx, companyId: existing.companyId } });
      if (line.costAnalysisLineId) {
        await assertCostAnalysisLineForWbs(line.costAnalysisLineId, line.wbsNodeId, ctx.tenantId, { ctx: { ...ctx, companyId: existing.companyId } });
      }
    }
    await assertPoLinesWithinSelectedQuote(
      id,
      input.lines.map((l, i) => ({
        description: l.description,
        wbsNodeId: l.wbsNodeId,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discountPct: l.discountPct,
        sortOrder: l.sortOrder ?? i,
        purchaseRequestLineId: l.purchaseRequestLineId ?? null,
      })),
      ctx.tenantId,
    );
  }

  const purchaseOrderId = await prisma.$transaction(async (tx) => {
    await lockProcurementDocumentSettings(tx, existing, ctx);
    await lockReviewedPurchaseOrder(tx, existing);
    const current = await tx.purchaseOrder.findFirst({ where: { id, tenantId: ctx.tenantId, companyId: existing.companyId, projectId: existing.projectId }, include: poInclude });
    if (!current || current.updatedAt.getTime() !== existing.updatedAt.getTime()) {
      throw new ServiceError("CONFLICT", "La orden cambió durante la edición. Recargá e intentá de nuevo.");
    }
    assertProcurementDocumentReview(current, review);
    assertPurchaseOrderRelations(current);
    if (input.supplierContactId) await assertContactRoleInTenant(input.supplierContactId, "SUPPLIER", ctx.tenantId, { tx });
    const apuCategoryByIdx = new Map<number, CostCategory>();
    let wbsDominantByUpdate = new Map<string, CostCategory | null>();
    let inventory = false;
    if (input.lines) {
      const documentCtx = { ...ctx, companyId: existing.companyId };
      const previous = new Map(current.lines.map(line => [line.id, line]));
      inventory = await assertProcurementProducts(tx, documentCtx, input.lines, {
        retained: line => !!line.id && samePurchaseLineMaterial(line, previous.get(line.id)),
      });
      for (const [i, line] of input.lines.entries()) {
        await assertWbsLineForProject(line.wbsNodeId, existing.projectId, ctx.tenantId, { ctx: documentCtx, db: tx });
        if (line.costAnalysisLineId) apuCategoryByIdx.set(i, await assertCostAnalysisLineForWbs(line.costAnalysisLineId, line.wbsNodeId, ctx.tenantId, { ctx: documentCtx, db: tx }));
      }
      wbsDominantByUpdate = await loadWbsDominantCostTypes([...new Set(input.lines.map((line) => line.wbsNodeId))], ctx.tenantId, tx);
    }
    // Claim DRAFT so concurrent submit cannot leave a submitted PO with rewritten lines.
    const headerClaim = await tx.purchaseOrder.updateMany({
      where: { id, tenantId: ctx.tenantId, status: "DRAFT" },
      data: {
        supplierContactId:    input.supplierContactId ?? existing.supplierContactId,
        issueDate:            input.issueDate ? new Date(input.issueDate) : existing.issueDate,
        expectedDeliveryDate: input.expectedDeliveryDate !== undefined
          ? (input.expectedDeliveryDate ? new Date(input.expectedDeliveryDate) : null)
          : existing.expectedDeliveryDate,
        notes:                input.notes !== undefined ? input.notes : existing.notes,
        internalNotes:        input.internalNotes !== undefined ? input.internalNotes : existing.internalNotes,
        emergencyReason:
          input.emergencyReason !== undefined
            ? input.emergencyReason?.trim() || null
            : existing.emergencyReason,
        ...(input.iibbPerceptionRate !== undefined
          ? { iibbPerceptionRate: new Prisma.Decimal(input.iibbPerceptionRate) }
          : {}),
        updatedBy:            ctx.actorUserId,
      },
    });
    assertOptimisticRowUpdate(
      headerClaim.count,
      "La orden de compra ya no está en borrador. Recargá e intentá de nuevo.",
    );

    if (input.lines) {
      const previousLines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: id } });
      const previousById = indexStoredDocumentLines(input.lines, previousLines);
      await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: id } });
      for (let i = 0; i < input.lines.length; i++) {
        const line = input.lines[i]!;
        const prev = previousLines.find(
          (p) =>
            line.purchaseRequestLineId != null &&
            p.purchaseRequestLineId === line.purchaseRequestLineId,
        ) ?? previousLines.find(
          (p) =>
            p.wbsNodeId === line.wbsNodeId &&
            p.description === line.description,
        ) ?? previousLines.find((p) => p.sortOrder === (line.sortOrder ?? i));
        const previousSource = line.id ? previousById.get(line.id) : prev;
        const previousVariance = samePurchaseLineMaterial(line, previousSource) ? previousSource : undefined;
        const qty   = new Prisma.Decimal(line.quantity);
        const price = new Prisma.Decimal(line.unitPrice);
        const rate  = new Prisma.Decimal(line.taxRate ?? "0");
        const { lineSubtotal, lineTax, lineTotal } = resolveInvoiceLineMoney({
          quantity: qty, unitPrice: price, taxRate: rate,
          discountPct: parseDiscountPct(line.discountPct),
          previous: line.id ? previousById.get(line.id) : undefined,
        });
        const baseline = await budgetBaselineForPurchaseLine(
          line.wbsNodeId,
          {
            productId: line.productId,
            description: line.description,
            unit: line.unit ?? "",
            costAnalysisLineId: line.costAnalysisLineId,
          },
          tx,
        );
        const comparable = isComparablePurchaseBaseline(line.unit ?? "", baseline.unit);
        const budgetSnapshot = comparable && Boolean(baseline.currency) && baseline.currency === existing.currency ? baseline.unitCost : null;
        const costType = resolveLineCostType({
          costType: line.costType ?? null,
          apuCategory: apuCategoryByIdx.get(i) ?? null,
          wbsDominantCostType: line.wbsNodeId ? wbsDominantByUpdate.get(line.wbsNodeId) ?? null : null,
        });
        await tx.purchaseOrderLine.create({
          data: {
            purchaseOrderId: id,
            purchaseRequestLineId:
              line.purchaseRequestLineId ?? prev?.purchaseRequestLineId ?? null,
            procurementQuoteLineId: prev?.procurementQuoteLineId ?? null,
            isActiveAward: prev?.isActiveAward ?? true,
            wbsNodeId:       line.wbsNodeId,
            productId:       line.productId ?? null,
            costAnalysisLineId: line.costAnalysisLineId ?? null,
            costType,
            description:     line.description,
            unit:            line.unit ?? "",
            quantity:        qty,
            unitPrice:       price,
            taxRate:         rate,
            discountPct:     parseDiscountPct(line.discountPct),
            lineSubtotal,
            lineTax,
            lineTotal,
            sortOrder:       line.sortOrder ?? prev?.sortOrder ?? i,
            budgetUnitCostSnapshot: budgetSnapshot,
            varianceJustification:
              line.varianceJustification !== undefined
                ? line.varianceJustification?.trim() || null
                : previousVariance?.varianceJustification ?? null,
            varianceTier: previousVariance?.varianceTier ?? "NONE",
            variancePct: previousVariance?.variancePct ?? null,
            varianceUnitMismatch: previousVariance?.varianceUnitMismatch ?? false,
          },
        });
      }
      await recalcPurchaseOrderTotals(tx, id);
    } else if (input.iibbPerceptionRate !== undefined) {
      await recalcPurchaseOrderTotals(tx, id);
    }

    const header = await tx.purchaseOrder.findUniqueOrThrow({ where: { id } });
    const fx = computeDocumentFxAmounts(header.currency, header.totalAmount, input.fxRate ? new Prisma.Decimal(input.fxRate) : header.fxRate);
    await tx.purchaseOrder.update({ where: { id }, data: { fxRate: fx.fxRate, totalAmountArs: fx.amountArs, updatedAt: nextProcurementRevision(current.updatedAt) } });

    await auditProcurement(
      ctx,
      "purchase_order.updated",
      "PurchaseOrder",
      id,
      { projectId: header.projectId, companyId: header.companyId },
      { after: { number: header.number }, tx },
    );
    await assertCurrentProcurementAccess(tx, current, ctx, { budget: !!input.lines, inventory });
    return id;
  }, { maxWait: 10_000, timeout: 30_000 });

  const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: purchaseOrderId }, include: poInclude });
  return toPurchaseOrderView(po);
}

export async function cancelPurchaseOrder(
  id: string,
  ctx: ServiceContext,
  review: ProcurementDocumentReview,
): Promise<PurchaseOrderView> {
  await assertProcurementTenantModule(ctx);
  if (!canEditPurchaseOrders(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para anular órdenes de compra");
  }

  const existing = await prisma.purchaseOrder.findUnique({ where: { id } });
  if (!existing) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  if (existing.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(existing.companyId, ctx)) throw new ServiceError("FORBIDDEN", "La orden no pertenece a la empresa activa");
  await assertProjectAllowsOperationalMutation(existing.projectId, ctx);

  if (existing.status === "CANCELLED") {
    throw new ServiceError("CONFLICT", "La orden de compra ya está anulada");
  }
  if (existing.status === "PARTIALLY_RECEIVED" || existing.status === "RECEIVED") {
    throw new ServiceError("CONFLICT", "No se puede anular una orden con recepciones registradas");
  }

  // Block if any CONFIRMED receipts exist
  const confirmedReceipts = await prisma.purchaseReceipt.count({
    where: { purchaseOrderId: id, status: "CONFIRMED" },
  });
  if (confirmedReceipts > 0) {
    throw new ServiceError("CONFLICT", "No se puede anular: la orden tiene recepciones confirmadas");
  }

  // Block if any non-CANCELLED supplier invoices are linked
  const linkedInvoices = await prisma.supplierInvoice.count({
    where: { OR: [{ purchaseOrderId: id }, { lines: { some: { purchaseOrderLine: { purchaseOrderId: id } } } }], status: { not: "CANCELLED" } },
  });
  if (linkedInvoices > 0) {
    throw new ServiceError("CONFLICT", "No se puede anular: hay facturas de proveedor vinculadas activas");
  }

  const wasDraft = existing.status === "DRAFT";

  const po = await prisma.$transaction(async (tx) => {
    await lockProcurementDocumentSettings(tx, existing, ctx);
    await lockReviewedPurchaseOrder(tx, existing);
    await assertCurrentProcurementAccess(tx, existing, ctx);
    const current = await tx.purchaseOrder.findFirst({ where: { id, tenantId: ctx.tenantId, companyId: existing.companyId, projectId: existing.projectId }, include: poInclude });
    if (!current || current.status !== existing.status || ["CANCELLED", "PARTIALLY_RECEIVED", "RECEIVED"].includes(current.status)) {
      throw new ServiceError("CONFLICT", "La orden ya no se puede anular (estado cambió)");
    }
    assertProcurementDocumentReview(current, review);
    assertPurchaseOrderRelations(current);
    await assertPurchaseOrderBalanceOpen(ctx.tenantId, current.id, tx);
    if (await tx.purchaseReceipt.count({ where: { purchaseOrderId: id, status: "CONFIRMED" } })) {
      throw new ServiceError("CONFLICT", "No se puede anular: la orden tiene recepciones confirmadas");
    }
    if (await tx.supplierInvoice.count({ where: { OR: [{ purchaseOrderId: id }, { lines: { some: { purchaseOrderLine: { purchaseOrderId: id } } } }], status: { not: "CANCELLED" } } })) {
      throw new ServiceError("CONFLICT", "No se puede anular: hay facturas de proveedor vinculadas activas");
    }
    const outstandingAdvance = await tx.supplierAdvance.findFirst({ where: { tenantId: ctx.tenantId, purchaseOrderId: id,
      companyId: current.companyId, projectId: current.projectId, cancelledAt: null, amount: { gt: tx.supplierAdvance.fields.refundedAmount } }, select: { id: true } });
    if (outstandingAdvance) throw new ServiceError("CONFLICT", "La OC tiene un anticipo vigente. Revisá sus aplicaciones y devoluciones antes de anularla.");
    const { draftIds } = await loadDraftReservations([current], ctx, { db: tx });
    const draftReceipts = draftIds.get(current.id) ?? [];
    if (draftReceipts.length > 0) {
      const released = await tx.purchaseReceipt.updateMany({
        where: {
          id: { in: draftReceipts }, purchaseOrderId: id, tenantId: ctx.tenantId, projectId: current.projectId,
          companyId: current.companyId, supplierContactId: current.supplierContactId, status: "DRAFT",
        },
        data: { status: "CANCELLED", updatedBy: ctx.actorUserId },
      });
      if (released.count !== draftReceipts.length) {
        throw new ServiceError("CONFLICT", "Cambiaron las reservas de la orden. Revisá las recepciones antes de anularla.");
      }
      for (const receiptId of draftReceipts) {
        await auditProcurement(
          ctx,
          "purchase_receipt.cancelled",
          "PurchaseReceipt",
          receiptId,
          { projectId: current.projectId, companyId: current.companyId },
          {
            after: {
              purchaseOrderId: id,
              number: existing.number,
              cancelledByPurchaseOrder: true,
            },
            tx,
          },
        );
      }
    }

    const cancelledResult = await tx.purchaseOrder.updateMany({
      where: {
        id,
        tenantId: ctx.tenantId,
        status: { notIn: ["CANCELLED", "PARTIALLY_RECEIVED", "RECEIVED"] },
      },
      data: { status: "CANCELLED", updatedBy: ctx.actorUserId },
    });
    if (cancelledResult.count !== 1) {
      throw new ServiceError("CONFLICT", "La orden ya no se puede anular (estado cambió)");
    }

    const cancelled = await tx.purchaseOrder.findUniqueOrThrow({
      where: { id },
      include: poInclude,
    });

    if (existing.purchaseRequestId) {
      await onPurchaseOrderCancelledLinkedToRequest(id, ctx, tx);
    }

    await auditProcurement(
      ctx,
      "purchase_order.cancelled",
      "PurchaseOrder",
      id,
      { projectId: cancelled.projectId, companyId: cancelled.companyId },
      {
        after: {
          number: cancelled.number,
          cancelledDraftReceiptCount: draftReceipts.length,
          previousStatus: existing.status,
          wasDraft,
        },
        tx,
      },
    );

    return cancelled;
  }, { maxWait: 10_000, timeout: 30_000 });

  return toPurchaseOrderView(po);
}
