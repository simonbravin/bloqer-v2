import { prisma, type Prisma } from "@bloqer/database";
import { ServiceError, type ServiceContext } from "../types";
import { ensureFromRule } from "./accounting-auto-draft.service";
import { cancelDraftJournalOnOperationalCancel } from "./accounting-cancel-sync.service";

export async function ensureDraftJournalsFromInvoiceAdvances(invoiceId: string, ctx: ServiceContext) {
  const applications = await prisma.supplierAdvanceApplication.findMany({
    where: { tenantId: ctx.tenantId, reversedAt: null, payable: { supplierInvoiceId: invoiceId,
      tenantId: ctx.tenantId, ...(ctx.companyId ? { companyId: ctx.companyId } : {}) } },
    include: { supplierAdvance: { select: { companyId: true, projectId: true, currency: true, purchaseOrder: { select: { number: true } } } } },
  });
  for (const application of applications) {
    const advance = application.supplierAdvance;
    const order = `OC-${String(advance.purchaseOrder.number).padStart(3, "0")}`;
    await ensureFromRule({
      ctx, companyId: advance.companyId, projectId: advance.projectId,
      eventType: "SUPPLIER_ADVANCE_APPLIED", sourceType: "SUPPLIER_ADVANCE_APPLICATION", sourceId: application.id,
      entryDate: application.applicationDate.toISOString().slice(0, 10),
      description: `Aplicación de anticipo a proveedor · ${order}`, reference: order,
      currency: advance.currency, amount: application.amount, lineDebit: "Proveedores", lineCredit: "Anticipos a proveedores",
    });
  }
}

// Issuance (and any immediate payment) has already committed. A failure to draft
// a journal must not report a failed payment or prevent the next draft.
export async function ensureAdvanceDraftsAfterCommit(invoiceId: string, ctx: ServiceContext) {
  try {
    await ensureDraftJournalsFromInvoiceAdvances(invoiceId, ctx);
  } catch (error) {
    console.error("[AP] Review supplier advance journal drafts after confirmed issuance", {
      invoiceId, code: error instanceof ServiceError ? error.code : "UNEXPECTED",
    });
  }
}

export async function cancelAdvanceApplicationJournal(tx: Prisma.TransactionClient, applicationId: string, ctx: ServiceContext) {
  const application = await tx.supplierAdvanceApplication.findFirstOrThrow({
    where: { id: applicationId, tenantId: ctx.tenantId },
    select: { supplierAdvance: { select: { companyId: true, projectId: true } } },
  });
  await cancelDraftJournalOnOperationalCancel(ctx, {
    ...application.supplierAdvance, sourceType: "SUPPLIER_ADVANCE_APPLICATION",
    sourceId: applicationId, sourceLabel: "la aplicación de anticipo",
  }, tx);
}
