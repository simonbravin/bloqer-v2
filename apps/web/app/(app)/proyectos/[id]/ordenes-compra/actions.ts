"use server";

import {
  previewPurchaseOrderClosure, previewPurchaseOrderReopening, closePurchaseOrderBalance, reopenPurchaseOrderBalance,
  createPurchaseOrder,
  updatePurchaseOrder,
  submitPurchaseOrder,
  approvePurchaseOrder,
  returnPurchaseOrder,
  confirmPurchaseOrder,
  authorizeAndCommitPurchaseOrder,
  cancelPurchaseOrder,
  createPurchaseReceipt,
  updatePurchaseReceipt,
  confirmPurchaseReceipt,
  cancelPurchaseReceipt,
  getPurchaseOrderById,
  getPurchaseReceiptById,
  ServiceError,
} from "@bloqer/services";
import {
  type PurchaseOrderClosureInput,
  type ProcurementDocumentReview,
  type PurchaseOrderApprovalReview,
  procurementDocumentReviewSchema,
  purchaseOrderApprovalReviewSchema,
  createPurchaseOrderSchema,
  updatePurchaseOrderSchema,
  createPurchaseReceiptSchema,
  updatePurchaseReceiptSchema,
  returnPurchaseOrderSchema,
  confirmPurchaseOrderSchema,
  type CreatePurchaseOrderInput,
  type UpdatePurchaseOrderInput,
  type CreatePurchaseReceiptInput,
  type UpdatePurchaseReceiptInput,
} from "@bloqer/validators";
import { getCurrentUser } from "@/lib/auth";
import { formatMoneyAmount } from "@/lib/format-money";
import { revalidateProjectCostAndFinancePaths } from "@/lib/revalidate-project-paths";
import { revalidateProcurementPaths } from "@/features/procurement/lib/revalidate-procurement-paths";
import type { ProcurementDraftActor } from "@/features/procurement/procurement-draft-actions";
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

function revalidatePO(projectId: string, poId?: string) {
  revalidateProcurementPaths(projectId);
  revalidatePath(`/proyectos/${projectId}/ordenes-compra`);
  if (poId) revalidatePath(`/proyectos/${projectId}/ordenes-compra/${poId}`);
  revalidatePath("/pendientes");
  revalidatePath(`/proyectos/${projectId}/pendientes`);
  revalidateProjectCostAndFinancePaths(projectId);
}

async function assertPoBelongsToProject(
  poId: string,
  projectId: string,
  ctx: Awaited<ReturnType<typeof getCtx>>,
  review?: ProcurementDocumentReview,
): Promise<{ error: string; stale?: boolean } | null> {
  try {
    const po = await getPurchaseOrderById(poId, ctx);
    if (po.projectId !== projectId) {
      return { error: "La orden de compra no pertenece a este proyecto" };
    }
    if (review) {
      if (review.id !== po.id || review.projectId !== po.projectId || review.companyId !== po.companyId) {
        return { error: "Volvé a abrir la orden para verificar la empresa y la obra." };
      }
      if (review.expectedUpdatedAt !== po.updatedAt.toISOString()) {
        return {
          stale: true,
          error: `La orden cambió. El total vigente es ${po.currency} ${formatMoneyAmount(po.totalAmount)}. Recargá y revisá las líneas antes de continuar.`,
        };
      }
    }
    return null;
  } catch (err) {
    return handle(err);
  }
}

export async function createPurchaseOrderAction(
  projectId: string,
  data: CreatePurchaseOrderInput & { idempotencyKey: string },
  expectedCompanyId: string,
  actor: ProcurementDraftActor,
): Promise<{ id: string } | { error: string; verify?: boolean }> {
  const ctx = await getCtx();
  if (!expectedCompanyId) return { error: "Volvé a abrir la orden para verificar la empresa." };
  const parsed = createPurchaseOrderSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  if (parsed.data.projectId !== projectId) {
    return { error: "La orden no pertenece a este proyecto" };
  }
  if (!parsed.data.idempotencyKey || actor?.actorUserId !== ctx.actorUserId || actor?.tenantId !== ctx.tenantId) {
    return { error: "Volvé a abrir Nueva OC para verificar la cuenta y el intento de guardado." };
  }
  try {
    const po = await createPurchaseOrder(parsed.data, ctx, expectedCompanyId);
    revalidatePO(projectId, po.id);
    return { id: po.id };
  } catch (err) {
    return { ...handle(err), verify: !(err instanceof ServiceError) || err.code === "CONFLICT" };
  }
}

export async function updatePurchaseOrderAction(
  poId: string,
  projectId: string,
  data: UpdatePurchaseOrderInput,
  review: ProcurementDocumentReview,
): Promise<{ id: string } | { error: string }> {
  const ctx = await getCtx();
  const reviewed = procurementDocumentReviewSchema.safeParse(review);
  if (!reviewed.success) return { error: "Volvé a abrir la orden para revisar los datos." };
  const mismatch = await assertPoBelongsToProject(poId, projectId, ctx, reviewed.data);
  if (mismatch) return mismatch;
  const parsed = updatePurchaseOrderSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const po = await updatePurchaseOrder(poId, parsed.data, ctx, reviewed.data);
    revalidatePO(projectId, poId);
    return { id: po.id };
  } catch (err) {
    return handle(err);
  }
}

export async function submitPurchaseOrderAction(
  poId: string,
  projectId: string,
  review: PurchaseOrderApprovalReview,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  const reviewed = purchaseOrderApprovalReviewSchema.safeParse(review);
  if (!reviewed.success) return { error: "Volvé a abrir la orden para revisar los datos." };
  const mismatch = await assertPoBelongsToProject(poId, projectId, ctx, reviewed.data);
  // Submission errors travel through the redirect URL. Keep commercial data out of it.
  if (mismatch?.stale) return { error: "La orden cambió. Revisá las líneas y el total actual antes de volver a enviarla." };
  if (mismatch) return mismatch;
  try {
    await submitPurchaseOrder(poId, ctx, reviewed.data);
    revalidatePO(projectId, poId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function approvePurchaseOrderAction(
  poId: string,
  projectId: string,
  review: PurchaseOrderApprovalReview,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  const reviewed = purchaseOrderApprovalReviewSchema.safeParse(review);
  if (!reviewed.success) return { error: "Volvé a abrir la orden para revisar los datos." };
  const mismatch = await assertPoBelongsToProject(poId, projectId, ctx, reviewed.data);
  if (mismatch) return mismatch;
  try {
    await approvePurchaseOrder(poId, ctx, reviewed.data);
    revalidatePO(projectId, poId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function returnPurchaseOrderAction(
  poId: string,
  projectId: string,
  reason: string,
  review: ProcurementDocumentReview,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  const reviewed = procurementDocumentReviewSchema.safeParse(review);
  if (!reviewed.success) return { error: "Volvé a abrir la orden para revisar los datos." };
  const mismatch = await assertPoBelongsToProject(poId, projectId, ctx, reviewed.data);
  if (mismatch) return mismatch;
  const parsed = returnPurchaseOrderSchema.safeParse({ reason });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await returnPurchaseOrder(poId, parsed.data.reason, ctx, reviewed.data);
    revalidatePO(projectId, poId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function confirmPurchaseOrderAction(
  poId: string,
  projectId: string,
  data: { fxRate?: string },
  review: ProcurementDocumentReview,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  const reviewed = procurementDocumentReviewSchema.safeParse(review);
  if (!reviewed.success) return { error: "Volvé a abrir la orden para revisar los datos." };
  const mismatch = await assertPoBelongsToProject(poId, projectId, ctx, reviewed.data);
  if (mismatch) return mismatch;
  const parsed = confirmPurchaseOrderSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Tipo de cambio inválido" };
  try {
    await confirmPurchaseOrder(poId, ctx, parsed.data, reviewed.data);
    revalidatePO(projectId, poId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function authorizeAndCommitPurchaseOrderAction(
  poId: string,
  projectId: string,
  review: ProcurementDocumentReview,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  const reviewed = procurementDocumentReviewSchema.safeParse(review);
  if (!reviewed.success) return { error: "Volvé a abrir la orden para revisar los datos." };
  const mismatch = await assertPoBelongsToProject(poId, projectId, ctx, reviewed.data);
  if (mismatch) return mismatch;
  try {
    await authorizeAndCommitPurchaseOrder(poId, ctx, reviewed.data);
    revalidatePO(projectId, poId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function cancelPurchaseOrderAction(
  poId: string,
  projectId: string,
  review: ProcurementDocumentReview,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  const reviewed = procurementDocumentReviewSchema.safeParse(review);
  if (!reviewed.success) return { error: "Volvé a abrir la orden para revisar los datos." };
  const mismatch = await assertPoBelongsToProject(poId, projectId, ctx, reviewed.data);
  if (mismatch) return mismatch;
  try {
    await cancelPurchaseOrder(poId, ctx, reviewed.data);
    revalidatePO(projectId, poId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function createPurchaseReceiptAction(
  projectId: string,
  data: CreatePurchaseReceiptInput,
): Promise<{ id: string } | { error: string }> {
  const ctx = await getCtx();
  const parsed = createPurchaseReceiptSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  const mismatch = await assertPoBelongsToProject(parsed.data.purchaseOrderId, projectId, ctx);
  if (mismatch) return mismatch;
  try {
    const receipt = await createPurchaseReceipt(parsed.data, ctx);
    revalidateProcurementPaths(projectId);
    revalidatePath(`/proyectos/${projectId}/recepciones`);
    revalidatePath(`/proyectos/${projectId}/recepciones/${receipt.id}`);
    revalidatePath(`/proyectos/${projectId}/ordenes-compra/${data.purchaseOrderId}`);
    revalidatePath("/pendientes");
    revalidatePath(`/proyectos/${projectId}/pendientes`);
    revalidateProjectCostAndFinancePaths(projectId);
    return { id: receipt.id };
  } catch (err) {
    return handle(err);
  }
}

export async function updatePurchaseReceiptAction(
  receiptId: string,
  projectId: string,
  purchaseOrderId: string,
  data: UpdatePurchaseReceiptInput,
  expectedUpdatedAt: string,
): Promise<{ id: string; updatedAt: string } | { error: string }> {
  const ctx = await getCtx();
  if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) return { error: "Volvé a abrir la recepción para revisar los datos." };
  const parsed = updatePurchaseReceiptSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const existing = await getPurchaseReceiptById(receiptId, ctx);
    if (existing.projectId !== projectId || existing.purchaseOrderId !== purchaseOrderId) {
      return { error: "La recepción no pertenece a este proyecto u orden" };
    }
    const receipt = await updatePurchaseReceipt(receiptId, parsed.data, ctx, expectedUpdatedAt);
    revalidateProcurementPaths(projectId);
    revalidatePath(`/proyectos/${projectId}/recepciones`);
    revalidatePath(`/proyectos/${projectId}/recepciones/${receiptId}`);
    revalidatePath(`/proyectos/${projectId}/ordenes-compra/${purchaseOrderId}`);
    revalidatePath("/pendientes");
    revalidatePath(`/proyectos/${projectId}/pendientes`);
    revalidateProjectCostAndFinancePaths(projectId);
    return { id: receipt.id, updatedAt: receipt.updatedAt.toISOString() };
  } catch (err) {
    return handle(err);
  }
}

export async function confirmPurchaseReceiptAction(
  receiptId: string,
  projectId: string,
  purchaseOrderId: string,
  expectedUpdatedAt: string,
): Promise<{ ok: true; autoDraftApWarning?: string } | { error: string }> {
  const ctx = await getCtx();
  if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) return { error: "Volvé a abrir la recepción para revisar los datos." };
  try {
    const receipt = await getPurchaseReceiptById(receiptId, ctx);
    if (receipt.projectId !== projectId || receipt.purchaseOrderId !== purchaseOrderId) {
      return { error: "La recepción no pertenece a este proyecto u orden" };
    }
    const confirmed = await confirmPurchaseReceipt(receiptId, ctx, expectedUpdatedAt);
    revalidatePath("/inventario", "layout");
    revalidateProcurementPaths(projectId);
    revalidatePath(`/proyectos/${projectId}/recepciones`);
    revalidatePath(`/proyectos/${projectId}/recepciones/${receiptId}`);
    revalidatePath(`/proyectos/${projectId}/ordenes-compra/${purchaseOrderId}`);
    revalidatePath(`/proyectos/${projectId}/facturas-proveedor`);
    revalidatePath("/pendientes");
    revalidatePath(`/proyectos/${projectId}/pendientes`);
    revalidateProjectCostAndFinancePaths(projectId);
    return {
      ok: true as const,
      ...(confirmed.autoDraftApWarning
        ? { autoDraftApWarning: confirmed.autoDraftApWarning }
        : {}),
    };
  } catch (err) {
    return handle(err);
  }
}

export async function cancelPurchaseReceiptAction(
  receiptId: string,
  projectId: string,
  purchaseOrderId: string,
  expectedUpdatedAt: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) return { error: "Volvé a abrir la recepción para revisar los datos." };
  try {
    const receipt = await getPurchaseReceiptById(receiptId, ctx);
    if (receipt.projectId !== projectId || receipt.purchaseOrderId !== purchaseOrderId) {
      return { error: "La recepción no pertenece a este proyecto u orden" };
    }
    await cancelPurchaseReceipt(receiptId, ctx, expectedUpdatedAt);
    revalidatePath("/inventario", "layout");
    revalidateProcurementPaths(projectId);
    revalidatePath(`/proyectos/${projectId}/recepciones`);
    revalidatePath(`/proyectos/${projectId}/recepciones/${receiptId}`);
    revalidatePath(`/proyectos/${projectId}/ordenes-compra/${purchaseOrderId}`);
    revalidatePath("/pendientes");
    revalidatePath(`/proyectos/${projectId}/pendientes`);
    revalidateProjectCostAndFinancePaths(projectId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function reviewPurchaseOrderBalanceAction(
  projectId: string,
  poId: string,
  action: "close" | "reopen",
): Promise<{ preview: Awaited<ReturnType<typeof previewPurchaseOrderClosure>> } | { error: string }> {
  if (action !== "close" && action !== "reopen") return { error: "Operación de saldo inválida" };
  const ctx = await getCtx();
  const mismatch = await assertPoBelongsToProject(poId, projectId, ctx);
  if (mismatch) return mismatch;
  try { return { preview: await (action === "reopen" ? previewPurchaseOrderReopening : previewPurchaseOrderClosure)(poId, ctx) }; }
  catch (error) { return handle(error); }
}
export async function changePurchaseOrderBalanceAction(
  projectId: string,
  action: "close" | "reopen",
  input: PurchaseOrderClosureInput,
): Promise<Awaited<ReturnType<typeof closePurchaseOrderBalance>> | { error: string; uncertain: boolean }> {
  if (action !== "close" && action !== "reopen") return { error: "Operación de saldo inválida", uncertain: false };
  const ctx = await getCtx();
  const mismatch = await assertPoBelongsToProject(input.purchaseOrderId, projectId, ctx);
  if (mismatch) return { ...mismatch, uncertain: false };
  try {
    const result = await (action === "reopen" ? reopenPurchaseOrderBalance : closePurchaseOrderBalance)(input, ctx);
    revalidatePO(projectId, input.purchaseOrderId);
    return result;
  } catch (error) { return { ...handle(error), uncertain: !(error instanceof ServiceError) }; }
}
