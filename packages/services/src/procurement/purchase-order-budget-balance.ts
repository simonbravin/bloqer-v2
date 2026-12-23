import { Prisma } from "@bloqer/database";
import { computeCostExposureByCommitment } from "../cost-control/cost-exposure";
import {
  allocateInvoiceAccrual, apuScopeSelect, assertApuRelation, assertFinancialRelation, assertInvoiceRelations,
  assertWbsRelation, costAccrualInvoiceSelect, financialScopeSelect, inconsistentCostRelation, wbsScopeSelect,
} from "../cost-control/cost-invoice-accrual";
import type { ServiceContext } from "../types";
import { loadPurchaseOrderClosureProjection } from "./purchase-order-closure-read";

const ZERO = new Prisma.Decimal(0);

type Commitment = { committed: Prisma.Decimal; accruedLinked: Prisma.Decimal };
type Exposure = {
  poCommitted: Prisma.Decimal;
  accrued: Prisma.Decimal;
  commitments: Commitment[];
  comparable: boolean;
};

/**
 * BR-PUR-011. Read all the requested WBS items for one authorized project and
 * company together. Like Cost Control, release the open balance per obligation
 * (never against an unrelated order), without including IVA, IIBB or payments.
 */
export async function loadWbsCostExposure(
  currencies: ReadonlyMap<string, string>,
  projectId: string,
  ctx: ServiceContext & { companyId: string },
  db: Prisma.TransactionClient,
  excludePurchaseOrderId?: string,
) {
  const wbsNodeId = { in: [...currencies.keys()] };
  const scope = { tenantId: ctx.tenantId, companyId: ctx.companyId, projectId };
  const [orders, subcontractLines, certLines, invoices] = await Promise.all([
    db.purchaseOrderLine.findMany({
      where: {
        wbsNodeId,
        purchaseOrder: {
          tenantId: ctx.tenantId, companyId: ctx.companyId,
          status: { in: ["CONFIRMED", "PARTIALLY_RECEIVED", "RECEIVED"] },
          ...(excludePurchaseOrderId ? { id: { not: excludePurchaseOrderId } } : {}),
        },
      },
      select: {
        id: true, purchaseOrderId: true, wbsNodeId: true, lineSubtotal: true,
        purchaseOrder: { select: { ...financialScopeSelect, currency: true } },
        costAnalysisLine: { select: apuScopeSelect },
      },
    }),
    db.subcontractLine.findMany({
      where: { wbsNodeId, subcontract: { ...scope, status: "ACTIVE" } },
      select: { id: true, wbsNodeId: true, lineTotal: true, subcontract: { select: { currency: true } } },
    }),
    db.subcontractCertificationLine.findMany({
      where: { certification: { ...scope, status: "APPROVED" }, subcontractLine: { wbsNodeId } },
      select: {
        lineTotal: true,
        certification: { select: { ...financialScopeSelect, subcontractId: true } },
        subcontractLine: { select: {
          id: true, wbsNodeId: true, subcontractId: true,
          wbsNode: { select: wbsScopeSelect },
          subcontract: { select: { ...financialScopeSelect, currency: true } },
        } },
      },
    }),
    db.supplierInvoice.findMany({
      where: {
        ...scope, status: "ISSUED", subcontractCertificationId: null,
        documentKind: { in: ["INVOICE", "CREDIT_NOTE", "DEBIT_NOTE"] },
        OR: [
          { lines: { some: { wbsNodeId } } },
          { lines: { some: { purchaseOrderLine: { wbsNodeId } } } },
          { purchaseOrder: { lines: { some: { wbsNodeId } } } },
        ],
      },
      // Include all lines of each matching document to preserve the D-066 denominator.
      select: costAccrualInvoiceSelect,
    }),
  ]);

  // A legacy OC for another project pointing at this WBS is an inconsistency,
  // not a zero commitment. Reject it before following any closure link.
  for (const line of orders) {
    assertFinancialRelation(line.purchaseOrder, scope);
    assertApuRelation(line.costAnalysisLine, line.wbsNodeId, line.purchaseOrder, ctx);
  }
  const closures = await loadPurchaseOrderClosureProjection(ctx.tenantId, orders.map((l) => l.purchaseOrderId), db);
  const byWbs = new Map<string, Exposure>();
  const commitments = new Map<string, Commitment>();
  function row(id: string | null, currency: string) {
    if (!id || !currencies.has(id)) return inconsistentCostRelation();
    const entry = byWbs.get(id) ?? { poCommitted: ZERO, accrued: ZERO, commitments: [], comparable: true };
    if (currencies.get(id) !== currency) entry.comparable = false;
    byWbs.set(id, entry);
    return entry;
  }
  function register(entry: Exposure, key: string, committed: Prisma.Decimal) {
    const item = { committed, accruedLinked: ZERO };
    commitments.set(key, item);
    entry.commitments.push(item);
  }
  function consume(key: string, amount: Prisma.Decimal) {
    const item = commitments.get(key);
    if (item) item.accruedLinked = item.accruedLinked.plus(amount);
  }

  for (const line of orders) {
    const entry = row(line.wbsNodeId, line.purchaseOrder.currency);
    const amount = new Prisma.Decimal(closures.lines.get(line.id)?.amounts.retained.subtotal ?? line.lineSubtotal);
    entry.poCommitted = entry.poCommitted.plus(amount);
    register(entry, `po-line:${line.id}`, amount);
  }
  for (const line of subcontractLines) {
    register(row(line.wbsNodeId, line.subcontract.currency), `sub-line:${line.id}`, line.lineTotal);
  }
  for (const { certification, subcontractLine, lineTotal } of certLines) {
    assertFinancialRelation(subcontractLine.subcontract, certification);
    if (subcontractLine.subcontractId !== certification.subcontractId) inconsistentCostRelation();
    assertWbsRelation(subcontractLine.wbsNode, certification, ctx);
    const entry = row(subcontractLine.wbsNodeId, subcontractLine.subcontract.currency);
    entry.accrued = entry.accrued.plus(lineTotal);
    consume(`sub-line:${subcontractLine.id}`, lineTotal);
  }
  for (const invoice of invoices) {
    assertInvoiceRelations(invoice, ctx);
    allocateInvoiceAccrual(invoice, {
      includes: (id) => id !== null && currencies.has(id),
      accrue: (id, amount) => {
        const entry = row(id, invoice.currency);
        entry.accrued = entry.accrued.plus(amount);
      },
      consume,
    });
  }

  return new Map(Array.from(byWbs, ([id, entry]) => [id, {
    comparable: entry.comparable,
    poCommitted: entry.poCommitted,
    exposure: entry.comparable ? computeCostExposureByCommitment(entry).expectedCostExposure : null,
  }]));
}
