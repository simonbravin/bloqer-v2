import { Prisma, prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { productCalendarDateUtc } from "@bloqer/utils";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { outstandingPayableBalance } from "../finance/obligation-balance";
import {
  deriveObligationDisplayStatus,
  isObligationOverdue,
  parseObligationAsOfDate,
} from "../finance/obligation-date";
import { canViewProcurementProjectArea } from "../procurement/procurement-access";
import { projectIdWhereForScope, resolveAccessibleProjectScope } from "../security/access";
import { assertTenantModuleEnabledWithGate, getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { canRegisterApPayment, canViewApProjectArea, canViewCompanyAp } from "./ap-access";
import {
  apInvoiceParents,
  apPayableParents,
  apPaymentParents,
  assertApPayableReadParents,
  assertApPaymentReadParents,
  assertApReadRoot,
  requireApProjectReadScope,
} from "./ap-integrity";
import {
  advanceAmounts,
  readAdvanceMovements,
  readApprovedScopeAdvances,
  type AdvanceRead,
} from "./supplier-advance-read";

export type SupplierAccountFilters = {
  projectId?: string;
  supplierContactId?: string;
  companyId?: string;
  currency?: string;
  site?: string;
  search?: string;
  view?: "open" | "movements" | "advances";
  from?: string;
  to?: string;
  page?: number;
};

const payableSelect = {
  id: true,
  tenantId: true,
  companyId: true,
  projectId: true,
  supplierContactId: true,
  supplierInvoiceId: true,
  issueDate: true,
  dueDate: true,
  currency: true,
  status: true,
  originalAmount: true,
  paidAmount: true,
  creditedAmount: true,
  advanceAppliedAmount: true,
  company: { select: { id: true, tenantId: true, name: true, legalName: true } },
  supplierContact: apPayableParents.supplierContact,
  project: { select: { id: true, name: true, tenantId: true, companyId: true, status: true } },
  supplierInvoice: {
    select: {
      ...apInvoiceParents,
      id: true,
      tenantId: true,
      companyId: true,
      supplierContactId: true,
      projectId: true,
      number: true,
      documentKind: true,
      status: true,
      currency: true,
      totalAmount: true,
      issueDate: true,
      fxRate: true,
      referencedSupplierInvoiceId: true,
      subcontractCertificationId: true,
      purchaseOrderId: true,
      purchaseOrder: { select: { ...apInvoiceParents.purchaseOrder.select, number: true } },
    },
  },
} satisfies Prisma.PayableSelect;
type Debt = Prisma.PayableGetPayload<{ select: typeof payableSelect }>;
type Party = Pick<Debt, "companyId" | "company" | "supplierContactId" | "supplierContact" | "currency">;
type Entry = {
  id: string;
  date: string;
  kind: "INVOICE" | "DEBIT_NOTE" | "CREDIT_NOTE" | "PAYMENT" | "ADVANCE" | "APPLICATION" | "REFUND";
  code: string;
  projectId: string | null;
  project: string | null;
  amount: string;
  cancelled: boolean;
  invoiceId?: string;
  payableId?: string;
  paymentId?: string;
  advanceId?: string;
  fxRate?: string;
};

const iso = (date: Date) => date.toISOString().slice(0, 10);
const documentCode = (inv: { documentKind: string; number: number }) =>
  `${inv.documentKind === "DEBIT_NOTE" ? "ND" : inv.documentKind === "CREDIT_NOTE" ? "NC" : "FP"}-${String(inv.number).padStart(5, "0")}`;
const orderCode = (number: number) => `OC-${String(number).padStart(3, "0")}`;
const contextLabel = (row: { projectId: string | null; project: { name: string } | null }) => ({
  projectId: row.projectId,
  project: row.project?.name ?? null,
});
const partyKey = (row: Party) => JSON.stringify([row.companyId, row.supplierContactId, row.currency]);
const normalize = (value: string) =>
  value
    .trim()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("es-AR");

function emptySummary(row: Party) {
  return {
    companyId: row.companyId,
    company: row.company.legalName?.trim() || row.company.name,
    supplierContactId: row.supplierContactId,
    name: row.supplierContact.legalName,
    alias: row.supplierContact.fantasyName,
    currency: row.currency,
    original: new Prisma.Decimal(0),
    paid: new Prisma.Decimal(0),
    credited: new Prisma.Decimal(0),
    applied: new Prisma.Decimal(0),
    available: new Prisma.Decimal(0),
    balance: new Prisma.Decimal(0),
    overdue: new Prisma.Decimal(0),
    openCount: 0,
    overdueCount: 0,
    advanceCount: 0,
  };
}

function summarize(debts: Debt[], advances: AdvanceRead[], today: Date) {
  const byParty = new Map<string, ReturnType<typeof emptySummary>>();
  function group(row: Party) {
    const key = partyKey(row);
    const summary = byParty.get(key) ?? emptySummary(row);
    byParty.set(key, summary);
    return summary;
  }
  for (const debt of debts) {
    const account = group(debt);
    if (debt.status === "CANCELLED") continue;
    const due = outstandingPayableBalance(debt);
    account.original = account.original.plus(debt.originalAmount);
    account.paid = account.paid.plus(debt.paidAmount);
    account.credited = account.credited.plus(debt.creditedAmount);
    account.applied = account.applied.plus(debt.advanceAppliedAmount);
    account.balance = account.balance.plus(due);
    if (due.gt(0)) {
      account.openCount++;
      if (isObligationOverdue(debt.dueDate, today)) {
        account.overdue = account.overdue.plus(due);
        account.overdueCount++;
      }
    }
  }
  for (const row of advances) {
    const account = group(row);
    account.advanceCount++;
    if (!row.cancelledAt) account.available = account.available.plus(advanceAmounts(row).available);
  }
  return [...byParty.values()]
    .map((a) => ({
      ...a,
      original: serializeMoneyDecimal(a.original),
      paid: serializeMoneyDecimal(a.paid),
      credited: serializeMoneyDecimal(a.credited),
      applied: serializeMoneyDecimal(a.applied),
      balance: serializeMoneyDecimal(a.balance),
      overdue: serializeMoneyDecimal(a.overdue),
      available: serializeMoneyDecimal(a.available),
    }))
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, "es") ||
        a.company.localeCompare(b.company, "es") ||
        a.currency.localeCompare(b.currency) ||
        a.supplierContactId.localeCompare(b.supplierContactId) ||
        a.companyId.localeCompare(b.companyId),
    );
}

function describeDebt(row: Debt, today: Date, allowPayment: boolean, allowOrders: boolean) {
  const invoice = row.supplierInvoice;
  const balance = outstandingPayableBalance(row);
  const status = deriveObligationDisplayStatus(
    row.status,
    balance,
    row.dueDate,
    today,
    row.paidAmount,
    row.creditedAmount,
    row.advanceAppliedAmount,
  );
  const origins = invoice.purchaseOrder
    ? [invoice.purchaseOrder]
    : invoice.orderAllocations.map((a) => a.purchaseOrder);
  return {
    id: row.id,
    invoiceId: row.supplierInvoiceId,
    code: documentCode(invoice),
    ...contextLabel(row),
    issue: iso(row.issueDate),
    due: iso(row.dueDate),
    status,
    balance: serializeMoneyDecimal(balance),
    original: serializeMoneyDecimal(row.originalAmount),
    paid: serializeMoneyDecimal(row.paidAmount),
    credited: serializeMoneyDecimal(row.creditedAmount),
    applied: serializeMoneyDecimal(row.advanceAppliedAmount),
    canPay: allowPayment && (!row.project || row.project.status === "ACTIVE") && balance.gt(0) && status !== "PAID",
    orders: origins.map((oc) => ({ code: orderCode(oc.number), id: allowOrders ? oc.id : null })),
  };
}

async function movements(
  tx: Prisma.TransactionClient,
  ctx: ServiceContext,
  debts: Debt[],
  advances: AdvanceRead[],
  canSeeCash: boolean,
  from?: string,
  to?: string,
) {
  const rows: Entry[] = [];
  const inRange = (date: string) => (!from || date >= from) && (!to || date <= to);
  const add = (entry: Entry) => {
    if (inRange(entry.date)) rows.push(entry);
  };
  const debtById = new Map(debts.map((row) => [row.id, row]));
  const invoiceIds = debts.map((row) => row.supplierInvoiceId);
  const [payments, credits, cash] = await Promise.all([
    debts.length
      ? tx.payment.findMany({
          where: { tenantId: ctx.tenantId, payableId: { in: [...debtById.keys()] } },
          include: apPaymentParents,
        })
      : [],
    debts.length
      ? tx.supplierInvoice.findMany({
          where: {
            tenantId: ctx.tenantId,
            documentKind: "CREDIT_NOTE",
            status: { not: "DRAFT" },
            referencedSupplierInvoiceId: { in: invoiceIds },
          },
          include: apInvoiceParents,
        })
      : [],
    canSeeCash ? readAdvanceMovements(tx, ctx, advances) : [],
  ]);
  for (const debt of debts) {
    const invoice = debt.supplierInvoice;
    add({
      id: invoice.id,
      invoiceId: invoice.id,
      payableId: debt.id,
      date: iso(invoice.issueDate),
      kind: invoice.documentKind === "DEBIT_NOTE" ? "DEBIT_NOTE" : "INVOICE",
      code: documentCode(invoice),
      ...contextLabel(debt),
      amount: serializeMoneyDecimal(debt.originalAmount),
      fxRate: invoice.fxRate.toFixed(6),
      cancelled: debt.status === "CANCELLED",
    });
  }
  for (const payment of payments) {
    assertApPaymentReadParents(payment, ctx);
    const debt = debtById.get(payment.payableId)!;
    add({
      id: payment.id,
      paymentId: payment.id,
      invoiceId: debt.supplierInvoiceId,
      date: iso(payment.paymentDate),
      kind: "PAYMENT",
      code: documentCode(debt.supplierInvoice),
      ...contextLabel(payment),
      amount: serializeMoneyDecimal(payment.amount),
      cancelled: payment.status === "CANCELLED",
      fxRate: payment.fxRate.toFixed(6),
    });
  }
  for (const credit of credits) {
    assertApReadRoot(credit, ctx);
    add({
      id: credit.id,
      invoiceId: credit.id,
      date: iso(credit.issueDate),
      kind: "CREDIT_NOTE",
      code: documentCode(credit),
      ...contextLabel(credit),
      amount: serializeMoneyDecimal(credit.totalAmount),
      cancelled: credit.status === "CANCELLED",
      fxRate: credit.fxRate.toFixed(6),
    });
  }
  const byAdvance = new Map(advances.map((a) => [a.id, a]));
  for (const advance of advances) {
    const oc = orderCode(advance.purchaseOrder.number);
    add({
      id: advance.id,
      advanceId: advance.id,
      date: iso(advance.paymentDate),
      kind: "ADVANCE",
      code: oc,
      ...contextLabel(advance),
      amount: serializeMoneyDecimal(advance.amount),
      cancelled: !!advance.cancelledAt,
    });
    for (const app of advance.applications) {
      add({
        id: app.id,
        advanceId: advance.id,
        invoiceId: app.payable.supplierInvoiceId,
        date: iso(app.applicationDate),
        kind: "APPLICATION",
        code: `${oc} · ${documentCode(app.payable.supplierInvoice)}`,
        ...contextLabel(advance),
        amount: serializeMoneyDecimal(app.amount),
        cancelled: !!app.reversedAt,
      });
    }
  }
  for (const movement of cash) {
    const advance = movement.sourceId && byAdvance.get(movement.sourceId);
    if (!advance || movement.type !== "INFLOW") continue;
    add({
      id: movement.id,
      advanceId: advance.id,
      date: iso(movement.movementDate),
      kind: "REFUND",
      code: orderCode(advance.purchaseOrder.number),
      ...contextLabel(advance),
      amount: serializeMoneyDecimal(movement.amount),
      cancelled: movement.status === "CANCELLED",
    });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

/** Supplier AP is a current-state read. A history period must never reduce today's debt. */
export async function getSupplierAccount(ctx: ServiceContext, filters: SupplierAccountFilters = {}) {
  const gate = await getTenantModuleGate(ctx);
  assertTenantModuleEnabledWithGate(gate, "AP");
  const inProject = filters.projectId !== undefined;
  if (inProject ? !canViewApProjectArea(ctx.roles) : !canViewCompanyAp(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permiso para consultar la cuenta corriente.");
  }
  if (filters.companyId && ctx.companyId && filters.companyId !== ctx.companyId) {
    throw new ServiceError("NOT_FOUND", "Cuenta no disponible.");
  }
  const project = inProject ? await requireApProjectReadScope(filters.projectId!, ctx) : null;
  // AP can be enabled independently of the general Projects workspace.
  const projects = project ? { projectIds: [project.projectId] } : await resolveAccessibleProjectScope(ctx);
  const site = inProject ? undefined : filters.site;
  const companyId = project?.companyId ?? ctx.companyId;
  if (companyId && filters.companyId && companyId !== filters.companyId)
    throw new ServiceError("NOT_FOUND", "Cuenta no disponible.");
  const scope = {
    tenantId: ctx.tenantId,
    ...(companyId || filters.companyId ? { companyId: companyId || filters.companyId } : {}),
    ...(filters.supplierContactId ? { supplierContactId: filters.supplierContactId } : {}),
    ...(filters.currency ? { currency: filters.currency } : {}),
  };
  const payableWhere: Prisma.PayableWhereInput = {
    ...scope,
    ...(project
      ? { projectId: project.projectId }
      : projects === "ALL"
        ? {}
        : { OR: [{ projectId: null }, projectIdWhereForScope(projects)] }),
  };
  const advanceWhere = { ...scope, ...(project ? { projectId: project.projectId } : projectIdWhereForScope(projects)) };
  const today = productCalendarDateUtc();
  const view = filters.view ?? "open";
  if (view === "movements") {
    if (filters.from) parseObligationAsOfDate(filters.from);
    if (filters.to) parseObligationAsOfDate(filters.to);
    if (filters.from && filters.to && filters.from > filters.to)
      throw new ServiceError("VALIDATION", "Revisá el período de movimientos.");
  }
  const canSeeCash = gate.isEnabled("TREASURY") && can(ctx.roles, "VIEW", "TREASURY");
  const canSeeOrders = gate.isEnabled("PROCUREMENT") && canViewProcurementProjectArea(ctx.roles);
  const canPay = gate.isEnabled("TREASURY") && canRegisterApPayment(ctx.roles);
  const canSeeContact = gate.isEnabled("DIRECTORY") && can(ctx.roles, "VIEW", "DIRECTORY");
  const pageSize = 20;
  return prisma.$transaction(
    async (tx) => {
      const [authorizedDebts, authorizedAdvances] = await Promise.all([
        tx.payable.findMany({
          where: payableWhere,
          select: payableSelect,
          orderBy: [{ dueDate: "asc" }, { id: "asc" }],
        }),
        readApprovedScopeAdvances(tx, ctx, advanceWhere),
      ]);
      for (const row of authorizedDebts) {
        assertApPayableReadParents(row, ctx);
        if (row.status !== "CANCELLED" && row.supplierInvoice.status !== "ISSUED") {
          throw new ServiceError("CONFLICT", "La cuenta tiene una obligación sin comprobante emitido.");
        }
      }
      const sites = new Map<string, string>();
      for (const row of [...authorizedDebts, ...authorizedAdvances]) {
        if (row.project) sites.set(row.project.id, row.project.name);
        else sites.set("empresa", "Sin obra");
      }
      const matchesSite = (row: { projectId: string | null }) => !site || (row.projectId ?? "empresa") === site;
      const debts = authorizedDebts.filter(matchesSite);
      const advances = authorizedAdvances.filter(matchesSite);
      const search = normalize(filters.search ?? "");
      const accounts = summarize(debts, advances, today).filter(
        (a) =>
          filters.supplierContactId ||
          !search ||
          normalize([a.name, a.alias, a.company, a.currency].join(" ")).includes(search),
      );
      const selected = filters.supplierContactId && accounts.length === 1 ? accounts[0]! : null;
      const open = selected ? debts.filter((row) => outstandingPayableBalance(row).gt(0)) : [];
      const history =
        selected && view === "movements"
          ? await movements(tx, ctx, debts, advances, canSeeCash, filters.from, filters.to)
          : [];
      const total = !selected
        ? accounts.length
        : view === "movements"
          ? history.length
          : view === "advances"
            ? advances.length
            : open.length;
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const page = Number.isSafeInteger(filters.page) ? Math.min(pages, Math.max(1, filters.page!)) : 1;
      const slice = <T>(rows: T[]) => rows.slice((page - 1) * pageSize, page * pageSize);
      return {
        accounts: selected ? [] : slice(accounts),
        selected,
        view,
        canSeeContact,
        canSeeCash,
        today: iso(today),
        sites: [...sites].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "es")),
        total,
        page,
        pageSize,
        history: slice(history),
        open: view === "open" ? slice(open).map((row) => describeDebt(row, today, canPay, canSeeOrders)) : [],
        advances:
          selected && view === "advances"
            ? slice(advances).map((row) => ({
                id: row.id,
                projectId: row.projectId,
                project: row.project.name,
                order: orderCode(row.purchaseOrder.number),
                orderId: canSeeOrders ? row.purchaseOrderId : null,
                date: iso(row.paymentDate),
                cancelled: Boolean(row.cancelledAt),
                ...advanceAmounts(row),
              }))
            : [],
      };
    },
    { isolationLevel: "RepeatableRead", maxWait: 10_000, timeout: 20_000 },
  );
}
