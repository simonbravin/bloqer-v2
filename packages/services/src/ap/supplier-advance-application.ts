import { Prisma, type Payable } from "@bloqer/database";
import { productCalendarDateUtc } from "@bloqer/utils";
import { cancelAdvanceApplicationJournal } from "../accounting/supplier-advance-journal.service";
import { resolveObligationStoredStatus } from "../finance/obligation-stored-status";
import { assertOptimisticRowUpdate } from "../finance/optimistic-lock";
import { assertTreasuryPeriodsOpenUnderCompanyLocks } from "../treasury/treasury-write-locks";
import { ServiceError, type ServiceContext } from "../types";
import type { OrderPerception } from "./invoice-order-allocations";

const zero = new Prisma.Decimal(0);

async function invoiceAmountsByOrder(
  tx: Prisma.TransactionClient, payable: Payable, orderId: string | null, shares: OrderPerception[],
) {
  if (orderId) return new Map([[orderId, payable.originalAmount]]);
  const amounts = new Map(shares.map(share => [share.purchaseOrderId, new Prisma.Decimal(share.perceptionAmount)]));
  const lines = await tx.supplierInvoiceLine.findMany({
    where: { invoiceId: payable.supplierInvoiceId },
    select: { lineSubtotal: true, lineTax: true, purchaseOrderLine: { select: { purchaseOrderId: true } } },
  });
  for (const line of lines) {
    const id = line.purchaseOrderLine?.purchaseOrderId;
    const amount = id && amounts.get(id);
    if (!id || !amount) throw new ServiceError("CONFLICT", "Cada renglón debe tener una orden de origen en el reparto.");
    amounts.set(id, amount.plus(line.lineSubtotal).plus(line.lineTax));
  }
  const total = [...amounts.values()].reduce((sum, amount) => sum.plus(amount), zero);
  if (!total.eq(payable.originalAmount)) throw new ServiceError("CONFLICT", "El reparto por orden debe coincidir con el total de la cuenta por pagar.");
  return amounts;
}

/** Called once, inside the invoice issuance transaction while its project and company are locked. */
export async function applySupplierAdvancesAtIssue(
  tx: Prisma.TransactionClient, payable: Payable, orderId: string | null, shares: OrderPerception[], ctx: ServiceContext,
): Promise<Payable> {
  const { tenantId, companyId, projectId, supplierContactId, currency } = payable;
  if (!projectId || (!orderId && !shares.length)) return payable;
  const scope = { tenantId, companyId, projectId, supplierContactId, currency };
  const advances = await tx.supplierAdvance.findMany({
    where: { ...scope, purchaseOrderId: { in: orderId ? [orderId] : shares.map(row => row.purchaseOrderId) },
      purchaseOrder: scope, cancelledAt: null, paymentDate: { lte: payable.issueDate },
      amount: { gt: tx.supplierAdvance.fields.appliedAmount } },
    orderBy: [{ paymentDate: "asc" }, { id: "asc" }],
  });
  if (!advances.length) return payable;
  const caps = await invoiceAmountsByOrder(tx, payable, orderId, shares);
  let applied = zero;
  for (const advance of advances) {
    const available = advance.amount.minus(advance.appliedAmount).minus(advance.refundedAmount);
    const orderBalance = caps.get(advance.purchaseOrderId)!;
    const amount = Prisma.Decimal.min(available, orderBalance);
    if (amount.lte(0)) continue;
    if (applied.isZero()) {
      await assertTreasuryPeriodsOpenUnderCompanyLocks(tx, tenantId, [{ companyId, date: payable.issueDate }]);
    }
    // The polymorphic movement source and the treasury account each have their own scope.
    const disbursements = await tx.accountMovement.findMany({
      where: { tenantId, companyId, projectId, sourceType: "SUPPLIER_ADVANCE", sourceId: advance.id,
        type: "OUTFLOW", status: { in: ["CONFIRMED", "RECONCILED"] } },
      select: { accountId: true, amount: true, currency: true, movementDate: true,
        account: { select: { tenantId: true, companyId: true, currency: true } } }, take: 2,
    });
    const movement = disbursements[0];
    if (disbursements.length !== 1 || !movement || movement.accountId !== advance.accountId ||
        !movement.amount.eq(advance.amount) || movement.currency !== currency || movement.account.currency !== currency ||
        movement.movementDate.getTime() !== advance.paymentDate.getTime() || movement.account.tenantId !== tenantId ||
        (movement.account.companyId !== null && movement.account.companyId !== companyId)) {
      throw new ServiceError("CONFLICT", "El anticipo debe tener un único egreso confirmado en su cuenta de origen.");
    }
    const updated = await tx.supplierAdvance.updateMany({
      where: { ...scope, id: advance.id, purchaseOrderId: advance.purchaseOrderId, cancelledAt: null,
        appliedAmount: advance.appliedAmount, refundedAmount: advance.refundedAmount },
      data: { appliedAmount: { increment: amount }, updatedBy: ctx.actorUserId },
    });
    assertOptimisticRowUpdate(updated.count, "El saldo del anticipo cambió. Volvé a emitir la factura.");
    await tx.supplierAdvanceApplication.create({
      data: { tenantId, supplierAdvanceId: advance.id, payableId: payable.id, amount,
        applicationDate: payable.issueDate, createdBy: ctx.actorUserId },
    });
    caps.set(advance.purchaseOrderId, orderBalance.minus(amount));
    applied = applied.plus(amount);
  }
  if (applied.isZero()) return payable;
  return tx.payable.update({
    where: { id: payable.id, tenantId, advanceAppliedAmount: 0 },
    data: { advanceAppliedAmount: applied, updatedBy: ctx.actorUserId,
      status: resolveObligationStoredStatus(payable.paidAmount, payable.originalAmount, payable.creditedAmount, applied) },
  });
}

/** The caller clears the payable aggregate when cancelling that payable in the same transaction. */
export async function releaseSupplierAdvancesOnInvoiceCancel(
  tx: Prisma.TransactionClient, payable: Payable, orderIds: string[], reason: string | undefined, ctx: ServiceContext,
) {
  const { tenantId, companyId, projectId, currency, supplierContactId } = payable;
  const applications = await tx.supplierAdvanceApplication.findMany({
    where: { tenantId, payableId: payable.id, reversedAt: null },
    include: { supplierAdvance: { select: { id: true, purchaseOrderId: true } } }, orderBy: { supplierAdvanceId: "asc" },
  });
  const total = applications.reduce((sum, row) => sum.plus(row.amount), zero);
  if (!total.eq(payable.advanceAppliedAmount)) throw new ServiceError("CONFLICT", "Las aplicaciones de anticipo difieren del saldo registrado en la cuenta por pagar.");
  if (!applications.length) return;
  if (!reason || !projectId) throw new ServiceError("CONFLICT", "Revisá la obra y el motivo de anulación del anticipo.");
  const reversedAt = new Date();
  await assertTreasuryPeriodsOpenUnderCompanyLocks(tx, tenantId, [{ companyId, date: payable.issueDate }, { companyId, date: productCalendarDateUtc(reversedAt) }]);
  for (const row of applications) {
    const advance = row.supplierAdvance;
    if (!orderIds.includes(advance.purchaseOrderId) || row.applicationDate.getTime() !== payable.issueDate.getTime()) {
      throw new ServiceError("CONFLICT", "La aplicación del anticipo no corresponde a la compra y fecha de esta factura.");
    }
    await cancelAdvanceApplicationJournal(tx, row.id, ctx);
    const updated = await tx.supplierAdvance.updateMany({
      where: { id: advance.id, tenantId, companyId, projectId, currency, supplierContactId, cancelledAt: null,
        appliedAmount: { gte: row.amount } },
      data: { appliedAmount: { decrement: row.amount }, updatedBy: ctx.actorUserId },
    });
    assertOptimisticRowUpdate(updated.count, "El anticipo no coincide con la cuenta por pagar o su saldo cambió.");
    const reversed = await tx.supplierAdvanceApplication.updateMany({
      where: { id: row.id, tenantId, payableId: payable.id, reversedAt: null },
      data: { reversedAt, reversedBy: ctx.actorUserId, reversalReason: reason },
    });
    assertOptimisticRowUpdate(reversed.count, "La aplicación del anticipo ya fue revertida.");
  }
}
