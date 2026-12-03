import { assertAllocationOrigins, assertConsolidatedCoverage, assertOrderAllocationModules, assertReceiptCoverage, assertRemainingSharedCoverage, assertPerceptionTotal, assertReviewedIssueVersion, lockBillingOrders, orderAllocationInclude, type OrderPerception } from "./invoice-order-allocations";
import { reviewedFiscalReference } from "./intake-fiscal-reference";
import { Prisma, prisma, SupplierInvoice, type CostCategory } from "@bloqer/database";
import { DEFAULT_IIBB_PERCEPTION_RATE_PCT } from "@bloqer/domain";
import { americasCurrencyCodeSchema, createSupplierInvoiceSchema, updateSupplierInvoiceSchema, type CreateSupplierInvoiceInput, type UpdateSupplierInvoiceInput } from "@bloqer/validators";
import { parseApInput, requireApCancellationReason } from "./ap-input";
import { apInvoiceParents, apInvoiceLineParents, assertApInvoiceLineParents, assertApReadRoot, assertApInvoiceParents, assertApPayeeInTransaction, assertApPayableMatchesInvoice, assertApTransactionModules, stripApParents } from "./ap-integrity";
import { auditAp } from "./ap-audit";
import { assertInvoiceLetterOnIssue } from "../finance/invoice-letter-guards";
import { assertInvoiceLetterTaxConsistencyOnIssue } from "../finance/invoice-letter-tax-guards";
import { assertNonnegativeInvoiceTaxes } from "../finance/invoice-tax-guards";
import { resolveSuggestedApInvoiceLetter } from "../finance/resolve-suggested-invoice-letter";
import { assertApTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { isCrossCompany } from "../company-scope";
import { ServiceContext, ServiceError } from "../types";
import { assertCanCancelSupplierInvoice } from "./supplier-invoice-cancel-guards";
import { supplierInvoiceListStatusWhere } from "./supplier-invoice-list-status";
import { assertOptimisticRowUpdate } from "../finance/optimistic-lock";
import {
  computeObligationBalanceDue,
  normalizeObligationBalanceDue,
  outstandingPayableBalance,
} from "../finance/obligation-balance";
import { resolvePagination } from "../finance/pagination";
import { canMutateApForScope, canViewApProjectArea, canViewCompanyAp } from "./ap-access";
import { assertReplacementCanIssue, invoiceReplacementLink, replacementLinkSelect } from "./supplier-invoice-replacement-guards";
import { notifyPayableReadyToPay } from "./ap-notifications.service";
import { calcLine, recalcSupplierInvoiceTotals } from "./supplier-invoice-calc.service";
import { indexStoredDocumentLines, resolveInvoiceLineMoney, parseDiscountPct } from "../finance/invoice-line-money";
import { assertProjectAllowsOperationalMutation, lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { requireProjectAccess, requireProjectAccessIfPresent } from "../security/access";

import { computeDocumentFxAmounts } from "../finance/fx-amount.service";
import { serializeFxRateDecimal, serializeMoneyDecimal, serializeQtyDecimal, serializeRatePctDecimal, serializeUnitPriceDecimal } from "../finance/money-decimal";
import { getCompanyProcurementSettingsForProject } from "../procurement/company-procurement-settings.service";
import { assertProjectApDirectSpendAllowed } from "../procurement/procurement-policy.service";
import { assertCostAnalysisLineForWbs, assertWbsLineForProject, assertPurchaseOrderRelations, procurementOrderParentScopeInclude } from "../procurement/procurement-wbs";
import { loadWbsDominantCostTypes, resolveLineCostType } from "../cost-control/cost-type";
import { ensureDraftJournalFromSupplierInvoice } from "../accounting/accounting-auto-draft.service";
import { ensureDraftJournalsFromInvoiceAdvances } from "../accounting/supplier-advance-journal.service";
import { applySupplierAdvancesAtIssue, releaseSupplierAdvancesOnInvoiceCancel } from "./supplier-advance-application";
import {
  assertJournalAllowsOperationalCancel,
  cancelDraftJournalOnOperationalCancel,
} from "../accounting/accounting-cancel-sync.service";
import { assertApInvoicePayee } from "../contact/assert-contact-role";
import {
  classFieldsForSupplierInvoice,
  parseSupplierInvoiceClassFilter,
  supplierInvoiceClassWhere,
  type FinancialClassFields,
} from "../finance/document-class.service";
import {
  looksLikeGeneratedFromPurchaseOrderNotes,
  parseAutoFromPoPurchaseOrderId,
  isSupplierInvoiceLockedFromPurchaseOrder,
} from "./supplier-invoice-from-po-pure";

import { PO_INVOICE_LINKABLE_STATUSES } from "../procurement/procurement-constants";

/**
 * Drafts created from OC/receipt (`bloqer:auto-from-po:…`) must keep the PO header.
 * Clearing it orphans Pendientes ("Recibida sin factura") and breaks 3-way coverage.
 */
function assertAutoFromPoKeepsPurchaseOrderLink(params: {
  internalNotes: string | null;
  notes: string | null;
  nextPurchaseOrderId: string | null | undefined;
  existingPurchaseOrderId: string | null;
  action: "update" | "issue";
}): void {
  const autoPoId = parseAutoFromPoPurchaseOrderId(params.internalNotes);
  const legacyFromOc =
    !autoPoId && looksLikeGeneratedFromPurchaseOrderNotes(params.notes);

  if (!autoPoId && !legacyFromOc) return;

  if (params.action === "update" && params.nextPurchaseOrderId === null) {
    throw new ServiceError(
      "CONFLICT",
      "Esta factura se generó desde una orden de compra. No se puede pasar a costo directo: mantené la OC o anulá el borrador.",
    );
  }

  if (params.action === "issue") {
    const poId = params.existingPurchaseOrderId;
    if (!poId) {
      throw new ServiceError(
        "CONFLICT",
        "Esta factura se generó desde una OC pero perdió el vínculo. Revinculá la orden de compra antes de emitir.",
      );
    }
    if (autoPoId && poId !== autoPoId) {
      throw new ServiceError(
        "CONFLICT",
        "La orden de compra vinculada no coincide con la OC de origen del borrador automático.",
      );
    }
  }

  if (
    params.action === "update" &&
    autoPoId &&
    params.nextPurchaseOrderId !== undefined &&
    params.nextPurchaseOrderId !== null &&
    params.nextPurchaseOrderId !== autoPoId
  ) {
    throw new ServiceError(
      "CONFLICT",
      "No se puede cambiar la OC de un borrador generado automáticamente. Anulá y regenerá desde la orden correcta.",
    );
  }
}

export async function resolveInvoiceLineCostTypes(
  lines: Array<{
    costType?: CostCategory | null;
    purchaseOrderLineId?: string | null;
    costAnalysisLineId?: string | null;
    wbsNodeId?: string | null;
  }>,
  tenantId?: string,
): Promise<CostCategory[]> {
  const poIds = [
    ...new Set(lines.map((l) => l.purchaseOrderLineId).filter((id): id is string => Boolean(id))),
  ];
  const poCostById = new Map<string, CostCategory>();
  if (poIds.length > 0) {
    const poLines = await prisma.purchaseOrderLine.findMany({
      where: { id: { in: poIds } },
      select: { id: true, costType: true },
    });
    for (const pl of poLines) {
      if (pl.costType) poCostById.set(pl.id, pl.costType);
    }
  }
  const apuIds = [
    ...new Set(lines.map((l) => l.costAnalysisLineId).filter((id): id is string => Boolean(id))),
  ];
  const apuCategoryById = new Map<string, CostCategory>();
  if (apuIds.length > 0 && tenantId) {
    const apuLines = await prisma.costAnalysisLine.findMany({
      where: { id: { in: apuIds }, budget: { tenantId } },
      select: { id: true, category: true },
    });
    for (const al of apuLines) {
      apuCategoryById.set(al.id, al.category);
    }
  }
  // APU-derived dominant CostCategory used when neither the caller nor the OC
  // line provide a costType. Requires tenantId because we cross project boundaries
  // for the WBS lookup.
  const wbsIdsNeedingDominant = tenantId
    ? Array.from(
        new Set(
          lines
            .filter(
              (l) =>
                !l.costType &&
                !(l.costAnalysisLineId && apuCategoryById.has(l.costAnalysisLineId)) &&
                !(l.purchaseOrderLineId && poCostById.has(l.purchaseOrderLineId)) &&
                l.wbsNodeId,
            )
            .map((l) => l.wbsNodeId!),
        ),
      )
    : [];
  const wbsDominant =
    wbsIdsNeedingDominant.length > 0 && tenantId
      ? await loadWbsDominantCostTypes(wbsIdsNeedingDominant, tenantId)
      : new Map<string, CostCategory | null>();

  return lines.map((line) => {
    const fromPo = line.purchaseOrderLineId
      ? (poCostById.get(line.purchaseOrderLineId) ?? null)
      : null;
    const fromApu = line.costAnalysisLineId
      ? (apuCategoryById.get(line.costAnalysisLineId) ?? null)
      : null;
    return resolveLineCostType({
      costType: line.costType ?? null,
      apuCategory: fromApu ?? fromPo,
      wbsDominantCostType: line.wbsNodeId ? wbsDominant.get(line.wbsNodeId) ?? null : null,
    });
  });
}

/** Shared with registerApExpense — OC must be confirmed (or later receipt states) before AP link. */
export function assertPurchaseOrderLinkableForAp(status: string): void {
  if (status === "CANCELLED") {
    throw new ServiceError("CONFLICT", "No se puede vincular a una orden de compra anulada");
  }
  if (!PO_INVOICE_LINKABLE_STATUSES.includes(status as (typeof PO_INVOICE_LINKABLE_STATUSES)[number])) {
    throw new ServiceError(
      "CONFLICT",
      "La orden debe estar confirmada al proveedor antes de vincular una factura",
    );
  }
}

// ─── View types ───────────────────────────────────────────────────────────────

export type SupplierInvoiceLineView = {
  id: string;
  invoiceId: string;
  wbsNodeId: string | null;
  purchaseOrderLineId: string | null;
  costAnalysisLineId: string | null;
  costType: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  taxRate: string;
  discountPct: string;
  lineSubtotal: string;
  lineTax: string;
  lineTotal: string;
  sortOrder: number;
};

export type SupplierInvoiceView = Omit<
  SupplierInvoice,
  "subtotal" | "taxAmount" | "totalAmount" | "iibbPerceptionRate" | "iibbPerceptionAmount" | "fxRate" | "amountArs"
> & {
  fxRate: string;
  amountArs: string;
  subtotal: string;
  taxAmount: string;
  iibbPerceptionRate: string;
  iibbPerceptionAmount: string;
  totalAmount: string;
  code: string;
  lines: SupplierInvoiceLineView[];
  supplierName: string;
  subcontractCertificationCode: string | null;
  subcontractId: string | null;
} & FinancialClassFields;

/** Payable snapshot for invoice lists (payment status lives on Payable, not the document). */
export type SupplierInvoiceListPayable = {
  id: string;
  status: string;
  balanceDue: string;
} | null;

// ─── Guard ────────────────────────────────────────────────────────────────────

/** [D-055] Project invoices require WBS on every line; corporate invoices must not carry WBS. */
export async function assertSupplierInvoiceLinesWbs(
  projectId: string | null,
  lines: Array<{ wbsNodeId?: string | null }>,
  tenantId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  if (!projectId) {
    for (const line of lines) {
      if (line.wbsNodeId) {
        throw new ServiceError(
          "CONFLICT",
          "Las facturas corporativas (sin proyecto) no llevan partida EDT",
        );
      }
    }
    return;
  }
  for (const line of lines) {
    if (!line.wbsNodeId) {
      throw new ServiceError(
        "VALIDATION",
        "Cada línea de factura de proyecto debe imputar a una partida EDT",
      );
    }
    await assertWbsLineForProject(line.wbsNodeId, projectId, tenantId, { db });
  }
}

/**
 * [D-110] When a line references an APU, it must belong to the line's WBS ITEM.
 * Corporate invoices cannot carry costAnalysisLineId.
 */
export async function assertSupplierInvoiceLinesApu(
  projectId: string | null,
  lines: Array<{ costAnalysisLineId?: string | null; wbsNodeId?: string | null }>,
  tenantId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  for (const line of lines) {
    if (!line.costAnalysisLineId) continue;
    if (!projectId) {
      throw new ServiceError(
        "CONFLICT",
        "Las facturas corporativas (sin proyecto) no llevan insumo APU",
      );
    }
    if (!line.wbsNodeId) {
      throw new ServiceError(
        "VALIDATION",
        "El insumo APU requiere una partida EDT en la misma línea",
      );
    }
    await assertCostAnalysisLineForWbs(line.costAnalysisLineId, line.wbsNodeId, tenantId, { db });
  }
}

/** D-066: auto-generated lines must retain an explicit source, never infer it from amounts/text. */
function assertAutomaticInvoiceLineLinks(
  invoice: { internalNotes: string | null; notes: string | null },
  lines: Array<{ purchaseOrderLineId?: string | null }>,
): void {
  if (
    isSupplierInvoiceLockedFromPurchaseOrder(invoice.internalNotes, invoice.notes) &&
    lines.some((line) => !line.purchaseOrderLineId)
  ) {
    throw new ServiceError(
      "CONFLICT",
      "Las líneas de una factura generada desde OC deben conservar su vínculo con la línea de origen. Revisá la factura antes de guardar o emitir; no se vinculan líneas por descripción o importe.",
    );
  }
}

/**
 * [D-066] When a line references a PO line, it must belong to the linked OC (same tenant/project).
 * Corporate invoices cannot carry purchaseOrderLineId.
 */
export async function assertSupplierInvoiceLinesPoLink(
  projectId: string | null,
  purchaseOrderId: string | null | undefined,
  lines: Array<{ purchaseOrderLineId?: string | null; wbsNodeId?: string | null }>,
  tenantId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  const hasPoLineRef = lines.some((l) => l.purchaseOrderLineId);
  if (!hasPoLineRef) return;

  if (!projectId) {
    throw new ServiceError(
      "CONFLICT",
      "Las facturas corporativas no pueden vincular líneas a una orden de compra",
    );
  }
  if (!purchaseOrderId) {
    throw new ServiceError(
      "CONFLICT",
      "Para vincular líneas a OC, la factura debe tener orden de compra",
    );
  }

  const po = await db.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    select: {
      id: true,
      tenantId: true,
      projectId: true,
      lines: { select: { id: true, wbsNodeId: true } },
    },
  });
  if (!po) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  if (po.tenantId !== tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (po.projectId !== projectId) {
    throw new ServiceError("CONFLICT", "La orden de compra no pertenece al mismo proyecto");
  }

  const poLineById = new Map(po.lines.map((l) => [l.id, l]));
  for (const line of lines) {
    if (!line.purchaseOrderLineId) continue;
    const poLine = poLineById.get(line.purchaseOrderLineId);
    if (!poLine) {
      throw new ServiceError(
        "CONFLICT",
        "La línea de OC no pertenece a la orden de compra vinculada",
      );
    }
    if (line.wbsNodeId && poLine.wbsNodeId && line.wbsNodeId !== poLine.wbsNodeId) {
      throw new ServiceError(
        "CONFLICT",
        "La partida EDT de la línea no coincide con la de la línea de OC",
      );
    }
  }
}

/** The linked OC is a financial parent, including for manual invoices without line links. */
export async function assertInvoicePurchaseOrderScope(
  invoice: { purchaseOrderId?: string | null; tenantId: string; companyId: string; projectId: string | null; supplierContactId: string; currency: string },
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  if (!invoice.purchaseOrderId) return;
  const po = await db.purchaseOrder.findUnique({ where: { id: invoice.purchaseOrderId }, include: procurementOrderParentScopeInclude });
  if (!po) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
  if (po.tenantId !== invoice.tenantId || po.companyId !== invoice.companyId) {
    throw new ServiceError("FORBIDDEN", "La orden de compra no pertenece a la empresa de la factura");
  }
  if (!invoice.projectId || po.projectId !== invoice.projectId || po.supplierContactId !== invoice.supplierContactId || po.currency !== invoice.currency) {
    throw new ServiceError("CONFLICT", "La orden y la factura deben corresponder a la misma obra, proveedor y moneda");
  }
  assertPurchaseOrderLinkableForAp(po.status);
  assertPurchaseOrderRelations(po);
}

export function assertSupplierInvoiceEditable(invoice: SupplierInvoice): void {
  if (invoice.status !== "DRAFT") {
    throw new ServiceError(
      "CONFLICT",
      `La factura en estado "${invoice.status}" no puede editarse.`,
    );
  }
}

// ─── Read ─────────────────────────────────────────────────────────────────────

export async function getSupplierInvoiceById(
  id: string,
  ctx: ServiceContext,
  /** null = corporate; string = that project; omitted = entity scope with normal access checks. */
  projectScopeId?: string | null,
) {
  await assertApTenantModule(ctx);
  if (!canViewApProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver facturas de proveedor");
  }
  const inv = await prisma.supplierInvoice.findUnique({
    where: { id },
    include: {
      ...apInvoiceParents,
      lines: { orderBy: { sortOrder: "asc" }, include: apInvoiceLineParents },
      replacesSupplierInvoice: { select: replacementLinkSelect },
      replacementSupplierInvoice: { select: replacementLinkSelect },
    },
  });
  if (!inv) throw new ServiceError("NOT_FOUND", "Factura de proveedor no encontrada");
  if (inv.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(inv.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a la empresa activa");
  }
  if (inv.projectId === null && !canViewCompanyAp(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver facturas de proveedor a nivel empresa");
  }
  if (projectScopeId !== undefined && inv.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a este proyecto");
  }
  await requireProjectAccessIfPresent(inv.projectId, ctx);
  assertApReadRoot(inv, ctx);
  assertApInvoiceLineParents(inv, inv.lines);
  const allocations = inv.orderAllocations ?? [];
  if (allocations.length) assertPerceptionTotal(allocations, inv.iibbPerceptionAmount);
  const orderShares = allocations.map(row => {
    const lines = inv.lines.filter(line => line.purchaseOrderLine?.purchaseOrderId === row.purchaseOrderId);
    return {
      purchaseOrderId: row.purchaseOrderId,
      code: `OC-${String(row.purchaseOrder.number).padStart(3, "0")}`,
      subtotal: serializeMoneyDecimal(lines.reduce((sum, line) => sum.plus(line.lineSubtotal), new Prisma.Decimal(0))),
      perceptionAmount: serializeMoneyDecimal(row.perceptionAmount),
      invoiceLineIds: lines.map(line => line.id),
    };
  }).sort((a, b) => a.code.localeCompare(b.code, "es", { numeric: true }));
  const { replacesSupplierInvoice, replacementSupplierInvoice, ...header } = inv;
  return { ...serializeInvoice(header), allocatedPurchaseOrderIds: orderShares.map(row => row.purchaseOrderId), orderShares,
    originalInvoice: invoiceReplacementLink(inv, replacesSupplierInvoice),
    replacementInvoice: invoiceReplacementLink(inv, replacementSupplierInvoice) };
}

export type ProjectSupplierInvoiceListFilters = {
  page?: number;
  pageSize?: number;
  search?: string;
  sortDir?: "asc" | "desc";
  /** Derived document class filter ([D-102]). */
  class?: string;
  /** Fiscal document kind filter ([D-115]). */
  documentKind?: "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE";
  /** Generic fiscal notes cannot adjust a consolidated invoice without its source line. */
  excludeConsolidated?: boolean;
  status?: "DRAFT" | "ISSUED" | "CANCELLED";
  /** When true and status omitted, include CANCELLED (export ALL). Default: hide cancelled. */
  includeCancelled?: boolean;
};

export type ProjectSupplierInvoiceListRow = Omit<SupplierInvoiceView, "lines"> & {
  payable: SupplierInvoiceListPayable;
};

/** Parse "FP-00012", "NC-3", "ND-00001", "fp-12", or "12" into invoice number (+ optional kind). */
function parseSupplierInvoiceNumberSearch(
  search: string,
): { number: number; documentKind?: "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE" } | undefined {
  const trimmed = search.trim();
  if (!trimmed) return undefined;
  const match = /^(?:(FP|NC|ND)-?)?0*(\d+)$/i.exec(trimmed);
  if (!match?.[2]) return undefined;
  const n = Number(match[2]);
  if (!Number.isFinite(n)) return undefined;
  const prefix = match[1]?.toUpperCase();
  const documentKind =
    prefix === "NC"
      ? ("CREDIT_NOTE" as const)
      : prefix === "ND"
        ? ("DEBIT_NOTE" as const)
        : prefix === "FP"
          ? ("INVOICE" as const)
          : undefined;
  return { number: n, documentKind };
}

function supplierInvoiceSearchWhere(search: string): Prisma.SupplierInvoiceWhereInput {
  const parsed = parseSupplierInvoiceNumberSearch(search);
  return {
    OR: [
      { supplierContact: { legalName: { contains: search, mode: "insensitive" } } },
      { supplierContact: { fantasyName: { contains: search, mode: "insensitive" } } },
      ...(parsed
        ? [
            {
              number: parsed.number,
              ...(parsed.documentKind ? { documentKind: parsed.documentKind } : {}),
            },
          ]
        : []),
    ],
  };
}

export async function listSupplierInvoicesByProject(
  projectId: string,
  ctx: ServiceContext,
  filters?: ProjectSupplierInvoiceListFilters,
): Promise<{ data: ProjectSupplierInvoiceListRow[]; total: number }> {
  await assertApTenantModule(ctx);
  if (!canViewApProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver facturas de proveedor");
  }
  await requireProjectAccess(projectId, ctx);

  const { skip, take } = resolvePagination({
    page: filters?.page,
    pageSize: filters?.pageSize,
  });

  const search = filters?.search?.trim();
  const classCode = parseSupplierInvoiceClassFilter(filters?.class);
  const where: Prisma.SupplierInvoiceWhereInput = {
    projectId,
    tenantId: ctx.tenantId,
    ...supplierInvoiceListStatusWhere(filters),
    ...(filters?.excludeConsolidated ? { orderAllocations: { none: {} } } : {}),
    ...(search ? supplierInvoiceSearchWhere(search) : {}),
    ...(classCode ? supplierInvoiceClassWhere(classCode) : {}),
    ...(filters?.documentKind ? { documentKind: filters.documentKind } : {}),
  };

  const issueDir = filters?.sortDir === "asc" ? "asc" : "desc";

  const [invoices, total] = await Promise.all([
    prisma.supplierInvoice.findMany({
      where,
      include: {
        ...apInvoiceParents,
        payable: true,
        lines: {
          where: { purchaseOrderLineId: { not: null } },
          select: { id: true },
          take: 1,
        },
      },
      orderBy: [{ issueDate: issueDir }, { number: issueDir }, { id: issueDir }],
      skip,
      take,
    }),
    prisma.supplierInvoice.count({ where }),
  ]);

  invoices.forEach(invoice => {
    assertApReadRoot(invoice, ctx);
    if (invoice.payable) assertApPayableMatchesInvoice(invoice.payable, invoice, invoice.payable.status !== "CANCELLED");
  });
  return { data: invoices.map(serializeInvoiceListRow), total };
}

export async function countOpenSupplierInvoicesByProject(
  projectId: string,
  ctx: ServiceContext,
): Promise<number> {
  await assertApTenantModule(ctx);
  if (!canViewApProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver facturas de proveedor");
  }
  await requireProjectAccess(projectId, ctx);

  return prisma.supplierInvoice.count({
    where: {
      projectId,
      tenantId: ctx.tenantId,
      status: "ISSUED",
      documentKind: "INVOICE",
    },
  });
}

export type CompanySupplierInvoiceListFilters = {
  status?:            "DRAFT" | "ISSUED" | "CANCELLED";
  /** When true and status omitted, include CANCELLED (export ALL). Default: hide cancelled. */
  includeCancelled?: boolean;
  supplierContactId?: string;
  issueDateFrom?:    string;
  issueDateTo?:      string;
  search?:            string;
  sortDir?:           "asc" | "desc";
  page?:              number;
  pageSize?:          number;
  /** Derived document class filter ([D-102]). */
  class?: string;
  /** Fiscal document kind filter ([D-115]). */
  documentKind?: "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE";
};

export type CompanySupplierInvoiceListRow = Omit<SupplierInvoiceView, "lines"> & {
  payable: SupplierInvoiceListPayable;
};

/** AP at company level: invoices with no project. Requires VIEW AP (not VIEW PROJECTS). */
export async function listCompanySupplierInvoices(
  ctx: ServiceContext,
  filters?: CompanySupplierInvoiceListFilters,
): Promise<{ data: CompanySupplierInvoiceListRow[]; total: number }> {
  await assertApTenantModule(ctx);
  if (!canViewCompanyAp(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver facturas de proveedor a nivel empresa");
  }

  const { skip, take } = resolvePagination({
    page: filters?.page,
    pageSize: filters?.pageSize,
  });

  const search = filters?.search?.trim();
  const classCode = parseSupplierInvoiceClassFilter(filters?.class);
  const where: Prisma.SupplierInvoiceWhereInput = {
    tenantId:  ctx.tenantId,
    projectId: null,
    // SupplierInvoice.companyId es NOT NULL → scope directo por empresa.
    ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
    ...supplierInvoiceListStatusWhere(filters),
    ...(filters?.supplierContactId ? { supplierContactId: filters.supplierContactId } : {}),
    ...(filters?.issueDateFrom || filters?.issueDateTo
      ? {
          issueDate: {
            ...(filters.issueDateFrom ? { gte: new Date(filters.issueDateFrom) } : {}),
            ...(filters.issueDateTo ? { lte: new Date(filters.issueDateTo) } : {}),
          },
        }
      : {}),
    ...(search ? supplierInvoiceSearchWhere(search) : {}),
    ...(classCode ? supplierInvoiceClassWhere(classCode) : {}),
    ...(filters?.documentKind ? { documentKind: filters.documentKind } : {}),
  };

  const issueDir = filters?.sortDir === "asc" ? "asc" : "desc";

  const [invoices, total] = await Promise.all([
    prisma.supplierInvoice.findMany({
      where,
      include: {
        ...apInvoiceParents,
        payable: true,
        lines: {
          where: { purchaseOrderLineId: { not: null } },
          select: { id: true },
          take: 1,
        },
      },
      orderBy: [{ issueDate: issueDir }, { number: issueDir }, { id: issueDir }],
      skip,
      take,
    }),
    prisma.supplierInvoice.count({ where }),
  ]);

  invoices.forEach(invoice => {
    assertApReadRoot(invoice, ctx);
    if (invoice.payable) assertApPayableMatchesInvoice(invoice.payable, invoice, invoice.payable.status !== "CANCELLED");
  });
  const data = invoices.map(serializeInvoiceListRow);
  return { data, total };
}

/**
 * Corporate supplier invoice by id: tenant-safe and enforces `projectId === null`.
 * Use from `/finanzas/facturas-proveedor/...` only (not project workspace).
 */
export async function getCompanySupplierInvoiceById(
  id: string,
  ctx: ServiceContext,
): Promise<SupplierInvoiceView> {
  await assertApTenantModule(ctx);
  if (!canViewCompanyAp(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver facturas de proveedor a nivel empresa");
  }
  const inv = await prisma.supplierInvoice.findUnique({
    where: { id },
    include: {
      ...apInvoiceParents,
      lines: { orderBy: { sortOrder: "asc" }, include: apInvoiceLineParents },
    },
  });
  if (!inv) throw new ServiceError("NOT_FOUND", "Factura de proveedor no encontrada");
  if (inv.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (inv.projectId !== null) {
    throw new ServiceError("FORBIDDEN", "Esta factura está asignada a un proyecto; usá el espacio de trabajo del proyecto");
  }
  if (isCrossCompany(inv.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a la empresa activa");
  }
  assertApReadRoot(inv, ctx);
  assertApInvoiceLineParents(inv, inv.lines);
  return serializeInvoice(inv);
}

// ─── Resolve company (AP) ─────────────────────────────────────────────────────

/** companyId anchor: membership company, else project.company, else first ACTIVE company in tenant. */
export async function resolveCompanyIdForAp(
  projectId: string | null | undefined,
  ctx: ServiceContext,
): Promise<string> {
  if (ctx.companyId) return ctx.companyId;
  if (projectId) {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { companyId: true },
    });
    if (project?.companyId) return project.companyId;
  }
  const company = await prisma.company.findFirst({
    where: { tenantId: ctx.tenantId, status: "ACTIVE" },
    orderBy: { createdAt: "asc" },
  });
  if (!company) throw new ServiceError("CONFLICT", "No hay empresa activa para registrar la factura");
  return company.id;
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createSupplierInvoice(
  input: CreateSupplierInvoiceInput,
  ctx: ServiceContext,
  options?: {
    /**
     * [D-108] Trusted system path after receipt confirm under company policy.
     * Skips AP mutate gate so warehouse can confirm receipt while Finance emits later.
     * Requires `trustedSystemPath: "receipt-auto-draft"` — not a free public bypass.
     */
    /** Internal composition: keep PO coverage and draft creation in one transaction. */
    tx?: Prisma.TransactionClient;
    /** Explicit origins for a consolidated invoice, validated again under lock. */
    orderAllocations?: OrderPerception[];
    bypassApMutateGate?: boolean;
    trustedSystemPath?: "receipt-auto-draft";
  },
): Promise<SupplierInvoiceView> {
  await assertApTenantModule(ctx);
  const db = options?.tx ?? prisma;

  const projectId = input.projectId ?? null;
  const allocations = options?.orderAllocations;
  const linkedToOrder = Boolean(input.purchaseOrderId || allocations);
  const systemBypass =
    options?.bypassApMutateGate === true && options.trustedSystemPath === "receipt-auto-draft";
  if (!systemBypass && !canMutateApForScope(ctx.roles, projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para crear facturas de proveedor");
  }
  input = parseApInput(createSupplierInvoiceSchema, input);

  if (projectId) {
    await assertProjectAllowsOperationalMutation(projectId, ctx);
    const project = await db.project.findUnique({
      where: { id: projectId },
      select: { tenantId: true, companyId: true },
    });
    if (!project) throw new ServiceError("NOT_FOUND", "Proyecto no encontrado");
    if (project.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    if (isCrossCompany(project.companyId, ctx)) {
      throw new ServiceError("FORBIDDEN", "El proyecto no pertenece a la empresa activa");
    }
  }

  // BR-AP-001: payee is SUPPLIER, or EMPLOYEE when there is no PO ([D-089])
  await assertApInvoicePayee(input.supplierContactId, ctx.tenantId, {
    linkedToPurchaseOrder: linkedToOrder,
  });

  // Optional PO link: only when invoice is project-scoped (OC always belongs to a project)
  if (input.purchaseOrderId) {
    if (!projectId) {
      throw new ServiceError("CONFLICT", "Una orden de compra solo puede vincularse a una factura con proyecto");
    }
    const po = await db.purchaseOrder.findUnique({ where: { id: input.purchaseOrderId } });
    if (!po) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
    if (po.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    assertPurchaseOrderLinkableForAp(po.status);
    if (po.projectId !== projectId) {
      throw new ServiceError("CONFLICT", "La orden de compra no pertenece al mismo proyecto");
    }
    if (po.supplierContactId !== input.supplierContactId) {
      throw new ServiceError("CONFLICT", "La orden de compra corresponde a un proveedor diferente");
    }
    if (po.currency !== (input.currency ?? "ARS")) {
      throw new ServiceError("CONFLICT", "La moneda de la factura no coincide con la de la orden de compra");
    }
  }

  const companyId = await resolveCompanyIdForAp(projectId, ctx);
  const invoiceOrderScope = { tenantId: ctx.tenantId, companyId, projectId,
    supplierContactId: input.supplierContactId, currency: input.currency ?? "ARS", purchaseOrderId: input.purchaseOrderId };
  await assertInvoicePurchaseOrderScope(invoiceOrderScope, db);

  const suggestedLetter =
    input.invoiceLetter ??
    (await resolveSuggestedApInvoiceLetter({
      companyId,
      supplierContactId: input.supplierContactId,
      tenantId: ctx.tenantId,
    }));
  const forceZeroTax = suggestedLetter === "C" || suggestedLetter === "E";
  const pricesIncludeTax = forceZeroTax ? false : Boolean(input.pricesIncludeTax);

  let invoiceTotal = new Prisma.Decimal(0);
  for (const line of input.lines) {
    const qty = new Prisma.Decimal(line.quantity);
    const price = new Prisma.Decimal(line.unitPrice);
    const rate = new Prisma.Decimal(forceZeroTax ? "0" : (line.taxRate ?? "0"));
    invoiceTotal = invoiceTotal.plus(
      resolveInvoiceLineMoney({
        quantity: qty,
        unitPrice: price,
        taxRate: rate,
        discountPct: parseDiscountPct(line.discountPct),
        pricesIncludeTax,
      }).lineTotal,
    );
  }
  const estimatedFx = computeDocumentFxAmounts(
    input.currency ?? "ARS",
    invoiceTotal,
    input.fxRate ? new Prisma.Decimal(input.fxRate) : null,
  );
  if (projectId && !linkedToOrder) {
    const settings = await getCompanyProcurementSettingsForProject(projectId, ctx);
    assertProjectApDirectSpendAllowed(settings, estimatedFx.amountArs, ctx);
  }

  assertAutomaticInvoiceLineLinks({ internalNotes: input.internalNotes ?? null, notes: input.notes ?? null }, input.lines);
  await assertSupplierInvoiceLinesWbs(projectId, input.lines, ctx.tenantId);
  if (!allocations) await assertSupplierInvoiceLinesPoLink(
    projectId,
    input.purchaseOrderId,
    input.lines,
    ctx.tenantId,
  );
  await assertSupplierInvoiceLinesApu(projectId, input.lines, ctx.tenantId);
  const lineCostTypes = await resolveInvoiceLineCostTypes(input.lines, ctx.tenantId);

  const writeInvoice = async (tx: Prisma.TransactionClient) => {
    if (projectId) await lockProjectForOperationalMutation(tx, projectId, ctx);
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    await assertApTransactionModules(tx, ctx);
    await assertApInvoiceParents(invoiceOrderScope, tx);
    await assertApPayeeInTransaction(tx, input.supplierContactId, ctx.tenantId, linkedToOrder);
    await assertInvoicePurchaseOrderScope(invoiceOrderScope, tx);
    await assertSupplierInvoiceLinesWbs(projectId, input.lines, ctx.tenantId, tx);
    await assertSupplierInvoiceLinesApu(projectId, input.lines, ctx.tenantId, tx);
    if (allocations) await assertConsolidatedCoverage(tx, invoiceOrderScope, allocations, input.lines);
    else {
      await assertSupplierInvoiceLinesPoLink(projectId, input.purchaseOrderId, input.lines, ctx.tenantId, tx);
      await assertRemainingSharedCoverage(tx, invoiceOrderScope, input.lines);
    }
    // INVOICE numbering is company-wide, shared with automatic subcontract drafts.
    const maxNum = await tx.supplierInvoice.aggregate({
      where: { tenantId: ctx.tenantId, companyId, documentKind: "INVOICE" },
      _max: { number: true },
    });
    const number = (maxNum._max.number ?? 0) + 1;
    const created = await tx.supplierInvoice.create({
      data: {
        tenantId:          ctx.tenantId,
        companyId,
        projectId:         projectId,
        supplierContactId: input.supplierContactId,
        number,
        issueDate:         new Date(input.issueDate),
        dueDate:           new Date(input.dueDate),
        currency:          input.currency ?? "ARS",
        fxRate: estimatedFx.fxRate,
        invoiceLetter:     suggestedLetter,
        iibbPerceptionRate: new Prisma.Decimal(input.iibbPerceptionRate ?? DEFAULT_IIBB_PERCEPTION_RATE_PCT),
        notes:             input.notes ?? null,
        internalNotes:     input.internalNotes ?? null,
        purchaseOrderId:   input.purchaseOrderId ?? null,
        createdBy:         ctx.actorUserId,
        updatedBy:         ctx.actorUserId,
      },
    });

    for (let i = 0; i < input.lines.length; i++) {
      const line = input.lines[i]!;
      const qty   = new Prisma.Decimal(line.quantity);
      const price = new Prisma.Decimal(line.unitPrice);
      const rate  = new Prisma.Decimal(forceZeroTax ? "0" : (line.taxRate ?? "0"));
      const { unitPriceNet, lineSubtotal, lineTax, lineTotal } = resolveInvoiceLineMoney({
        quantity: qty,
        unitPrice: price,
        taxRate: rate,
        discountPct: parseDiscountPct(line.discountPct),
        pricesIncludeTax,
      });
      await tx.supplierInvoiceLine.create({
        data: {
          invoiceId:   created.id,
          wbsNodeId:   line.wbsNodeId ?? null,
          purchaseOrderLineId: line.purchaseOrderLineId ?? null,
          costAnalysisLineId: line.costAnalysisLineId ?? null,
          costType: lineCostTypes[i] ?? "MATERIAL",
          description: line.description,
          quantity:    qty,
          unitPrice:   unitPriceNet,
          taxRate:     rate,
          discountPct: parseDiscountPct(line.discountPct),
          lineSubtotal,
          lineTax,
          lineTotal,
          sortOrder: line.sortOrder ?? 0,
        },
      });
    }

    await recalcSupplierInvoiceTotals(tx, created.id);

    const inv = await tx.supplierInvoice.findUniqueOrThrow({
      where: { id: created.id },
      include: {
        lines: { orderBy: { sortOrder: "asc" } },
        supplierContact: { select: { legalName: true, fantasyName: true } },
      },
    });

    if (allocations) {
      assertPerceptionTotal(allocations, inv.iibbPerceptionAmount);
      await tx.supplierInvoiceOrderAllocation.createMany({ data: allocations.map(row => ({
        tenantId: ctx.tenantId, invoiceId: inv.id, purchaseOrderId: row.purchaseOrderId, perceptionAmount: row.perceptionAmount,
      })) });
    }
    await auditAp(
      ctx,
      "supplier_invoice.created",
      "SupplierInvoice",
      inv.id,
      { projectId: inv.projectId, companyId: inv.companyId },
      { after: { number: inv.number, projectId: inv.projectId }, tx },
    );

    return inv;
  };
  const inv = options?.tx
    ? await writeInvoice(options.tx)
    : await prisma.$transaction(writeInvoice, { maxWait: 10_000, timeout: 30_000 });

  return serializeInvoice(inv);
}

export async function updateSupplierInvoice(
  id: string,
  input: UpdateSupplierInvoiceInput,
  ctx: ServiceContext,
  /** null = corporate; string = that project; omitted = entity scope with normal access checks. */
  projectScopeId?: string | null,
): Promise<SupplierInvoiceView> {
  await assertApTenantModule(ctx);

  const existing = await prisma.supplierInvoice.findUnique({ where: { id }, include: { _count: { select: { orderAllocations: true } },
    referencedSupplierInvoice: { select: { _count: { select: { orderAllocations: true } } } } } });
  if (!existing) throw new ServiceError("NOT_FOUND", "Factura no encontrada");
  if (existing.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(existing.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a la empresa activa");
  }
  if (!canMutateApForScope(ctx.roles, existing.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para editar facturas de proveedor");
  }
  if (projectScopeId !== undefined && existing.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a este proyecto");
  }
  if (existing.projectId) {
    await assertProjectAllowsOperationalMutation(existing.projectId, ctx);
  }
  const isFiscalNote =
    existing.documentKind === "CREDIT_NOTE" || existing.documentKind === "DEBIT_NOTE";
  const isCreditNote = existing.documentKind === "CREDIT_NOTE";
  if (isFiscalNote) {
    if (
      input.supplierContactId &&
      input.supplierContactId !== existing.supplierContactId
    ) {
      throw new ServiceError(
        "VALIDATION",
        "No se puede cambiar el proveedor de una nota de crédito/débito.",
      );
    }
    if (
      input.purchaseOrderId !== undefined &&
      input.purchaseOrderId !== existing.purchaseOrderId
    ) {
      throw new ServiceError(
        "VALIDATION",
        "No se puede vincular una orden de compra a una nota de crédito/débito.",
      );
    }
  }
  assertSupplierInvoiceEditable(existing);
  if (isFiscalNote && existing.referencedSupplierInvoice?._count.orderAllocations) throw new ServiceError("CONFLICT", "Editá la nota desde el renglón de la factura consolidada de origen.");
  if (existing._count?.orderAllocations) throw new ServiceError("CONFLICT", "Abrí la factura de obra y elegí Editar reparto para cambiar la percepción por OC.");
  input = parseApInput(updateSupplierInvoiceSchema, input);
  if (existing.replacesSupplierInvoiceId && ((input.supplierContactId && input.supplierContactId !== existing.supplierContactId) ||
      (input.purchaseOrderId !== undefined && input.purchaseOrderId !== existing.purchaseOrderId))) {
    throw new ServiceError("CONFLICT", "El reemplazo debe conservar su proveedor y su orden de compra revisados.");
  }
  if (input.fiscalReference && !americasCurrencyCodeSchema.safeParse(existing.currency).success) {
    throw new ServiceError("VALIDATION", "La referencia fiscal revisada requiere una moneda habilitada.");
  }
  const fiscalReference = input.fiscalReference
    ? reviewedFiscalReference(input.fiscalReference, input.invoiceLetter !== undefined ? input.invoiceLetter : existing.invoiceLetter) : null;


  if (input.purchaseOrderId !== undefined) {
    assertAutoFromPoKeepsPurchaseOrderLink({
      internalNotes: existing.internalNotes,
      notes: existing.notes,
      nextPurchaseOrderId: input.purchaseOrderId,
      existingPurchaseOrderId: existing.purchaseOrderId,
      action: "update",
    });
  }

  if (input.internalNotes !== undefined) {
    const prevAuto = parseAutoFromPoPurchaseOrderId(existing.internalNotes);
    const nextAuto = parseAutoFromPoPurchaseOrderId(input.internalNotes);
    if (prevAuto && prevAuto !== nextAuto) {
      throw new ServiceError(
        "CONFLICT",
        "No se puede quitar el vínculo interno de una factura generada desde una orden de compra",
      );
    }
  }

  if (
    existing.subcontractCertificationId &&
    input.supplierContactId &&
    input.supplierContactId !== existing.supplierContactId
  ) {
    throw new ServiceError(
      "CONFLICT",
      "No se puede cambiar a quién se le paga en una factura originada por certificación de subcontrato",
    );
  }

  if (
    input.supplierContactId &&
    input.supplierContactId !== existing.supplierContactId &&
    isSupplierInvoiceLockedFromPurchaseOrder(existing.internalNotes, existing.notes)
  ) {
    throw new ServiceError(
      "CONFLICT",
      "No se puede cambiar el proveedor de una factura generada desde una orden de compra",
    );
  }

  if (input.supplierContactId && input.supplierContactId !== existing.supplierContactId) {
    const poId = input.purchaseOrderId !== undefined ? input.purchaseOrderId : existing.purchaseOrderId;
    await assertApInvoicePayee(input.supplierContactId, ctx.tenantId, {
      linkedToPurchaseOrder: Boolean(poId),
    });
    if (poId) {
      const po = await prisma.purchaseOrder.findUnique({
        where: { id: poId },
        select: { supplierContactId: true, tenantId: true },
      });
      if (!po || po.tenantId !== ctx.tenantId) {
        throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
      }
      if (po.supplierContactId !== input.supplierContactId) {
        throw new ServiceError(
          "CONFLICT",
          "La orden de compra corresponde a un proveedor diferente",
        );
      }
    }
  }

  await assertInvoicePurchaseOrderScope({ ...existing,
    supplierContactId: input.supplierContactId ?? existing.supplierContactId,
    purchaseOrderId: input.purchaseOrderId !== undefined ? input.purchaseOrderId : existing.purchaseOrderId,
  });

  // Optional PO link validation on update
  if (input.purchaseOrderId !== undefined && input.purchaseOrderId !== null) {
    if (!existing.projectId) {
      throw new ServiceError("CONFLICT", "No se puede vincular una orden de compra a una factura corporativa sin proyecto");
    }
    const po = await prisma.purchaseOrder.findUnique({ where: { id: input.purchaseOrderId } });
    if (!po) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
    if (po.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    assertPurchaseOrderLinkableForAp(po.status);
    if (po.projectId !== existing.projectId) {
      throw new ServiceError("CONFLICT", "La orden de compra no pertenece al mismo proyecto");
    }
    const supplierToCheck = input.supplierContactId ?? existing.supplierContactId;
    if (po.supplierContactId !== supplierToCheck) {
      throw new ServiceError("CONFLICT", "La orden de compra corresponde a un proveedor diferente");
    }
    if (po.currency !== existing.currency) {
      throw new ServiceError("CONFLICT", "La moneda de la factura no coincide con la de la orden de compra");
    }
  }

  if (input.lines) {
      assertAutomaticInvoiceLineLinks(existing, input.lines);
      await assertSupplierInvoiceLinesWbs(existing.projectId, input.lines, ctx.tenantId);
      const poId =
        input.purchaseOrderId !== undefined ? input.purchaseOrderId : existing.purchaseOrderId;
      await assertSupplierInvoiceLinesPoLink(
        existing.projectId,
        poId,
        input.lines,
        ctx.tenantId,
      );
      await assertSupplierInvoiceLinesApu(existing.projectId, input.lines, ctx.tenantId);
    } else if (
      input.purchaseOrderId !== undefined &&
      input.purchaseOrderId !== existing.purchaseOrderId
    ) {
      // Header PO retarget without rewriting lines: clear stale D-066 FKs or reject if new PO set.
      if (input.purchaseOrderId !== null) {
        const existingLines = await prisma.supplierInvoiceLine.findMany({
          where: { invoiceId: id },
          select: { purchaseOrderLineId: true, wbsNodeId: true },
        });
        const linked = existingLines.filter((l) => l.purchaseOrderLineId);
        if (linked.length > 0) {
          throw new ServiceError(
            "CONFLICT",
            "Para cambiar la OC vinculada, reenviá las líneas de la factura (los ítems apuntan a otra orden).",
          );
        }
      }
    }

  const updateLineCostTypes = input.lines
    ? await resolveInvoiceLineCostTypes(input.lines, ctx.tenantId)
    : [];

  const inv = await prisma.$transaction(async (tx) => {
    if (existing.projectId) await lockProjectForOperationalMutation(tx, existing.projectId, ctx);
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${existing.companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    await assertApTransactionModules(tx, ctx);
    const nextScope = { ...existing, supplierContactId: input.supplierContactId ?? existing.supplierContactId,
      purchaseOrderId: input.purchaseOrderId !== undefined ? input.purchaseOrderId : existing.purchaseOrderId };
    await assertApInvoiceParents(nextScope, tx);
    await assertApPayeeInTransaction(tx, nextScope.supplierContactId, ctx.tenantId, Boolean(nextScope.purchaseOrderId));
    if (input.lines) {
      await assertSupplierInvoiceLinesWbs(existing.projectId, input.lines, ctx.tenantId, tx);
      await assertSupplierInvoiceLinesApu(existing.projectId, input.lines, ctx.tenantId, tx);
      await assertSupplierInvoiceLinesPoLink(existing.projectId, nextScope.purchaseOrderId, input.lines, ctx.tenantId, tx);
    }
    if (nextScope.purchaseOrderId) {
      const lines = input.lines ?? await tx.supplierInvoiceLine.findMany({ where: { invoiceId: id },
        select: { purchaseOrderLineId: true, quantity: true, wbsNodeId: true } });
      await assertRemainingSharedCoverage(tx, nextScope, lines, id);
    }
    await assertInvoicePurchaseOrderScope({ ...existing,
      supplierContactId: input.supplierContactId ?? existing.supplierContactId,
      purchaseOrderId: input.purchaseOrderId !== undefined ? input.purchaseOrderId : existing.purchaseOrderId,
    }, tx);
    const nextPurchaseOrderId =
      input.purchaseOrderId !== undefined ? input.purchaseOrderId : undefined;

    // Claim the exact preview: another partial edit must not combine a stale
    // supplier/OC validation with the header that was changed while waiting.
    const headerClaim = await tx.supplierInvoice.updateMany({
      where: { id, tenantId: ctx.tenantId, status: "DRAFT", updatedAt: existing.updatedAt },
      data: {
        ...(input.invoiceLetter !== undefined && input.invoiceLetter !== existing.invoiceLetter
          ? { fiscalReferenceReviewedAt: null, fiscalReferenceReviewedBy: null } : {}),
        ...(fiscalReference ? {
          fiscalReferenceText: fiscalReference.fiscalReferenceText, fiscalIssuerCuit: fiscalReference.fiscalIssuerCuit,
          fiscalPointOfSale: fiscalReference.fiscalPointOfSale, fiscalVoucherNumber: fiscalReference.fiscalVoucherNumber,
          fiscalReferenceReviewedAt: fiscalReference.reviewed ? new Date() : null,
          fiscalReferenceReviewedBy: fiscalReference.reviewed ? ctx.actorUserId : null,
        } : {}),
        supplierContactId: input.supplierContactId,
        issueDate:       input.issueDate ? new Date(input.issueDate) : undefined,
        dueDate:         input.dueDate   ? new Date(input.dueDate)   : undefined,
        notes:           input.notes,
        internalNotes:   input.internalNotes,
        purchaseOrderId: nextPurchaseOrderId,
        fxRate: input.fxRate ? new Prisma.Decimal(input.fxRate) : undefined,
        ...(input.invoiceLetter !== undefined ? { invoiceLetter: input.invoiceLetter } : {}),
        ...(isCreditNote
          ? { iibbPerceptionRate: new Prisma.Decimal(0) }
          : input.iibbPerceptionRate !== undefined
            ? { iibbPerceptionRate: new Prisma.Decimal(input.iibbPerceptionRate) }
            : {}),
        updatedBy:       ctx.actorUserId,
      },
    });
    assertOptimisticRowUpdate(
      headerClaim.count,
      "La factura cambió o ya no está en borrador. Recargá e intentá de nuevo.",
    );

    // Clearing OC header without rewriting lines must drop stale D-066 FKs.
    if (nextPurchaseOrderId === null && !input.lines) {
      await tx.supplierInvoiceLine.updateMany({
        where: { invoiceId: id },
        data: { purchaseOrderLineId: null },
      });
    }

    const effectiveLetter =
      input.invoiceLetter !== undefined ? input.invoiceLetter : existing.invoiceLetter;
    const forceZeroTax = effectiveLetter === "C" || effectiveLetter === "E";

    if (input.lines) {
      const previousLines = await tx.supplierInvoiceLine.findMany({ where: { invoiceId: id } });
      const previousById = indexStoredDocumentLines(input.lines, previousLines);
      await tx.supplierInvoiceLine.deleteMany({ where: { invoiceId: id } });
      const pricesIncludeTax = Boolean(input.pricesIncludeTax);
      for (let i = 0; i < input.lines.length; i++) {
        const line = input.lines[i]!;
        const qty   = new Prisma.Decimal(line.quantity);
        const price = new Prisma.Decimal(line.unitPrice);
        const rate  = new Prisma.Decimal(forceZeroTax ? "0" : (line.taxRate ?? "0"));
        const { unitPriceNet, lineSubtotal, lineTax, lineTotal } = resolveInvoiceLineMoney({
          quantity: qty,
          unitPrice: price,
          taxRate: rate,
          discountPct: parseDiscountPct(line.discountPct),
          pricesIncludeTax: forceZeroTax ? false : pricesIncludeTax,
          previous: line.id ? previousById.get(line.id) : undefined,
        });
        await tx.supplierInvoiceLine.create({
          data: {
            invoiceId: id,
            wbsNodeId: line.wbsNodeId ?? null,
            purchaseOrderLineId: line.purchaseOrderLineId ?? null,
            costAnalysisLineId: line.costAnalysisLineId ?? null,
            costType: updateLineCostTypes[i] ?? "MATERIAL",
            description: line.description,
            quantity: qty,
            unitPrice: unitPriceNet,
            taxRate: rate,
            discountPct: parseDiscountPct(line.discountPct),
            lineSubtotal,
            lineTax,
            lineTotal,
            sortOrder: line.sortOrder ?? 0,
          },
        });
      }
      await recalcSupplierInvoiceTotals(tx, id);
    } else if (forceZeroTax && input.invoiceLetter !== undefined) {
      // Header-only letter patch to C/E: zero existing line IVA ([D-084]).
      const existingLines = await tx.supplierInvoiceLine.findMany({ where: { invoiceId: id } });
      let changed = false;
      for (const line of existingLines) {
        if (line.taxRate.equals(0)) continue;
        changed = true;
        const { lineSubtotal, lineTax, lineTotal } = calcLine(
          line.quantity,
          line.unitPrice,
          new Prisma.Decimal(0),
          line.discountPct,
        );
        await tx.supplierInvoiceLine.update({
          where: { id: line.id },
          data: { taxRate: new Prisma.Decimal(0), lineSubtotal, lineTax, lineTotal },
        });
      }
      if (changed) {
        await recalcSupplierInvoiceTotals(tx, id);
      } else if (isCreditNote || input.iibbPerceptionRate !== undefined) {
        await recalcSupplierInvoiceTotals(tx, id);
      }
    } else if (isCreditNote || input.iibbPerceptionRate !== undefined || input.fxRate !== undefined) {
      await recalcSupplierInvoiceTotals(tx, id);
    }

    const inv = await tx.supplierInvoice.findUniqueOrThrow({
      where: { id },
      include: {
        lines: { orderBy: { sortOrder: "asc" } },
        supplierContact: { select: { legalName: true, fantasyName: true } },
      },
    });

    if (isCreditNote) {
      if (!existing.referencedSupplierInvoiceId) {
        throw new ServiceError("VALIDATION", "La NC requiere factura de referencia.");
      }
      const parent = await tx.supplierInvoice.findUnique({
        where: { id: existing.referencedSupplierInvoiceId },
        include: { payable: true },
      });
      if (!parent || parent.tenantId !== ctx.tenantId) {
        throw new ServiceError("NOT_FOUND", "Factura de referencia no encontrada");
      }
      if (!parent.payable || parent.payable.status === "CANCELLED") {
        throw new ServiceError("CONFLICT", "La factura no tiene cuenta por pagar activa.");
      }
      const balanceDue = normalizeObligationBalanceDue(
        computeObligationBalanceDue(
          parent.payable.originalAmount,
          parent.payable.paidAmount,
          parent.payable.creditedAmount,
          parent.payable.advanceAppliedAmount,
        ),
      );
      if (inv.totalAmount.greaterThan(balanceDue)) {
        throw new ServiceError(
          "CONFLICT",
          `La NC (${serializeMoneyDecimal(inv.totalAmount)}) supera el saldo pendiente (${serializeMoneyDecimal(balanceDue)}).`,
        );
      }
    }

    await auditAp(
      ctx,
      "supplier_invoice.updated",
      "SupplierInvoice",
      id,
      { projectId: inv.projectId, companyId: inv.companyId },
      { after: { number: inv.number }, tx },
    );

    return inv;
  }, { maxWait: 10_000, timeout: 30_000 });

  return serializeInvoice(inv);
}

export async function issueSupplierInvoice(
  id: string,
  ctx: ServiceContext,
  /** null = corporate; string = that project; omitted = entity scope with normal access checks. */
  projectScopeId?: string | null,
  expectedUpdatedAt?: string,
  transaction?: Prisma.TransactionClient,
): Promise<SupplierInvoiceView> {
  await assertApTenantModule(ctx);

  const db = transaction ?? prisma;
  const invPreview = await db.supplierInvoice.findUnique({
    where: { id },
    select: {
      tenantId: true,
      projectId: true,
      companyId: true,
      purchaseOrderId: true,
      _count: { select: { orderAllocations: true } },
      supplierContactId: true,
      internalNotes: true,
      notes: true,
    },
  });
  if (!invPreview) throw new ServiceError("NOT_FOUND", "Factura no encontrada");
  if (invPreview.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(invPreview.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a la empresa activa");
  }
  if (!canMutateApForScope(ctx.roles, invPreview.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para emitir facturas de proveedor");
  }
  if (invPreview.projectId) {
    await assertProjectAllowsOperationalMutation(invPreview.projectId, ctx);
  }

  assertAutoFromPoKeepsPurchaseOrderLink({
    internalNotes: invPreview.internalNotes,
    notes: invPreview.notes,
    nextPurchaseOrderId: invPreview.purchaseOrderId,
    existingPurchaseOrderId: invPreview.purchaseOrderId,
    action: "issue",
  });

  if (invPreview.purchaseOrderId) {
    const po = await db.purchaseOrder.findUnique({
      where: { id: invPreview.purchaseOrderId },
      select: { status: true, tenantId: true, projectId: true, supplierContactId: true },
    });
    if (!po || po.tenantId !== ctx.tenantId) {
      throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
    }
    assertPurchaseOrderLinkableForAp(po.status);
    if (invPreview.projectId && po.projectId !== invPreview.projectId) {
      throw new ServiceError("CONFLICT", "La orden de compra no pertenece al mismo proyecto");
    }
    if (po.supplierContactId !== invPreview.supplierContactId) {
      throw new ServiceError(
        "CONFLICT",
        "La orden de compra corresponde a un proveedor diferente",
      );
    }
  }

  const directSpendSettings =
    invPreview.projectId && !invPreview.purchaseOrderId && !invPreview._count?.orderAllocations
      ? await getCompanyProcurementSettingsForProject(invPreview.projectId, ctx)
      : null;

  const writeIssue = async (tx: Prisma.TransactionClient) => {
    if (invPreview.projectId) await lockProjectForOperationalMutation(tx, invPreview.projectId, ctx);
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${invPreview.companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    await assertApTransactionModules(tx, ctx);
    const inv = await tx.supplierInvoice.findUnique({
      where: { id },
      include: {
        supplierContact: { select: { country: true } },
        company: { select: { country: true } },
        orderAllocations: { select: { purchaseOrderId: true, perceptionAmount: true } },
      },
    });
    if (!inv) throw new ServiceError("NOT_FOUND", "Factura no encontrada");
    if (inv.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    if (projectScopeId !== undefined && inv.projectId !== projectScopeId) {
      throw new ServiceError("FORBIDDEN", "La factura no pertenece a este proyecto");
    }
    if (inv.status !== "DRAFT") {
      throw new ServiceError("CONFLICT", "Solo se pueden emitir facturas en estado Borrador");
    }
    assertReviewedIssueVersion(inv.updatedAt, expectedUpdatedAt, Boolean(inv.orderAllocations?.length || inv.replacesSupplierInvoiceId));
    await assertReplacementCanIssue(tx, inv);
    if (inv.documentKind !== "INVOICE") {
      throw new ServiceError(
        "VALIDATION",
        inv.documentKind === "CREDIT_NOTE"
          ? "Usá emitir nota de crédito para este comprobante."
          : "Usá emitir nota de débito para este comprobante.",
      );
    }

    await assertInvoicePurchaseOrderScope(inv, tx);
    await assertApInvoiceParents(inv, tx);
    await assertApPayeeInTransaction(tx, inv.supplierContactId, ctx.tenantId, Boolean(inv.purchaseOrderId || inv.orderAllocations?.length));

    assertInvoiceLetterOnIssue({
      invoiceLetter: inv.invoiceLetter,
      companyCountry: inv.company.country,
      counterpartyCountry: inv.supplierContact.country,
      documentLabel: "factura de proveedor",
    });

    const lines = await tx.supplierInvoiceLine.findMany({
      where: { invoiceId: id },
      select: { wbsNodeId: true, purchaseOrderLineId: true, costAnalysisLineId: true, quantity: true, taxRate: true, lineTax: true },
    });
    if (lines.length === 0) {
      throw new ServiceError("CONFLICT", "La factura debe tener al menos una línea");
    }
    assertAutomaticInvoiceLineLinks(inv, lines);
    await assertSupplierInvoiceLinesWbs(inv.projectId, lines, ctx.tenantId, tx);
    await assertSupplierInvoiceLinesApu(inv.projectId, lines, ctx.tenantId, tx);
    if (inv.orderAllocations?.length) await assertConsolidatedCoverage(tx, inv, inv.orderAllocations, lines, id);
    else await assertSupplierInvoiceLinesPoLink(
      inv.projectId,
      inv.purchaseOrderId,
      lines,
      ctx.tenantId,
      tx,
    );

    if (inv.purchaseOrderId) {
      if (inv.replacesSupplierInvoiceId) await assertReceiptCoverage(tx, inv, [inv.purchaseOrderId], lines, id);
      else await assertRemainingSharedCoverage(tx, inv, lines, id);
    }

    // D-133 requires explicit draft correction before recalculation can replace stored components.
    assertNonnegativeInvoiceTaxes({ ...inv, lines });
    // Re-fetch totals
    await recalcSupplierInvoiceTotals(tx, id);
    const refreshed = await tx.supplierInvoice.findUniqueOrThrow({ where: { id } });
    assertNonnegativeInvoiceTaxes({ ...refreshed, lines });
    if (inv.orderAllocations?.length) assertPerceptionTotal(inv.orderAllocations, refreshed.iibbPerceptionAmount);
    if (refreshed.totalAmount.lessThanOrEqualTo(0)) {
      throw new ServiceError("CONFLICT", "El total de la factura debe ser mayor a 0");
    }
    assertInvoiceLetterTaxConsistencyOnIssue({
      invoiceLetter: inv.invoiceLetter,
      taxAmount: refreshed.taxAmount,
    });

    const { computeDocumentFxAmounts } = await import("../finance/fx-amount.service");
    const fx = computeDocumentFxAmounts(refreshed.currency, refreshed.totalAmount, refreshed.fxRate);

    // Re-gate direct AP spend on issue ([BR-APR-005]) — create alone is not enough if lines were edited.
    if (refreshed.projectId && !refreshed.purchaseOrderId && !inv.orderAllocations?.length) {
      const settings =
        directSpendSettings ??
        (await getCompanyProcurementSettingsForProject(refreshed.projectId, ctx));
      assertProjectApDirectSpendAllowed(settings, fx.amountArs, ctx);
    }

    const issued = await tx.supplierInvoice.updateMany({
      where: { id, tenantId: ctx.tenantId, status: "DRAFT" },
      data: {
        status: "ISSUED",
        fxRate: fx.fxRate,
        amountArs: fx.amountArs,
        updatedBy: ctx.actorUserId,
      },
    });
    if (issued.count !== 1) {
      throw new ServiceError("CONFLICT", "La factura ya no está en borrador");
    }

    // BR-AP-002: create Payable atomically
    const payable = await tx.payable.create({
      data: {
        tenantId:          inv.tenantId,
        companyId:         inv.companyId,
        projectId:         inv.projectId,
        supplierContactId: inv.supplierContactId,
        supplierInvoiceId: inv.id,
        issueDate:         inv.issueDate,
        dueDate:           inv.dueDate,
        currency:          inv.currency,
        originalAmount:    refreshed.totalAmount,
        paidAmount:        new Prisma.Decimal(0),
        status:            "OPEN",
        createdBy:         ctx.actorUserId,
        updatedBy:         ctx.actorUserId,
      },
    });

    await applySupplierAdvancesAtIssue(tx, payable, inv.purchaseOrderId, inv.orderAllocations ?? [], ctx);

    const result = await tx.supplierInvoice.findUniqueOrThrow({
      where: { id },
      include: {
        lines: { orderBy: { sortOrder: "asc" } },
        supplierContact: { select: { legalName: true, fantasyName: true } },
      },
    });

    await auditAp(
      ctx,
      "supplier_invoice.issued",
      "SupplierInvoice",
      id,
      { projectId: result.projectId, companyId: result.companyId },
      { after: { number: result.number, status: "ISSUED" }, tx },
    );

    return result;
  };
  // The compound payment completes accounting and notifications after its outer commit.
  if (transaction) return serializeInvoice(await writeIssue(transaction));
  const result = await prisma.$transaction(writeIssue, { maxWait: 10_000, timeout: 30_000 });

  await ensureDraftJournalFromSupplierInvoice(result.id, ctx);
  await ensureDraftJournalsFromInvoiceAdvances(result.id, ctx);

  if (result.projectId) {
    try {
      const payable = await prisma.payable.findUnique({
        where: {
          supplierInvoiceId: result.id,
          tenantId: result.tenantId,
          companyId: result.companyId,
          projectId: result.projectId,
          status: { notIn: ["PAID", "CANCELLED"] },
        },
        select: { id: true, originalAmount: true, paidAmount: true, creditedAmount: true, advanceAppliedAmount: true },
      });
      if (payable) {
        const balance = normalizeObligationBalanceDue(
          computeObligationBalanceDue(payable.originalAmount, payable.paidAmount, payable.creditedAmount, payable.advanceAppliedAmount),
        );
        if (balance.greaterThan(0)) {
          const po = result.purchaseOrderId ? await prisma.purchaseOrder.findUnique({
            where: { id: result.purchaseOrderId, tenantId: result.tenantId, companyId: result.companyId, projectId: result.projectId },
            select: { number: true },
          }) : null;
          await notifyPayableReadyToPay({
            ctx,
            supplierInvoiceId: result.id,
            payableId: payable.id,
            projectId: result.projectId,
            companyId: result.companyId,
            invoiceNumber: result.number,
            purchaseOrderId: result.purchaseOrderId,
            purchaseOrderCode: po ? `OC-${String(po.number).padStart(3, "0")}` : null,
            amountLabel: `${serializeMoneyDecimal(balance)} ${result.currency}`,
          });
        }
      }
    } catch {
      console.warn("[AP] Issued invoice notification failed", { invoiceId: result.id });
    }
  }

  return serializeInvoice(result);
}

export async function cancelSupplierInvoice(
  id: string,
  ctx: ServiceContext,
  /** null = corporate; string = that project; omitted = entity scope with normal access checks. */
  projectScopeId?: string | null,
  reason?: string,
  options?: { tx: Prisma.TransactionClient },
): Promise<SupplierInvoiceView> {
  await assertApTenantModule(ctx);

  const db = options?.tx ?? prisma;
  const invPreview = await db.supplierInvoice.findUnique({
    where: { id },
    select: { tenantId: true, projectId: true, companyId: true, status: true, documentKind: true },
  });
  if (!invPreview) throw new ServiceError("NOT_FOUND", "Factura no encontrada");
  if (invPreview.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (isCrossCompany(invPreview.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a la empresa activa");
  }
  if (!canMutateApForScope(ctx.roles, invPreview.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para cancelar facturas de proveedor");
  }
  if (projectScopeId !== undefined && invPreview.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a este proyecto");
  }
  const glParams = {
    companyId: invPreview.companyId,
    projectId: invPreview.projectId,
    sourceType: invPreview.documentKind === "DEBIT_NOTE" ? "SUPPLIER_DEBIT_NOTE" as const : "SUPPLIER_INVOICE" as const,
    sourceId: id,
    sourceLabel: "la factura de proveedor",
  };

  if (invPreview.status === "CANCELLED") {
    await requireProjectAccessIfPresent(invPreview.projectId, ctx);
    await cancelDraftJournalOnOperationalCancel(ctx, glParams, options?.tx);
    return getSupplierInvoiceById(id, ctx, projectScopeId);
  }
  if (invPreview.projectId) await assertProjectAllowsOperationalMutation(invPreview.projectId, ctx);
  const cancellationReason = requireApCancellationReason(invPreview.status, reason);

  if (invPreview.status === "ISSUED") {
    await assertJournalAllowsOperationalCancel(ctx, glParams, options?.tx);
  }

  const writeCancellation = async (tx: Prisma.TransactionClient) => {
    if (invPreview.projectId) await lockProjectForOperationalMutation(tx, invPreview.projectId, ctx);
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${invPreview.companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    await assertApTransactionModules(tx, ctx);
    const inv = await tx.supplierInvoice.findUnique({ where: { id }, include: { orderAllocations: orderAllocationInclude } });
    if (!inv) throw new ServiceError("NOT_FOUND", "Factura no encontrada");
    if (inv.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    if (projectScopeId !== undefined && inv.projectId !== projectScopeId) {
      throw new ServiceError("FORBIDDEN", "La factura no pertenece a este proyecto");
    }
    if (inv.status === "CANCELLED") {
      return tx.supplierInvoice.findUniqueOrThrow({ where: { id }, include: {
        lines: { orderBy: { sortOrder: "asc" } }, supplierContact: { select: { legalName: true, fantasyName: true } },
      } });
    }
    if (inv.orderAllocations?.length) {
      if (inv.documentKind !== "INVOICE") throw new ServiceError("CONFLICT", "El reparto por orden debe pertenecer a una factura.");
      await assertOrderAllocationModules(tx, ctx.tenantId);
      await lockBillingOrders(tx, ctx.tenantId, inv.orderAllocations.map(row => row.purchaseOrderId));
      assertAllocationOrigins(inv, inv.orderAllocations);
      const lines = await tx.supplierInvoiceLine.findMany({ where: { invoiceId: id }, include: apInvoiceLineParents });
      assertApInvoiceLineParents(inv, lines);
      assertPerceptionTotal(inv.orderAllocations, inv.iibbPerceptionAmount);
    }
    requireApCancellationReason(inv.status, reason);

    // BR-AP-003 / [D-115]: if ISSUED, cancel linked Payable only if no payments/credits/child notes
    if (inv.status === "ISSUED") {
      const payable = await tx.payable.findUnique({
        where: { supplierInvoiceId: id },
      });
      await assertApInvoiceParents(inv, tx);
      if (payable) assertApPayableMatchesInvoice(payable, inv);
      const activePaymentCount = payable
        ? await tx.payment.count({
            where: { payableId: payable.id, status: "CONFIRMED", tenantId: ctx.tenantId },
          })
        : 0;
      const activeNoteCount =
        inv.documentKind === "INVOICE"
          ? await tx.supplierInvoice.count({
              where: {
                tenantId: ctx.tenantId,
                referencedSupplierInvoiceId: id,
                documentKind: { in: ["CREDIT_NOTE", "DEBIT_NOTE"] },
                status: "ISSUED",
              },
            })
          : 0;
      assertCanCancelSupplierInvoice({
        status: inv.status,
        documentKind: inv.documentKind,
        hasPayable: payable != null,
        activePaymentCount,
        payablePaidAmount: payable?.paidAmount ?? null,
        payableCreditedAmount: payable?.creditedAmount ?? null,
        activeCreditDebitNoteCount: activeNoteCount,
      });
      if (payable) {
        const orderIds = inv.purchaseOrderId ? [inv.purchaseOrderId] : (inv.orderAllocations ?? []).map(row => row.purchaseOrderId);
        await releaseSupplierAdvancesOnInvoiceCancel(tx, payable, orderIds, cancellationReason, ctx);
        const payableCancel = await tx.payable.updateMany({
          where: {
            id: payable.id,
            tenantId: ctx.tenantId,
            status: { not: "CANCELLED" },
            paidAmount: payable.paidAmount,
            creditedAmount: payable.creditedAmount,
            advanceAppliedAmount: payable.advanceAppliedAmount,
          },
          data: { status: "CANCELLED", advanceAppliedAmount: 0, updatedBy: ctx.actorUserId },
        });
        assertOptimisticRowUpdate(
          payableCancel.count,
          "El saldo cambió mientras cancelabas la factura. Revisá pagos e intentá de nuevo.",
        );
        await auditAp(
          ctx,
          "payable.cancelled",
          "Payable",
          payable.id,
          { projectId: payable.projectId, companyId: payable.companyId },
          {
            after: {
              number: inv.number,
              status: "CANCELLED",
              cancelledBySupplierInvoice: true,
            },
            tx,
          },
        );
      }
    } else {
      assertCanCancelSupplierInvoice({
        status: inv.status,
        documentKind: inv.documentKind,
        hasPayable: false,
        activePaymentCount: 0,
        payablePaidAmount: null,
      });
    }

    const flipped = await tx.supplierInvoice.updateMany({
      where: { id, tenantId: ctx.tenantId, status: inv.status },
      data: { status: "CANCELLED", updatedBy: ctx.actorUserId },
    });
    assertOptimisticRowUpdate(
      flipped.count,
      "La factura cambió de estado mientras la cancelabas. Recargá e intentá de nuevo.",
    );

    const result = await tx.supplierInvoice.findUniqueOrThrow({
      where: { id },
      include: {
        lines: { orderBy: { sortOrder: "asc" } },
        supplierContact: { select: { legalName: true, fantasyName: true } },
      },
    });

    await auditAp(
      ctx,
      "supplier_invoice.cancelled",
      "SupplierInvoice",
      id,
      { projectId: result.projectId, companyId: result.companyId },
      { after: { number: inv.number, status: "CANCELLED", cancellationReason }, tx },
    );
    await cancelDraftJournalOnOperationalCancel(ctx, glParams, tx);

    return result;
  };
  const result = options?.tx ? await writeCancellation(options.tx)
    : await prisma.$transaction(writeCancellation, { maxWait: 10_000, timeout: 30_000 });
  if (!options?.tx) await cancelDraftJournalOnOperationalCancel(ctx, glParams);

  return serializeInvoice(result);
}

// ─── Serialization ────────────────────────────────────────────────────────────

type RawInvoice = SupplierInvoice & {
  lines: Array<{
    id: string;
    invoiceId: string;
    wbsNodeId: string | null;
    purchaseOrderLineId: string | null;
    costAnalysisLineId: string | null;
    costType: CostCategory | null;
    description: string;
    quantity: Prisma.Decimal;
    unitPrice: Prisma.Decimal;
    taxRate: Prisma.Decimal;
    discountPct: Prisma.Decimal;
    lineSubtotal: Prisma.Decimal;
    lineTax: Prisma.Decimal;
    lineTotal: Prisma.Decimal;
    sortOrder: number;
  }>;
  supplierContact: { legalName: string; fantasyName: string | null };
  subcontractCertification?: { number: number; subcontractId: string } | null;
};

type RawInvoiceListRow = SupplierInvoice & {
  supplierContact: { legalName: string; fantasyName: string | null };
  payable?: { id: string; status: string; originalAmount: Prisma.Decimal; paidAmount: Prisma.Decimal; creditedAmount: Prisma.Decimal; advanceAppliedAmount: Prisma.Decimal } | null;
  lines?: Array<{ id: string }>;
};

function serializeInvoiceListRow(inv: RawInvoiceListRow): CompanySupplierInvoiceListRow {
  const classFields = classFieldsForSupplierInvoice({
    projectId: inv.projectId,
    purchaseOrderId: inv.purchaseOrderId,
    hasPoLineLink: (inv.lines?.length ?? 0) > 0,
    subcontractCertificationId: inv.subcontractCertificationId,
  });
  return {
    ...stripApParents(inv),
    fxRate: serializeFxRateDecimal(inv.fxRate),
    amountArs: serializeMoneyDecimal(inv.amountArs),
    subtotal:    serializeMoneyDecimal(inv.subtotal),
    taxAmount:   serializeMoneyDecimal(inv.taxAmount),
    iibbPerceptionRate: serializeRatePctDecimal(inv.iibbPerceptionRate),
    iibbPerceptionAmount: serializeMoneyDecimal(inv.iibbPerceptionAmount),
    totalAmount: serializeMoneyDecimal(inv.totalAmount),
    code:        (() => {
      const prefix =
        inv.documentKind === "CREDIT_NOTE"
          ? "NC"
          : inv.documentKind === "DEBIT_NOTE"
            ? "ND"
            : "FP";
      return `${prefix}-${String(inv.number).padStart(5, "0")}`;
    })(),
    supplierName: inv.supplierContact.fantasyName ?? inv.supplierContact.legalName,
    subcontractCertificationCode: null,
    subcontractId: null,
    payable: inv.payable ? {
      id: inv.payable.id,
      status: inv.payable.status,
      balanceDue: serializeMoneyDecimal(outstandingPayableBalance(inv.payable)),
    } : null,
    ...classFields,
  };
}

/** Shared serializer — also used by [D-108] system draft path without VIEW AP. */
export function serializeSupplierInvoice(inv: RawInvoice): SupplierInvoiceView {
  return serializeInvoice(inv);
}

function serializeInvoice(inv: RawInvoice): SupplierInvoiceView {
  const hasPoLineLink = inv.lines.some((l) => l.purchaseOrderLineId);
  const classFields = classFieldsForSupplierInvoice({
    projectId: inv.projectId,
    purchaseOrderId: inv.purchaseOrderId,
    hasPoLineLink,
    subcontractCertificationId: inv.subcontractCertificationId,
  });
  const codePrefix =
    inv.documentKind === "CREDIT_NOTE"
      ? "NC"
      : inv.documentKind === "DEBIT_NOTE"
        ? "ND"
        : "FP";
  return {
    ...stripApParents(inv),
    fxRate: serializeFxRateDecimal(inv.fxRate),
    amountArs: serializeMoneyDecimal(inv.amountArs),
    subtotal:    serializeMoneyDecimal(inv.subtotal),
    taxAmount:   serializeMoneyDecimal(inv.taxAmount),
    iibbPerceptionRate: serializeRatePctDecimal(inv.iibbPerceptionRate),
    iibbPerceptionAmount: serializeMoneyDecimal(inv.iibbPerceptionAmount),
    totalAmount: serializeMoneyDecimal(inv.totalAmount),
    code:        `${codePrefix}-${String(inv.number).padStart(5, "0")}`,
    supplierName: inv.supplierContact.fantasyName ?? inv.supplierContact.legalName,
    subcontractCertificationCode: inv.subcontractCertification
      ? `CERT-SC-${String(inv.subcontractCertification.number).padStart(3, "0")}`
      : null,
    subcontractId: inv.subcontractCertification?.subcontractId ?? null,
    lines: inv.lines.map((l) => ({
      id:          l.id,
      invoiceId:   l.invoiceId,
      wbsNodeId:   l.wbsNodeId,
      purchaseOrderLineId: l.purchaseOrderLineId,
      costAnalysisLineId: l.costAnalysisLineId ?? null,
      costType:    l.costType ?? null,
      description: l.description,
      quantity:    serializeQtyDecimal(l.quantity),
      unitPrice:   serializeUnitPriceDecimal(l.unitPrice),
      taxRate:     serializeRatePctDecimal(l.taxRate),
      discountPct: serializeRatePctDecimal(l.discountPct),
      lineSubtotal: serializeMoneyDecimal(l.lineSubtotal),
      lineTax:     serializeMoneyDecimal(l.lineTax),
      lineTotal:   serializeMoneyDecimal(l.lineTotal),
      sortOrder:   l.sortOrder,
    })),
    ...classFields,
  };
}
