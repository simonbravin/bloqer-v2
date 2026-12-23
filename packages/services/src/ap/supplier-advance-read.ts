import { Prisma } from "@bloqer/database";
import { ServiceError, type ServiceContext } from "../types";
import { apPayableParents, assertApPayableReadParents, assertApReadRoot } from "./ap-integrity";

const select = {
  id: true,
  tenantId: true,
  companyId: true,
  supplierContactId: true,
  projectId: true,
  purchaseOrderId: true,
  accountId: true,
  currency: true,
  amount: true,
  paymentDate: true,
  appliedAmount: true,
  refundedAmount: true,
  cancelledAt: true,
  company: { select: { id: true, tenantId: true, name: true, legalName: true } },
  project: { select: { id: true, name: true, tenantId: true, companyId: true } },
  supplierContact: apPayableParents.supplierContact,
  account: { select: { tenantId: true, currency: true, companyId: true } },
  purchaseOrder: {
    select: {
      id: true,
      number: true,
      tenantId: true,
      companyId: true,
      supplierContactId: true,
      currency: true,
      projectId: true,
    },
  },
  applications: {
    select: {
      id: true,
      tenantId: true,
      amount: true,
      applicationDate: true,
      reversedAt: true,
      payable: { include: apPayableParents },
    },
    orderBy: [{ applicationDate: "asc" }, { id: "asc" }],
  },
} satisfies Prisma.SupplierAdvanceSelect;
export type AdvanceRead = Prisma.SupplierAdvanceGetPayload<{ select: typeof select }>;

export function advanceAmounts(
  row: Pick<AdvanceRead, "amount" | "appliedAmount" | "refundedAmount"> & { cancelledAt?: Date | null },
) {
  return {
    amount: row.amount.toFixed(2),
    applied: row.appliedAmount.toFixed(2),
    refunded: row.refundedAmount.toFixed(2),
    available: row.cancelledAt ? "0.00" : row.amount.minus(row.appliedAmount).minus(row.refundedAmount).toFixed(2),
  };
}

/** Scope is resolved by the AP reader before this query. Validate every parent before grouping or paging. */
export async function readApprovedScopeAdvances(
  tx: Prisma.TransactionClient,
  ctx: ServiceContext,
  scope: Prisma.SupplierAdvanceWhereInput,
) {
  const advances = await tx.supplierAdvance.findMany({
    where: { AND: [scope, { tenantId: ctx.tenantId, ...(ctx.companyId ? { companyId: ctx.companyId } : {}) }] },
    select,
    orderBy: [{ paymentDate: "desc" }, { id: "desc" }],
  });
  for (const advance of advances) {
    assertApReadRoot(advance, ctx);
    const { account } = advance;
    if (
      account.tenantId !== advance.tenantId ||
      account.currency !== advance.currency ||
      (account.companyId !== null && account.companyId !== advance.companyId)
    ) {
      throw new ServiceError("CONFLICT", "El anticipo y la cuenta de origen no coinciden.");
    }
    for (const application of advance.applications) {
      const { payable } = application;
      assertApPayableReadParents(payable, ctx);
      const invoice = payable.supplierInvoice;
      if (
        application.tenantId !== advance.tenantId ||
        payable.companyId !== advance.companyId ||
        payable.projectId !== advance.projectId ||
        payable.currency !== advance.currency ||
        payable.supplierContactId !== advance.supplierContactId ||
        invoice.documentKind !== "INVOICE" ||
        (invoice.purchaseOrderId !== advance.purchaseOrderId &&
          !invoice.orderAllocations.some((origin) => origin.purchaseOrderId === advance.purchaseOrderId))
      ) {
        throw new ServiceError("CONFLICT", "El anticipo no corresponde a la factura de esa compra.");
      }
    }
  }
  return advances;
}

export async function readAdvanceMovements(tx: Prisma.TransactionClient, ctx: ServiceContext, rows: AdvanceRead[]) {
  if (!rows.length) return [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const movements = await tx.accountMovement.findMany({
    where: { tenantId: ctx.tenantId, sourceType: "SUPPLIER_ADVANCE", sourceId: { in: [...byId.keys()] } },
    select: {
      id: true,
      sourceId: true,
      type: true,
      status: true,
      amount: true,
      movementDate: true,
      description: true,
      companyId: true,
      projectId: true,
      accountId: true,
      currency: true,
    },
    orderBy: [{ movementDate: "desc" }, { id: "asc" }],
  });
  return movements.filter((movement) => {
    const advance = movement.sourceId && byId.get(movement.sourceId);
    return (
      advance &&
      advance.companyId === movement.companyId &&
      advance.projectId === movement.projectId &&
      advance.accountId === movement.accountId &&
      advance.currency === movement.currency
    );
  });
}
