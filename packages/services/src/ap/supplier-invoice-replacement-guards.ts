import type { Prisma, SupplierInvoice } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { assertPeriodOpenUnderCompanyLock } from "../treasury/treasury-write-locks";
import { ServiceError, type ServiceContext } from "../types";

export function canRegularizeSupplierInvoice(roles: ServiceContext["roles"]) {
  return can(roles, "EDIT", "AP") && roles.some(role =>
    role === "FINANCE" || role === "PROJECT_FINANCE" || role === "PROCUREMENT" || role === "ADMIN" || role === "OWNER");
}

export const replacementLinkSelect = {
  id: true, number: true, tenantId: true, companyId: true, projectId: true, supplierContactId: true, currency: true,
  documentKind: true, status: true, replacementReason: true, replacementEvidence: true,
} as const;
type Link = Prisma.SupplierInvoiceGetPayload<{ select: typeof replacementLinkSelect }>;

export function invoiceReplacementLink(current: Link, linked: Link | null) {
  if (!linked) return null;
  if (linked.tenantId !== current.tenantId || linked.companyId !== current.companyId ||
      linked.projectId !== current.projectId || linked.supplierContactId !== current.supplierContactId ||
      linked.currency !== current.currency || linked.documentKind !== "INVOICE" || current.documentKind !== "INVOICE") {
    throw new ServiceError("CONFLICT", "La regularización vincula comprobantes de distinto origen.");
  }
  return { id: linked.id, code: `FP-${String(linked.number).padStart(5, "0")}`, status: linked.status,
    reason: linked.replacementReason, evidence: linked.replacementEvidence };
}

export async function assertReplacementCanIssue(tx: Prisma.TransactionClient, invoice: SupplierInvoice) {
  if (!invoice.replacesSupplierInvoiceId) return;
  const original = await tx.supplierInvoice.findFirst({ where: {
    id: invoice.replacesSupplierInvoiceId, tenantId: invoice.tenantId, companyId: invoice.companyId,
    projectId: invoice.projectId, supplierContactId: invoice.supplierContactId, currency: invoice.currency,
    documentKind: "INVOICE", status: "CANCELLED",
  }, select: { id: true } });
  if (!original) throw new ServiceError("CONFLICT", "Revisá la factura anulada antes de emitir el reemplazo.");
  await assertPeriodOpenUnderCompanyLock(tx, { tenantId: invoice.tenantId, companyId: invoice.companyId, date: invoice.issueDate });
}
