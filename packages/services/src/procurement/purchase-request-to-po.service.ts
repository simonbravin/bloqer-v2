import { effectiveUnitPriceNet, productCalendarDateUtc } from "@bloqer/utils";
import { isQuoteLineAwardable } from "@bloqer/domain";
import type { CreatePurchaseOrderFromQuoteLinesInput } from "@bloqer/validators";
import { loadWbsDominantCostTypes, coerceFreeTextGoodsCostType, resolveLineCostType } from "../cost-control/cost-type";
import { parseDiscountPct } from "../finance/invoice-line-money";
import { Prisma, prisma, PurchaseOrderStatus } from "@bloqer/database";
import { auditProcurement } from "./procurement-audit";
import { assertProcurementTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { ServiceContext, ServiceError } from "../types";
import { canEditPurchaseOrders } from "./procurement-access";
import { assertCurrentProcurementAccess, lockProcurementDocumentSettings } from "./company-procurement-settings.service";
import { headerTotalsWithIibbPerception } from "../finance/document-header-tax";
import { assertPurchaseRequestScope } from "./purchase-request-scope";
import { isProcurementQuoteExpired } from "./quote-validity";
import { assertContactRoleInTenant } from "../contact/assert-contact-role";
import { computeDocumentFxAmounts } from "../finance/fx-amount.service";
import { assertOrderIibbRate } from "./purchase-order-calc.service";
import { assertCostAnalysisLineForWbs, assertWbsLineForProject } from "./procurement-wbs";
import { lockProductsForUnitReferences } from "../inventory/product-unit";
import { assertProcurementProducts } from "./procurement-products";
import { quoteAwardRevision } from "./quote-award-revision";

// Multi-supplier awards include locks, line writes and audit in one atomic transaction.
// Bound their duration explicitly; the Prisma 5s default expired on the isolated Neon regression.
const AWARD_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 30_000 };

const CONFIRMED_PLUS: PurchaseOrderStatus[] = [
  "CONFIRMED",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
];

type Tx = Prisma.TransactionClient;
type AwardRequest = { id: string; tenantId: string; companyId: string; projectId: string };

export type PurchaseRequestCoverage = {
  totalLineCount: number;
  awardedLineCount: number;
  fullyAwarded: boolean;
  allAwardedPosConfirmed: boolean;
};

export async function computePurchaseRequestCoverage(
  purchaseRequestId: string,
  db: Tx | typeof prisma = prisma,
): Promise<PurchaseRequestCoverage> {
  const request = await db.purchaseRequest.findUnique({ where: { id: purchaseRequestId }, select: { tenantId: true, companyId: true, projectId: true } });
  if (!request) throw new ServiceError("NOT_FOUND", "Solicitud no encontrada");
  const lines = await db.purchaseRequestLine.findMany({
    where: { purchaseRequestId },
    select: {
      id: true,
      awardedPurchaseOrderId: true,
      awardedPurchaseOrder: { select: { status: true, tenantId: true, companyId: true, projectId: true, purchaseRequestId: true } },
    },
  });
  if (lines.some((line) => line.awardedPurchaseOrder && (
    line.awardedPurchaseOrder.tenantId !== request.tenantId || line.awardedPurchaseOrder.companyId !== request.companyId ||
    line.awardedPurchaseOrder.projectId !== request.projectId || line.awardedPurchaseOrder.purchaseRequestId !== purchaseRequestId))) {
    throw new ServiceError("CONFLICT", "La solicitud contiene adjudicaciones inconsistentes");
  }
  // Recovery is scoped to this request and runs under its writer's existing locks.
  await db.purchaseOrderLine.updateMany({
    where: {
      purchaseOrder: { purchaseRequestId, ...request, status: "CANCELLED" },
      OR: [{ isActiveAward: true }, { procurementQuoteLineId: { not: null } }],
    },
    data: { isActiveAward: false, procurementQuoteLineId: null },
  });
  const totalLineCount = lines.length;
  // Treat cancelled / missing PO links as unawarded ([BR-PUR-024] integrity).
  const awarded = lines.filter(
    (l) =>
      l.awardedPurchaseOrderId != null &&
      l.awardedPurchaseOrder != null &&
      l.awardedPurchaseOrder.status !== "CANCELLED",
  );
  const orphanIds = lines
    .filter(
      (l) =>
        l.awardedPurchaseOrderId != null &&
        (l.awardedPurchaseOrder == null || l.awardedPurchaseOrder.status === "CANCELLED"),
    )
    .map((l) => l.id);
  if (orphanIds.length > 0) {
    await db.purchaseRequestLine.updateMany({
      where: { id: { in: orphanIds } },
      data: { awardedPurchaseOrderId: null },
    });
  }
  const awardedLineCount = awarded.length;
  const fullyAwarded = totalLineCount > 0 && awardedLineCount === totalLineCount;
  if (!fullyAwarded || awardedLineCount === 0) {
    return { totalLineCount, awardedLineCount, fullyAwarded, allAwardedPosConfirmed: false };
  }
  const poIds = [...new Set(awarded.map((l) => l.awardedPurchaseOrderId!))];
  const confirmedCount = await db.purchaseOrder.count({
    where: { id: { in: poIds }, status: { in: CONFIRMED_PLUS } },
  });
  return {
    totalLineCount,
    awardedLineCount,
    fullyAwarded,
    allAwardedPosConfirmed: confirmedCount === poIds.length,
  };
}

async function syncPurchaseRequestStatusAfterCoverage(
  request: AwardRequest,
  ctx: ServiceContext,
  tx: Tx,
): Promise<PurchaseRequestCoverage> {
  const purchaseRequestId = request.id;
  const coverage = await computePurchaseRequestCoverage(purchaseRequestId, tx);
  let nextStatus: "SUBMITTED" | "QUOTE_SELECTED" | "COMPLETED";
  if (coverage.fullyAwarded && coverage.allAwardedPosConfirmed) {
    nextStatus = "COMPLETED";
  } else if (coverage.fullyAwarded) {
    nextStatus = "QUOTE_SELECTED";
  } else {
    nextStatus = "SUBMITTED";
  }

  await tx.purchaseRequest.updateMany({
    where: {
      id: purchaseRequestId,
      tenantId: ctx.tenantId,
      companyId: request.companyId,
      projectId: request.projectId,
      status: { in: ["SUBMITTED", "QUOTE_SELECTED", "COMPLETED"] },
    },
    data: { status: nextStatus, updatedBy: ctx.actorUserId },
  });

  if (coverage.fullyAwarded) {
    await finalizeQuoteStatusesOnFullCoverage(request, tx);
  }

  return coverage;
}

/** Mark contributing quotes SELECTED and unused RECEIVED → REJECTED when coverage is 100%. */
async function finalizeQuoteStatusesOnFullCoverage(
  { id: purchaseRequestId, tenantId, companyId, projectId }: AwardRequest,
  tx: Tx,
): Promise<void> {
  const contributing = await tx.purchaseOrder.findMany({
    where: {
      purchaseRequestId,
      tenantId,
      companyId,
      projectId,
      status: { not: "CANCELLED" },
      selectedProcurementQuoteId: { not: null },
    },
    select: { selectedProcurementQuoteId: true },
  });
  const contributingIds = [
    ...new Set(
      contributing
        .map((p) => p.selectedProcurementQuoteId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];

  if (contributingIds.length > 0) {
    await tx.procurementQuote.updateMany({
      where: { id: { in: contributingIds }, purchaseRequestId, tenantId },
      data: { status: "SELECTED" },
    });
  }

  await tx.procurementQuote.updateMany({
    where: {
      purchaseRequestId,
      tenantId,
      status: { in: ["RECEIVED", "DRAFT"] },
      ...(contributingIds.length > 0 ? { id: { notIn: contributingIds } } : {}),
    },
    data: { status: "REJECTED" },
  });
}

async function rewindQuotesIfNoActiveAwards(
  { id: purchaseRequestId, tenantId, companyId, projectId }: AwardRequest,
  tx: Tx,
): Promise<void> {
  const activePos = await tx.purchaseOrder.findMany({
    where: { purchaseRequestId, tenantId, companyId, projectId, status: { not: "CANCELLED" } },
    select: { selectedProcurementQuoteId: true },
  });
  const stillUsedQuoteIds = new Set(
    activePos
      .map((p) => p.selectedProcurementQuoteId)
      .filter((id): id is string => Boolean(id)),
  );

  if (activePos.length === 0) {
    await tx.procurementQuote.updateMany({
      where: { purchaseRequestId, tenantId, status: { in: ["SELECTED", "REJECTED"] } },
      data: { status: "RECEIVED" },
    });
    return;
  }

  // Coverage incomplete: restore REJECTED / orphan SELECTED quotes so free lines can be re-awarded.
  await tx.procurementQuote.updateMany({
    where: {
      purchaseRequestId,
      tenantId,
      status: { in: ["SELECTED", "REJECTED"] },
      ...(stillUsedQuoteIds.size > 0 ? { id: { notIn: [...stillUsedQuoteIds] } } : {}),
    },
    data: { status: "RECEIVED" },
  });
}

async function createOnePoFromQuoteLinesInTx(
  tx: Tx,
  ctx: ServiceContext,
  group: CreatePurchaseOrderFromQuoteLinesInput,
  options: {
    positiveQuotedOnly?: boolean;
    request: AwardRequest;
    minQuotesRequired: number;
    /** Pre-allocated OC number (batch awards in one TX). */
    documentNumber?: number;
  },
): Promise<{ id: string; inventory: boolean }> {
  // Both callers hold the SC lock before loading the quote and its classification.
  const { procurementQuoteId, purchaseRequestLineIds, awardRevision } = group;
  const quote = await tx.procurementQuote.findUnique({
    where: { id: procurementQuoteId },
    include: {
      lines: { include: { purchaseRequestLine: true } },
      purchaseRequest: true,
    },
  });
  if (!quote || quote.tenantId !== ctx.tenantId) {
    throw new ServiceError("NOT_FOUND", "Cotización no encontrada");
  }
  const pr = quote.purchaseRequest;
  await assertPurchaseRequestScope(pr, ctx, "mutate");
  if (quote.status !== "RECEIVED" && quote.status !== "SELECTED") {
    throw new ServiceError("CONFLICT", "Solo se pueden adjudicar cotizaciones recibidas");
  }
  if (pr.id !== options.request.id || pr.companyId !== options.request.companyId ||
      pr.projectId !== options.request.projectId || pr.tenantId !== options.request.tenantId) {
    throw new ServiceError("CONFLICT", "La cotización no pertenece a esta solicitud");
  }
  if (!["SUBMITTED", "QUOTE_SELECTED"].includes(pr.status)) {
    throw new ServiceError("CONFLICT", "Estado de solicitud incompatible");
  }

  if (quote.lines.some(line => line.purchaseRequestLine.purchaseRequestId !== pr.id) ||
      quoteAwardRevision(quote, pr) !== awardRevision) {
    throw new ServiceError("CONFLICT", "La oferta cambió. Revisá los ítems y los importes antes de volver a adjudicar.");
  }

  if (isProcurementQuoteExpired(quote.validUntil)) {
    throw new ServiceError("CONFLICT", "La cotización está vencida");
  }

  const uniqueLineIds = [...new Set(purchaseRequestLineIds)];
  if (uniqueLineIds.length !== purchaseRequestLineIds.length) {
    throw new ServiceError("CONFLICT", "Cada ítem solo puede adjudicarse una vez");
  }
  if (uniqueLineIds.length === 0) {
    throw new ServiceError("VALIDATION", "Seleccioná al menos un ítem");
  }
  await computePurchaseRequestCoverage(pr.id, tx);
  await assertContactRoleInTenant(quote.supplierContactId, "SUPPLIER", ctx.tenantId, { tx });

  const quoteLineByPrLine = new Map(
    quote.lines.map((ql) => [ql.purchaseRequestLineId, ql] as const),
  );

  const prLines = await tx.purchaseRequestLine.findMany({
    where: { purchaseRequestId: pr.id, id: { in: uniqueLineIds } },
  });
  if (prLines.length !== uniqueLineIds.length) {
    throw new ServiceError("CONFLICT", "Hay ítems que no pertenecen a esta solicitud");
  }
  const lineCtx = { ...ctx, companyId: pr.companyId };
  const checkedWbs = new Set<string>();
  const checkedApuLinks = new Set<string>();
  const categoryByApu = new Map<string, Awaited<ReturnType<typeof assertCostAnalysisLineForWbs>>>();
  for (const line of prLines) {
    if (!line.wbsNodeId) throw new ServiceError("CONFLICT", "Cada ítem debe tener una partida EDT");
    if (!checkedWbs.has(line.wbsNodeId)) {
      await assertWbsLineForProject(line.wbsNodeId, pr.projectId, ctx.tenantId, { ctx: lineCtx, db: tx });
      checkedWbs.add(line.wbsNodeId);
    }
    const apuKey = `${line.wbsNodeId}:${line.costAnalysisLineId}`;
    if (line.costAnalysisLineId && !checkedApuLinks.has(apuKey)) {
      categoryByApu.set(line.costAnalysisLineId,
        await assertCostAnalysisLineForWbs(line.costAnalysisLineId, line.wbsNodeId, ctx.tenantId, { ctx: lineCtx, db: tx }));
      checkedApuLinks.add(apuKey);
    }
  }
  const inventory = await assertProcurementProducts(tx, lineCtx, prLines);

  const { minQuotesRequired } = options;
  const competingLines = await tx.procurementQuoteLine.findMany({
    where: {
      purchaseRequestLineId: { in: uniqueLineIds },
      procurementQuote: {
        tenantId: ctx.tenantId,
        purchaseRequestId: pr.id,
        status: { in: ["RECEIVED", "SELECTED"] },
      },
    },
    select: { purchaseRequestLineId: true, offerKind: true, lineTotal: true },
  });

  for (const prl of prLines) {
    if (prl.awardedPurchaseOrderId) {
      throw new ServiceError(
        "CONFLICT",
        `El ítem "${prl.description}" ya está adjudicado a otra orden de compra`,
      );
    }
    if (!quoteLineByPrLine.has(prl.id)) {
      throw new ServiceError(
        "CONFLICT",
        `La cotización no incluye el ítem "${prl.description}"`,
      );
    }
    const selected = quoteLineByPrLine.get(prl.id)!;
    if (options.positiveQuotedOnly &&
      (selected.offerKind === "BONIFIED" || !selected.lineTotal.greaterThan(0))) {
      throw new ServiceError("CONFLICT", "La oferta cambió. Los bonificados se seleccionan expresamente en Adjudicar por ítem.");
    }
    if (!isQuoteLineAwardable(selected.offerKind, selected.lineTotal.greaterThan(0))) {
      throw new ServiceError("CONFLICT", selected.offerKind === "NOT_QUOTED"
        ? `El ítem "${prl.description}" no fue cotizado por este proveedor`
        : `El ítem "${prl.description}" tiene importe cero sin clasificar. Revisá la cotización antes de adjudicar.`);
    }
    const receivedCount = competingLines.filter((line) =>
      line.purchaseRequestLineId === prl.id &&
      isQuoteLineAwardable(line.offerKind, line.lineTotal.greaterThan(0)),
    ).length;
    if (receivedCount < minQuotesRequired) {
      throw new ServiceError("CONFLICT",
        `Se requieren al menos ${minQuotesRequired} ofertas para el ítem "${prl.description}"; hay ${receivedCount}. Los no cotizados y ceros sin clasificar no cuentan.`);
    }
  }

  if (options.positiveQuotedOnly) {
    // Coverage recovery above may have released a previously cancelled order.
    // Require exactly the positive, still-free lines the user reviewed, including
    // when another operation changed availability without editing the quote.
    const freeLines = await tx.purchaseRequestLine.findMany({
      where: { purchaseRequestId: pr.id, awardedPurchaseOrderId: null },
      select: { id: true },
    });
    const expected = new Set(uniqueLineIds);
    const current = freeLines.filter(({ id }) => {
      const line = quoteLineByPrLine.get(id);
      return line && line.offerKind !== "NOT_QUOTED" && line.offerKind !== "BONIFIED" && line.lineTotal.greaterThan(0);
    });
    if (current.length !== expected.size || current.some(({ id }) => !expected.has(id))) {
      throw new ServiceError("CONFLICT", "Cambiaron los ítems pendientes. Revisá la oferta antes de volver a adjudicar.");
    }
  }

  const activeAwardClash = await tx.purchaseOrderLine.findFirst({
    where: {
      purchaseRequestLineId: { in: uniqueLineIds },
      isActiveAward: true,
    },
    select: { id: true, purchaseRequestLineId: true },
  });
  if (activeAwardClash) {
    throw new ServiceError(
      "CONFLICT",
      "Uno o más ítems ya tienen una adjudicación activa en otra orden de compra",
    );
  }

  const wbsIdsForDominant = Array.from(
    new Set(prLines.map((l) => l.wbsNodeId).filter((id): id is string => Boolean(id))),
  );
  const wbsDominant = await loadWbsDominantCostTypes(wbsIdsForDominant, ctx.tenantId, tx);

  let number = options.documentNumber;
  if (number == null) {
    const maxNum = await tx.purchaseOrder.aggregate({
      where: { tenantId: ctx.tenantId, companyId: pr.companyId },
      _max: { number: true },
    });
    number = (maxNum._max.number ?? 0) + 1;
  }

  assertOrderIibbRate(quote.iibbPerceptionRate);
  const selectedQuoteLines = prLines.map((line) => quoteLineByPrLine.get(line.id)!);
  const totals = headerTotalsWithIibbPerception({
    lineSubtotals: selectedQuoteLines.map((line) => line.lineSubtotal),
    lineTaxes: selectedQuoteLines.map((line) => line.lineTax),
    iibbPerceptionRate: quote.iibbPerceptionRate,
  });
  const fx = computeDocumentFxAmounts(quote.currency, totals.totalAmount, quote.fxRate);
  const po = await tx.purchaseOrder.create({
    data: {
      tenantId: ctx.tenantId,
      companyId: pr.companyId,
      projectId: pr.projectId,
      supplierContactId: quote.supplierContactId,
      purchaseRequestId: pr.id,
      selectedProcurementQuoteId: quote.id,
      originRequestedByUserId: pr.requestedByUserId,
      number,
      issueDate: productCalendarDateUtc(),
      currency: quote.currency,
      fxRate: fx.fxRate,
      totalAmountArs: fx.amountArs,
      iibbPerceptionRate: quote.iibbPerceptionRate,
      ...totals,
      status: PurchaseOrderStatus.DRAFT,
      createdBy: ctx.actorUserId,
      updatedBy: ctx.actorUserId,
    },
  });

  const poLines = prLines.map((prl) => {
    const ql = quoteLineByPrLine.get(prl.id)!;
    const costType = coerceFreeTextGoodsCostType(
      prl.lineType,
      prl.costAnalysisLineId,
      resolveLineCostType({
        costType: prl.costType,
        apuCategory: prl.costAnalysisLineId ? categoryByApu.get(prl.costAnalysisLineId) ?? null : null,
        wbsDominantCostType: prl.wbsNodeId ? wbsDominant.get(prl.wbsNodeId) ?? null : null,
      }),
    );
    return {
      purchaseOrderId: po.id,
      purchaseRequestLineId: prl.id,
      procurementQuoteLineId: ql.id,
      isActiveAward: true,
      wbsNodeId: prl.wbsNodeId,
      costAnalysisLineId: prl.costAnalysisLineId,
      productId: prl.productId,
      costType,
      description: prl.description,
      unit: prl.unit,
      quantity: prl.quantity,
      unitPrice: ql.unitPrice,
      taxRate: ql.taxRate,
      discountPct: ql.discountPct,
      lineSubtotal: ql.lineSubtotal,
      lineTax: ql.lineTax,
      lineTotal: ql.lineTotal,
      budgetUnitCostSnapshot: prl.budgetUnitCostSnapshot,
      sortOrder: prl.sortOrder,
    };
  });
  await tx.purchaseOrderLine.createMany({ data: poLines });
  await tx.purchaseRequestLine.updateMany({
    where: { purchaseRequestId: pr.id, id: { in: uniqueLineIds } },
    data: { awardedPurchaseOrderId: po.id },
  });

  await auditProcurement(
    ctx,
    "purchase_order.created_from_quote",
    "PurchaseOrder",
    po.id,
    { projectId: pr.projectId, companyId: pr.companyId },
    {
      after: {
        procurementQuoteId: quote.id,
        purchaseRequestId: pr.id,
        lineIds: uniqueLineIds,
      },
      tx,
    },
  );

  await auditProcurement(
    ctx,
    "procurement_quote.selected",
    "ProcurementQuote",
    quote.id,
    { projectId: pr.projectId, companyId: pr.companyId },
    { after: { purchaseOrderId: po.id, lineIds: uniqueLineIds }, tx },
  );

  return { id: po.id, inventory };
}

function assertAwardReview(group: CreatePurchaseOrderFromQuoteLinesInput) {
  if (!group?.awardRevision || !group.procurementQuoteId || !Array.isArray(group.purchaseRequestLineIds)) {
    throw new ServiceError("CONFLICT", "Revisá los ítems y los importes de la oferta antes de adjudicar.");
  }
}

/** Award a subset of free PR lines from one RECEIVED quote → one DRAFT PO. */
export async function createPurchaseOrderFromQuoteLines(
  group: CreatePurchaseOrderFromQuoteLinesInput,
  ctx: ServiceContext,
  options: { positiveQuotedOnly?: boolean } = {},
): Promise<{ purchaseOrderId: string }> {
  await assertProcurementTenantModule(ctx);
  if (!canEditPurchaseOrders(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para generar órdenes de compra");
  }

  assertAwardReview(group);
  const purchaseOrderId = await prisma.$transaction(async (tx) => {
    const quote = await tx.procurementQuote.findUnique({
      where: { id: group.procurementQuoteId },
      select: {
        purchaseRequestId: true,
        tenantId: true,
        purchaseRequest: { select: { id: true, projectId: true, tenantId: true, companyId: true } },
      },
    });
    if (!quote || quote.tenantId !== ctx.tenantId) {
      throw new ServiceError("NOT_FOUND", "Cotización no encontrada");
    }
    await assertPurchaseRequestScope(quote.purchaseRequest, ctx, "mutate");
    const { minQuotesRequired } = await lockProcurementDocumentSettings(tx, quote.purchaseRequest, ctx);
    await tx.$queryRaw`SELECT id FROM purchase_requests WHERE id = ${quote.purchaseRequestId} FOR UPDATE`;

    const po = await createOnePoFromQuoteLinesInTx(
      tx,
      ctx,
      group,
      { positiveQuotedOnly: options.positiveQuotedOnly, request: quote.purchaseRequest, minQuotesRequired },
    );
    const coverage = await syncPurchaseRequestStatusAfterCoverage(
      quote.purchaseRequest,
      ctx,
      tx,
    );
    if (coverage.fullyAwarded) {
      const prRow = await tx.purchaseRequest.findUnique({
        where: { id: quote.purchaseRequestId },
        select: { projectId: true, companyId: true },
      });
      await auditProcurement(
        ctx,
        "purchase_request.fully_awarded",
        "PurchaseRequest",
        quote.purchaseRequestId,
        { projectId: prRow?.projectId, companyId: prRow?.companyId },
        { after: coverage, tx },
      );
    }
    await assertCurrentProcurementAccess(tx, quote.purchaseRequest, ctx, { inventory: po.inventory });
    return po.id;
  }, AWARD_TRANSACTION_OPTIONS);

  return { purchaseOrderId };
}

/**
 * Batch award: one transaction creating N DRAFT POs (one per quote group).
 */
export async function createPurchaseOrdersFromAwards(
  purchaseRequestId: string,
  groups: CreatePurchaseOrderFromQuoteLinesInput[],
  ctx: ServiceContext,
): Promise<{ purchaseOrderIds: string[] }> {
  await assertProcurementTenantModule(ctx);
  if (!canEditPurchaseOrders(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para generar órdenes de compra");
  }
  if (groups.length === 0) {
    throw new ServiceError("VALIDATION", "Seleccioná al menos un proveedor con ítems");
  }

  groups.forEach(assertAwardReview);
  const allLineIds = groups.flatMap((g) => g.purchaseRequestLineIds);
  if (new Set(allLineIds).size !== allLineIds.length) {
    throw new ServiceError("CONFLICT", "Un mismo ítem no puede adjudicarse a dos proveedores");
  }

  const purchaseOrderIds = await prisma.$transaction(async (tx) => {
    const pr = await tx.purchaseRequest.findUnique({ where: { id: purchaseRequestId } });
    if (!pr || pr.tenantId !== ctx.tenantId) {
      throw new ServiceError("NOT_FOUND", "Solicitud no encontrada");
    }
    await assertPurchaseRequestScope(pr, ctx, "mutate");
    const { minQuotesRequired } = await lockProcurementDocumentSettings(tx, pr, ctx);
    await tx.$queryRaw`SELECT id FROM purchase_requests WHERE id = ${purchaseRequestId} FOR UPDATE`;

    // A batch can span multiple quote groups; acquire the complete product set once.
    const productLines = await tx.purchaseRequestLine.findMany({
      where: { purchaseRequestId, id: { in: allLineIds } }, select: { productId: true },
    });
    await lockProductsForUnitReferences(tx, productLines.flatMap((line) => line.productId ? [line.productId] : []), ctx.tenantId);

    const maxNum = await tx.purchaseOrder.aggregate({
      where: { tenantId: ctx.tenantId, companyId: pr.companyId },
      _max: { number: true },
    });
    let nextNumber = (maxNum._max.number ?? 0) + 1;

    const ids: string[] = [];
    for (const group of groups) {
      const po = await createOnePoFromQuoteLinesInTx(
        tx,
        ctx,
        group,
        {
          documentNumber: nextNumber,
          request: pr,
          minQuotesRequired,
        },
      );
      nextNumber += 1;
      ids.push(po.id);
    }

    const coverage = await syncPurchaseRequestStatusAfterCoverage(pr, ctx, tx);
    if (coverage.fullyAwarded) {
      await auditProcurement(
        ctx,
        "purchase_request.fully_awarded",
        "PurchaseRequest",
        purchaseRequestId,
        { projectId: pr.projectId, companyId: pr.companyId },
        { after: coverage, tx },
      );
    }
    await assertCurrentProcurementAccess(tx, pr, ctx, { inventory: productLines.some(line => !!line.productId) });
    return ids;
  }, AWARD_TRANSACTION_OPTIONS);

  return { purchaseOrderIds };
}

/**
 * Shortcut: award positive quoted free lines. Gifts require explicit matrix selection.
 */
export async function selectProcurementQuoteAndCreatePo(
  group: CreatePurchaseOrderFromQuoteLinesInput,
  ctx: ServiceContext,
): Promise<{ purchaseOrderId: string }> {
  return createPurchaseOrderFromQuoteLines(group, ctx, { positiveQuotedOnly: true });
}

export async function onPurchaseOrderConfirmed(
  purchaseOrderId: string,
  ctx: ServiceContext,
  tx: Prisma.TransactionClient,
): Promise<void> {
  const po = await tx.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    select: { purchaseRequestId: true, projectId: true, companyId: true, tenantId: true },
  });
  if (!po?.purchaseRequestId) return;
  if (po.tenantId !== ctx.tenantId) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  await tx.$queryRaw`SELECT id FROM purchase_requests WHERE id = ${po.purchaseRequestId} FOR UPDATE`;
  const request = await tx.purchaseRequest.findUniqueOrThrow({ where: { id: po.purchaseRequestId } });
  await assertPurchaseRequestScope(request, ctx, "read");
  if (request.companyId !== po.companyId || request.projectId !== po.projectId || request.status === "CANCELLED" || request.status === "DRAFT") {
    throw new ServiceError("CONFLICT", "La orden y su solicitud de origen tienen relaciones o estados inconsistentes");
  }
  await syncPurchaseRequestStatusAfterCoverage(request, ctx, tx);
}

/**
 * When a linked OC is cancelled, free awarded lines and recalculate SC status
 * (including from COMPLETED).
 */
export async function onPurchaseOrderCancelledLinkedToRequest(
  purchaseOrderId: string,
  ctx: ServiceContext,
  tx: Prisma.TransactionClient,
): Promise<void> {
  const po = await tx.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    select: { purchaseRequestId: true, tenantId: true, companyId: true, projectId: true },
  });
  if (!po?.purchaseRequestId) return;
  if (po.tenantId !== ctx.tenantId) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  await tx.$queryRaw`SELECT id FROM purchase_requests WHERE id = ${po.purchaseRequestId} FOR UPDATE`;
  const request = await tx.purchaseRequest.findUniqueOrThrow({ where: { id: po.purchaseRequestId } });
  await assertPurchaseRequestScope(request, ctx, "read");
  if (request.companyId !== po.companyId || request.projectId !== po.projectId) {
    throw new ServiceError("CONFLICT", "La orden y su solicitud de origen tienen relaciones inconsistentes");
  }

  // Clear quote-line FK so edit/delete cotización works after Anular ([BR-PUR-024]).
  // Keep purchaseRequestLineId for history; isActiveAward=false frees the partial unique.
  await tx.purchaseOrderLine.updateMany({
    where: { purchaseOrderId },
    data: { isActiveAward: false, procurementQuoteLineId: null },
  });

  await tx.purchaseRequestLine.updateMany({
    where: { awardedPurchaseOrderId: purchaseOrderId, purchaseRequestId: po.purchaseRequestId },
    data: { awardedPurchaseOrderId: null },
  });

  if (request.status !== "CANCELLED" && request.status !== "DRAFT") {
    await rewindQuotesIfNoActiveAwards(request, tx);
    await syncPurchaseRequestStatusAfterCoverage(request, ctx, tx);
  }
}

/** @deprecated Use onPurchaseOrderCancelledLinkedToRequest */
export async function onPurchaseOrderDraftCancelled(
  purchaseOrderId: string,
  ctx: ServiceContext,
  tx: Prisma.TransactionClient,
): Promise<void> {
  return onPurchaseOrderCancelledLinkedToRequest(purchaseOrderId, ctx, tx);
}

/**
 * Quote-sourced OC: qty/price cannot exceed the awarded quote lines / SC lines.
 * Matches by purchaseRequestLineId (subset OK). Forbids add/remove of SC-linked lines.
 */
export async function assertPoLinesWithinSelectedQuote(
  purchaseOrderId: string,
  lines: Array<{
    description: string;
    wbsNodeId: string | null;
    quantity: string | Prisma.Decimal;
    unitPrice: string | Prisma.Decimal;
    discountPct?: string | Prisma.Decimal;
    sortOrder?: number;
    purchaseRequestLineId?: string | null;
  }>,
  tenantId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<void> {
  const po = await db.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    select: {
      selectedProcurementQuoteId: true,
      purchaseRequestId: true,
      tenantId: true,
      lines: {
        where: { isActiveAward: true },
        select: {
          purchaseRequestLineId: true,
          procurementQuoteLineId: true,
          sortOrder: true,
        },
      },
    },
  });
  if (!po || po.tenantId !== tenantId) {
    throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  }
  if (!po.selectedProcurementQuoteId || !po.purchaseRequestId) return;

  const awardedPrLineIds = po.lines
    .map((l) => l.purchaseRequestLineId)
    .filter((id): id is string => Boolean(id));

  if (awardedPrLineIds.length === 0) {
    // Legacy PO without backfill FKs — fall back to sortOrder full-quote check.
    const quote = await db.procurementQuote.findUnique({
      where: { id: po.selectedProcurementQuoteId },
      include: {
        lines: {
          include: { purchaseRequestLine: true },
          orderBy: { sortOrder: "asc" },
        },
      },
    });
    if (!quote) {
      throw new ServiceError("CONFLICT", "La cotización seleccionada ya no existe");
    }
    const sorted = [...lines].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    if (sorted.length !== quote.lines.length) {
      throw new ServiceError(
        "CONFLICT",
        "La OC proveniente de cotización debe conservar las mismas líneas que la cotización seleccionada",
      );
    }
    for (let i = 0; i < quote.lines.length; i++) {
      assertLineCeilings(sorted[i]!, quote.lines[i]!);
    }
    return;
  }

  if (lines.length !== awardedPrLineIds.length) {
    throw new ServiceError(
      "CONFLICT",
      "No se pueden agregar ni quitar ítems de una OC generada desde solicitud de compra",
    );
  }

  const inputPrIds = lines.map((l) => l.purchaseRequestLineId).filter((id): id is string => Boolean(id));
  if (inputPrIds.length !== lines.length) {
    throw new ServiceError(
      "CONFLICT",
      "Las líneas de una OC adjudicada deben conservar el vínculo con la solicitud",
    );
  }
  const awardedSet = new Set(awardedPrLineIds);
  for (const id of inputPrIds) {
    if (!awardedSet.has(id)) {
      throw new ServiceError(
        "CONFLICT",
        "No se pueden cambiar los ítems adjudicados de la solicitud",
      );
    }
  }
  if (new Set(inputPrIds).size !== inputPrIds.length) {
    throw new ServiceError("CONFLICT", "Hay ítems duplicados en la orden de compra");
  }

  const quoteLines = await db.procurementQuoteLine.findMany({
    where: {
      procurementQuoteId: po.selectedProcurementQuoteId,
      purchaseRequestLineId: { in: awardedPrLineIds },
    },
    include: { purchaseRequestLine: true },
  });
  const byPrLine = new Map(quoteLines.map((ql) => [ql.purchaseRequestLineId, ql]));

  for (const line of lines) {
    const prLineId = line.purchaseRequestLineId!;
    const ql = byPrLine.get(prLineId);
    if (!ql) {
      throw new ServiceError(
        "CONFLICT",
        `La línea "${line.description}" no corresponde a la cotización adjudicada`,
      );
    }
    assertLineCeilings(line, ql);
  }
}

function assertLineCeilings(
  line: {
    description: string;
    wbsNodeId: string | null;
    quantity: string | Prisma.Decimal;
    unitPrice: string | Prisma.Decimal;
    discountPct?: string | Prisma.Decimal;
  },
  ql: {
    unitPrice: Prisma.Decimal;
    discountPct: Prisma.Decimal;
    purchaseRequestLine: {
      wbsNodeId: string | null;
      quantity: Prisma.Decimal;
      description: string;
    };
  },
): void {
  const prl = ql.purchaseRequestLine;
  const qty = new Prisma.Decimal(line.quantity);
  const price = new Prisma.Decimal(line.unitPrice);
  const discountPct = parseDiscountPct(
    line.discountPct == null ? undefined : String(line.discountPct),
  );

  if (line.wbsNodeId && prl.wbsNodeId && line.wbsNodeId !== prl.wbsNodeId) {
    throw new ServiceError(
      "CONFLICT",
      `La línea "${line.description}" no puede cambiar de partida EDT respecto de la solicitud`,
    );
  }
  if (qty.greaterThan(prl.quantity)) {
    throw new ServiceError(
      "CONFLICT",
      `La cantidad de "${line.description}" no puede superar la solicitada (${prl.quantity})`,
    );
  }
  if (price.greaterThan(ql.unitPrice)) {
    throw new ServiceError(
      "CONFLICT",
      `El precio de "${line.description}" no puede superar el de la cotización seleccionada (${ql.unitPrice})`,
    );
  }
  const quoteEffective = effectiveUnitPriceNet({
    quantity: qty.toString(),
    unitPriceNet: ql.unitPrice.toString(),
    discountPct: ql.discountPct.toString(),
  });
  const poEffective = effectiveUnitPriceNet({
    quantity: qty.toString(),
    unitPriceNet: price.toString(),
    discountPct: discountPct.toString(),
  });
  if (new Prisma.Decimal(poEffective).greaterThan(new Prisma.Decimal(quoteEffective))) {
    throw new ServiceError(
      "CONFLICT",
      `El precio con descuento de "${line.description}" no puede superar el de la cotización seleccionada`,
    );
  }
}

export async function assertQuoteNotFrozenByActivePo(
  procurementQuoteId: string,
  tenantId: string,
  db: Tx | typeof prisma = prisma,
): Promise<void> {
  const active = await db.purchaseOrder.count({
    where: {
      tenantId,
      selectedProcurementQuoteId: procurementQuoteId,
      status: { not: "CANCELLED" },
    },
  });
  if (active > 0) {
    throw new ServiceError(
      "CONFLICT",
      "Esta cotización ya generó una orden de compra activa; no se puede editar ni eliminar",
    );
  }
}
