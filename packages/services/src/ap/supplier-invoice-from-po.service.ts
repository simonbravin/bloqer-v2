import { Prisma, prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { toIsoDateInTimeZone, addCalendarDays, calendarPartsInTimeZone, formatCalendarDate } from "@bloqer/utils";
import type { CreateSupplierInvoiceFromPurchaseOrderInput } from "@bloqer/validators";
import { ServiceContext, ServiceError } from "../types";
import { isCrossCompany } from "../company-scope";
import { formatSupplierInvoiceCode } from "../notifications/notification-copy";
import { requireProjectAccess, requireProjectAccessIfPresent } from "../security/access";
import {
  serializeMoneyDecimal,
  serializeQtyDecimal,
  serializeRatePctDecimal,
  serializeUnitPriceDecimal,
  serializeFxRateDecimal,
} from "../finance/money-decimal";
import { assertApTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { canViewApProjectArea } from "./ap-access";
import { assertApPayableMatchesInvoice } from "./ap-integrity";
import { assertInvoiceOrderSelection, invoicesForPurchaseOrder, orderAllocationInclude } from "./invoice-order-allocations";
import { assertBillingInvoiceScope, assertComparableBillingCurrency, billingCoverageSelect, billingInvoiceScopeSelect,
  coverageForOrder, purchaseOrderInvoiceCoverage } from "./purchase-order-invoice-coverage";
import { canViewProcurementProjectArea } from "../procurement/procurement-access";
import { assertProjectAllowsOperationalMutation, lockProjectForOperationalMutation } from "../project/project-operational-guard";
import {
  createSupplierInvoice,
  serializeSupplierInvoice,
  type ProjectSupplierInvoiceListRow,
  type SupplierInvoiceView,
} from "./supplier-invoice.service";
import { recalcSupplierInvoiceTotals } from "./supplier-invoice-calc.service";
import { resolveInvoiceLineMoney, parseDiscountPct } from "../finance/invoice-line-money";
import { classFieldsForSupplierInvoice } from "../finance/document-class.service";
import {
  buildAutoFromPoInternalNotes,
  buildInvoiceDraftLinesFromPo,
  clampReceiptQuantitiesToPendingInvoice,
  computePendingToInvoiceAmount,
  sumPoLinesReceivedAmount,
  type CostCategoryCode,
  type InvoiceDraftLineInput,
  type PoLineForInvoiceDraft,
} from "./supplier-invoice-from-po-pure";
import { getCompanyProcurementSettings } from "../procurement/company-procurement-settings.service";
import {
  evaluateThreeWayLineQtyMatch,
  invoiceExceedsReceivedWithTolerance,
} from "../procurement/three-way-match-pure";
import { resolveSuggestedApInvoiceLetter } from "../finance/resolve-suggested-invoice-letter";
import { computeObligationBalanceDue, normalizeObligationBalanceDue, outstandingPayableBalance } from "../finance/obligation-balance";
import { PO_INVOICE_LINKABLE_STATUSES } from "../procurement/procurement-constants";
import { assertPurchaseOrderRelations, procurementOrderLineScopeInclude, procurementOrderParentScopeInclude } from "../procurement/procurement-wbs";

export {
  buildAutoFromPoInternalNotes,
  looksLikeGeneratedFromPurchaseOrderNotes,
  parseAutoFromPoPurchaseOrderId,
  isSupplierInvoiceLockedFromPurchaseOrder,
} from "./supplier-invoice-from-po-markers";

export type PurchaseOrderBillingSummary = {
  currency: string;
  receivedAmount: string;
  /** Amount on ISSUED invoices only (CxP / job-cost issued). */
  invoicedAmount: string;
  /** Amount reserved by open DRAFT invoices (blocks duplicate auto-drafts). */
  draftReservedAmount: string;
  /** Cash paid exclusively on this order, including debit notes. Shared payments stay on the common payable. */
  paidAmount: string;
  /** Active DRAFT or ISSUED allocations require verifiable line coverage on subsequent invoices. */
  hasConsolidatedInvoice?: boolean;
  hasIssuedConsolidatedInvoice?: boolean;
  /** References only for users allowed to open project AP. No common payments are added to paidAmount. */
  sharedPayables?: Array<{ payableId: string; invoiceCode: string }>;
  /** All ISSUED invoices and their linked debit notes have a valid PAID obligation
   * with zero canonical balance. Includes credits ([D-115]); false without invoices. */
  allIssuedInvoicesSettled: boolean;
  /** Received neto+IVA is covered by ISSUED invoices, excluding DRAFT reservations. */
  allReceivedAmountIssued: boolean;
  /** ISSUED line coverage for the workflow, falling back to monetary coverage for unlinked lines. */
  allReceivedInvoiceLinesIssued: boolean;
  /** Received − (ISSUED + DRAFT reserved). */
  pendingToInvoice: string;
  /** Received billable lines still uncovered by both issued and draft invoices. */
  pendingInvoiceLineIds: string[];
  hasReceivedQuantity: boolean;
  draftInvoiceCount: number;
  /** Header-linked invoices whose quantities cannot be fully matched to PO lines. */
  unlinkedInvoiceCount: number;
  /** Issued documents only. Unlinked drafts do not qualify as issued coverage. */
  hasUnlinkedIssuedInvoice?: boolean;
  /** All visible drafts, in creation order. Multiple drafts require an explicit choice. */
  draftInvoices?: { id: string; code: string; consolidated: boolean }[];
  /** Oldest draft retained for callers that inspect just one reference. */
  openDraftInvoiceId: string | null;
  /** Only requested by the OC/receipt panels when they can offer an automatic refresh. */
  automaticDraft?: { id: string; hasSavedEdits: boolean } | null;
  /** Per-line 3-way qty status ([D-067]). */
  lineMatches: Array<{
    poLineId: string;
    description: string;
    status: "OK" | "WARN";
    message: string | null;
    orderQty: string;
    receivedQty: string;
    invoicedQty: string;
    issuedQty: string;
  }>;
  matchWarningCount: number;
};

function defaultDueDate(): string {
  return formatCalendarDate(addCalendarDays(calendarPartsInTimeZone(), 30));
}

async function loadPoForBilling(purchaseOrderId: string, ctx: ServiceContext, db: Prisma.TransactionClient = prisma) {
  const po = await db.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    include: {
      ...procurementOrderParentScopeInclude,
      lines: { orderBy: { sortOrder: "asc" }, include: procurementOrderLineScopeInclude },
    },
  });
  if (!po) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  if (po.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(po.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La orden de compra no pertenece a la empresa activa");
  }
  await requireProjectAccess(po.projectId, ctx);
  assertPurchaseOrderRelations(po);
  return po;
}

type BillingOrderScope = Awaited<ReturnType<typeof loadPoForBilling>>;

function isBillingPayableSettled(payable: {
  status: string;
  originalAmount: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  creditedAmount: Prisma.Decimal;
  advanceAppliedAmount?: Prisma.Decimal;
} | null): boolean {
  return payable != null && payable.status === "PAID" && normalizeObligationBalanceDue(
    computeObligationBalanceDue(payable.originalAmount, payable.paidAmount, payable.creditedAmount, payable.advanceAppliedAmount),
  ).isZero();
}

function toPoLineDraft(
  line: {
    id: string;
    description: string;
    quantity: Prisma.Decimal;
    unitPrice: Prisma.Decimal;
    taxRate: Prisma.Decimal;
    discountPct: Prisma.Decimal;
    lineTotal: Prisma.Decimal;
    receivedQuantity: Prisma.Decimal;
    wbsNodeId: string | null;
    costAnalysisLineId?: string | null;
    costType?: CostCategoryCode | null;
  },
): PoLineForInvoiceDraft {
  return {
    id: line.id,
    description: line.description,
    unitPrice: serializeUnitPriceDecimal(line.unitPrice),
    taxRate: serializeRatePctDecimal(line.taxRate),
    discountPct: serializeRatePctDecimal(line.discountPct),
    orderQuantity: serializeQtyDecimal(line.quantity),
    receivedQuantity: serializeQtyDecimal(line.receivedQuantity),
    lineTotal: serializeMoneyDecimal(line.lineTotal),
    wbsNodeId: line.wbsNodeId,
    costAnalysisLineId: line.costAnalysisLineId ?? null,
    costType: line.costType ?? "MATERIAL",
  };
}

export async function getPurchaseOrderBillingSummary(
  purchaseOrderId: string,
  ctx: ServiceContext,
  options?: { includeDraftAction?: boolean },
): Promise<PurchaseOrderBillingSummary> {
  await assertApTenantModule(ctx);
  if (!canViewApProjectArea(ctx.roles) && !canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver el estado de facturación de la OC");
  }

  const po = await loadPoForBilling(purchaseOrderId, ctx);
  return summarizePurchaseOrderBilling(po, ctx, options?.includeDraftAction);
}

async function summarizePurchaseOrderBilling(
  po: BillingOrderScope,
  ctx: ServiceContext,
  includeDraftAction = false,
): Promise<PurchaseOrderBillingSummary> {
  const purchaseOrderId = po.id;
  const canReadAp = canViewApProjectArea(ctx.roles);
  const checkAutomaticDraft = includeDraftAction && canReadAp && can(ctx.roles, "EDIT", "AP");
  const automaticPrefix = buildAutoFromPoInternalNotes(purchaseOrderId);

  const invoices = await prisma.supplierInvoice.findMany({
    where: {
      ...invoicesForPurchaseOrder(ctx.tenantId, purchaseOrderId),
      documentKind: "INVOICE",
      status: { in: ["DRAFT", "ISSUED"] },
    },
    select: {
      ...billingInvoiceScopeSelect,
      id: true,
      number: true,
      documentKind: true,
      internalNotes: checkAutomaticDraft,
      subtotal: true,
      taxAmount: true,
      totalAmount: true,
      status: true,
      createdAt: true,
      payable: { select: { ...billingInvoiceScopeSelect, id: true, supplierInvoiceId: true, currency: true, originalAmount: true, paidAmount: true, creditedAmount: true, advanceAppliedAmount: true, status: true } },
      ...billingCoverageSelect,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const { receivedAmount, hasReceivedQuantity, invoicedAmount, draftReservedAmount,
    issuedInvoiceCount, draftInvoiceCount, unlinkedInvoiceCount, hasUnlinkedIssuedInvoice, openDraftInvoiceId,
    invoicedQtyByPoLine, issuedQtyByPoLine, pendingToInvoice, allReceivedAmountIssued, pendingInvoiceLineIds,
    allReceivedInvoiceLinesIssued } = purchaseOrderInvoiceCoverage(po, invoices);
  let paidAmount = new Prisma.Decimal(0);
  let allIssuedInvoicesSettled = true;
  let automaticDraftId: string | null = null;
  let hasConsolidatedInvoice = false;
  let hasIssuedConsolidatedInvoice = false;
  const sharedPayables: NonNullable<PurchaseOrderBillingSummary["sharedPayables"]> = [];

  for (const inv of invoices) {
    if (inv.payable) assertApPayableMatchesInvoice(inv.payable, inv);
    const consolidated = Boolean(inv.orderAllocations?.length);
    hasConsolidatedInvoice ||= consolidated;
    if (inv.status === "DRAFT") {
      if (checkAutomaticDraft && !automaticDraftId && inv.purchaseOrderId === purchaseOrderId &&
          inv.internalNotes?.startsWith(automaticPrefix)) {
        automaticDraftId = inv.id;
      }
      continue;
    }
    if (!isBillingPayableSettled(inv.payable)) allIssuedInvoicesSettled = false;
    if (consolidated) {
      hasIssuedConsolidatedInvoice = true;
      if (canReadAp && inv.payable && inv.payable.status !== "CANCELLED") {
        sharedPayables.push({ payableId: inv.payable.id, invoiceCode: formatSupplierInvoiceCode(inv.number) });
      }
    } else if (inv.payable && inv.payable.status !== "CANCELLED") {
      paidAmount = paidAmount.add(inv.payable.paidAmount);
    }
  }

  // D-115: a debit note opens its own obligation, including when it inherits
  // this OC only through its referenced invoice. It never adds physical coverage.
  const validatedInvoices = new Map(invoices.map(invoice => [invoice.id, invoice]));
  const debitNotes = await prisma.supplierInvoice.findMany({
    where: {
      tenantId: po.tenantId, documentKind: "DEBIT_NOTE", status: "ISSUED",
      OR: [{ purchaseOrderId }, { referencedSupplierInvoiceId: { in: [...validatedInvoices.keys()] } }],
    },
    select: {
      ...billingInvoiceScopeSelect,
      id: true, currency: true, purchaseOrderId: true, documentKind: true, status: true, totalAmount: true,
      lines: { select: { purchaseOrderLineId: true } },
      referencedSupplierInvoice: { select: {
        ...billingInvoiceScopeSelect,
        id: true, documentKind: true, status: true, purchaseOrderId: true, currency: true,
      } },
      payable: { select: { ...billingInvoiceScopeSelect, supplierInvoiceId: true, currency: true, originalAmount: true, paidAmount: true, creditedAmount: true, advanceAppliedAmount: true, status: true } },
    },
  });
  for (const note of debitNotes) {
    const parent = note.referencedSupplierInvoice;
    const invoice = parent && validatedInvoices.get(parent.id);
    if (note.tenantId !== po.tenantId || note.companyId !== po.companyId || note.projectId !== po.projectId ||
        note.supplierContactId !== po.supplierContactId || note.currency !== po.currency ||
        !parent || !invoice || parent.documentKind !== "INVOICE" || parent.status !== "ISSUED" ||
        parent.tenantId !== po.tenantId || parent.companyId !== po.companyId ||
        parent.projectId !== po.projectId || parent.supplierContactId !== po.supplierContactId || parent.currency !== po.currency) {
      throw new ServiceError("CONFLICT", "La nota de débito y su factura u orden de compra tienen relaciones inconsistentes.");
    }
    if (invoice.orderAllocations?.length) {
      const itemId = note.lines[0]?.purchaseOrderLineId;
      const sources = invoice.lines.filter(line => itemId && line.purchaseOrderLineId === itemId);
      if (!note.purchaseOrderId || note.lines.length !== 1 || sources.length !== 1 ||
          sources[0]?.purchaseOrderLine?.purchaseOrderId !== note.purchaseOrderId) {
        throw new ServiceError("CONFLICT", "La nota de débito no identifica un único renglón y orden de su factura.");
      }
      if (note.purchaseOrderId !== purchaseOrderId) continue;
    } else if (parent.purchaseOrderId !== purchaseOrderId || (note.purchaseOrderId && note.purchaseOrderId !== purchaseOrderId)) {
      throw new ServiceError("CONFLICT", "La nota de débito y su factura u orden de compra tienen relaciones inconsistentes.");
    }
    if (note.payable) assertApPayableMatchesInvoice(note.payable, note);
    if (!isBillingPayableSettled(note.payable)) allIssuedInvoicesSettled = false;
    if (note.payable && note.payable.status !== "CANCELLED") {
      paidAmount = paidAmount.add(note.payable.paidAmount);
    }
  }

  const settings = await getCompanyProcurementSettings(po.companyId, ctx);
  const matchTol = new Prisma.Decimal(settings.invoiceMatchTolerancePct);
  const lineMatches = po.lines.map((line) => ({
    ...evaluateThreeWayLineQtyMatch(
      {
        poLineId: line.id,
        description: line.description,
        orderQty: line.quantity,
        receivedQty: line.receivedQuantity,
        invoicedQty: invoicedQtyByPoLine.get(line.id) ?? new Prisma.Decimal(0),
      },
      matchTol,
    ),
    issuedQty: serializeQtyDecimal(issuedQtyByPoLine.get(line.id) ?? new Prisma.Decimal(0)),
  }));
  const matchWarningCount = lineMatches.filter((l) => l.status === "WARN").length;

  const automaticDraft = automaticDraftId && pendingInvoiceLineIds.length > 0
    ? { id: automaticDraftId, hasSavedEdits: await autoDraftHasSavedEdits(prisma, ctx.tenantId, automaticDraftId) }
    : null;

  return {
    receivedAmount: serializeMoneyDecimal(receivedAmount),
    currency: po.currency,
    invoicedAmount: serializeMoneyDecimal(invoicedAmount),
    draftReservedAmount: serializeMoneyDecimal(draftReservedAmount),
    paidAmount: serializeMoneyDecimal(paidAmount),
    hasConsolidatedInvoice,
    hasIssuedConsolidatedInvoice,
    sharedPayables,
    allIssuedInvoicesSettled: issuedInvoiceCount > 0 && allIssuedInvoicesSettled,
    allReceivedAmountIssued,
    allReceivedInvoiceLinesIssued,
    pendingToInvoice: serializeMoneyDecimal(pendingToInvoice),
    pendingInvoiceLineIds,
    hasReceivedQuantity,
    draftInvoiceCount,
    unlinkedInvoiceCount,
    hasUnlinkedIssuedInvoice,
    openDraftInvoiceId: canReadAp ? openDraftInvoiceId : null,
    draftInvoices: canReadAp ? invoices.filter(inv => inv.status === "DRAFT").map(inv => ({
      id: inv.id, code: formatSupplierInvoiceCode(inv.number), consolidated: inv.orderAllocations.length > 0,
    })) : [],
    automaticDraft,
    lineMatches,
    matchWarningCount,
  };
}

export type PurchaseOrderInvoiceDraftPreview = {
  summary: PurchaseOrderBillingSummary;
  supplierContactId: string;
  currency: string;
  /** PO header percepción rate to copy onto the invoice form ([D-112]). */
  iibbPerceptionRate: string;
  /** Líneas sugeridas (pendiente de facturar) — editables en el form, sin persistir. */
  lines: InvoiceDraftLineInput[];
};

/**
 * Previsualiza las líneas a facturar de una OC (matching a 3 vías: recibido − facturado),
 * sin crear la factura. Alimenta el botón "Traer líneas de la OC" del alta manual.
 */
export async function getPurchaseOrderInvoiceDraftPreview(
  purchaseOrderId: string,
  projectId: string,
  ctx: ServiceContext,
): Promise<PurchaseOrderInvoiceDraftPreview> {
  await assertInvoiceOrderSelection(prisma, ctx);

  const po = await loadPoForBilling(purchaseOrderId, ctx);
  if (po.projectId !== projectId) {
    throw new ServiceError("CONFLICT", "La orden de compra no pertenece a este proyecto");
  }

  const summary = await summarizePurchaseOrderBilling(po, ctx);
  const poLines = po.lines.map(toPoLineDraft);
  const receivedAmount = sumPoLinesReceivedAmount(poLines);
  const coveredQtyByPoLine = new Map(
    summary.lineMatches.map((l) => {
      // lineMatches.include draft+issued; for Traer líneas we want pending vs all reserved.
      return [l.poLineId, new Prisma.Decimal(l.invoicedQty)] as const;
    }),
  );
  const coveredAmount = new Prisma.Decimal(summary.invoicedAmount).add(
    new Prisma.Decimal(summary.draftReservedAmount),
  );
  const lines = summary.pendingInvoiceLineIds.length === 0 ? [] : buildInvoiceDraftLinesFromPo(poLines, {
    basis: "remaining",
    receivedAmount,
    invoicedAmount: coveredAmount,
    invoicedQtyByPoLine: coveredQtyByPoLine,
  });

  return {
    summary,
    supplierContactId: po.supplierContactId,
    currency: po.currency,
    iibbPerceptionRate: serializeRatePctDecimal(po.iibbPerceptionRate),
    lines,
  };
}

export async function listSupplierInvoicesByPurchaseOrder(
  purchaseOrderId: string,
  ctx: ServiceContext,
): Promise<Array<Omit<ProjectSupplierInvoiceListRow, "fxRate" | "amountArs"> & { fxRate: string; amountArs: string }>> {
  await assertApTenantModule(ctx);
  if (!canViewApProjectArea(ctx.roles) && !canViewProcurementProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver facturas de la OC");
  }

  const po = await loadPoForBilling(purchaseOrderId, ctx);

  const invoices = await prisma.supplierInvoice.findMany({
    where: {
      ...invoicesForPurchaseOrder(ctx.tenantId, purchaseOrderId),
      status: { not: "CANCELLED" },
    },
    include: {
      supplierContact: { select: { legalName: true, fantasyName: true } },
      payable: { select: { ...billingInvoiceScopeSelect, supplierInvoiceId: true, currency: true,
        id: true, status: true, originalAmount: true, paidAmount: true, creditedAmount: true, advanceAppliedAmount: true } },
      orderAllocations: orderAllocationInclude,
      lines: { select: { purchaseOrderLineId: true, purchaseOrderLine: { select: { purchaseOrderId: true } } } },
    },
    orderBy: [{ number: "asc" }, { id: "asc" }],
  });

  const canReadAp = canViewApProjectArea(ctx.roles);
  for (const invoice of invoices) {
    assertBillingInvoiceScope(invoice, po);
    if (invoice.payable) assertApPayableMatchesInvoice(invoice.payable, invoice);
  }
  return invoices.map(({ orderAllocations, ...inv }) => ({
    ...inv,
    fxRate: serializeFxRateDecimal(inv.fxRate),
    amountArs: serializeMoneyDecimal(inv.amountArs),
    subtotal: serializeMoneyDecimal(inv.subtotal),
    taxAmount: serializeMoneyDecimal(inv.taxAmount),
    iibbPerceptionRate: serializeRatePctDecimal(inv.iibbPerceptionRate),
    iibbPerceptionAmount: serializeMoneyDecimal(inv.iibbPerceptionAmount),
    totalAmount: serializeMoneyDecimal(inv.totalAmount),
    code: `${inv.documentKind === "CREDIT_NOTE" ? "NC" : inv.documentKind === "DEBIT_NOTE" ? "ND" : "FP"}-${String(inv.number).padStart(5, "0")}`,
    supplierName: inv.supplierContact.fantasyName ?? inv.supplierContact.legalName,
    subcontractCertificationCode: null,
    subcontractId: null,
    payable: canReadAp && inv.payable ? {
      id: inv.payable.id,
      status: inv.payable.status,
      balanceDue: serializeMoneyDecimal(outstandingPayableBalance(inv.payable)),
    } : null,
    ...classFieldsForSupplierInvoice({
      projectId: inv.projectId,
      purchaseOrderId: inv.purchaseOrderId,
      hasPoLineLink: Boolean(orderAllocations?.length) || inv.lines.some((l) => Boolean(l.purchaseOrderLineId)),
      subcontractCertificationId: inv.subcontractCertificationId,
    }),
  }));
}

export async function getSupplierInvoicePurchaseOrderWarnings(
  supplierInvoiceId: string,
  ctx: ServiceContext,
): Promise<string[]> {
  await assertApTenantModule(ctx);
  if (!canViewApProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver la factura");
  }

  const inv = await prisma.supplierInvoice.findUnique({
    where: { id: supplierInvoiceId },
    select: {
      tenantId: true,
      companyId: true,
      projectId: true,
      purchaseOrderId: true,
      subtotal: true,
      taxAmount: true,
      totalAmount: true,
      currency: true,
      supplierContactId: true,
      status: true,
      documentKind: true,
      lines: { select: { purchaseOrderLineId: true, quantity: true, description: true } },
    },
  });
  if (!inv) throw new ServiceError("NOT_FOUND", "Factura no encontrada");
  if (inv.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(inv.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a la empresa activa");
  }
  await requireProjectAccessIfPresent(inv.projectId, ctx);
  if (!inv.purchaseOrderId || inv.status === "CANCELLED") return [];

  const po = await loadPoForBilling(inv.purchaseOrderId, ctx);
  assertBillingInvoiceScope(inv, po);
  if (inv.documentKind !== "INVOICE") return [];

  const warnings: string[] = [];
  if (inv.lines.some((line) => !line.purchaseOrderLineId)) {
    warnings.push("Hay líneas sin vínculo con un ítem de la OC. El importe figura en la facturación, pero esas cantidades no se concilian por línea. Revisá los comprobantes antes de generar otra factura.");
  }
  const receivedAmount = sumPoLinesReceivedAmount(po.lines.map(toPoLineDraft));

  const settings = await getCompanyProcurementSettings(po.companyId, ctx);
  const matchTol = new Prisma.Decimal(settings.invoiceMatchTolerancePct);

  // Compare neto+IVA to received (lineTotal sum); exclude IIBB percepción ([D-112]).
  const invoiceGoodsTax = inv.subtotal.plus(inv.taxAmount);
  if (
    inv.currency === po.currency &&
    invoiceExceedsReceivedWithTolerance(invoiceGoodsTax, receivedAmount, matchTol) &&
    (receivedAmount.greaterThan(0) || invoiceGoodsTax.greaterThan(0))
  ) {
    warnings.push(
      `El neto+IVA de la factura (${invoiceGoodsTax.toFixed(2)}) supera el valor recibido acumulado de la OC (${receivedAmount.toFixed(2)})` +
        (matchTol.greaterThan(0) ? ` más tolerancia ${matchTol.toFixed(2)}%.` : "."),
    );
  }

  // Per-line qty using this invoice's lines + other ISSUED invoices on same PO
  const otherIssued = await prisma.supplierInvoice.findMany({
    where: {
      ...invoicesForPurchaseOrder(ctx.tenantId, po.id),
      status: "ISSUED",
      documentKind: "INVOICE",
      id: { not: supplierInvoiceId },
    },
    select: { ...billingCoverageSelect, subtotal: true, taxAmount: true },
  });
  const invoicedQtyByPoLine = new Map<string, Prisma.Decimal>();
  for (const other of otherIssued) {
    assertBillingInvoiceScope(other, po);
    for (const line of coverageForOrder(other, po.id).lines) {
      if (!line.purchaseOrderLineId) continue;
      const prev = invoicedQtyByPoLine.get(line.purchaseOrderLineId) ?? new Prisma.Decimal(0);
      invoicedQtyByPoLine.set(line.purchaseOrderLineId, prev.add(line.quantity));
    }
  }
  for (const line of inv.lines) {
    if (!line.purchaseOrderLineId) continue;
    const prev = invoicedQtyByPoLine.get(line.purchaseOrderLineId) ?? new Prisma.Decimal(0);
    invoicedQtyByPoLine.set(line.purchaseOrderLineId, prev.add(line.quantity));
  }

  for (const poLine of po.lines) {
    const match = evaluateThreeWayLineQtyMatch(
      {
        poLineId: poLine.id,
        description: poLine.description,
        orderQty: poLine.quantity,
        receivedQty: poLine.receivedQuantity,
        invoicedQty: invoicedQtyByPoLine.get(poLine.id) ?? new Prisma.Decimal(0),
      },
      matchTol,
    );
    if (match.message) warnings.push(match.message);
  }

  if (po.supplierContactId !== inv.supplierContactId) {
    warnings.push("El proveedor de la factura no coincide con el de la orden de compra.");
  }

  if (po.currency !== inv.currency) {
    warnings.push("La moneda de la factura no coincide con la de la orden de compra.");
  }

  return warnings;
}

/** Minimal PO code lookup for AP screens (no PROCUREMENT view required). */
export async function getPurchaseOrderCodeForApLink(
  purchaseOrderId: string,
  ctx: ServiceContext,
): Promise<string | null> {
  await assertApTenantModule(ctx);
  if (!canViewApProjectArea(ctx.roles) && !canViewProcurementProjectArea(ctx.roles)) {
    return null;
  }
  const po = await prisma.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    select: { tenantId: true, companyId: true, projectId: true, number: true },
  });
  if (!po || po.tenantId !== ctx.tenantId || isCrossCompany(po.companyId, ctx)) return null;
  await requireProjectAccess(po.projectId, ctx);
  return `OC-${String(po.number).padStart(3, "0")}`;
}

export async function createSupplierInvoiceDraftFromPurchaseOrder(
  input: CreateSupplierInvoiceFromPurchaseOrderInput,
  ctx: ServiceContext,
  options?: {
    /**
     * [D-108] Trusted path after receipt confirm under company policy.
     * Skips EDIT AP gate so warehouse can confirm while Finance emits later.
     */
    asSystemFromReceiptPolicy?: boolean;
    /** A panel may only refresh the automatic draft it displayed. Null means it offered a new one. */
    expectedAutoDraftId?: string | null;
  },
): Promise<SupplierInvoiceView> {
  await assertApTenantModule(ctx);
  if (!options?.asSystemFromReceiptPolicy && !can(ctx.roles, "EDIT", "AP")) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para crear facturas de proveedor");
  }

  await assertProjectAllowsOperationalMutation(input.projectId, ctx);

  return prisma.$transaction(async (tx) => {
    await lockProjectForOperationalMutation(tx, input.projectId, ctx);
    if (!options?.asSystemFromReceiptPolicy) await assertInvoiceOrderSelection(tx, ctx);
    // Panel and receipt triggers serialize before reading coverage, then write in the same TX.
    await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${input.purchaseOrderId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
    const po = await loadPoForBilling(input.purchaseOrderId, ctx, tx);
    if (po.projectId !== input.projectId) {
      throw new ServiceError("CONFLICT", "La orden de compra no pertenece a este proyecto");
    }
    if (!PO_INVOICE_LINKABLE_STATUSES.includes(po.status as (typeof PO_INVOICE_LINKABLE_STATUSES)[number])) {
      throw new ServiceError(
        "CONFLICT",
        "Solo se puede facturar desde órdenes de compra emitidas o con recepción",
      );
    }

    const internalNotes = buildAutoFromPoInternalNotes(input.purchaseOrderId, input.purchaseReceiptId);
    const autoFromPoPrefix = buildAutoFromPoInternalNotes(input.purchaseOrderId);
    // Idempotent across PO-panel key vs receipt-scoped key ([D-108] duplicate draft).
    const existingDraft = await tx.supplierInvoice.findFirst({
      where: {
        tenantId: ctx.tenantId,
        purchaseOrderId: input.purchaseOrderId,
        status: "DRAFT",
        documentKind: "INVOICE",
        internalNotes: { startsWith: autoFromPoPrefix },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: {
        lines: { orderBy: { sortOrder: "asc" } },
        supplierContact: { select: { legalName: true, fantasyName: true } },
      },
    });

    if (options?.expectedAutoDraftId !== undefined && options.expectedAutoDraftId !== (existingDraft?.id ?? null)) {
      throw new ServiceError("CONFLICT", "Cambió el borrador de la orden. Revisá la facturación antes de continuar.");
    }
    if (existingDraft) {
      assertBillingInvoiceScope(existingDraft, po);
      if (existingDraft.currency !== po.currency) {
        throw new ServiceError("CONFLICT", "El borrador cambió de moneda y no se puede actualizar automáticamente con precios de la OC. Completá sus líneas manualmente.");
      }
    }

    let receiptQuantities: Map<string, string> | undefined;
    if (input.purchaseReceiptId) {
      const receipt = await tx.purchaseReceipt.findUnique({
        where: { id: input.purchaseReceiptId },
        include: { lines: true },
      });
      if (!receipt) throw new ServiceError("NOT_FOUND", "Recepción no encontrada");
      if (receipt.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
      if (receipt.purchaseOrderId !== input.purchaseOrderId) {
        throw new ServiceError("CONFLICT", "La recepción no pertenece a esta orden de compra");
      }
      if (receipt.companyId !== po.companyId || receipt.projectId !== po.projectId ||
          receipt.lines.some((line) => !po.lines.some((poLine) => poLine.id === line.purchaseOrderLineId))) {
        throw new ServiceError("CONFLICT", "La recepción y la orden de compra tienen relaciones inconsistentes.");
      }
      if (receipt.status !== "CONFIRMED") {
        throw new ServiceError("CONFLICT", "Solo se puede facturar desde recepciones confirmadas");
      }
      receiptQuantities = new Map();
      for (const line of receipt.lines) {
        const previous = new Prisma.Decimal(receiptQuantities.get(line.purchaseOrderLineId) ?? "0");
        receiptQuantities.set(line.purchaseOrderLineId, serializeQtyDecimal(previous.add(line.quantityReceived)));
      }
    }

    const poLines = po.lines.map(toPoLineDraft);
    const orderReceivedAmount = sumPoLinesReceivedAmount(poLines);
    // Exclude the open auto-draft from reservations so a later receipt can refresh its lines.
    const { coveredQtyByPoLine, amount, hasUnlinkedInvoice } = await loadInvoiceDraftCoverage(
      po, existingDraft?.id ?? null, tx,
    );
    if (hasUnlinkedInvoice && serializeMoneyDecimal(computePendingToInvoiceAmount(orderReceivedAmount, amount)) === "0.00") {
      throw new ServiceError(
        "CONFLICT",
        "Las facturas sin vínculo a un renglón ya cubren el importe recibido. Revisá sus comprobantes antes de preparar otro borrador.",
      );
    }

    if (receiptQuantities) {
      receiptQuantities = clampReceiptQuantitiesToPendingInvoice(
        receiptQuantities,
        poLines,
        coveredQtyByPoLine,
      );
    }

    const receivedAmount = receiptQuantities
      ? poLines.reduce((acc, line) => {
          const qty = receiptQuantities!.get(line.id);
          if (!qty) return acc;
          const orderQty = new Prisma.Decimal(line.orderQuantity);
          const lineTotal = new Prisma.Decimal(line.lineTotal);
          if (orderQty.lessThanOrEqualTo(0)) return acc;
          return acc.add(lineTotal.mul(new Prisma.Decimal(qty)).div(orderQty));
        }, new Prisma.Decimal(0))
      : orderReceivedAmount;

    if (receivedAmount.lessThanOrEqualTo(0)) {
      if (existingDraft) {
        return serializeSupplierInvoice({ ...existingDraft, subcontractCertification: null });
      }
      throw new ServiceError(
        "CONFLICT",
        input.purchaseReceiptId
          ? "La recepción no tiene cantidades pendientes de facturar (ya facturadas o sin recibir)"
          : "La orden de compra no tiene cantidades recibidas para facturar",
      );
    }

    const coveredMoney = poLines.reduce((acc, line) => {
      const coveredQty = coveredQtyByPoLine.get(line.id);
      if (!coveredQty || coveredQty.lessThanOrEqualTo(0)) return acc;
      const orderQty = new Prisma.Decimal(line.orderQuantity);
      const lineTotal = new Prisma.Decimal(line.lineTotal);
      if (orderQty.lessThanOrEqualTo(0)) return acc;
      return acc.add(lineTotal.mul(coveredQty).div(orderQty));
    }, new Prisma.Decimal(0));

    // Receipt path (new draft): quantities already clamped to pending.
    // Refresh of an open auto-draft: rebuild full per-line remaining vs other docs.
    const draftLines = existingDraft
      ? buildInvoiceDraftLinesFromPo(poLines, {
          basis: "remaining",
          receivedAmount: orderReceivedAmount,
          invoicedAmount: coveredMoney,
          invoicedQtyByPoLine: coveredQtyByPoLine,
        })
      : buildInvoiceDraftLinesFromPo(poLines, {
          basis: input.purchaseReceiptId
            ? "received"
            : coveredMoney.greaterThan(0)
              ? "remaining"
              : (input.basis ?? "received"),
          receiptQuantities,
          receivedAmount: orderReceivedAmount,
          invoicedAmount: coveredMoney,
          invoicedQtyByPoLine: coveredQtyByPoLine,
        });

    if (draftLines.length === 0) {
      if (existingDraft) {
        return serializeSupplierInvoice({ ...existingDraft, subcontractCertification: null });
      }
      throw new ServiceError("CONFLICT", "No hay líneas pendientes de facturación para esta OC");
    }

    if (existingDraft) {
      await syncAutoFromPoDraftLines(tx, {
        draftId: existingDraft.id,
        tenantId: existingDraft.tenantId,
        existingLines: existingDraft.lines,
        draftLines,
        invoiceLetter: existingDraft.invoiceLetter,
        actorUserId: ctx.actorUserId,
        internalNotes,
      });
      const refreshed = await tx.supplierInvoice.findUniqueOrThrow({
        where: { id: existingDraft.id },
        include: {
          lines: { orderBy: { sortOrder: "asc" } },
          supplierContact: { select: { legalName: true, fantasyName: true } },
        },
      });
      return serializeSupplierInvoice({
        ...refreshed,
        subcontractCertification: null,
      });
    }

    const suggestedLetter = await resolveSuggestedApInvoiceLetter({
      companyId: po.companyId,
      supplierContactId: po.supplierContactId,
      tenantId: ctx.tenantId,
    });
    const zeroTax = suggestedLetter === "C" || suggestedLetter === "E";

    return createSupplierInvoice(
      {
        projectId: input.projectId,
        supplierContactId: po.supplierContactId,
        issueDate: toIsoDateInTimeZone(),
        dueDate: defaultDueDate(),
        currency: po.currency,
        fxRate: po.fxRate != null ? serializeFxRateDecimal(po.fxRate) : undefined,
        invoiceLetter: suggestedLetter,
        iibbPerceptionRate: serializeRatePctDecimal(po.iibbPerceptionRate),
        purchaseOrderId: input.purchaseOrderId,
        internalNotes,
        notes: input.purchaseReceiptId
          ? `Generada desde recepción vinculada a ${po.number}`
          : `Generada desde OC-${String(po.number).padStart(3, "0")}`,
        lines: draftLines.map((l, i) => ({
          ...l,
          discountPct: l.discountPct,
          // Monotributo/Exento → Factura C: OC often has 21%; force 0 so DRAFT/issue stay consistent ([D-084]).
          taxRate: zeroTax ? "0" : l.taxRate,
          sortOrder: i,
        })),
      },
      { ...ctx, companyId: po.companyId },
      options?.asSystemFromReceiptPolicy
        ? { tx, bypassApMutateGate: true, trustedSystemPath: "receipt-auto-draft" }
        : { tx },
    );
  }, { maxWait: 10_000, timeout: 30_000 });
}

/** ISSUED and DRAFT coverage, excluding the auto-draft being refreshed. */
async function loadInvoiceDraftCoverage(
  po: BillingOrderScope,
  excludeDraftId: string | null,
  db: Prisma.TransactionClient = prisma,
) {
  const invoices = await db.supplierInvoice.findMany({
    where: {
      ...invoicesForPurchaseOrder(po.tenantId, po.id),
      documentKind: "INVOICE",
      status: { in: ["DRAFT", "ISSUED"] },
      ...(excludeDraftId ? { id: { not: excludeDraftId } } : {}),
    },
    select: {
      ...billingInvoiceScopeSelect,
      ...billingCoverageSelect, subtotal: true, taxAmount: true,
    },
  });
  const coveredQtyByPoLine = new Map<string, Prisma.Decimal>();
  let amount = new Prisma.Decimal(0);
  let hasUnlinkedInvoice = false;
  for (const inv of invoices) {
    assertBillingInvoiceScope(inv, po);
    assertComparableBillingCurrency(inv.currency, po.currency);
    const coverage = coverageForOrder(inv, po.id);
    amount = amount.add(coverage.amount);
    for (const line of coverage.lines) {
      if (!line.purchaseOrderLineId) {
        hasUnlinkedInvoice = true;
        continue;
      }
      const prev = coveredQtyByPoLine.get(line.purchaseOrderLineId) ?? new Prisma.Decimal(0);
      coveredQtyByPoLine.set(line.purchaseOrderLineId, prev.add(line.quantity));
    }
  }
  return { coveredQtyByPoLine, amount, hasUnlinkedInvoice };
}

function autoDraftLinesAlreadyCover(
  existingLines: Array<{ purchaseOrderLineId: string | null; quantity: Prisma.Decimal }>,
  targets: InvoiceDraftLineInput[],
): boolean {
  const byPo = new Map<string, Prisma.Decimal>();
  for (const l of existingLines) {
    if (!l.purchaseOrderLineId || byPo.has(l.purchaseOrderLineId)) return false;
    byPo.set(l.purchaseOrderLineId, l.quantity);
  }
  if (byPo.size !== targets.length) return false;
  for (const t of targets) {
    if (!t.purchaseOrderLineId) return false;
    if (!byPo.get(t.purchaseOrderLineId)?.equals(t.quantity)) return false;
  }
  return true;
}

/** D-145. The read hints are advisory. Repeat this check under lock before replacing any lines. */
async function autoDraftHasSavedEdits(db: Prisma.TransactionClient, tenantId: string, draftId: string): Promise<boolean> {
  const edit = await db.auditLog.findFirst({
    where: { tenantId, entityType: "SupplierInvoice", entityId: draftId, action: "supplier_invoice.updated" },
    select: { id: true },
  });
  return Boolean(edit);
}

/**
 * Refresh an open auto-from-PO DRAFT so later receipts / Registrar factura do not
 * leave under-covered lines ([D-108] idempotent hit).
 */
async function syncAutoFromPoDraftLines(tx: Prisma.TransactionClient, params: {
  draftId: string;
  tenantId: string;
  existingLines: Array<{ purchaseOrderLineId: string | null; quantity: Prisma.Decimal }>;
  draftLines: InvoiceDraftLineInput[];
  invoiceLetter: string | null;
  actorUserId: string;
  internalNotes: string;
}): Promise<void> {
  if (autoDraftLinesAlreadyCover(params.existingLines, params.draftLines)) {
    return;
  }

  if (await autoDraftHasSavedEdits(tx, params.tenantId, params.draftId)) {
    throw new ServiceError(
      "CONFLICT",
      "El borrador ya tiene ediciones guardadas. Abrí Completar factura y agregá las cantidades nuevas manualmente.",
    );
  }

  const forceZeroTax = params.invoiceLetter === "C" || params.invoiceLetter === "E";

  const claim = await tx.supplierInvoice.updateMany({
    where: { id: params.draftId, status: "DRAFT" },
    data: {
      internalNotes: params.internalNotes,
      updatedBy: params.actorUserId,
    },
  });
  if (claim.count !== 1) {
    throw new ServiceError("CONFLICT", "La factura ya no está en borrador");
  }

  await tx.supplierInvoiceLine.deleteMany({ where: { invoiceId: params.draftId } });
  for (let i = 0; i < params.draftLines.length; i++) {
    const line = params.draftLines[i]!;
    const qty = new Prisma.Decimal(line.quantity);
    const price = new Prisma.Decimal(line.unitPrice);
    const rate = new Prisma.Decimal(forceZeroTax ? "0" : line.taxRate);
    const money = resolveInvoiceLineMoney({
      quantity: qty,
      unitPrice: price,
      taxRate: rate,
      discountPct: parseDiscountPct(line.discountPct),
      pricesIncludeTax: false,
    });
    await tx.supplierInvoiceLine.create({
      data: {
        invoiceId: params.draftId,
        description: line.description,
        quantity: qty,
        unitPrice: money.unitPriceNet,
        taxRate: rate,
        discountPct: parseDiscountPct(line.discountPct),
        lineSubtotal: money.lineSubtotal,
        lineTax: money.lineTax,
        lineTotal: money.lineTotal,
        wbsNodeId: line.wbsNodeId ?? null,
        purchaseOrderLineId: line.purchaseOrderLineId ?? null,
        costAnalysisLineId: line.costAnalysisLineId ?? null,
        costType: (line.costType as "MATERIAL" | "LABOR" | "EQUIPMENT" | "SUBCONTRACT" | "OTHER") ?? "MATERIAL",
        sortOrder: i,
      },
    });
  }
  await recalcSupplierInvoiceTotals(tx, params.draftId);

}
