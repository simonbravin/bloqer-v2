"use server";

import {
  createSupplierInvoice,
  recoverSupplierInvoiceAttempt,
  supplierInvoiceCaptureContext,
  type SupplierInvoiceCaptureScope,
  listCompanySupplierInvoices,
  getCompanySupplierInvoiceById,
  getSupplierInvoiceById,
  issueSupplierInvoice,
  cancelSupplierInvoice,
  updateSupplierInvoice,
  createSupplierCreditNoteFromInvoice,
  createSupplierDebitNoteFromInvoice,
  issueSupplierCreditNote,
  issueSupplierDebitNote,
  cancelSupplierCreditNote,
  ServiceError,
  canEditCompanyAp,
} from "@bloqer/services";
import {
  createManualSupplierInvoiceSchema,
  updateSupplierInvoiceSchema,
  type CreateManualSupplierInvoiceInput,
  type SupplierFiscalNoteAttempt,
  type RecoverSupplierInvoiceAttempt,
  type UpdateSupplierInvoiceInput,
} from "@bloqer/validators";
import { getCurrentUser } from "@/lib/auth";
import {
  resolveSupplierInvoiceDraftCreation,
  supplierNoteContext,
  supplierNoteScopeChanged,
  type SupplierInvoiceDraftCreationResult,
} from "@/features/ap/lib/supplier-invoice-draft-creation";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { revalidateOperationalFinancePaths } from "@/lib/revalidate-project-paths";

async function getCtx() {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");
  return {
    actorUserId: current.session.user.id!,
    tenantId:    current.tenantCtx.tenantId,
    companyId:   current.tenantCtx.companyId,
    roles:       current.tenantCtx.roles,
  };
}

function handle(err: unknown): { error: string } {
  if (err instanceof ServiceError) return { error: err.message };
  return { error: "Error inesperado" };
}

const FIN_LIST = "/finanzas/facturas-proveedor";

function revalidateCompanyApPaths(invoiceId?: string, extra?: string[]) {
  revalidateOperationalFinancePaths();
  revalidatePath(FIN_LIST);
  if (invoiceId) revalidatePath(`${FIN_LIST}/${invoiceId}`);
  revalidatePath("/finanzas/cuentas-por-pagar");
  revalidatePath("/finanzas/transacciones");
  for (const p of extra ?? []) revalidatePath(p);
}

export async function listCompanySupplierNoteParentsAction(search: string, page = 1) {
  const ctx = await getCtx();
  if (!canEditCompanyAp(ctx.roles)) return { error: "Sin permisos para crear notas de crédito/débito" };
  try {
    const result = await listCompanySupplierInvoices(ctx, {
      status: "ISSUED",
      documentKind: "INVOICE",
      search: typeof search === "string" ? search.trim() : "",
      page: Number.isSafeInteger(page) && page > 0 ? page : 1,
      pageSize: 10,
    });
    return {
      data: result.data.map((invoice) => ({
        id: invoice.id,
        code: invoice.code,
        contactName: invoice.supplierName,
        companyId: invoice.companyId,
        companyName: ctx.companyId ? undefined : invoice.companyName,
        currency: invoice.currency,
        balanceDue: invoice.payable?.balanceDue ?? "0.00",
      })),
      total: result.total,
    };
  } catch (err) {
    return handle(err);
  }
}

export async function recoverSupplierInvoiceAttemptAction(
  projectId: string | null, attempt: RecoverSupplierInvoiceAttempt, expected: SupplierInvoiceCaptureScope,
) {
  const session = await getCtx();
  try {
    const ctx = await supplierInvoiceCaptureContext(session, expected, projectId);
    return await recoverSupplierInvoiceAttempt(projectId, attempt, ctx);
  } catch (error) { return handle(error); }
}

export async function createCompanySupplierInvoiceAction(
  data: Omit<CreateManualSupplierInvoiceInput, "projectId">,
  expected: SupplierInvoiceCaptureScope,
): Promise<SupplierInvoiceDraftCreationResult> {
  const session = await getCtx();
  let ctx;
  try {
    ctx = await supplierInvoiceCaptureContext(session, expected, null);
  } catch (error) { return handle(error); }
  const parsed = createManualSupplierInvoiceSchema.safeParse({ ...data, projectId: null, purchaseOrderId: null });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  return resolveSupplierInvoiceDraftCreation({
    create: () => createSupplierInvoice(parsed.data, ctx),
    revalidate: (invoiceId) => revalidateCompanyApPaths(invoiceId),
    // This service raises business rejections before commit or within its transaction.
    rejectionMessage: (error) => error instanceof ServiceError ? error.message : null,
  });
}

export async function updateCompanySupplierInvoiceAction(
  invoiceId: string,
  data: UpdateSupplierInvoiceInput,
): Promise<{ id: string } | { error: string }> {
  const ctx = await getCtx();
  const parsed = updateSupplierInvoiceSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await getCompanySupplierInvoiceById(invoiceId, ctx);
    const inv = await updateSupplierInvoice(invoiceId, parsed.data, ctx, null);
    revalidateCompanyApPaths(inv.id);
    return { id: inv.id };
  } catch (err) {
    return handle(err);
  }
}

export async function issueCompanySupplierInvoiceAction(
  invoiceId: string,
  expectedVersion?: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    await getCompanySupplierInvoiceById(invoiceId, ctx);
    await issueSupplierInvoice(invoiceId, ctx, null, expectedVersion);
    revalidateCompanyApPaths(invoiceId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function cancelCompanySupplierInvoiceAction(
  invoiceId: string,
  reason?: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    await getCompanySupplierInvoiceById(invoiceId, ctx);
    await cancelSupplierInvoice(invoiceId, ctx, null, reason);
    revalidateCompanyApPaths(invoiceId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function verifySupplierNoteAction(attempt: SupplierFiscalNoteAttempt): Promise<{ id: string } | { error: string }> {
  const session = await getCtx();
  const ctx = supplierNoteContext(session, attempt, attempt?.parentSupplierInvoiceId, attempt?.projectId, attempt?.kind);
  if (!ctx) return { error: supplierNoteScopeChanged };
  try {
    const id = attempt.idempotencyKey.toLowerCase();
    const note = attempt.projectId === null
      ? await getCompanySupplierInvoiceById(id, ctx)
      : await getSupplierInvoiceById(id, ctx, attempt.projectId);
    if (note.companyId === attempt.companyId && note.projectId === attempt.projectId &&
        note.documentKind === attempt.kind && note.referencedSupplierInvoiceId === attempt.parentSupplierInvoiceId &&
        note.createdBy === ctx.actorUserId && note.idempotencyKey === null) return { id: note.id };
  } catch (err) {
    if (!(err instanceof ServiceError)) throw err;
  }
  return { error: "No encontramos la nota con tu acceso actual. Revisá la factura antes de volver a guardar." };
}

export async function createCompanySupplierCreditNoteFromInvoiceAction(
  parentInvoiceId: string,
  options: { amount: string; attempt: SupplierFiscalNoteAttempt },
): Promise<SupplierInvoiceDraftCreationResult> {
  const ctx = supplierNoteContext(await getCtx(), options?.attempt, parentInvoiceId, null, "CREDIT_NOTE");
  if (!ctx || !options.amount) return { error: supplierNoteScopeChanged };
  return resolveSupplierInvoiceDraftCreation({
    create: async () => {
      await getCompanySupplierInvoiceById(parentInvoiceId, ctx);
      return createSupplierCreditNoteFromInvoice({
        parentSupplierInvoiceId: parentInvoiceId,
        idempotencyKey: options.attempt.idempotencyKey,
        lines: [{ description: "Nota de crédito", quantity: "1", unitPrice: options.amount, taxRate: "0", discountPct: "0" }],
      }, ctx);
    },
    rejectionMessage: err => err instanceof ServiceError ? err.message : null,
    revalidate: id => revalidateCompanyApPaths(parentInvoiceId, [`${FIN_LIST}/${id}`]),
  });
}

export async function createCompanySupplierDebitNoteFromInvoiceAction(
  parentInvoiceId: string,
  attempt: SupplierFiscalNoteAttempt,
): Promise<SupplierInvoiceDraftCreationResult> {
  const ctx = supplierNoteContext(await getCtx(), attempt, parentInvoiceId, null, "DEBIT_NOTE");
  if (!ctx) return { error: supplierNoteScopeChanged };
  return resolveSupplierInvoiceDraftCreation({
    create: async () => {
      await getCompanySupplierInvoiceById(parentInvoiceId, ctx);
      return createSupplierDebitNoteFromInvoice({ parentSupplierInvoiceId: parentInvoiceId, idempotencyKey: attempt.idempotencyKey }, ctx);
    },
    rejectionMessage: err => err instanceof ServiceError ? err.message : null,
    revalidate: id => revalidateCompanyApPaths(parentInvoiceId, [`${FIN_LIST}/${id}`]),
  });
}

export async function issueCompanySupplierCreditNoteAction(
  invoiceId: string,
  expectedVersion?: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    const note = await getCompanySupplierInvoiceById(invoiceId, ctx);
    await issueSupplierCreditNote(invoiceId, ctx, null, expectedVersion);
    revalidateCompanyApPaths(invoiceId, note.referencedSupplierInvoiceId
      ? [`${FIN_LIST}/${note.referencedSupplierInvoiceId}`]
      : undefined);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function issueCompanySupplierDebitNoteAction(
  invoiceId: string,
  expectedVersion?: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    await getCompanySupplierInvoiceById(invoiceId, ctx);
    await issueSupplierDebitNote(invoiceId, ctx, null, expectedVersion);
    revalidateCompanyApPaths(invoiceId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function cancelCompanySupplierCreditNoteAction(
  invoiceId: string,
  reason?: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    const note = await getCompanySupplierInvoiceById(invoiceId, ctx);
    await cancelSupplierCreditNote(invoiceId, ctx, null, reason);
    revalidateCompanyApPaths(invoiceId, note.referencedSupplierInvoiceId
      ? [`${FIN_LIST}/${note.referencedSupplierInvoiceId}`]
      : undefined);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}
