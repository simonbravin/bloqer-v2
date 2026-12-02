import type { Prisma } from "@bloqer/database";
import type { AuditScope } from "../audit/audit-scope";
import { log } from "../audit/audit.service";
import type { ServiceContext } from "../types";

export const PROCUREMENT_AUDIT_ACTIONS = [
  "purchase_order.created",
  "purchase_order.balance_closed",
  "purchase_order.balance_reopened",
  "purchase_order.updated",
  "purchase_order.issued",
  "purchase_order.submitted",
  "purchase_order.approved",
  "purchase_order.confirmed",
  "purchase_order.returned_to_draft",
  "purchase_order.returned_for_changes",
  "purchase_order.cancelled",
  "purchase_request.created",
  "purchase_request.updated",
  "purchase_request.submitted",
  "purchase_request.returned_for_changes",
  "purchase_request.cancelled",
  "purchase_request.fully_awarded",
  "purchase_order.created_from_quote",
  "procurement_quote.created",
  "procurement_quote.received",
  "procurement_quote.selected",
  "procurement_quote.updated",
  "procurement_quote.deleted",
  "purchase_receipt.created",
  "purchase_receipt.updated",
  "purchase_receipt.confirmed",
  "purchase_receipt.cancelled",
] as const;

export type ProcurementAuditAction = (typeof PROCUREMENT_AUDIT_ACTIONS)[number];

export type ProcurementEntityType =
  | "PurchaseOrder"
  | "PurchaseReceipt"
  | "PurchaseRequest"
  | "ProcurementQuote";

/** Receipts link their request in after, deletions retain it in before. */
export function requestQuoteAuditFilter(tenantId: string, requestIds: string[]): Prisma.AuditLogWhereInput {
  const references = requestIds.map(id => ({ path: ["purchaseRequestId"], equals: id }));
  return {
    tenantId, entityType: "ProcurementQuote",
    OR: [
      { action: "procurement_quote.deleted", OR: references.map(before => ({ before })) },
      { action: { in: ["procurement_quote.received", "procurement_quote.created"] }, OR: references.map(after => ({ after })) },
    ],
  };
}

export async function auditProcurement(
  ctx: ServiceContext,
  action: ProcurementAuditAction,
  entityType: ProcurementEntityType,
  entityId: string,
  scope: AuditScope,
  options?: {
    before?: Prisma.InputJsonValue;
    after?: Prisma.InputJsonValue;
    tx?: Prisma.TransactionClient;
  },
): Promise<void> {
  await log(
    {
      tenantId: ctx.tenantId,
      actorUserId: ctx.actorUserId,
      action,
      entityType,
      entityId,
      projectId: scope.projectId ?? null,
      companyId: scope.companyId ?? null,
      before: options?.before,
      after: options?.after,
      ipAddress: ctx.ipAddress ?? null,
    },
    options?.tx,
  );
}
