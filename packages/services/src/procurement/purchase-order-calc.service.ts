import { Prisma, prisma } from "@bloqer/database";
import { ServiceError } from "../types";
import { resolveInvoiceLineMoney } from "../finance/invoice-line-money";
import { headerTotalsWithIibbPerception } from "../finance/document-header-tax";

type TxClient = Omit<typeof prisma, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;

/** Keep newly written orders transferable to the supplier invoice (D-112 / D-133). */
export function assertOrderIibbRate(rate: Prisma.Decimal | string | null | undefined) {
  if (rate != null && new Prisma.Decimal(rate).lt(0)) {
    throw new ServiceError("CONFLICT", "La alícuota de IIBB de la orden no puede ser negativa. Revisá la orden o la cotización de origen.");
  }
}

/** Canonical line math [D-053]/[D-093]/[D-086]: discount on rounded subtotal, then IVA; header = sum + IIBB ([D-112]). */
export function calcLine(
  quantity: Prisma.Decimal,
  unitPrice: Prisma.Decimal,
  taxRate: Prisma.Decimal,
  discountPct: Prisma.Decimal = new Prisma.Decimal(0),
  pricesIncludeTax?: boolean,
) {
  const { unitPriceNet, lineSubtotal, lineTax, lineTotal } = resolveInvoiceLineMoney({
    quantity,
    unitPrice,
    taxRate,
    discountPct,
    pricesIncludeTax,
  });
  return { unitPriceNet, lineSubtotal, lineTax, lineTotal };
}

export async function recalcPurchaseOrderTotals(tx: TxClient, purchaseOrderId: string): Promise<void> {
  const [lines, poHeader] = await Promise.all([
    tx.purchaseOrderLine.findMany({
      where: { purchaseOrderId },
      select: { lineSubtotal: true, lineTax: true },
    }),
    tx.purchaseOrder.findUniqueOrThrow({
      where: { id: purchaseOrderId },
      select: { iibbPerceptionRate: true },
    }),
  ]);
  const { subtotal, taxAmount, iibbPerceptionAmount, totalAmount } = headerTotalsWithIibbPerception({
    lineSubtotals: lines.map((l) => l.lineSubtotal),
    lineTaxes: lines.map((l) => l.lineTax),
    iibbPerceptionRate: poHeader.iibbPerceptionRate,
  });
  await tx.purchaseOrder.update({
    where: { id: purchaseOrderId },
    data: { subtotal, taxAmount, iibbPerceptionAmount, totalAmount },
  });
}
