import { Prisma, prisma } from "@bloqer/database";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { ServiceError } from "../types";
import { assertAllocatedLines, assertAllocationOrigins, orderAllocationInclude, orderAllocationScopeSelect } from "./invoice-order-allocations";
import { computePendingToInvoiceAmount, poLineReceivedAmount, poLinesWithUncoveredInvoiceQuantity } from "./supplier-invoice-from-po-pure";

export const coverageOrderSelect = {
  id: true, tenantId: true, companyId: true, projectId: true, supplierContactId: true, currency: true,
  lines: { select: { id: true, quantity: true, receivedQuantity: true, lineTotal: true } },
} as const satisfies Prisma.PurchaseOrderSelect;
type BillingOrderScope = Prisma.PurchaseOrderGetPayload<{ select: typeof coverageOrderSelect }>;

type BillingInvoiceScope = {
  tenantId: string; companyId: string; projectId: string | null; supplierContactId: string;
  currency: string; purchaseOrderId?: string | null;
  orderAllocations?: Parameters<typeof assertAllocationOrigins>[1];
  lines: { purchaseOrderLineId: string | null; purchaseOrderLine?: { purchaseOrderId: string } | null }[];
};

export function assertBillingInvoiceScope(invoice: BillingInvoiceScope, po: BillingOrderScope): void {
  const shares = invoice.orderAllocations ?? [];
  assertAllocationOrigins(invoice, shares);
  assertAllocatedLines(shares, invoice.lines);
  const lineIds = new Set(po.lines.map(line => line.id));
  if (invoice.tenantId !== po.tenantId || invoice.companyId !== po.companyId ||
      invoice.projectId !== po.projectId || invoice.supplierContactId !== po.supplierContactId ||
      (shares.length && !shares.some(row => row.purchaseOrderId === po.id)) ||
      invoice.lines.some(line => (!shares.length || line.purchaseOrderLine?.purchaseOrderId === po.id) &&
        line.purchaseOrderLineId && !lineIds.has(line.purchaseOrderLineId))) {
    throw new ServiceError("CONFLICT", "La factura y la orden de compra tienen relaciones inconsistentes. Revisá sus comprobantes antes de calcular la facturación.");
  }
}

export const billingInvoiceScopeSelect = {
  tenantId: true, companyId: true, projectId: true, supplierContactId: true,
} as const;

export const billingCoverageSelect = {
  ...orderAllocationScopeSelect, orderAllocations: orderAllocationInclude,
  lines: { select: { purchaseOrderLineId: true, purchaseOrderLine: { select: { purchaseOrderId: true } },
    lineTotal: true, quantity: true } },
} as const;

export function coverageForOrder<T extends { lineTotal: Prisma.Decimal; purchaseOrderLine?: { purchaseOrderId: string } | null }>(
  inv: { orderAllocations?: { purchaseOrderId: string }[]; lines: T[]; subtotal: Prisma.Decimal; taxAmount: Prisma.Decimal }, orderId: string,
) {
  if (!inv.orderAllocations?.length) return { lines: inv.lines, amount: inv.subtotal.plus(inv.taxAmount) };
  const lines = inv.lines.filter(line => line.purchaseOrderLine?.purchaseOrderId === orderId);
  return { lines, amount: lines.reduce((sum, line) => sum.plus(line.lineTotal), new Prisma.Decimal(0)) };
}

export function assertComparableBillingCurrency(invoiceCurrency: string, orderCurrency: string): void {
  if (invoiceCurrency !== orderCurrency) {
    throw new ServiceError("VALIDATION", "No se puede calcular la facturación: la orden y sus facturas tienen monedas distintas. Los comprobantes conservan su moneda; no se convierten ni se suman importes incompatibles.");
  }
}

const activeInvoiceSelect = {
  ...billingCoverageSelect, id: true, status: true, subtotal: true, taxAmount: true,
} as const satisfies Prisma.SupplierInvoiceSelect;
type CoverageInvoice = Prisma.SupplierInvoiceGetPayload<{ select: typeof activeInvoiceSelect }>;

/** One definition of issued vs. reserved coverage. D-108 reserves drafts for
 * new invoice entry but keeps Facturar open until the received goods are issued.
 * D-112 excludes perception. Only legacy unlinked lines use a monetary fallback. */
export function purchaseOrderInvoiceCoverage(po: BillingOrderScope, invoices: CoverageInvoice[]) {
  const receivedAmount = po.lines.reduce((sum, line) => sum.plus(poLineReceivedAmount({
    orderQuantity: line.quantity, receivedQuantity: line.receivedQuantity, lineTotal: serializeMoneyDecimal(line.lineTotal),
  })), new Prisma.Decimal(0));
  const hasReceivedQuantity = po.lines.some(line => line.receivedQuantity.gt(0));
  let invoicedAmount = new Prisma.Decimal(0);
  let draftReservedAmount = new Prisma.Decimal(0);
  let issuedInvoiceCount = 0;
  let draftInvoiceCount = 0;
  let unlinkedInvoiceCount = 0;
  let hasUnlinkedIssuedInvoice = false;
  let openDraftInvoiceId: string | null = null;
  const invoicedQtyByPoLine = new Map<string, Prisma.Decimal>();
  const issuedQtyByPoLine = new Map<string, Prisma.Decimal>();
  for (const inv of invoices) {
    if (inv.status !== "ISSUED" && inv.status !== "DRAFT") continue;
    assertBillingInvoiceScope(inv, po);
    assertComparableBillingCurrency(inv.currency, po.currency);
    const { lines, amount } = coverageForOrder(inv, po.id);
    const unlinked = lines.some(line => !line.purchaseOrderLineId);
    if (unlinked) unlinkedInvoiceCount++;
    if (inv.status === "DRAFT") {
      draftInvoiceCount++;
      openDraftInvoiceId ??= inv.id;
      draftReservedAmount = draftReservedAmount.plus(amount);
    } else {
      issuedInvoiceCount++;
      hasUnlinkedIssuedInvoice ||= unlinked;
      invoicedAmount = invoicedAmount.plus(amount);
    }
    for (const line of lines) {
      const id = line.purchaseOrderLineId;
      if (!id) continue;
      invoicedQtyByPoLine.set(id, line.quantity.plus(invoicedQtyByPoLine.get(id) ?? 0));
      if (inv.status === "ISSUED") issuedQtyByPoLine.set(id, line.quantity.plus(issuedQtyByPoLine.get(id) ?? 0));
    }
  }

  const coveredAmount = invoicedAmount.add(draftReservedAmount);
  const pendingToInvoice = computePendingToInvoiceAmount(receivedAmount, coveredAmount);
  const pendingIssuedCoverage = computePendingToInvoiceAmount(receivedAmount, invoicedAmount);
  const allReceivedAmountIssued = issuedInvoiceCount > 0 && hasReceivedQuantity &&
    serializeMoneyDecimal(pendingIssuedCoverage) === "0.00";
  // Header-only invoices cannot prove coverage by item. Preserve the monetary guard for them.
  const pendingInvoiceLineIds = unlinkedInvoiceCount > 0 && serializeMoneyDecimal(pendingToInvoice) === "0.00"
    ? []
    : poLinesWithUncoveredInvoiceQuantity(po.lines, invoicedQtyByPoLine);
  const allReceivedInvoiceLinesIssued = issuedInvoiceCount > 0 && hasReceivedQuantity && (
    poLinesWithUncoveredInvoiceQuantity(po.lines, issuedQtyByPoLine).length === 0 ||
    (hasUnlinkedIssuedInvoice && allReceivedAmountIssued)
  );
  return { receivedAmount, hasReceivedQuantity, invoicedAmount, draftReservedAmount,
    issuedInvoiceCount, draftInvoiceCount, unlinkedInvoiceCount, hasUnlinkedIssuedInvoice, openDraftInvoiceId,
    invoicedQtyByPoLine, issuedQtyByPoLine, pendingToInvoice, allReceivedAmountIssued, pendingInvoiceLineIds,
    allReceivedInvoiceLinesIssued };
}

export const COVERAGE_BATCH_SIZE = 200;

/** Orders have already been selected under the caller's document and project
 * scope. Fetch each shared invoice once per batch, not once for every OC. */
export async function purchaseOrderBillingStates(tenantId: string, orders: BillingOrderScope[]) {
  const states = new Map<string, { hasIssuedInvoice: boolean; draftCount: number; draftId: string | null; pending: boolean }>();
  const eligible = orders.filter(order => order.tenantId === tenantId);
  for (let start = 0; start < eligible.length; start += COVERAGE_BATCH_SIZE) {
    const batch = eligible.slice(start, start + COVERAGE_BATCH_SIZE);
    const byOrder = new Map(batch.map(order => [order.id, [] as CoverageInvoice[]]));
    const ids = [...byOrder.keys()];
    const invoices = await prisma.supplierInvoice.findMany({
      where: { tenantId, documentKind: "INVOICE", status: { in: ["DRAFT", "ISSUED"] },
        // Scope by authorized order IDs. Validate company/project per origin below:
        // filtering broken links out here would incorrectly offer a second invoice.
        OR: [{ purchaseOrderId: { in: ids } }, { orderAllocations: { some: { tenantId, purchaseOrderId: { in: ids } } } }] },
      select: activeInvoiceSelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    for (const invoice of invoices) {
      if (invoice.purchaseOrderId) byOrder.get(invoice.purchaseOrderId)?.push(invoice);
      for (const origin of invoice.orderAllocations) byOrder.get(origin.purchaseOrderId)?.push(invoice);
    }
    for (const order of batch) {
      try {
        const result = purchaseOrderInvoiceCoverage(order, byOrder.get(order.id)!);
        states.set(order.id, { hasIssuedInvoice: result.issuedInvoiceCount > 0, draftCount: result.draftInvoiceCount,
          draftId: result.draftInvoiceCount === 1 ? result.openDraftInvoiceId : null,
          pending: result.hasReceivedQuantity && !result.allReceivedInvoiceLinesIssued });
      } catch (error) {
        // A damaged graph must not generate a link or notification. Detail
        // surfaces the original conflict and other valid orders remain visible.
        if (!(error instanceof ServiceError && (error.code === "CONFLICT" || error.code === "VALIDATION"))) throw error;
      }
    }
  }
  return states;
}
