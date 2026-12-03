import type { Prisma } from "@bloqer/database";
import type { CreateProjectOrderInvoiceInput } from "@bloqer/validators";
import { advanceCoveredPaymentFingerprint, paymentReplayMatches, requireIdempotencyKey } from "../idempotency/idempotency";
import { outstandingPayableBalance } from "../finance/obligation-balance";
import { ServiceError, type ServiceContext } from "../types";
import { auditAp } from "./ap-audit";
import { applyPaymentToPayable, validateAdvanceCoveredPayment } from "./apply-payment-to-payable";
import { issueSupplierInvoice } from "./supplier-invoice.service";

type OrderPayment = NonNullable<CreateProjectOrderInvoiceInput["payNow"]>;
type InvoiceScope = { id: string; tenantId: string; companyId: string; projectId: string | null };

export async function replayProjectOrderPayment(
  tx: Prisma.TransactionClient, invoice: InvoiceScope, input: OrderPayment | undefined, ctx: ServiceContext,
): Promise<string | null> {
  const { id, tenantId, companyId, projectId } = invoice;
  const scope = { tenantId, companyId, projectId };
  const registration = await tx.auditLog.findFirst({
    where: { ...scope, entityId: id, entityType: "SupplierInvoice", action: "supplier_invoice.registered_expense" },
    select: { after: true },
  });
  if (!registration && !input) return null;
  const conflict = () => new ServiceError("CONFLICT", "El envío original corresponde a otra operación de factura o pago. Revisá el comprobante.");
  if (!registration || !input) throw conflict();
  const after = registration.after;
  if (!after || typeof after !== "object" || Array.isArray(after)) throw conflict();
  if (after.coveredPaymentFingerprint === advanceCoveredPaymentFingerprint(input)) {
    const prepaid = await tx.payable.findFirst({
      where: { ...scope, supplierInvoiceId: id, status: "PAID", advanceAppliedAmount: { equals: tx.payable.fields.originalAmount } },
      select: { id: true },
    });
    if (!prepaid) throw conflict();
    return null;
  }
  if (typeof after.paymentId !== "string") throw conflict();
  const payment = await tx.payment.findFirst({
    where: { ...scope, id: after.paymentId, supplierInvoiceId: id, idempotencyKey: input.idempotencyKey, createdBy: ctx.actorUserId },
    include: { payable: { select: { id: true, originalAmount: true, advanceAppliedAmount: true, supplierInvoiceId: true } } },
  });
  if (!payment || payment.payable.supplierInvoiceId !== id || !payment.amount.eq(payment.payable.originalAmount.minus(payment.payable.advanceAppliedAmount)) ||
    !paymentReplayMatches(payment, { ...input, payableId: payment.payable.id, amount: null })) throw conflict();
  const movement = await tx.accountMovement.findFirst({
    where: { ...scope, sourceType: "PAYMENT", sourceId: payment.id, type: "OUTFLOW", accountId: payment.accountId,
      amount: payment.amount, status: { in: ["CONFIRMED", "RECONCILED"] } }, select: { id: true },
  });
  if (!movement) throw conflict();
  return payment.id;
}

export async function issueAndPayProjectOrderInvoice(
  tx: Prisma.TransactionClient, scope: { tenantId: string; companyId: string; projectId: string },
  invoice: { id: string; updatedAt: Date }, input: OrderPayment, ctx: ServiceContext,
) {
  const existing = await tx.payment.findFirst({ where: { tenantId: scope.tenantId, idempotencyKey: input.idempotencyKey }, select: { id: true } });
  if (existing) throw new ServiceError("CONFLICT", "Este pago ya corresponde a otra operación.");
  const issued = await issueSupplierInvoice(invoice.id, ctx, scope.projectId, invoice.updatedAt.toISOString(), tx);
  const payable = await tx.payable.findFirstOrThrow({ where: { ...scope, supplierInvoiceId: invoice.id } });
  const amount = outstandingPayableBalance(payable);
  const paymentId = amount.gt(0) ? (await applyPaymentToPayable(tx, {
    ...input, payable, amount, supplierInvoiceNumber: issued.number,
  }, ctx)).paymentId : null;
  if (!paymentId) await validateAdvanceCoveredPayment(tx, payable, input, ctx);
  await auditAp(ctx, "supplier_invoice.registered_expense", "SupplierInvoice", invoice.id, scope, {
    after: { number: issued.number, issued: true, paid: !!paymentId, paymentId,
      ...(!paymentId ? { coveredPaymentKey: requireIdempotencyKey(input.idempotencyKey), coveredPaymentFingerprint: advanceCoveredPaymentFingerprint(input) } : {}) }, tx,
  });
  if (paymentId) await auditAp(ctx, "payment.confirmed", "Payment", paymentId, scope, { after: { number: issued.number, payableId: payable.id }, tx });
  return paymentId;
}
