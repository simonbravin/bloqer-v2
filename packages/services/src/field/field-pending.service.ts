import { prisma, type Prisma } from "@bloqer/database";
import { productCalendarDateUtc } from "@bloqer/utils";
import { COVERAGE_BATCH_SIZE, coverageOrderSelect, purchaseOrderBillingStates } from "../ap/purchase-order-invoice-coverage";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { resolveUserDisplayNames } from "../user/resolve-user-display-names";
import { ServiceError, type ServiceContext } from "../types";
import { MAX_EXPORT_ROWS } from "../finance/pagination";
import { assertOperationalExportLimit, OperationalExportLimitError } from "../report-exports/operational-list-export-pure";
import { companyScopeFilter } from "../company-scope";
import {
  FIELD_PENDING_GROUP_BY_SOURCE,
  fieldPendingComprasStageOrder,
  fieldPendingSourcesForActor,
  resolveFieldPendingProjectFilter,
  type FieldPendingGroup,
  type FieldPendingSource,
} from "./field-pending-access";
import { getCompanyProcurementSettings } from "../procurement/company-procurement-settings.service";
import { procurementCompany, procurementCompanyName } from "../procurement/procurement-company";
import { willApproveAutoConfirmPo } from "../procurement/purchase-order-workflow.service";
import {
  projectIdWhereForScope,
  requireProjectAccess,
  resolveAccessibleProjectScope,
} from "../security/access";

const INBOX_LIMIT = 80;
const STALE_MS = 3 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days between a Date column and the product calendar “today”. Negative → not yet due (0). */
function daysOverdueFromDate(reference: Date | null | undefined): number {
  if (!reference) return 0;
  const today = productCalendarDateUtc().getTime();
  const ref = new Date(
    Date.UTC(reference.getUTCFullYear(), reference.getUTCMonth(), reference.getUTCDate()),
  ).getTime();
  return Math.max(0, Math.floor((today - ref) / DAY_MS));
}

export type FieldPendingItem = {
  entityType: FieldPendingSource;
  entityId: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  group: FieldPendingGroup;
  typeLabel: string;
  title: string;
  /** Keep the sortable code separate from the company-qualified inbox title. */
  documentCode?: string;
  companyName?: string | null;
  description: string | null;
  statusLabel: string;
  /** Primary CTA on the card (Cotizar / Aprobar / Confirmar al proveedor / Recibir / Registrar factura). */
  actionLabel: string;
  amount: string | null;
  currency: string | null;
  requestedByName: string | null;
  occurredAt: Date;
  href: string;
  priority: "normal" | "stale";
  /** Days past a date field relevant to the item ([D-097]). 0 = on time. */
  overdueDays: number;
};

export type FieldPendingCounts = {
  total: number;
  purchaseRequests: number;
  purchaseOrders: number;
  purchaseOrdersToConfirm: number;
  purchaseOrdersToReceive: number;
  /** OC parcial/totalmente recibida con cobertura de facturación pendiente ([D-097], [D-108]). */
  purchaseOrdersToInvoice: number;
  jobsiteLogs: number;
  certifications: number;
  subcontractCertifications: number;
};

export type FieldPendingList = {
  items: FieldPendingItem[];
  counts: FieldPendingCounts;
  queryMs: number;
  limitWarning?: string;
};

export type FieldPendingFilters = {
  projectId?: string;
  group?: FieldPendingGroup;
};

function stalePriority(occurredAt: Date): "normal" | "stale" {
  return Date.now() - occurredAt.getTime() >= STALE_MS ? "stale" : "normal";
}

function emptyCounts(): FieldPendingCounts {
  return {
    total: 0,
    purchaseRequests: 0,
    purchaseOrders: 0,
    purchaseOrdersToConfirm: 0,
    purchaseOrdersToReceive: 0,
    purchaseOrdersToInvoice: 0,
    jobsiteLogs: 0,
    certifications: 0,
    subcontractCertifications: 0,
  };
}

const purchaseIdentitySelect = {
  companyId: true,
  project: { select: { tenantId: true, companyId: true, code: true, name: true } },
} as const;

type PendingPurchase = {
  number: number;
  companyId: string;
  project: { tenantId: string; companyId: string | null };
};

/** Only load labels for authorized purchase rows that will be displayed.
 * Counters and scoped inboxes do not need a company lookup. */
async function pendingCompanyNames(ctx: ServiceContext, documents: PendingPurchase[]) {
  const names = new Map<string, string>();
  if (ctx.companyId || !documents.length) return names;
  const ids = new Set<string>();
  for (const row of documents) {
    if (row.project.tenantId !== ctx.tenantId || (row.project.companyId && row.project.companyId !== row.companyId)) {
      throw new ServiceError("CONFLICT", "La empresa del pendiente de compras no coincide con la obra.");
    }
    ids.add(row.companyId);
  }
  const companies = await prisma.company.findMany({
    where: { tenantId: ctx.tenantId, id: { in: [...ids] } },
    select: { id: true, ...procurementCompany.select },
  });
  for (const company of companies) {
    const label = procurementCompanyName(company, ctx);
    if (label) names.set(company.id, label);
  }
  if ([...ids].some(id => !names.has(id))) {
    throw new ServiceError("CONFLICT", "No se pudo verificar la empresa del pendiente de compras.");
  }
  return names;
}

const pendingOrderSelect = {
  ...coverageOrderSelect,
  number: true, totalAmount: true, createdAt: true, status: true, createdBy: true, originRequestedByUserId: true,
  ...purchaseIdentitySelect,
  supplierContact: { select: { fantasyName: true, legalName: true } },
  receipts: {
    where: { status: "CONFIRMED" }, orderBy: { receiptDate: "asc" },
    select: { receiptDate: true, tenantId: true, companyId: true, projectId: true, supplierContactId: true },
  },
} as const satisfies Prisma.PurchaseOrderSelect;

type PendingOrder = Prisma.PurchaseOrderGetPayload<{ select: typeof pendingOrderSelect }>;

/** Count by order, including its share of consolidated invoices. A reserved
 * but unissued draft links back to the same invoice from every origin. */
async function readPendingPurchaseOrderInvoices(
  tenantId: string, where: Prisma.PurchaseOrderWhereInput, list: boolean, limit = INBOX_LIMIT,
) {
  const items: Array<PendingOrder & {
    draftCount: number; draftId: string | null; hasIssuedInvoice: boolean; firstReceiptDate: Date;
  }> = [];
  let after: string | undefined;
  let count = 0;
  for (;;) {
    const orders: PendingOrder[] = await prisma.purchaseOrder.findMany({
      where, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: COVERAGE_BATCH_SIZE,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      select: pendingOrderSelect,
    });
    const valid = orders.filter(row => row.tenantId === tenantId &&
      (!row.project.companyId || row.companyId === row.project.companyId) && row.receipts.length &&
      row.receipts.every(receipt => receipt.tenantId === tenantId && receipt.companyId === row.companyId &&
        receipt.projectId === row.projectId && receipt.supplierContactId === row.supplierContactId));
    const billing = await purchaseOrderBillingStates(tenantId, valid);
    for (const row of valid) {
      const state = billing.get(row.id);
      if (!state?.pending) continue;
      count++;
      if (list && items.length < limit) items.push({
        ...row, firstReceiptDate: row.receipts[0]!.receiptDate, draftCount: state.draftCount, draftId: state.draftId, hasIssuedInvoice: state.hasIssuedInvoice,
      });
    }
    if (orders.length < COVERAGE_BATCH_SIZE) break;
    after = orders.at(-1)!.id;
  }
  return { count, items };
}

export async function getMyFieldPendingCounts(
  ctx: ServiceContext,
  filters?: { projectId?: string },
): Promise<FieldPendingCounts> {
  const list = await getMyFieldPendingItems(ctx, { ...filters, countsOnly: true });
  return list.counts;
}

export async function getMyFieldPendingItems(
  ctx: ServiceContext,
  filters?: FieldPendingFilters & { countsOnly?: boolean; complete?: boolean },
): Promise<FieldPendingList> {
  const started = Date.now();
  const gate = await getTenantModuleGate(ctx);
  const sources = fieldPendingSourcesForActor(ctx.roles, gate);
  const projectFilter = resolveFieldPendingProjectFilter(filters?.projectId);
  if (projectFilter) {
    await requireProjectAccess(projectFilter, ctx);
  }
  const scope = await resolveAccessibleProjectScope(ctx);
  const groupFilter = filters?.group;
  const countsOnly = filters?.countsOnly === true;
  // Full inbox/export reads must never silently retain the historical 80-per-source cap.
  const limit = filters?.complete ? MAX_EXPORT_ROWS + 1 : INBOX_LIMIT;

  const activeSources = groupFilter
    ? sources.filter((s) => FIELD_PENDING_GROUP_BY_SOURCE[s] === groupFilter)
    : sources;

  const projectScopeWhere = projectFilter ? { projectId: projectFilter } : projectIdWhereForScope(scope);
  const projectWhere = {
    ...projectScopeWhere,
    // These operational sources have companyId NOT NULL; Certification is nullable below.
    ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
  };
  const certificationProjectWhere = {
    ...projectScopeWhere,
    ...companyScopeFilter(ctx),
    // Legacy certifications can have no company of their own and inherit a budget's scope.
    budget: { tenantId: ctx.tenantId, ...projectScopeWhere, ...companyScopeFilter(ctx) },
  };
  const counts = emptyCounts();
  const items: FieldPendingItem[] = [];

  const runPr = activeSources.includes("PURCHASE_REQUEST");
  const runPo = activeSources.includes("PURCHASE_ORDER");
  const runPoConfirm = activeSources.includes("PURCHASE_ORDER_CONFIRM");
  const runPoReceipt = activeSources.includes("PURCHASE_ORDER_RECEIPT");
  const runPoInvoice = activeSources.includes("PURCHASE_ORDER_INVOICE");
  const runLog = activeSources.includes("JOBSITE_LOG");
  const runCert = activeSources.includes("CERTIFICATION");
  const runSubCert = activeSources.includes("SUBCONTRACT_CERTIFICATION");

  const countPr = sources.includes("PURCHASE_REQUEST");
  const countPo = sources.includes("PURCHASE_ORDER");
  const countPoConfirm = sources.includes("PURCHASE_ORDER_CONFIRM");
  const countPoReceipt = sources.includes("PURCHASE_ORDER_RECEIPT");
  const countPoInvoice = sources.includes("PURCHASE_ORDER_INVOICE");
  const countLog = sources.includes("JOBSITE_LOG");
  const countCert = sources.includes("CERTIFICATION");
  const countSubCert = sources.includes("SUBCONTRACT_CERTIFICATION");

  const poReceiptStatuses = ["CONFIRMED", "PARTIALLY_RECEIVED"] as Array<
    "CONFIRMED" | "PARTIALLY_RECEIVED"
  >;
  const poReceiptWhere = {
    tenantId: ctx.tenantId,
    status: { in: poReceiptStatuses },
    closures: { none: { reopenedAt: null } },
    ...projectWhere,
  };

  const prListPromise =
    runPr && !countsOnly
      ? prisma.purchaseRequest.findMany({
          where: {
            tenantId: ctx.tenantId,
            status: "SUBMITTED",
            ...projectWhere,
            // Align with count: exclude fully awarded SCs ([BR-PUR-024]).
            lines: { some: { awardedPurchaseOrderId: null } },
          },
          orderBy: [{ submittedAt: "asc" }, { createdAt: "asc" }],
          take: limit,
          select: {
            id: true,
            number: true,
            createdAt: true,
            submittedAt: true,
            neededByDate: true,
            requestedByUserId: true,
            createdBy: true,
            projectId: true,
            ...purchaseIdentitySelect,
            quotes: {
              where: { status: { in: ["RECEIVED", "SELECTED"] } },
              select: { id: true },
              take: 1,
            },
            lines: { select: { awardedPurchaseOrderId: true } },
          },
        })
      : Promise.resolve(null);

  const poListPromise =
    runPo && !countsOnly
      ? prisma.purchaseOrder.findMany({
          where: { tenantId: ctx.tenantId, status: "SUBMITTED", ...projectWhere },
          orderBy: { createdAt: "asc" },
          take: limit,
          select: {
            id: true,
            number: true,
            totalAmount: true,
            currency: true,
            fxRate: true,
            totalAmountArs: true,
            createdAt: true,
            createdBy: true,
            originRequestedByUserId: true,
            projectId: true,
            ...purchaseIdentitySelect,
            supplierContact: { select: { fantasyName: true, legalName: true } },
            lines: { select: { varianceTier: true } },
          },
        })
      : Promise.resolve(null);

  const poConfirmListPromise =
    runPoConfirm && !countsOnly
      ? prisma.purchaseOrder.findMany({
          where: { tenantId: ctx.tenantId, status: "APPROVED", ...projectWhere },
          // FIFO by approval time (not OC creation) so recently-approved old drafts don't starve.
          orderBy: [{ approvedAt: "asc" }, { createdAt: "asc" }],
          take: limit,
          select: {
            id: true,
            number: true,
            totalAmount: true,
            currency: true,
            createdAt: true,
            approvedAt: true,
            createdBy: true,
            originRequestedByUserId: true,
            projectId: true,
            ...purchaseIdentitySelect,
            supplierContact: { select: { fantasyName: true, legalName: true } },
          },
        })
      : Promise.resolve(null);

  const poReceiptListPromise =
    runPoReceipt && !countsOnly
      ? prisma.purchaseOrder.findMany({
          where: poReceiptWhere,
          orderBy: [{ confirmedAt: "asc" }, { createdAt: "asc" }],
          take: limit,
          select: {
            id: true,
            number: true,
            totalAmount: true,
            currency: true,
            createdAt: true,
            confirmedAt: true,
            expectedDeliveryDate: true,
            status: true,
            createdBy: true,
            originRequestedByUserId: true,
            projectId: true,
            ...purchaseIdentitySelect,
            supplierContact: { select: { fantasyName: true, legalName: true } },
          },
        })
      : Promise.resolve(null);

  const logListPromise =
    runLog && !countsOnly
      ? prisma.jobsiteLog.findMany({
          where: { tenantId: ctx.tenantId, status: "SUBMITTED", ...projectWhere },
          orderBy: { createdAt: "asc" },
          take: limit,
          select: {
            id: true,
            title: true,
            logDate: true,
            createdAt: true,
            createdBy: true,
            projectId: true,
            project: { select: { code: true, name: true } },
          },
        })
      : Promise.resolve(null);

  const certListPromise =
    runCert && !countsOnly
      ? prisma.certification.findMany({
          where: { tenantId: ctx.tenantId, status: "ISSUED", ...certificationProjectWhere },
          orderBy: { createdAt: "asc" },
          take: limit,
          select: {
            id: true,
            number: true,
            totalAmount: true,
            createdAt: true,
            createdBy: true,
            issueDate: true,
            projectId: true,
            project: { select: { code: true, name: true } },
            budget: { select: { currency: true } },
          },
        })
      : Promise.resolve(null);

  const subCertListPromise =
    runSubCert && !countsOnly
      ? prisma.subcontractCertification.findMany({
          where: { tenantId: ctx.tenantId, status: "ISSUED", ...projectWhere },
          orderBy: { createdAt: "asc" },
          take: limit,
          select: {
            id: true,
            number: true,
            createdAt: true,
            createdBy: true,
            projectId: true,
            subcontractId: true,
            project: { select: { code: true, name: true } },
            subcontractorContact: { select: { fantasyName: true, legalName: true } },
          },
        })
      : Promise.resolve(null);

  const poInvoiceWhere: Prisma.PurchaseOrderWhereInput = {
    tenantId: ctx.tenantId,
    status: { in: ["PARTIALLY_RECEIVED", "RECEIVED"] },
    project: { tenantId: ctx.tenantId }, company: { tenantId: ctx.tenantId }, supplierContact: { tenantId: ctx.tenantId },
    receipts: { some: { tenantId: ctx.tenantId, status: "CONFIRMED", ...projectWhere } },
    lines: { some: { receivedQuantity: { gt: 0 }, lineTotal: { gt: 0 } } },
    ...projectWhere,
  };

  const [
    prs,
    pos,
    posConfirm,
    posReceipt,
    pendingInvoiceOrders,
    logs,
    certs,
    subCerts,
    prCount,
    poCount,
    poConfirmCount,
    poReceiptCount,
    logCount,
    certCount,
    subCertCount,
  ] = await Promise.all([
    prListPromise,
    poListPromise,
    poConfirmListPromise,
    poReceiptListPromise,
    countPoInvoice
      ? readPendingPurchaseOrderInvoices(ctx.tenantId, poInvoiceWhere, runPoInvoice && !countsOnly, limit)
      : Promise.resolve({ count: 0, items: [] }),
    logListPromise,
    certListPromise,
    subCertListPromise,
    countPr
      ? prisma.purchaseRequest.count({
          where: {
            tenantId: ctx.tenantId,
            status: "SUBMITTED",
            ...projectWhere,
            // Exclude fully awarded SCs still in SUBMITTED race windows ([BR-PUR-024]).
            lines: { some: { awardedPurchaseOrderId: null } },
          },
        })
      : Promise.resolve(0),
    countPo
      ? prisma.purchaseOrder.count({
          where: { tenantId: ctx.tenantId, status: "SUBMITTED", ...projectWhere },
        })
      : Promise.resolve(0),
    countPoConfirm
      ? prisma.purchaseOrder.count({
          where: { tenantId: ctx.tenantId, status: "APPROVED", ...projectWhere },
        })
      : Promise.resolve(0),
    countPoReceipt
      ? prisma.purchaseOrder.count({ where: poReceiptWhere })
      : Promise.resolve(0),
    countLog
      ? prisma.jobsiteLog.count({
          where: { tenantId: ctx.tenantId, status: "SUBMITTED", ...projectWhere },
        })
      : Promise.resolve(0),
    countCert
      ? prisma.certification.count({
          where: { tenantId: ctx.tenantId, status: "ISSUED", ...certificationProjectWhere },
        })
      : Promise.resolve(0),
    countSubCert
      ? prisma.subcontractCertification.count({
          where: { tenantId: ctx.tenantId, status: "ISSUED", ...projectWhere },
        })
      : Promise.resolve(0),
  ]);

  counts.purchaseRequests = prCount;
  counts.purchaseOrders = poCount;
  counts.purchaseOrdersToConfirm = poConfirmCount;
  counts.purchaseOrdersToReceive = poReceiptCount;
  counts.purchaseOrdersToInvoice = pendingInvoiceOrders.count;
  counts.jobsiteLogs = logCount;
  counts.certifications = certCount;
  counts.subcontractCertifications = subCertCount;
  counts.total =
    counts.purchaseRequests +
    counts.purchaseOrders +
    counts.purchaseOrdersToConfirm +
    counts.purchaseOrdersToReceive +
    counts.purchaseOrdersToInvoice +
    counts.jobsiteLogs +
    counts.certifications +
    counts.subcontractCertifications;

  if (countsOnly) {
    return { items: [], counts, queryMs: Date.now() - started };
  }
  if (filters?.complete) {
    const selectedTotal = groupFilter === "compras"
      ? prCount + poCount + poConfirmCount + poReceiptCount + pendingInvoiceOrders.count
      : groupFilter === "obra" ? logCount
      : groupFilter === "certificaciones" ? certCount + subCertCount : counts.total;
    assertOperationalExportLimit(selectedTotal);
  }
  const posInvoice = pendingInvoiceOrders.items;

  const actorIds: Array<string | null> = [];
  if (Array.isArray(prs)) {
    for (const row of prs) actorIds.push(row.requestedByUserId, row.createdBy);
  }
  if (Array.isArray(pos)) {
    for (const row of pos) actorIds.push(row.originRequestedByUserId, row.createdBy);
  }
  if (Array.isArray(posConfirm)) {
    for (const row of posConfirm) actorIds.push(row.originRequestedByUserId, row.createdBy);
  }
  if (Array.isArray(posReceipt)) {
    for (const row of posReceipt) actorIds.push(row.originRequestedByUserId, row.createdBy);
  }
  for (const row of posInvoice) actorIds.push(row.originRequestedByUserId, row.createdBy);
  if (Array.isArray(logs)) {
    for (const row of logs) actorIds.push(row.createdBy);
  }
  if (Array.isArray(certs)) {
    for (const row of certs) actorIds.push(row.createdBy);
  }
  if (Array.isArray(subCerts)) {
    for (const row of subCerts) actorIds.push(row.createdBy);
  }
  const [names, companyNames] = await Promise.all([
    resolveUserDisplayNames(actorIds),
    pendingCompanyNames(ctx, [
      ...(prs ?? []), ...(pos ?? []), ...(posConfirm ?? []), ...(posReceipt ?? []), ...posInvoice,
    ]),
  ]);
  function purchaseIdentity(prefix: "SC" | "OC", row: PendingPurchase) {
    const documentCode = `${prefix}-${String(row.number).padStart(3, "0")}`;
    const companyName = companyNames.get(row.companyId) ?? null;
    return { documentCode, companyName, title: companyName ? `${documentCode} · ${companyName}` : documentCode };
  }

  if (Array.isArray(prs)) {
    const openPrs = prs
      .filter((row) => {
        const total = row.lines.length;
        const awarded = row.lines.filter((l) => l.awardedPurchaseOrderId != null).length;
        // Fully awarded SC leave pendientes — follow-through is on the N OCs ([BR-PUR-024]).
        return !(total > 0 && awarded === total);
      })
      .slice(0, limit);

    for (const row of openPrs) {
      const occurredAt = row.submittedAt ?? row.createdAt;
      const hasQuotes = row.quotes.length > 0;
      const awarded = row.lines.filter((l) => l.awardedPurchaseOrderId != null).length;
      const partial = awarded > 0;
      const overdueDays = daysOverdueFromDate(row.neededByDate);
      items.push({
        entityType: "PURCHASE_REQUEST",
        entityId: row.id,
        projectId: row.projectId,
        projectCode: row.project.code,
        projectName: row.project.name,
        group: "compras",
        typeLabel: "Solicitud de compra",
        ...purchaseIdentity("SC", row),
        description: null,
        statusLabel: partial
          ? "Adjudicar resto"
          : hasQuotes
            ? "Elegir cotización"
            : "Espera cotizaciones",
        actionLabel: partial
          ? "Adjudicar resto"
          : hasQuotes
            ? "Elegir cotización"
            : "Cotizar",
        amount: null,
        currency: null,
        requestedByName:
          (row.requestedByUserId && names.get(row.requestedByUserId)) ||
          (row.createdBy && names.get(row.createdBy)) ||
          null,
        occurredAt,
        href: `/proyectos/${row.projectId}/solicitudes-compra/${row.id}`,
        priority: stalePriority(occurredAt),
        overdueDays,
      });
    }
  }

  if (Array.isArray(pos)) {
    const settingsByCompany = new Map<
      string,
      Awaited<ReturnType<typeof getCompanyProcurementSettings>>
    >();
    for (const row of pos) {
      if (!settingsByCompany.has(row.companyId)) {
        settingsByCompany.set(
          row.companyId,
          await getCompanyProcurementSettings(row.companyId, ctx),
        );
      }
      const settings = settingsByCompany.get(row.companyId)!;
      const willAutoConfirm = willApproveAutoConfirmPo(settings, {
        totalAmount: row.totalAmount,
        currency: row.currency,
        fxRate: row.fxRate,
        totalAmountArs: row.totalAmountArs,
        lines: row.lines,
      });
      const requestedBy =
        (row.originRequestedByUserId && names.get(row.originRequestedByUserId)) ||
        (row.createdBy && names.get(row.createdBy)) ||
        null;
      items.push({
        entityType: "PURCHASE_ORDER",
        entityId: row.id,
        projectId: row.projectId,
        projectCode: row.project.code,
        projectName: row.project.name,
        group: "compras",
        typeLabel: "Orden de compra",
        ...purchaseIdentity("OC", row),
        description: row.supplierContact.fantasyName ?? row.supplierContact.legalName,
        statusLabel: willAutoConfirm
          ? "Pendiente de aprobación (compromete al aprobar)"
          : "Pendiente de aprobación",
        actionLabel: willAutoConfirm ? "Aprobar y comprometer" : "Aprobar",
        amount: serializeMoneyDecimal(row.totalAmount),
        currency: row.currency,
        requestedByName: requestedBy,
        occurredAt: row.createdAt,
        href: `/proyectos/${row.projectId}/ordenes-compra/${row.id}`,
        priority: stalePriority(row.createdAt),
        overdueDays: 0,
      });
    }
  }

  if (Array.isArray(posConfirm)) {
    for (const row of posConfirm) {
      const occurredAt = row.approvedAt ?? row.createdAt;
      const requestedBy =
        (row.originRequestedByUserId && names.get(row.originRequestedByUserId)) ||
        (row.createdBy && names.get(row.createdBy)) ||
        null;
      items.push({
        entityType: "PURCHASE_ORDER_CONFIRM",
        entityId: row.id,
        projectId: row.projectId,
        projectCode: row.project.code,
        projectName: row.project.name,
        group: "compras",
        typeLabel: "Orden de compra",
        ...purchaseIdentity("OC", row),
        description: `${row.supplierContact.fantasyName ?? row.supplierContact.legalName} · Confirmar reserva $ (Comprometido)`,
        statusLabel: "Pendiente de confirmar",
        actionLabel: "Confirmar al proveedor",
        amount: serializeMoneyDecimal(row.totalAmount),
        currency: row.currency,
        requestedByName: requestedBy,
        occurredAt,
        href: `/proyectos/${row.projectId}/ordenes-compra/${row.id}`,
        priority: stalePriority(occurredAt),
        overdueDays: 0,
      });
    }
  }

  if (Array.isArray(posReceipt)) {
    for (const row of posReceipt) {
      const occurredAt = row.confirmedAt ?? row.createdAt;
      const requestedBy =
        (row.originRequestedByUserId && names.get(row.originRequestedByUserId)) ||
        (row.createdBy && names.get(row.createdBy)) ||
        null;
      const overdueDays = daysOverdueFromDate(row.expectedDeliveryDate);
      items.push({
        entityType: "PURCHASE_ORDER_RECEIPT",
        entityId: row.id,
        projectId: row.projectId,
        projectCode: row.project.code,
        projectName: row.project.name,
        group: "compras",
        typeLabel: "Orden de compra",
        ...purchaseIdentity("OC", row),
        description: row.supplierContact.fantasyName ?? row.supplierContact.legalName,
        statusLabel:
          row.status === "PARTIALLY_RECEIVED"
            ? "Recepción parcial"
            : "Pendiente de recepción",
        actionLabel: "Recibir",
        amount: serializeMoneyDecimal(row.totalAmount),
        currency: row.currency,
        requestedByName: requestedBy,
        occurredAt,
        // Deep-link to the receive form (CTA says Recibir, not Revisar).
        href: `/proyectos/${row.projectId}/ordenes-compra/${row.id}/recepciones/nueva`,
        priority: stalePriority(occurredAt),
        overdueDays,
      });
    }
  }

  for (const row of posInvoice) {
    const firstReceiptDate = row.firstReceiptDate;
    const occurredAt = firstReceiptDate ?? row.createdAt;
    const requestedBy =
      (row.originRequestedByUserId && names.get(row.originRequestedByUserId)) ||
      (row.createdBy && names.get(row.createdBy)) ||
      null;
    const overdueDays = daysOverdueFromDate(firstReceiptDate);
    const draftId = row.draftId;
    items.push({
      entityType: "PURCHASE_ORDER_INVOICE",
      entityId: row.id,
      projectId: row.projectId,
      projectCode: row.project.code,
      projectName: row.project.name,
      group: "compras",
      typeLabel: "Orden de compra",
      ...purchaseIdentity("OC", row),
      description: row.supplierContact.fantasyName ?? row.supplierContact.legalName,
      statusLabel: row.draftCount > 1 ? `${row.draftCount} borradores de factura` : draftId
        ? "Borrador de factura pendiente de emitir"
        : row.hasIssuedInvoice
          ? "Recepción con facturación pendiente"
          : row.status === "PARTIALLY_RECEIVED"
            ? "Recibida parcialmente sin factura"
            : "Recibida sin factura",
      actionLabel: row.draftCount > 1 ? "Revisar borradores" : draftId ? "Completar factura" : "Registrar factura",
      amount: serializeMoneyDecimal(row.totalAmount),
      currency: row.currency,
      requestedByName: requestedBy,
      occurredAt,
      href: draftId
        ? `/proyectos/${row.projectId}/facturas-proveedor/${draftId}`
        : `/proyectos/${row.projectId}/ordenes-compra/${row.id}?siguiente=facturar#facturar`,
      priority: stalePriority(occurredAt),
      overdueDays,
    });
  }

  if (Array.isArray(logs)) {
    for (const row of logs) {
      items.push({
        entityType: "JOBSITE_LOG",
        entityId: row.id,
        projectId: row.projectId,
        projectCode: row.project.code,
        projectName: row.project.name,
        group: "obra",
        typeLabel: "Parte de obra",
        title: row.title?.trim() || "Parte de obra",
        description: null,
        statusLabel: "Pendiente de aprobación",
        actionLabel: "Revisar",
        amount: null,
        currency: null,
        requestedByName: (row.createdBy && names.get(row.createdBy)) || null,
        occurredAt: row.createdAt,
        href: `/proyectos/${row.projectId}/libro-obra/${row.id}`,
        priority: stalePriority(row.createdAt),
        overdueDays: 0,
      });
    }
  }

  if (Array.isArray(certs)) {
    for (const row of certs) {
      items.push({
        entityType: "CERTIFICATION",
        entityId: row.id,
        projectId: row.projectId,
        projectCode: row.project.code,
        projectName: row.project.name,
        group: "certificaciones",
        typeLabel: "Certificación cliente",
        title: `CERT-${String(row.number).padStart(3, "0")}`,
        description: null,
        statusLabel: "Pendiente de aprobación",
        actionLabel: "Revisar",
        amount: serializeMoneyDecimal(row.totalAmount),
        currency: row.budget.currency,
        requestedByName: (row.createdBy && names.get(row.createdBy)) || null,
        occurredAt: row.issueDate ?? row.createdAt,
        href: `/proyectos/${row.projectId}/certificaciones/${row.id}`,
        priority: stalePriority(row.issueDate ?? row.createdAt),
        overdueDays: 0,
      });
    }
  }

  if (Array.isArray(subCerts)) {
    for (const row of subCerts) {
      items.push({
        entityType: "SUBCONTRACT_CERTIFICATION",
        entityId: row.id,
        projectId: row.projectId,
        projectCode: row.project.code,
        projectName: row.project.name,
        group: "certificaciones",
        typeLabel: "Certificación de subcontrato",
        title: `CERT-SC-${String(row.number).padStart(3, "0")}`,
        description:
          row.subcontractorContact.fantasyName ?? row.subcontractorContact.legalName,
        statusLabel: "Pendiente de aprobación",
        actionLabel: "Revisar",
        amount: null,
        currency: null,
        requestedByName: (row.createdBy && names.get(row.createdBy)) || null,
        occurredAt: row.createdAt,
        href: `/proyectos/${row.projectId}/subcontratos/${row.subcontractId}/certificaciones/${row.id}`,
        priority: stalePriority(row.createdAt),
        overdueDays: 0,
      });
    }
  }

  // Portero: within Compras filter, pipeline stage then overdue then FIFO.
  // Other filters / Todos: overdue-first ([D-097]) then FIFO (do not sink obra/cert).
  items.sort((a, b) => {
    if (groupFilter === "compras") {
      const stageA = fieldPendingComprasStageOrder(a.entityType);
      const stageB = fieldPendingComprasStageOrder(b.entityType);
      if (stageA !== stageB) return stageA - stageB;
    }
    if (a.overdueDays !== b.overdueDays) return b.overdueDays - a.overdueDays;
    return a.occurredAt.getTime() - b.occurredAt.getTime();
  });

  if (filters?.complete) assertOperationalExportLimit(items.length);
  return { items, counts, queryMs: Date.now() - started };
}


/** Preserve scope controls when the full inbox exceeds the export limit. */
export async function getMyFieldPendingInbox(
  ctx: ServiceContext,
  filters?: FieldPendingFilters,
): Promise<FieldPendingList> {
  try {
    return await getMyFieldPendingItems(ctx, { ...filters, complete: true });
  } catch (error) {
    if (!(error instanceof OperationalExportLimitError)) throw error;
    const bounded = await getMyFieldPendingItems(ctx, filters);
    return {
      ...bounded,
      limitWarning: "La consulta supera el límite de lectura completa. Mostramos una selección de pendientes; la búsqueda y los indicadores se aplican a esta selección. Elegí una obra o categoría para acotar la consulta. Las exportaciones que superen el límite se rechazan: no se descargan archivos incompletos.",
    };
  }
}

