import { supplierFiscalNoteAttemptSchema, type SupplierFiscalNoteAttempt } from "@bloqer/validators";
import type { ServiceContext } from "@bloqer/services";

/** A change of identity or source must discard any open picker or amount. */
export function supplierNoteDialogIdentity(
  ctx: Pick<ServiceContext, "actorUserId" | "tenantId" | "companyId">,
  companyId: string | null, projectId: string | null, parentSupplierInvoiceId: string | null,
) {
  const actor = { actorUserId: ctx.actorUserId, tenantId: ctx.tenantId, activeCompanyId: ctx.companyId };
  return {
    actor,
    keyFor: (kind: SupplierFiscalNoteAttempt["kind"]) =>
      JSON.stringify([actor.tenantId, actor.actorUserId, actor.activeCompanyId, companyId, projectId, parentSupplierInvoiceId, kind]),
  };
}

/** Bind an ordinary supplier note to the session and invoice the user reviewed.
 * The caller must still read the parent through its authorized AP service. */
export function supplierNoteContext(
  ctx: ServiceContext, raw: SupplierFiscalNoteAttempt, parentId: string, projectId: string | null,
  kind: SupplierFiscalNoteAttempt["kind"],
) {
  const parsed = supplierFiscalNoteAttemptSchema.safeParse(raw);
  if (!parsed.success) return null;
  const attempt = parsed.data;
  if (ctx.actorUserId !== attempt.actorUserId || ctx.tenantId !== attempt.tenantId ||
    ctx.companyId !== attempt.activeCompanyId || (ctx.companyId !== null && ctx.companyId !== attempt.companyId) ||
    attempt.projectId !== projectId || attempt.parentSupplierInvoiceId !== parentId || attempt.kind !== kind) return null;
  return { ...ctx, companyId: attempt.companyId };
}

export const supplierNoteScopeChanged = "Cambió el acceso o la referencia. Volvé a abrir la factura de proveedor.";

export type SupplierInvoiceDraftCreationResult =
  | { id: string }
  | { error: string; uncertain?: true };

/** Preserve a confirmed draft even when refreshing the UI cache fails. */
export async function resolveSupplierInvoiceDraftCreation(input: {
  create: () => Promise<{ id: string }>;
  revalidate: (invoiceId: string) => void;
  rejectionMessage: (error: unknown) => string | null;
}): Promise<SupplierInvoiceDraftCreationResult> {
  let invoice: { id: string };
  try {
    invoice = await input.create();
  } catch (error) {
    const rejected = input.rejectionMessage(error);
    if (rejected !== null) return { error: rejected };
    return {
      error: "No se pudo comprobar si el borrador se creó. Revisá el listado de facturas antes de volver a cargarlo.",
      uncertain: true,
    };
  }

  try {
    input.revalidate(invoice.id);
  } catch {
    // No document payload, identity, financial data or raw error in this diagnostic.
    console.warn("[supplier-invoice-draft] Cache revalidation failed after confirmed creation.");
  }
  return { id: invoice.id };
}
