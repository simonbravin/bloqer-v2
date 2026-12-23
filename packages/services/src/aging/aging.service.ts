import { Prisma, prisma } from "@bloqer/database";
import { canViewApProjectArea, canViewCompanyAp } from "../ap/ap-access";
import { canViewArProjectArea, canViewCompanyAr } from "../ar/ar-access";
import { assertApTenantModule, assertArTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { ServiceContext, ServiceError } from "../types";
import { deriveObligationDisplayStatus, hasOpenObligationBalance, obligationDaysOverdue, parseObligationAsOfDate, startOfDayUtc } from "../finance/obligation-date";
import { computeObligationBalanceDue } from "../finance/obligation-balance";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { requireProjectAccess } from "../security/access";
import { assertObligationReadIntegrity } from "../finance/obligation-read-integrity";

const ZERO = new Prisma.Decimal(0);

// ─── Types ────────────────────────────────────────────────────────────────────

export type AgingBucket = "current" | "1_30" | "31_60" | "61_90" | "90_plus";

export type AgingFilters = {
  companyId?: string;
  projectId?: string;
  /** Finanzas empresa AP: solo obligaciones sin obra (`projectId` null). */
  corporateOnly?: boolean;
  contactId?: string;
  currency?: string;
  asOfDate?: string;
  includePaid?: boolean;
  bucket?: AgingBucket;
  search?: string;
};

/** Display label in aging rows when AP line has no project (es-AR product copy). */
export const AGING_AP_COMPANY_PROJECT_LABEL = "Empresa (general)";

/** Display label in aging rows when AR line has no project (D-051). */
export const AGING_AR_COMPANY_PROJECT_LABEL = "Empresa";

export type AgingItem = {
  id: string;
  /** Source company label for a cross-project / organization summary. */
  companyName?: string;
  invoiceId: string;
  invoiceNumber: number;
  projectId: string | null;
  projectName: string;
  issueDate: string;
  dueDate: string;
  daysOverdue: number;
  originalAmount: string;
  paidAmount: string;
  creditedAmount: string;
  advanceAppliedAmount?: string;
  balanceDue: string;
  status: string;
  bucket: AgingBucket;
  currency: string;
};

export type AgingRow = {
  contactId: string;
  contactName: string;
  currency: string;
  totalBalance: string;
  current: string;
  bucket1_30: string;
  bucket31_60: string;
  bucket61_90: string;
  bucket90Plus: string;
  items: AgingItem[];
};

export type AgingTotals = {
  current: string;
  bucket1_30: string;
  bucket31_60: string;
  bucket61_90: string;
  bucket90Plus: string;
  totalOverdue: string;
  totalBalance: string;
};

export type AgingReport = {
  asOfDate: string;
  /** A single currency, or zero for an empty report. Mixed currencies have no scalar total. */
  totals: AgingTotals | null;
  byCurrency: Record<string, AgingTotals>;
  rows: AgingRow[];
};

// ─── Internal accumulator ─────────────────────────────────────────────────────

type BucketAcc = {
  current: Prisma.Decimal;
  b1_30: Prisma.Decimal;
  b31_60: Prisma.Decimal;
  b61_90: Prisma.Decimal;
  b90Plus: Prisma.Decimal;
};

function newAcc(): BucketAcc {
  return { current: ZERO, b1_30: ZERO, b31_60: ZERO, b61_90: ZERO, b90Plus: ZERO };
}

function addToBucket(acc: BucketAcc, bucket: AgingBucket, amount: Prisma.Decimal) {
  if (bucket === "current")  { acc.current  = acc.current.add(amount);  return; }
  if (bucket === "1_30")     { acc.b1_30    = acc.b1_30.add(amount);    return; }
  if (bucket === "31_60")    { acc.b31_60   = acc.b31_60.add(amount);   return; }
  if (bucket === "61_90")    { acc.b61_90   = acc.b61_90.add(amount);   return; }
  acc.b90Plus = acc.b90Plus.add(amount);
}

function serializeAcc(acc: BucketAcc): AgingTotals {
  const totalOverdue = acc.b1_30.add(acc.b31_60).add(acc.b61_90).add(acc.b90Plus);
  const totalBalance = acc.current.add(totalOverdue);
  return {
    current:     serializeMoneyDecimal(acc.current),
    bucket1_30:  serializeMoneyDecimal(acc.b1_30),
    bucket31_60: serializeMoneyDecimal(acc.b31_60),
    bucket61_90: serializeMoneyDecimal(acc.b61_90),
    bucket90Plus: serializeMoneyDecimal(acc.b90Plus),
    totalOverdue: serializeMoneyDecimal(totalOverdue),
    totalBalance: serializeMoneyDecimal(totalBalance),
  };
}

function rowBalance(acc: BucketAcc): string {
  return serializeMoneyDecimal(acc.current.add(acc.b1_30).add(acc.b31_60).add(acc.b61_90).add(acc.b90Plus));
}

function getBucket(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 0) return "current";
  if (daysOverdue <= 30) return "1_30";
  if (daysOverdue <= 60) return "31_60";
  if (daysOverdue <= 90) return "61_90";
  return "90_plus";
}

function toDateStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function matchesSearch(q: string, contactName: string, invoiceNumber: number, projectName: string): boolean {
  const lower = q.toLowerCase();
  return (
    contactName.toLowerCase().includes(lower) ||
    String(invoiceNumber).includes(lower) ||
    projectName.toLowerCase().includes(lower)
  );
}

// ─── AR Aging ─────────────────────────────────────────────────────────────────

export async function getReceivableAgingReport(
  filters: AgingFilters,
  ctx: ServiceContext,
): Promise<AgingReport> {
  await assertArTenantModule(ctx);
  assertAgingCompanyFilter(filters, ctx);
  // D-056: tenant-wide / company aging = company-finance roles; project filter = project area.
  if (filters.projectId) {
    if (!canViewArProjectArea(ctx.roles)) {
      throw new ServiceError("FORBIDDEN", "Sin permisos para ver el aging de cuentas por cobrar");
    }
    await requireProjectAccess(filters.projectId, ctx);
  } else if (!canViewCompanyAr(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver el aging de cuentas por cobrar a nivel empresa");
  }

  const asOf = parseObligationAsOfDate(filters.asOfDate);

  const rows = await prisma.receivable.findMany({
    where: {
      tenantId: ctx.tenantId,
      status:   { notIn: filters.includePaid ? ["CANCELLED"] : ["CANCELLED", "PAID"] },
      // Receivable.companyId es NOT NULL → scope directo; filtro explícito (URL) tiene prioridad.
      ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      ...(filters.companyId ? { companyId: filters.companyId } : {}),
      ...(filters.projectId ? { projectId: filters.projectId } : {}),
      ...(filters.corporateOnly ? { projectId: null } : {}),
      ...(filters.contactId ? { clientContactId:  filters.contactId } : {}),
      ...(filters.currency  ? { currency:         filters.currency  } : {}),
    },
    include: {
      company: { select: { id: true, tenantId: true, name: true } },
      clientContact: { select: { id: true, tenantId: true, legalName: true, fantasyName: true } },
      salesInvoice: { select: { id: true, number: true, issueDate: true, tenantId: true, companyId: true, projectId: true, clientContactId: true, currency: true, totalAmount: true, documentKind: true, status: true } },
      project: { select: { id: true, tenantId: true, companyId: true, name: true } },
    },
    orderBy: { dueDate: "asc" },
  });

  type GroupEntry = { contactId: string; contactName: string; currency: string; acc: BucketAcc; items: AgingItem[] };
  const groupMap   = new Map<string, GroupEntry>();
  const globalAcc  = newAcc();
  const curMap     = new Map<string, BucketAcc>();

  for (const r of rows) {
    assertObligationReadIntegrity(r, {
      company: r.company, contact: r.clientContact, contactId: r.clientContactId,
      project: r.project, invoiceId: r.salesInvoiceId,
      invoice: { ...r.salesInvoice, contactId: r.salesInvoice.clientContactId },
    });
    const balanceDue = computeObligationBalanceDue(
      r.originalAmount,
      r.paidAmount,
      r.creditedAmount,
    );
    if (!filters.includePaid && !hasOpenObligationBalance(balanceDue)) continue;

    const contactName  = r.clientContact.fantasyName ?? r.clientContact.legalName;
    const invoiceNumber = r.salesInvoice.number;
    const projectName  = r.project?.name ?? AGING_AR_COMPANY_PROJECT_LABEL;

    if (filters.search && !matchesSearch(filters.search, contactName, invoiceNumber, projectName)) continue;

    const dueDate = startOfDayUtc(new Date(r.dueDate));
    const daysOverdue = obligationDaysOverdue(dueDate, asOf);
    const bucket = getBucket(daysOverdue);

    if (filters.bucket && bucket !== filters.bucket) continue;

    const status = deriveObligationDisplayStatus(r.status, balanceDue, dueDate, asOf, r.paidAmount, r.creditedAmount);

    const item: AgingItem = {
      id:             r.id,
      companyName:    r.company.name,
      invoiceId:      r.salesInvoice.id,
      invoiceNumber,
      projectId:      r.projectId,
      projectName,
      issueDate:      toDateStr(new Date(r.salesInvoice.issueDate)),
      dueDate:        toDateStr(dueDate),
      daysOverdue,
      originalAmount: serializeMoneyDecimal(r.originalAmount),
      paidAmount:     serializeMoneyDecimal(r.paidAmount),
      creditedAmount: serializeMoneyDecimal(r.creditedAmount),
      balanceDue:     serializeMoneyDecimal(balanceDue),
      status,
      bucket,
      currency:       r.currency,
    };

    const key = `${r.clientContactId}::${r.currency}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, { contactId: r.clientContactId, contactName, currency: r.currency, acc: newAcc(), items: [] });
    }
    const g = groupMap.get(key)!;
    g.items.push(item);
    addToBucket(g.acc, bucket, balanceDue);
    addToBucket(globalAcc, bucket, balanceDue);
    if (!curMap.has(r.currency)) curMap.set(r.currency, newAcc());
    addToBucket(curMap.get(r.currency)!, bucket, balanceDue);
  }

  return buildReport(toDateStr(asOf), globalAcc, curMap, groupMap);
}

// ─── AP Aging ─────────────────────────────────────────────────────────────────

export async function getPayableAgingReport(
  filters: AgingFilters,
  ctx: ServiceContext,
): Promise<AgingReport> {
  return (await getPayableAgingSnapshot(filters, ctx)).report;
}

/** The general total and the two scopes must use the same authorized rows. */
export async function getPayableAgingSnapshot(filters: AgingFilters, ctx: ServiceContext) {
  await assertApTenantModule(ctx);
  assertAgingCompanyFilter(filters, ctx);
  // D-056: tenant-wide / corporate aging = company-finance roles; project filter = project area.
  if (filters.projectId) {
    if (!canViewApProjectArea(ctx.roles)) {
      throw new ServiceError("FORBIDDEN", "Sin permisos para ver el aging de cuentas por pagar");
    }
    await requireProjectAccess(filters.projectId, ctx);
  } else if (!canViewCompanyAp(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver el aging de cuentas por pagar a nivel empresa");
  }

  const asOf = parseObligationAsOfDate(filters.asOfDate);

  const projectFilter = filters.corporateOnly
    ? { projectId: null as null }
    : filters.projectId
      ? { projectId: filters.projectId }
      : {};

  const rows = await prisma.payable.findMany({
    where: {
      tenantId: ctx.tenantId,
      status:   { notIn: filters.includePaid ? ["CANCELLED"] : ["CANCELLED", "PAID"] },
      // Payable.companyId es NOT NULL → scope directo; filtro explícito (URL) tiene prioridad.
      ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      ...(filters.companyId ? { companyId: filters.companyId } : {}),
      ...projectFilter,
      ...(filters.contactId ? { supplierContactId: filters.contactId } : {}),
      ...(filters.currency ? { currency: filters.currency } : {}),
    },
    include: {
      company: { select: { id: true, tenantId: true, name: true, legalName: true } },
      supplierContact: { select: { id: true, tenantId: true, legalName: true, fantasyName: true } },
      supplierInvoice: { select: { id: true, number: true, issueDate: true, tenantId: true, companyId: true, projectId: true, supplierContactId: true, currency: true, totalAmount: true, documentKind: true, status: true } },
      project: { select: { id: true, tenantId: true, companyId: true, name: true } },
    },
    orderBy: { dueDate: "asc" },
  });

  type GroupEntry = { contactId: string; contactName: string; currency: string; acc: BucketAcc; items: AgingItem[] };
  const groupMap  = new Map<string, GroupEntry>();
  const globalAcc = newAcc();
  const curMap    = new Map<string, BucketAcc>();

  const balances = new Map<string, { withoutProject: Prisma.Decimal; projects: Prisma.Decimal }>();
  for (const p of rows) {
    assertObligationReadIntegrity(p, {
      company: p.company, contact: p.supplierContact, contactId: p.supplierContactId,
      project: p.project, invoiceId: p.supplierInvoiceId,
      invoice: { ...p.supplierInvoice, contactId: p.supplierInvoice.supplierContactId },
    });
    const balanceDue = computeObligationBalanceDue(
      p.originalAmount,
      p.paidAmount,
      p.creditedAmount,
      p.advanceAppliedAmount,
    );
    if (!filters.includePaid && !hasOpenObligationBalance(balanceDue)) continue;

    const contactName   = p.supplierContact.fantasyName ?? p.supplierContact.legalName;
    const invoiceNumber = p.supplierInvoice.number;
    const projectName   = p.project?.name ?? AGING_AP_COMPANY_PROJECT_LABEL;

    if (filters.search && !matchesSearch(filters.search, contactName, invoiceNumber, projectName)) continue;

    const dueDate = startOfDayUtc(new Date(p.dueDate));
    const daysOverdue = obligationDaysOverdue(dueDate, asOf);
    const bucket = getBucket(daysOverdue);

    if (filters.bucket && bucket !== filters.bucket) continue;

    const status = deriveObligationDisplayStatus(p.status, balanceDue, dueDate, asOf, p.paidAmount, p.creditedAmount, p.advanceAppliedAmount);

    const item: AgingItem = {
      id:             p.id,
      companyName:    p.company.legalName?.trim() || p.company.name,
      invoiceId:      p.supplierInvoice.id,
      invoiceNumber,
      projectId:      p.projectId,
      projectName,
      issueDate:      toDateStr(new Date(p.supplierInvoice.issueDate)),
      dueDate:        toDateStr(dueDate),
      daysOverdue,
      originalAmount: serializeMoneyDecimal(p.originalAmount),
      paidAmount:     serializeMoneyDecimal(p.paidAmount),
      creditedAmount: serializeMoneyDecimal(p.creditedAmount),
      advanceAppliedAmount: serializeMoneyDecimal(p.advanceAppliedAmount),
      balanceDue:     serializeMoneyDecimal(balanceDue),
      status,
      bucket,
      currency:       p.currency,
    };

    const key = `${p.supplierContactId}::${p.currency}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, { contactId: p.supplierContactId, contactName, currency: p.currency, acc: newAcc(), items: [] });
    }
    const g = groupMap.get(key)!;
    g.items.push(item);
    addToBucket(g.acc, bucket, balanceDue);
    addToBucket(globalAcc, bucket, balanceDue);
    if (!curMap.has(p.currency)) curMap.set(p.currency, newAcc());
    addToBucket(curMap.get(p.currency)!, bucket, balanceDue);
    const scope = p.projectId === null ? "withoutProject" : "projects";
    const pair = balances.get(p.currency) ?? { withoutProject: ZERO, projects: ZERO };
    pair[scope] = pair[scope].add(balanceDue);
    balances.set(p.currency, pair);
  }

  return {
    report: buildReport(toDateStr(asOf), globalAcc, curMap, groupMap),
    balanceByScope: Array.from(balances, ([currency, pair]) => ({
      currency,
      withoutProject: serializeMoneyDecimal(pair.withoutProject),
      projects: serializeMoneyDecimal(pair.projects),
    })),
  };
}

// ─── Shared builder ───────────────────────────────────────────────────────────

function buildReport(
  asOfDate: string,
  globalAcc: BucketAcc,
  curMap: Map<string, BucketAcc>,
  groupMap: Map<string, { contactId: string; contactName: string; currency: string; acc: BucketAcc; items: AgingItem[] }>,
): AgingReport {
  const byCurrency: Record<string, AgingTotals> = {};
  for (const [cur, acc] of curMap.entries()) {
    byCurrency[cur] = serializeAcc(acc);
  }

  const rows: AgingRow[] = Array.from(groupMap.values()).map((g) => ({
    contactId:   g.contactId,
    contactName: g.contactName,
    currency:    g.currency,
    totalBalance: rowBalance(g.acc),
    current:      serializeMoneyDecimal(g.acc.current),
    bucket1_30:   serializeMoneyDecimal(g.acc.b1_30),
    bucket31_60:  serializeMoneyDecimal(g.acc.b31_60),
    bucket61_90:  serializeMoneyDecimal(g.acc.b61_90),
    bucket90Plus: serializeMoneyDecimal(g.acc.b90Plus),
    items:        g.items,
  }));

  return { asOfDate, totals: curMap.size > 1 ? null : serializeAcc(globalAcc), byCurrency, rows };
}

function assertAgingCompanyFilter(filters: AgingFilters, ctx: ServiceContext): void {
  if (ctx.companyId && filters.companyId && ctx.companyId !== filters.companyId) {
    throw new ServiceError("FORBIDDEN", "El filtro corresponde a otra empresa");
  }
  if (filters.projectId && filters.corporateOnly) {
    throw new ServiceError("VALIDATION", "Elegí una obra o las obligaciones de empresa");
  }
}
