import { Prisma, prisma, Receivable } from "@bloqer/database";
import {
  canEditCompanyAr,
  canMutateArForScope,
  canViewArProjectArea,
  canViewCompanyAr,
} from "./ar-access";
import {
  appendPendingReceivablesFilter,
  appendReceivableStatusFilter,
} from "../finance/receivable-list-filters";
import { openReceivableBalanceWhere } from "../finance/obligation-balance-filter";
import { auditAr } from "./ar-audit";
import { arInvoiceParents, arReceivableParents, assertArReceivableParents, arCancellationReason, stripArParents, assertArTransactionModules } from "./ar-integrity";
import { assertArTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { isCrossCompany } from "../company-scope";
import { ServiceContext, ServiceError } from "../types";
import { ACTIVE_OBLIGATION_STATUSES } from "../finance/obligation-status";
import { assertOptimisticRowUpdate } from "../finance/optimistic-lock";
import { resolvePagination } from "../finance/pagination";
import { assertCanCancelReceivableDirect } from "./receivable-cancel-guards";
import { deriveObligationDisplayStatus, hasOpenObligationBalance, isObligationOverdue, OBLIGATION_OPEN_BALANCE_EPSILON } from "../finance/obligation-date";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { requireProjectAccess, requireProjectAccessIfPresent } from "../security/access";

import {
  computeObligationBalanceDue,
  normalizeObligationBalanceDue,
} from "../finance/obligation-balance";
import {
  formatSalesInvoiceCode,
  RECEIVABLES_FIELD_FETCH_LIMIT,
  utcIsoDate,
  type ReceivablesFieldRow,
} from "./receivables-field";
import {
  classFieldsForSalesInvoice,
  type FinancialClassFields,
} from "../finance/document-class.service";

const MAX_COLLECTIBLE_RECEIVABLES = 500;

// ─── View type ────────────────────────────────────────────────────────────────

export type ReceivableView = Omit<Receivable, "originalAmount" | "paidAmount" | "creditedAmount"> & {
  originalAmount: string;
  paidAmount: string;
  creditedAmount: string;
  balanceDue: string;
  clientName: string;
} & FinancialClassFields;

// ─── Read ─────────────────────────────────────────────────────────────────────

export async function getReceivableById(
  id: string,
  ctx: ServiceContext,
  /** When set (project workspace routes), corporate receivables and cross-project IDs are rejected. */
  projectScopeId?: string,
): Promise<ReceivableView> {
  await assertArTenantModule(ctx);
  if (!canViewArProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver cuentas por cobrar");
  }
  const r = await prisma.receivable.findUnique({
    where: { id },
    include: {
      ...arReceivableParents,
      clientContact: { select: { id: true, tenantId: true, legalName: true, fantasyName: true } },
      salesInvoice: { include: arInvoiceParents },
    },
  });
  if (!r) throw new ServiceError("NOT_FOUND", "Cuenta por cobrar no encontrada");
  if (r.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (projectScopeId !== undefined && r.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "La cuenta por cobrar no pertenece a este proyecto");
  }
  assertArReceivableParents(r, ctx);
  if (r.projectId === null && !canViewCompanyAr(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permisos para ver cuentas por cobrar a nivel empresa");
  await requireProjectAccessIfPresent(r.projectId, ctx);
  const reconciled = r;
  return serializeReceivable({ ...r, ...reconciled });
}

export async function getReceivableBySalesInvoiceId(
  salesInvoiceId: string,
  ctx: ServiceContext,
  /** null = corporate; string = that project; omitted = entity scope with normal access checks. */
  projectScopeId?: string | null,
): Promise<ReceivableView | null> {
  await assertArTenantModule(ctx);
  if (!canViewArProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver cuentas por cobrar");
  }
  const r = await prisma.receivable.findUnique({
    where: { salesInvoiceId },
    include: {
      ...arReceivableParents,
      clientContact: { select: { id: true, tenantId: true, legalName: true, fantasyName: true } },
      salesInvoice: { include: arInvoiceParents },
    },
  });
  if (!r) return null;
  if (r.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (projectScopeId !== undefined && r.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "La cuenta por cobrar no pertenece a este proyecto");
  }
  assertArReceivableParents(r, ctx);
  if (r.projectId === null && !canViewCompanyAr(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permisos para ver cuentas por cobrar a nivel empresa");
  await requireProjectAccessIfPresent(r.projectId, ctx);
  const reconciled = r;
  return serializeReceivable({ ...r, ...reconciled });
}

export type ProjectReceivableListFilters = {
  page?: number;
  pageSize?: number;
};

export type ProjectReceivableListRow = ReceivableView & {
  salesInvoiceCode: string | null;
};

export async function listReceivablesByProject(
  projectId: string,
  ctx: ServiceContext,
  filters?: ProjectReceivableListFilters,
): Promise<{ data: ProjectReceivableListRow[]; total: number }> {
  await assertArTenantModule(ctx);
  if (!canViewArProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver cuentas por cobrar");
  }
  await requireProjectAccess(projectId, ctx);

  const { skip, take } = resolvePagination({
    page: filters?.page,
    pageSize: filters?.pageSize,
  });

  const where = { projectId, tenantId: ctx.tenantId, ...(ctx.companyId ? { companyId: ctx.companyId } : {}) };

  const [rows, total] = await Promise.all([
    prisma.receivable.findMany({
      where,
      include: {
        ...arReceivableParents,
      clientContact: { select: { id: true, tenantId: true, legalName: true, fantasyName: true } },
        salesInvoice: { include: arInvoiceParents },
      },
      orderBy: [{ dueDate: "asc" }, { id: "asc" }],
      skip,
      take,
    }),
    prisma.receivable.count({ where }),
  ]);
  rows.forEach((r) => assertArReceivableParents(r, ctx));
  const reconciled = rows;
  return {
    data: reconciled.map((p, i) => {
      const row = rows[i]!;
      const base = serializeReceivable({ ...row, ...p });
      const num = row.salesInvoice?.number;
      return {
        ...base,
        salesInvoiceCode: num != null ? `FAC-${String(num).padStart(5, "0")}` : null,
      };
    }),
    total,
  };
}

/** Open/partial receivables for collection picker (capped, no pagination). */
export async function listCollectibleReceivablesByProject(
  projectId: string,
  ctx: ServiceContext,
): Promise<(ReceivableView & { salesInvoiceCode: string })[]> {
  await assertArTenantModule(ctx);
  if (!canViewArProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver cuentas por cobrar");
  }
  await requireProjectAccess(projectId, ctx);

  const rows = await prisma.receivable.findMany({
    where: {
      projectId,
      tenantId: ctx.tenantId,
      ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      status: { in: [...ACTIVE_OBLIGATION_STATUSES] },
      ...openReceivableBalanceWhere(),
    },
    include: {
      ...arReceivableParents,
      clientContact: { select: { id: true, tenantId: true, legalName: true, fantasyName: true } },
      salesInvoice: { include: arInvoiceParents },
    },
    orderBy: [{ dueDate: "asc" }, { id: "asc" }],
    take: MAX_COLLECTIBLE_RECEIVABLES,
  });

  rows.forEach((r) => assertArReceivableParents(r, ctx));
  return rows
    .map(row => ({
      ...serializeReceivable(row),
      salesInvoiceCode: formatSalesInvoiceCode(row.salesInvoice.number, row.salesInvoice.documentKind),
    }))
    .filter((r) => new Prisma.Decimal(r.balanceDue).greaterThan(0));
}

export type CompanyReceivableListFilters = {
  status?: "OPEN" | "PARTIAL" | "PAID" | "OVERDUE" | "CANCELLED";
  pendingOnly?: boolean;
  clientContactId?: string;
  dueDateFrom?: string;
  dueDateTo?: string;
  search?: string;
  sortDir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type CompanyReceivableListRow = ReceivableView & {
  projectCode: string;
  projectName: string;
  salesInvoiceCode: string | null;
};

/** Company-level AR label when projectId is null (D-051). */
export const COMPANY_AR_PROJECT_LABEL = "Empresa";

/** All receivables for the tenant company (project and corporate). VIEW AR only. */
export async function listCompanyReceivables(
  ctx: ServiceContext,
  filters?: CompanyReceivableListFilters,
): Promise<{ data: CompanyReceivableListRow[]; total: number }> {
  await assertArTenantModule(ctx);
  if (!canViewCompanyAr(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver cuentas por cobrar a nivel empresa");
  }

  const { skip, take } = resolvePagination({
    page: filters?.page,
    pageSize: filters?.pageSize,
  });

  const search = filters?.search?.trim();
  const where: Prisma.ReceivableWhereInput = {
    tenantId: ctx.tenantId,
    // Receivable.companyId es NOT NULL → scope directo por empresa.
    ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
    ...(filters?.clientContactId ? { clientContactId: filters.clientContactId } : {}),
    ...(filters?.dueDateFrom || filters?.dueDateTo
      ? {
          dueDate: {
            ...(filters.dueDateFrom ? { gte: new Date(filters.dueDateFrom) } : {}),
            ...(filters.dueDateTo ? { lte: new Date(filters.dueDateTo) } : {}),
          },
        }
      : {}),
    ...(search
      ? {
          OR: [
            { clientContact: { legalName: { contains: search, mode: "insensitive" } } },
            { clientContact: { fantasyName: { contains: search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  if (filters?.pendingOnly && !filters.status) {
    appendPendingReceivablesFilter(where);
  }
  appendReceivableStatusFilter(where, filters?.status);

  const dueDir = filters?.sortDir === "desc" ? "desc" : "asc";

  const [rows, total] = await Promise.all([
    prisma.receivable.findMany({
      where,
      include: {
        ...arReceivableParents,
      clientContact: { select: { id: true, tenantId: true, legalName: true, fantasyName: true } },
        salesInvoice: { include: arInvoiceParents },
        project: { select: { id: true, tenantId: true, companyId: true, code: true, name: true } },
      },
      orderBy: [{ dueDate: dueDir }, { id: dueDir }],
      skip,
      take,
    }),
    prisma.receivable.count({ where }),
  ]);

  rows.forEach((r) => assertArReceivableParents(r, ctx));
  const reconciled = rows;
  const data: CompanyReceivableListRow[] = reconciled.map((p, i) => {
    const r = rows[i]!;
    const base = serializeReceivable({ ...r, ...p });
    const num = r.salesInvoice?.number;
    return {
      ...base,
      projectCode: r.project?.code ?? "—",
      projectName: r.project?.name ?? COMPANY_AR_PROJECT_LABEL,
      salesInvoiceCode: num != null ? `FAC-${String(num).padStart(5, "0")}` : null,
    };
  });

  return { data, total };
}

/**
 * Corporate receivable: `projectId === null`. VIEW AR only (D-051).
 */
export async function getCompanyReceivableById(
  id: string,
  ctx: ServiceContext,
): Promise<CompanyReceivableListRow> {
  await assertArTenantModule(ctx);
  if (!canViewCompanyAr(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver cuentas por cobrar a nivel empresa");
  }
  const r = await prisma.receivable.findUnique({
    where: { id },
    include: {
      ...arReceivableParents,
      clientContact: { select: { id: true, tenantId: true, legalName: true, fantasyName: true } },
      salesInvoice: { include: arInvoiceParents },
    },
  });
  if (!r) throw new ServiceError("NOT_FOUND", "Cuenta por cobrar no encontrada");
  if (r.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (r.projectId !== null) {
    throw new ServiceError(
      "FORBIDDEN",
      "Esta cuenta está asignada a un proyecto; usá el espacio de trabajo del proyecto",
    );
  }
  if (isCrossCompany(r.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La cuenta no pertenece a la empresa activa");
  }
  assertArReceivableParents(r, ctx);
  const reconciled = r;
  const base = serializeReceivable({ ...r, ...reconciled });
  const num = r.salesInvoice?.number;
  return {
    ...base,
    projectCode: "—",
    projectName: COMPANY_AR_PROJECT_LABEL,
    salesInvoiceCode: num != null ? `FAC-${String(num).padStart(5, "0")}` : null,
  };
}

export type ReceivablesFieldBoardResult = {
  rows: ReceivablesFieldRow[];
  total: number;
  truncatedFetch: boolean;
};

/**
 * Lightweight Field list: receivables only (invoice number + optional project name).
 * Skips aging and related invoices/collections. Not a second collection engine.
 * Company scope matches `listCompanyReceivables` (project + corporate).
 */
export async function listReceivablesFieldBoard(
  ctx: ServiceContext,
  scope: { projectId: string } | { company: true },
): Promise<ReceivablesFieldBoardResult> {
  await assertArTenantModule(ctx);

  const where: Prisma.ReceivableWhereInput = { tenantId: ctx.tenantId, ...(ctx.companyId ? { companyId: ctx.companyId } : {}) };

  if ("projectId" in scope) {
    if (!canViewArProjectArea(ctx.roles)) {
      throw new ServiceError("FORBIDDEN", "Sin permisos para ver cuentas por cobrar");
    }
    await requireProjectAccess(scope.projectId, ctx);
    where.projectId = scope.projectId;
  } else {
    if (!canViewCompanyAr(ctx.roles)) {
      throw new ServiceError("FORBIDDEN", "Sin permisos para ver cuentas por cobrar a nivel empresa");
    }
    if (ctx.companyId) where.companyId = ctx.companyId;
  }

  const [rows, total] = await Promise.all([
    prisma.receivable.findMany({
      where,
      include: {
        ...arReceivableParents,
      clientContact: { select: { id: true, tenantId: true, legalName: true, fantasyName: true } },
        salesInvoice: { include: arInvoiceParents },
        project: { select: { id: true, tenantId: true, companyId: true, name: true, code: true } },
      },
      orderBy: [{ dueDate: "asc" }, { id: "asc" }],
      take: RECEIVABLES_FIELD_FETCH_LIMIT,
    }),
    prisma.receivable.count({ where }),
  ]);

  rows.forEach((r) => assertArReceivableParents(r, ctx));
  const reconciled = rows;
  const mapped: ReceivablesFieldRow[] = reconciled.map((p, i) => {
    const row = rows[i]!;
    const { salesInvoice, project, ...receivableWithContact } = row;
    const base = serializeReceivable({
      ...receivableWithContact,
      ...p,
      salesInvoice,
    });
    return {
      id: base.id,
      clientName: base.clientName,
      salesInvoiceId: base.salesInvoiceId,
      salesInvoiceCode: formatSalesInvoiceCode(salesInvoice.number, salesInvoice.documentKind),
      projectId: base.projectId,
      projectName: project?.name ?? null,
      issueDateIso: utcIsoDate(base.issueDate),
      dueDateIso: utcIsoDate(base.dueDate),
      currency: base.currency,
      originalAmount: base.originalAmount,
      paidAmount: base.paidAmount,
      balanceDue: base.balanceDue,
      status: base.status,
    };
  });

  return {
    rows: mapped,
    total,
    truncatedFetch: total > RECEIVABLES_FIELD_FETCH_LIMIT,
  };
}

/**
 * Guard for company Finanzas mutations (cobrar / cancelar) — D-051.
 * Ensures the receivable is corporate and belongs to the active company.
 */
export async function assertCompanyReceivableMutable(
  id: string,
  ctx: ServiceContext,
): Promise<void> {
  await assertArTenantModule(ctx);
  if (!canEditCompanyAr(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para modificar cuentas por cobrar");
  }
  const r = await prisma.receivable.findUnique({
    where: { id },
    select: { tenantId: true, projectId: true, companyId: true },
  });
  if (!r || r.tenantId !== ctx.tenantId) {
    throw new ServiceError("NOT_FOUND", "Cuenta por cobrar no encontrada");
  }
  if (r.projectId !== null) {
    throw new ServiceError(
      "FORBIDDEN",
      "Esta cuenta está asignada a un proyecto; usá el espacio de trabajo del proyecto",
    );
  }
  if (isCrossCompany(r.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La cuenta no pertenece a la empresa activa");
  }
}

export type ReceivablesProjectSummary = {
  totalByCurrency: { currency: string; amount: string }[];
  overdueByCurrency: { currency: string; amount: string }[];
};

/** Lightweight aggregation for project finance overview (no full list). */
export async function summarizeReceivablesByProject(
  projectId: string,
  ctx: ServiceContext,
): Promise<ReceivablesProjectSummary> {
  await assertArTenantModule(ctx);
  if (!canViewArProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver cuentas por cobrar");
  }
  await requireProjectAccess(projectId, ctx);

  const rows = await prisma.receivable.findMany({
    where: { projectId, tenantId: ctx.tenantId, ...(ctx.companyId ? { companyId: ctx.companyId } : {}) },
    select: {
      currency: true,
      originalAmount: true,
      paidAmount: true,
      creditedAmount: true,
      dueDate: true,
      status: true,
    },
  });

  const total = new Map<string, Prisma.Decimal>();
  const overdue = new Map<string, Prisma.Decimal>();
  const zero = new Prisma.Decimal(0);

  for (const r of rows) {
    if (r.status === "CANCELLED") continue;
    const bal = computeObligationBalanceDue(r.originalAmount, r.paidAmount, r.creditedAmount);
    if (!hasOpenObligationBalance(bal, OBLIGATION_OPEN_BALANCE_EPSILON)) continue;
    const cur = r.currency;
    total.set(cur, (total.get(cur) ?? zero).add(bal));
    if (isObligationOverdue(r.dueDate)) {
      overdue.set(cur, (overdue.get(cur) ?? zero).add(bal));
    }
  }

  const toRows = (m: Map<string, Prisma.Decimal>) =>
    [...m.entries()]
      .filter(([, v]) => hasOpenObligationBalance(v, OBLIGATION_OPEN_BALANCE_EPSILON))
      .map(([currency, amount]) => ({ currency, amount: serializeMoneyDecimal(amount) }))
      .sort((a, b) => a.currency.localeCompare(b.currency));

  return { totalByCurrency: toRows(total), overdueByCurrency: toRows(overdue) };
}

export async function cancelReceivable(
  id: string,
  ctx: ServiceContext,
  projectScopeId?: string,
  reason?: string,
): Promise<Receivable> {
  await assertArTenantModule(ctx);

  const preview = await prisma.receivable.findUnique({
    where: { id },
    select: { tenantId: true, projectId: true, companyId: true },
  });
  if (!preview) throw new ServiceError("NOT_FOUND", "Cuenta por cobrar no encontrada");
  if (preview.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (projectScopeId !== undefined && preview.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "La cuenta por cobrar no pertenece a este proyecto");
  }
  if (isCrossCompany(preview.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La cuenta no pertenece a la empresa activa");
  }
  if (!canMutateArForScope(ctx.roles, preview.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para cancelar cuentas por cobrar");
  }

  await requireProjectAccessIfPresent(preview.projectId, ctx);
  const updated = await prisma.$transaction(async (tx) => {
    await assertArTransactionModules(tx, ctx);
    const r = await tx.receivable.findUnique({ where: { id }, include: arReceivableParents });
    if (!r) throw new ServiceError("NOT_FOUND", "Cuenta por cobrar no encontrada");
    if (r.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    assertArReceivableParents(r, ctx);
    if (r.status === "CANCELLED") return r;
    const cancellationReason = arCancellationReason("ISSUED", reason);

    const salesInvoice = await tx.salesInvoice.findUnique({
      where: { id: r.salesInvoiceId },
      select: { status: true, number: true },
    });
    const activeCollections = await tx.collection.count({
      where: { receivableId: id, status: "CONFIRMED", tenantId: ctx.tenantId },
    });
    assertCanCancelReceivableDirect({
      salesInvoiceStatus: salesInvoice?.status,
      activeCollectionCount: activeCollections,
      paidAmount: r.paidAmount,
    });

    const receivableCancel = await tx.receivable.updateMany({
      where: { id, status: { not: "CANCELLED" }, paidAmount: r.paidAmount },
      data: { status: "CANCELLED", updatedBy: ctx.actorUserId },
    });
    assertOptimisticRowUpdate(
      receivableCancel.count,
      "El saldo cambió mientras cancelabas la cuenta. Revisá cobranzas e intentá de nuevo.",
    )
    const updated = await tx.receivable.findUniqueOrThrow({ where: { id } });

    await auditAr(
      ctx,
      "receivable.cancelled",
      "Receivable",
      id,
      { projectId: updated.projectId, companyId: updated.companyId },
      { after: { status: "CANCELLED", number: salesInvoice?.number ?? null, cancellationReason }, tx },
    );

    return updated;
  }, { timeout: 30_000, maxWait: 10_000 });

  return updated;
}

type RawReceivable = Receivable & {
  clientContact: { legalName: string; fantasyName: string | null };
  salesInvoice?: { number?: number; certificationId?: string | null } | null;
};



function serializeReceivable(r: RawReceivable): ReceivableView {
  const rawBalance = computeObligationBalanceDue(r.originalAmount, r.paidAmount, r.creditedAmount);
  const balanceDue = normalizeObligationBalanceDue(rawBalance);
  const status = deriveObligationDisplayStatus(r.status, rawBalance, r.dueDate, undefined, r.paidAmount, r.creditedAmount);
  const classFields = classFieldsForSalesInvoice({
    projectId: r.projectId,
    certificationId: r.salesInvoice?.certificationId,
  });
  return {
    ...stripArParents(r),
    status,
    originalAmount: serializeMoneyDecimal(r.originalAmount),
    paidAmount: serializeMoneyDecimal(r.paidAmount),
    creditedAmount: serializeMoneyDecimal(r.creditedAmount),
    balanceDue: serializeMoneyDecimal(balanceDue),
    clientName: r.clientContact.fantasyName ?? r.clientContact.legalName,
    ...classFields,
  };
}
