import { Prisma } from "@bloqer/database";
import { isCrossCompany } from "../company-scope";
import { ServiceError, type ServiceContext } from "../types";

const ZERO = new Prisma.Decimal(0);

/** Shared D-066 scope, including the source of each credit/debit note. */
export const financialScopeSelect = { tenantId: true, companyId: true, projectId: true } as const;
export const wbsScopeSelect = {
  id: true, budgetId: true,
  budget: { select: { id: true, ...financialScopeSelect } },
} as const;
export const apuScopeSelect = {
  budgetId: true, category: true,
  costItem: { select: { budgetId: true, wbsNodeId: true, wbsNode: { select: wbsScopeSelect } } },
} as const;
export const orderLineScopeSelect = {
  id: true, purchaseOrderId: true, wbsNodeId: true, costType: true,
  wbsNode: { select: wbsScopeSelect },
  costAnalysisLine: { select: apuScopeSelect },
} as const;
export const orderScopeSelect = {
  id: true, ...financialScopeSelect,
  lines: { select: orderLineScopeSelect },
} as const;
export const invoiceLineScopeSelect = {
  id: true, wbsNodeId: true, costType: true, purchaseOrderLineId: true,
  wbsNode: { select: wbsScopeSelect },
  costAnalysisLine: { select: apuScopeSelect },
  purchaseOrderLine: { select: {
    ...orderLineScopeSelect,
    purchaseOrder: { select: { id: true, ...financialScopeSelect } },
  } },
} as const;
const invoiceScopeSelect = {
  id: true, ...financialScopeSelect, currency: true, issueDate: true, status: true,
  documentKind: true, referencedSupplierInvoiceId: true,
  purchaseOrderId: true, subcontractCertificationId: true,
  lines: { select: invoiceLineScopeSelect },
  purchaseOrder: { select: orderScopeSelect },
  subcontractCertification: { select: {
    id: true, ...financialScopeSelect, subcontractId: true,
    subcontract: { select: { id: true, ...financialScopeSelect } },
    lines: { select: { lineTotal: true, subcontractLine: { select: {
      id: true, subcontractId: true, wbsNodeId: true, wbsNode: { select: wbsScopeSelect },
    } } } },
  } },
} as const;
export const invoiceWithParentScopeSelect = {
  ...invoiceScopeSelect,
  referencedSupplierInvoice: { select: invoiceScopeSelect },
} as const;

export type FinancialScope = { tenantId: string; companyId: string | null; projectId: string | null };
export type WbsScope = Prisma.WbsNodeGetPayload<{ select: typeof wbsScopeSelect }>;
type ApuScope = Prisma.CostAnalysisLineGetPayload<{ select: typeof apuScopeSelect }>;
type InvoiceScope = Prisma.SupplierInvoiceGetPayload<{ select: typeof invoiceWithParentScopeSelect }>;
export type BaseInvoiceScope = Prisma.SupplierInvoiceGetPayload<{ select: typeof invoiceScopeSelect }>;

export function inconsistentCostRelation(): never {
  throw new ServiceError("CONFLICT", "Hay documentos con vínculos de empresa, obra o presupuesto inconsistentes. Revisá su trazabilidad antes de consultar los costos.");
}

export function assertFinancialRelation(parent: FinancialScope | null, document: FinancialScope): void {
  if (!parent || parent.tenantId !== document.tenantId || parent.companyId !== document.companyId || parent.projectId !== document.projectId) inconsistentCostRelation();
}

export function assertWbsRelation(node: WbsScope | null, document: FinancialScope, ctx: ServiceContext): void {
  if (node && (node.budget.id !== node.budgetId || node.budget.tenantId !== document.tenantId ||
      node.budget.projectId !== document.projectId || isCrossCompany(node.budget.companyId, ctx))) inconsistentCostRelation();
}

export function assertApuRelation(line: ApuScope | null, wbsNodeId: string | null, document: FinancialScope, ctx: ServiceContext): void {
  if (!line) return;
  if (line.budgetId !== line.costItem.budgetId || line.budgetId !== line.costItem.wbsNode.budgetId ||
      (wbsNodeId != null && line.costItem.wbsNodeId !== wbsNodeId)) inconsistentCostRelation();
  assertWbsRelation(line.costItem.wbsNode, document, ctx);
}

function assertBaseInvoiceRelations(invoice: BaseInvoiceScope, ctx: ServiceContext): void {
  if (invoice.tenantId !== ctx.tenantId || isCrossCompany(invoice.companyId, ctx)) inconsistentCostRelation();
  if (invoice.purchaseOrderId) {
    assertFinancialRelation(invoice.purchaseOrder, invoice);
    if (invoice.purchaseOrder?.id !== invoice.purchaseOrderId) inconsistentCostRelation();
    for (const line of invoice.purchaseOrder.lines) {
      assertWbsRelation(line.wbsNode, invoice, ctx);
      assertApuRelation(line.costAnalysisLine, line.wbsNodeId, invoice, ctx);
    }
  }
  if (invoice.subcontractCertificationId) {
    const cert = invoice.subcontractCertification;
    assertFinancialRelation(cert, invoice);
    if (!cert || cert.id !== invoice.subcontractCertificationId) inconsistentCostRelation();
    assertFinancialRelation(cert.subcontract, cert);
    if (cert.subcontract.id !== cert.subcontractId) inconsistentCostRelation();
    for (const line of cert.lines) {
      if (line.subcontractLine.subcontractId !== cert.subcontractId) inconsistentCostRelation();
      assertWbsRelation(line.subcontractLine.wbsNode, cert, ctx);
    }
  }
  for (const line of invoice.lines) {
    assertWbsRelation(line.wbsNode, invoice, ctx);
    const poLine = line.purchaseOrderLine;
    if (line.purchaseOrderLineId) {
      if (!poLine || poLine.id !== line.purchaseOrderLineId) inconsistentCostRelation();
      assertFinancialRelation(poLine.purchaseOrder, invoice);
      if (invoice.purchaseOrderId && poLine.purchaseOrderId !== invoice.purchaseOrderId) inconsistentCostRelation();
      assertWbsRelation(poLine.wbsNode, invoice, ctx);
      assertApuRelation(poLine.costAnalysisLine, poLine.wbsNodeId, invoice, ctx);
    }
    assertApuRelation(line.costAnalysisLine, line.wbsNodeId ?? poLine?.wbsNodeId ?? null, invoice, ctx);
  }
}

export function assertInvoiceRelations(invoice: InvoiceScope, ctx: ServiceContext): void {
  assertBaseInvoiceRelations(invoice, ctx);
  if (invoice.documentKind !== "INVOICE") {
    const parent = invoice.referencedSupplierInvoice;
    assertFinancialRelation(parent, invoice);
    if (!parent || parent.id !== invoice.referencedSupplierInvoiceId || parent.documentKind !== "INVOICE" ||
        parent.status !== "ISSUED" || parent.currency !== invoice.currency || parent.issueDate > invoice.issueDate) inconsistentCostRelation();
    assertBaseInvoiceRelations(parent, ctx);
  }
}

export const costAccrualInvoiceSelect = {
  ...invoiceWithParentScopeSelect,
  subtotal: true,
  lines: { select: { ...invoiceLineScopeSelect, lineSubtotal: true } },
  purchaseOrder: { select: {
    ...orderScopeSelect,
    lines: { select: { ...orderLineScopeSelect, lineSubtotal: true } },
  } },
} satisfies Prisma.SupplierInvoiceSelect;

type CostInvoice = Prisma.SupplierInvoiceGetPayload<{ select: typeof costAccrualInvoiceSelect }>;
type CostLine = CostInvoice["lines"][number] | NonNullable<CostInvoice["purchaseOrder"]>["lines"][number];

interface AccrualTarget {
  includes(wbsNodeId: string | null): boolean;
  accrue(wbsNodeId: string | null, amount: Prisma.Decimal, source: CostLine | null): void;
  consume(key: string, amount: Prisma.Decimal): void;
}

/** D-115. A note cannot silently release an arbitrary line of a multi-source invoice. */
function noteCommitments(parent: BaseInvoiceScope) {
  const sources = new Map<string, Set<string>>();
  function add(id: string | null, key: string | null) {
    if (!id) return;
    const keys = sources.get(id) ?? new Set<string>();
    if (key) keys.add(key);
    sources.set(id, keys);
  }
  if (parent.lines.some((line) => line.purchaseOrderLineId)) {
    for (const line of parent.lines) {
      const wbs = line.purchaseOrderLine?.wbsNodeId ?? line.wbsNodeId;
      if (line.purchaseOrderLineId) add(wbs, `po-line:${line.purchaseOrderLineId}`);
      else {
        const matches = parent.purchaseOrder?.lines.filter((row) => row.wbsNodeId === wbs) ?? [];
        if (matches.length) for (const row of matches) add(wbs, `po-line:${row.id}`);
        else add(wbs, null);
      }
    }
  } else if (parent.purchaseOrder) {
    for (const line of parent.purchaseOrder.lines) add(line.wbsNodeId, `po-line:${line.id}`);
  } else if (parent.subcontractCertification) {
    for (const line of parent.subcontractCertification.lines) add(line.subcontractLine.wbsNodeId, `sub-line:${line.subcontractLine.id}`);
  } else {
    for (const line of parent.lines) add(line.wbsNodeId, null);
  }
  return sources;
}

/**
 * D-055/065/066/095/115. Only issued, non-subcontract invoices and notes enter
 * this layer. Validate their source graph with assertInvoiceRelations first.
 * The original net order weights are preserved even after closing its balance.
 */
export function allocateInvoiceAccrual(inv: CostInvoice, target: AccrualTarget): void {
  const signed = (amount: Prisma.Decimal) => inv.documentKind === "CREDIT_NOTE" ? amount.negated() : amount;
  const order = inv.purchaseOrder;
  if (order && !inv.lines.some((line) => line.purchaseOrderLineId)) {
    if (order.lines.length && !order.lines.some((line) => target.includes(line.wbsNodeId))) return;
    const base = order.lines.reduce((sum, line) => sum.add(line.lineSubtotal), ZERO);
    const amount = signed(inv.lines.length
      ? inv.lines.reduce((sum, line) => sum.add(line.lineSubtotal), ZERO)
      : inv.subtotal);
    if (base.isZero()) {
      if (target.includes(null)) target.accrue(null, amount, null);
      return;
    }
    for (const line of order.lines) {
      if (!target.includes(line.wbsNodeId)) continue;
      const share = line.lineSubtotal.div(base).mul(amount);
      target.accrue(line.wbsNodeId, share, line);
      if (line.wbsNodeId) target.consume(`po-line:${line.id}`, share);
    }
    return;
  }

  if (!order && !inv.lines.some((line) => line.wbsNodeId)) {
    if (target.includes(null)) target.accrue(null, signed(inv.subtotal), null);
    return;
  }
  const parents = !order && inv.documentKind !== "INVOICE" && inv.referencedSupplierInvoice
    ? noteCommitments(inv.referencedSupplierInvoice)
    : null;
  for (const line of inv.lines) {
    const id = order ? line.purchaseOrderLine?.wbsNodeId ?? line.wbsNodeId : line.wbsNodeId;
    if (!target.includes(id)) continue;
    const amount = signed(line.lineSubtotal);
    target.accrue(id, amount, line);
    if (!id) continue;
    if (parents) {
      const keys = parents.get(id);
      if (!keys || keys.size > 1) {
        throw new ServiceError("CONFLICT", "Una nota de crédito/débito no identifica un único compromiso para su partida. Revisá su trazabilidad.");
      }
      for (const key of keys) target.consume(key, amount);
    } else if (line.purchaseOrderLineId) {
      target.consume(`po-line:${line.purchaseOrderLineId}`, amount);
    } else if (order) {
      // Legacy orphan alongside linked lines consumes the net weight on the same OC and WBS.
      const matches = order.lines.filter((row) => row.wbsNodeId === id);
      const base = matches.reduce((sum, row) => sum.add(row.lineSubtotal), ZERO);
      if (base.isZero()) continue;
      for (const row of matches) target.consume(`po-line:${row.id}`, amount.mul(row.lineSubtotal).div(base));
    }
  }
}
