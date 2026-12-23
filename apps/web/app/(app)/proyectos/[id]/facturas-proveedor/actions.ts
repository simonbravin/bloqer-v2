"use server";

import {
  createSupplierInvoice,
  supplierInvoiceCaptureContext,
  type SupplierInvoiceCaptureScope,
  createProjectOrderInvoice,
  updateProjectInvoiceOrderShares,
  createSupplierInvoiceDraftFromPurchaseOrder,
  getPurchaseOrderInvoiceDraftPreview,
  updateSupplierInvoice,
  issueSupplierInvoice,
  cancelSupplierInvoice,
  createSupplierCreditNoteFromInvoice,
  createSupplierDebitNoteFromInvoice,
  issueSupplierCreditNote,
  issueSupplierDebitNote,
  cancelSupplierCreditNote,
  getSupplierInvoiceById,
  prepareSupplierInvoiceReplacement,
  previewSupplierInvoiceReplacementDraft,
  listSupplierInvoicesByProject,
  registerApExpense,
  ServiceError,
  type PurchaseOrderInvoiceDraftPreview,
} from "@bloqer/services";
import { can } from "@bloqer/domain";
import {
  createManualSupplierInvoiceSchema,
  createSupplierInvoiceFromPurchaseOrderSchema,
  updateSupplierInvoiceSchema,
  registerApExpenseSchema,
  type CreateSupplierInvoiceInput,
  type CreateManualSupplierInvoiceInput,
  type SupplierFiscalNoteAttempt,
  type CreateProjectOrderInvoiceInput,
  type UpdateInvoiceOrderSharesInput,
  type RegisterApExpenseInput,
  type UpdateSupplierInvoiceInput,
  type PrepareSupplierInvoiceReplacementInput,
} from "@bloqer/validators";
import { getCurrentUser } from "@/lib/auth";
import {
  resolveSupplierInvoiceDraftCreation,
  supplierNoteContext,
  supplierNoteScopeChanged,
  type SupplierInvoiceDraftCreationResult,
} from "@/features/ap/lib/supplier-invoice-draft-creation";
import {
  revalidateProjectCostAndFinancePaths,
  revalidateOperationalFinancePaths,
  revalidateTreasuryPaths,
} from "@/lib/revalidate-project-paths";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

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

function revalidateProjectApPaths(projectId: string, extra?: string[]) {
  revalidateOperationalFinancePaths(projectId);
  revalidatePath(`/proyectos/${projectId}/facturas-proveedor`);
  revalidatePath(`/proyectos/${projectId}/cuentas-por-pagar`);
  revalidatePath(`/proyectos/${projectId}/ordenes-compra`);
  revalidatePath(`/proyectos/${projectId}/recepciones`);
  revalidateProjectCostAndFinancePaths(projectId);
  revalidateTreasuryPaths();
  for (const p of extra ?? []) revalidatePath(p);
}

export async function prepareSupplierInvoiceReplacementAction(
  projectId: string, originalId: string, input: PrepareSupplierInvoiceReplacementInput,
) {
  const ctx = await getCtx();
  try {
    const replacement = await prepareSupplierInvoiceReplacement(originalId, projectId, input, ctx);
    revalidateProjectApPaths(projectId, [
      `/proyectos/${projectId}/facturas-proveedor/${originalId}`,
      `/proyectos/${projectId}/facturas-proveedor/${replacement.id}`,
    ]);
    return { id: replacement.id };
  } catch (error) {
    return handle(error);
  }
}

export async function previewSupplierInvoiceReplacementDraftAction(projectId: string, originalId: string, number: number) {
  const ctx = await getCtx();
  try {
    return { draft: await previewSupplierInvoiceReplacementDraft(originalId, projectId, number, ctx) };
  } catch (error) {
    return handle(error);
  }
}

export async function listProjectSupplierNoteParentsAction(projectId: string, search: string, page = 1) {
  const ctx = await getCtx();
  if (!can(ctx.roles, "EDIT", "AP")) return { error: "Sin permisos para crear notas de crédito/débito" };
  try {
    const result = await listSupplierInvoicesByProject(projectId, ctx, {
      status: "ISSUED",
      documentKind: "INVOICE",
      excludeConsolidated: true,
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

export async function createSupplierInvoiceFromPurchaseOrderAction(
  projectId: string,
  data: {
    purchaseOrderId: string;
    purchaseReceiptId?: string | null;
    basis?: "received" | "remaining";
    expectedAutoDraftId: string | null;
  },
): Promise<{ id: string } | { error: string }> {
  const ctx = await getCtx();
  const parsed = createSupplierInvoiceFromPurchaseOrderSchema.extend({
    expectedAutoDraftId: createSupplierInvoiceFromPurchaseOrderSchema.shape.purchaseOrderId.nullable(),
  }).safeParse({
    projectId,
    purchaseOrderId: data.purchaseOrderId,
    purchaseReceiptId: data.purchaseReceiptId ?? null,
    basis: data.basis ?? "received",
    expectedAutoDraftId: data.expectedAutoDraftId,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const { expectedAutoDraftId, ...input } = parsed.data;
    const inv = await createSupplierInvoiceDraftFromPurchaseOrder(input, ctx, { expectedAutoDraftId });
    revalidateProjectApPaths(projectId, [
      `/proyectos/${projectId}/ordenes-compra/${data.purchaseOrderId}`,
      `/proyectos/${projectId}/facturas-proveedor/${inv.id}`,
    ]);
    return { id: inv.id };
  } catch (err) {
    return handle(err);
  }
}

export async function getPurchaseOrderInvoiceDraftPreviewAction(
  projectId: string,
  purchaseOrderId: string,
): Promise<PurchaseOrderInvoiceDraftPreview | { error: string }> {
  const ctx = await getCtx();
  try {
    return await getPurchaseOrderInvoiceDraftPreview(purchaseOrderId, projectId, ctx);
  } catch (err) {
    return handle(err);
  }
}

function uncertainPayment() {
  return {
    error: "No se pudo confirmar el pago. Reintentá desde este formulario con los mismos datos.",
    uncertain: true as const,
  };
}

export async function registerProjectApExpenseAction(
  projectId: string,
  data: Omit<RegisterApExpenseInput, "projectId" | "internalNotes" | "currency"> & {
    currency?: string;
    lines: CreateSupplierInvoiceInput["lines"];
  },
  expected: SupplierInvoiceCaptureScope,
  sourceSha256?: string | null,
): Promise<{ id: string; paymentId?: string } | { error: string; uncertain?: true }> {
  const session = await getCtx();
  let ctx;
  try {
    ctx = await supplierInvoiceCaptureContext(session, expected, projectId);
  } catch (error) { return handle(error); }
  const parsed = registerApExpenseSchema.safeParse({
    ...data,
    projectId,
    currency: data.currency ?? "ARS",
    internalNotes: null,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  let paymentId: string | undefined;
  const result = await resolveSupplierInvoiceDraftCreation({
    create: async () => {
      const expense = await registerApExpense(parsed.data, ctx, sourceSha256);
      const id = expense.primaryEntityType === "SupplierInvoice"
        ? expense.primaryEntityId
        : expense.traceChain.find((link) => link.entityType === "SupplierInvoice")?.entityId;
      if (!id) throw new Error("Missing supplier invoice in expense trace");
      if (expense.primaryEntityType === "Payment") paymentId = expense.primaryEntityId;
      return { id };
    },
    revalidate: id => revalidateProjectApPaths(projectId, [
      `/proyectos/${projectId}/facturas-proveedor/${id}`,
      `/proyectos/${projectId}/pagos`,
    ]),
    rejectionMessage: error => error instanceof ServiceError ? error.message : null,
  });
  if ("error" in result) return result.uncertain ? uncertainPayment() : result;
  return { id: result.id, paymentId };
}

export async function createSupplierInvoiceAction(
  projectId: string,
  data: Omit<CreateManualSupplierInvoiceInput, "projectId"> & { projectId?: string | null },
  expected: SupplierInvoiceCaptureScope,
): Promise<SupplierInvoiceDraftCreationResult> {
  const session = await getCtx();
  let ctx;
  try {
    ctx = await supplierInvoiceCaptureContext(session, expected, projectId);
  } catch (error) { return handle(error); }
  const parsed = createManualSupplierInvoiceSchema.safeParse({ ...data, projectId });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  return resolveSupplierInvoiceDraftCreation({
    create: () => createSupplierInvoice(parsed.data, ctx),
    revalidate: () => revalidateProjectApPaths(projectId),
    // This service raises business rejections before commit or within its transaction.
    rejectionMessage: (error) => error instanceof ServiceError ? error.message : null,
  });
}

export async function createProjectOrderInvoiceAction(
  projectId: string, data: CreateProjectOrderInvoiceInput, expected: SupplierInvoiceCaptureScope, sourceSha256?: string | null,
) {
  const session = await getCtx();
  let ctx;
  try {
    ctx = await supplierInvoiceCaptureContext(session, expected, projectId);
  } catch (error) { return handle(error); }
  const result = await resolveSupplierInvoiceDraftCreation({
    create: () => createProjectOrderInvoice(projectId, data, ctx, sourceSha256),
    revalidate: id => revalidateProjectApPaths(projectId, [
      `/proyectos/${projectId}/facturas-proveedor/${id}`,
      ...data.allocations.map(row => `/proyectos/${projectId}/ordenes-compra/${row.purchaseOrderId}`),
    ]),
    rejectionMessage: error => error instanceof ServiceError ? error.message : null,
  });
  if (data.payNow && "uncertain" in result && result.uncertain) return uncertainPayment();
  return result;
}

export async function updateProjectInvoiceOrderSharesAction(projectId: string, id: string, data: UpdateInvoiceOrderSharesInput) {
  const ctx = await getCtx();
  try {
    // A global session editing an existing split may use only the company
    // of the invoice authorized for this project. Never accept it from the form.
    const invoiceCtx = ctx.companyId ? ctx : {
      ...ctx, companyId: (await getSupplierInvoiceById(id, ctx, projectId)).companyId,
    };
    const result = await updateProjectInvoiceOrderShares(projectId, id, data, invoiceCtx);
    revalidateProjectApPaths(projectId, [`/proyectos/${projectId}/facturas-proveedor/${id}`]);
    return result;
  } catch (error) {
    return handle(error);
  }
}

export async function updateSupplierInvoiceAction(
  invoiceId: string,
  projectId: string,
  data: UpdateSupplierInvoiceInput,
): Promise<{ id: string } | { error: string }> {
  const ctx = await getCtx();
  const parsed = updateSupplierInvoiceSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const inv = await updateSupplierInvoice(invoiceId, parsed.data, ctx, projectId);
    revalidateProjectApPaths(projectId, [`/proyectos/${projectId}/facturas-proveedor/${invoiceId}`]);
    return { id: inv.id };
  } catch (err) {
    return handle(err);
  }
}

export async function issueSupplierInvoiceAction(
  invoiceId: string,
  projectId: string,
  expectedVersion?: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    await issueSupplierInvoice(invoiceId, ctx, projectId, expectedVersion);
    revalidateProjectApPaths(projectId, [`/proyectos/${projectId}/facturas-proveedor/${invoiceId}`]);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function cancelSupplierInvoiceAction(
  invoiceId: string,
  projectId: string,
  reason?: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    await cancelSupplierInvoice(invoiceId, ctx, projectId, reason);
    revalidateProjectApPaths(projectId, [`/proyectos/${projectId}/facturas-proveedor/${invoiceId}`]);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function createSupplierCreditNoteFromInvoiceAction(
  parentInvoiceId: string,
  projectId: string,
  options: { amount: string; attempt: SupplierFiscalNoteAttempt },
): Promise<SupplierInvoiceDraftCreationResult> {
  const ctx = supplierNoteContext(await getCtx(), options?.attempt, parentInvoiceId, projectId, "CREDIT_NOTE");
  if (!ctx || !options.amount) return { error: supplierNoteScopeChanged };
  return resolveSupplierInvoiceDraftCreation({
    create: async () => {
      await getSupplierInvoiceById(parentInvoiceId, ctx, projectId);
      return createSupplierCreditNoteFromInvoice({
        parentSupplierInvoiceId: parentInvoiceId,
        idempotencyKey: options.attempt.idempotencyKey,
        lines: [{ description: "Nota de crédito", quantity: "1", unitPrice: options.amount, taxRate: "0", discountPct: "0" }],
      }, ctx);
    },
    rejectionMessage: err => err instanceof ServiceError ? err.message : null,
    revalidate: id => revalidateProjectApPaths(projectId, [
      `/proyectos/${projectId}/facturas-proveedor/${parentInvoiceId}`,
      `/proyectos/${projectId}/facturas-proveedor/${id}`,
    ]),
  });
}

export async function createSupplierDebitNoteFromInvoiceAction(
  parentInvoiceId: string,
  projectId: string,
  attempt: SupplierFiscalNoteAttempt,
): Promise<SupplierInvoiceDraftCreationResult> {
  const ctx = supplierNoteContext(await getCtx(), attempt, parentInvoiceId, projectId, "DEBIT_NOTE");
  if (!ctx) return { error: supplierNoteScopeChanged };
  return resolveSupplierInvoiceDraftCreation({
    create: async () => {
      await getSupplierInvoiceById(parentInvoiceId, ctx, projectId);
      return createSupplierDebitNoteFromInvoice({ parentSupplierInvoiceId: parentInvoiceId, idempotencyKey: attempt.idempotencyKey }, ctx);
    },
    rejectionMessage: err => err instanceof ServiceError ? err.message : null,
    revalidate: id => revalidateProjectApPaths(projectId, [
      `/proyectos/${projectId}/facturas-proveedor/${parentInvoiceId}`,
      `/proyectos/${projectId}/facturas-proveedor/${id}`,
    ]),
  });
}

export async function issueSupplierCreditNoteAction(
  invoiceId: string,
  projectId: string,
  expectedVersion?: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    const note = await issueSupplierCreditNote(invoiceId, ctx, projectId, expectedVersion);
    revalidateProjectApPaths(projectId, [
      `/proyectos/${projectId}/facturas-proveedor/${invoiceId}`,
      ...(note.referencedSupplierInvoiceId ? [`/proyectos/${projectId}/facturas-proveedor/${note.referencedSupplierInvoiceId}`] : []),
    ]);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function issueSupplierDebitNoteAction(
  invoiceId: string,
  projectId: string,
  expectedVersion?: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    const note = await issueSupplierDebitNote(invoiceId, ctx, projectId, expectedVersion);
    revalidateProjectApPaths(projectId, [
      `/proyectos/${projectId}/facturas-proveedor/${invoiceId}`,
      ...(note.referencedSupplierInvoiceId ? [`/proyectos/${projectId}/facturas-proveedor/${note.referencedSupplierInvoiceId}`] : []),
    ]);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function cancelSupplierCreditNoteAction(
  invoiceId: string,
  projectId: string,
  reason?: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    const note = await cancelSupplierCreditNote(invoiceId, ctx, projectId, reason);
    revalidateProjectApPaths(projectId, [
      `/proyectos/${projectId}/facturas-proveedor/${invoiceId}`,
      ...(note.referencedSupplierInvoiceId ? [`/proyectos/${projectId}/facturas-proveedor/${note.referencedSupplierInvoiceId}`] : []),
    ]);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}
