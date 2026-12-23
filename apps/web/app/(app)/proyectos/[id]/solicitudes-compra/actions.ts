"use server";

import {
  createPurchaseRequest,
  updatePurchaseRequest,
  submitPurchaseRequest,
  returnPurchaseRequest,
  cancelPurchaseRequest,
  getPurchaseRequestById,
  listProcurementQuotesForRequest,
  createProcurementQuote,
  updateProcurementQuote,
  deleteProcurementQuote,
  selectProcurementQuoteAndCreatePo,
  createPurchaseOrdersFromAwards,
  ServiceError,
  createSupplierQuoteInvitation,
  revokeSupplierQuoteInvitation,
  importSupplierQuoteInvitation,
} from "@bloqer/services";
import { getPublicAppBaseUrl } from "@bloqer/config";
import {
  createPurchaseRequestSchema,
  type ProcurementDocumentReview,
  procurementDocumentReviewSchema,
  updatePurchaseRequestSchema,
  returnPurchaseRequestSchema,
  createProcurementQuoteSchema,
  updateProcurementQuoteSchema,
  createPurchaseOrderFromQuoteLinesSchema,
  type CreatePurchaseOrderFromQuoteLinesInput,
  createPurchaseOrdersFromAwardsSchema,
  type CreatePurchaseRequestInput,
  type UpdatePurchaseRequestInput,
  type CreateProcurementQuoteInput,
  type UpdateProcurementQuoteInput,
  type CreatePurchaseOrdersFromAwardsInput,
} from "@bloqer/validators";
import { getCurrentUser } from "@/lib/auth";
import { revalidateProcurementPaths } from "@/features/procurement/lib/revalidate-procurement-paths";
import type { ProcurementDraftActor } from "@/features/procurement/procurement-draft-actions";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

async function getCtx() {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");
  return {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };
}

function handle(err: unknown): { error: string } {
  if (err instanceof ServiceError) return { error: err.message };
  return { error: "Error inesperado" };
}

function revalidatePr(projectId: string, prId?: string) {
  revalidateProcurementPaths(projectId);
  revalidatePath(`/proyectos/${projectId}/solicitudes-compra`);
  if (prId) {
    revalidatePath(`/proyectos/${projectId}/solicitudes-compra/${prId}`);
    revalidatePath(`/proyectos/${projectId}/solicitudes-compra/${prId}/editar`);
  }
}

async function assertRequestProject(
  prId: string, projectId: string, ctx: Awaited<ReturnType<typeof getCtx>>, review?: ProcurementDocumentReview,
) {
  const request = await getPurchaseRequestById(prId, ctx);
  if (request.projectId !== projectId) throw new ServiceError("NOT_FOUND", "Solicitud no encontrada");
  if (review && (review.id !== request.id || review.projectId !== request.projectId || review.companyId !== request.companyId)) {
    throw new ServiceError("CONFLICT", "Volvé a abrir la solicitud para verificar la empresa y la obra.");
  }
  if (review && review.expectedUpdatedAt !== request.updatedAt.toISOString()) {
    throw new ServiceError("CONFLICT", "La solicitud cambió. Revisá la fecha, las notas y los ítems de la versión actual antes de continuar.");
  }
}

export async function createSupplierQuoteLinkAction(projectId: string, prId: string, supplierId: string) {
  const ctx = await getCtx();
  try {
    await assertRequestProject(prId, projectId, ctx);
    const origin = getPublicAppBaseUrl();
    if (!origin) return { error: "Falta configurar la dirección pública de Bloqer." };
    const result = await createSupplierQuoteInvitation(prId, supplierId, ctx);
    revalidatePr(projectId, prId);
    return { id: result.id, expiresAt: result.expiresAt, snapshot: result.snapshot, url: `${origin}/cotizar/${result.id}#token=${result.token}` };
  } catch (error) { return handle(error); }
}

export async function revokeSupplierQuoteLinkAction(projectId: string, prId: string, invitationId: string) {
  const ctx = await getCtx();
  try {
    await assertRequestProject(prId, projectId, ctx);
    await revokeSupplierQuoteInvitation(invitationId, prId, ctx);
    revalidatePr(projectId, prId);
    return { ok: true };
  } catch (error) { return handle(error); }
}

export async function importSupplierQuoteLinkAction(projectId: string, prId: string, invitationId: string, response: unknown, fxRate: string) {
  const ctx = await getCtx();
  try {
    await assertRequestProject(prId, projectId, ctx);
    const result = await importSupplierQuoteInvitation(invitationId, prId, response, fxRate, ctx);
    revalidatePr(projectId, prId);
    return result;
  } catch (error) { return handle(error); }
}

export async function createPurchaseRequestAction(
  projectId: string,
  data: CreatePurchaseRequestInput & { idempotencyKey: string },
  expectedCompanyId: string,
  actor: ProcurementDraftActor,
): Promise<{ id: string } | { error: string; verify?: boolean }> {
  const ctx = await getCtx();
  const parsed = createPurchaseRequestSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  if (parsed.data.projectId !== projectId) return { error: "La solicitud no pertenece a este proyecto" };
  try {
    if (!expectedCompanyId) return { error: "Volvé a abrir la solicitud para verificar la empresa." };
    if (!parsed.data.idempotencyKey || actor?.actorUserId !== ctx.actorUserId || actor?.tenantId !== ctx.tenantId) {
      return { error: "Volvé a abrir Nueva solicitud para verificar la cuenta y el intento de guardado." };
    }
    const pr = await createPurchaseRequest(parsed.data, ctx, expectedCompanyId);
    revalidatePr(projectId, pr.id);
    return { id: pr.id };
  } catch (err) {
    return { ...handle(err), verify: !(err instanceof ServiceError) || err.code === "CONFLICT" };
  }
}

export async function updatePurchaseRequestAction(
  prId: string,
  projectId: string,
  data: UpdatePurchaseRequestInput,
  review: ProcurementDocumentReview,
): Promise<{ id: string } | { error: string }> {
  const ctx = await getCtx();
  const reviewed = procurementDocumentReviewSchema.safeParse(review);
  if (!reviewed.success) return { error: "Volvé a abrir la solicitud para revisar los datos." };
  const parsed = updatePurchaseRequestSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await assertRequestProject(prId, projectId, ctx, reviewed.data);
    const pr = await updatePurchaseRequest(prId, parsed.data, ctx, reviewed.data);
    revalidatePr(projectId, prId);
    return { id: pr.id };
  } catch (err) {
    return handle(err);
  }
}

export async function submitPurchaseRequestAction(
  prId: string,
  projectId: string,
  review: ProcurementDocumentReview,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  const reviewed = procurementDocumentReviewSchema.safeParse(review);
  if (!reviewed.success) return { error: "Volvé a abrir la solicitud para revisar los datos." };
  try {
    await assertRequestProject(prId, projectId, ctx, reviewed.data);
    await submitPurchaseRequest(prId, ctx, reviewed.data);
    revalidatePr(projectId, prId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function returnPurchaseRequestAction(
  prId: string,
  projectId: string,
  reason: string,
  review: ProcurementDocumentReview,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  const reviewed = procurementDocumentReviewSchema.safeParse(review);
  if (!reviewed.success) return { error: "Volvé a abrir la solicitud para revisar los datos." };
  const parsed = returnPurchaseRequestSchema.safeParse({ reason });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await assertRequestProject(prId, projectId, ctx, reviewed.data);
    await returnPurchaseRequest(prId, parsed.data.reason, ctx, reviewed.data);
    revalidatePr(projectId, prId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function cancelPurchaseRequestAction(
  prId: string,
  projectId: string,
  review: ProcurementDocumentReview,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  const reviewed = procurementDocumentReviewSchema.safeParse(review);
  if (!reviewed.success) return { error: "Volvé a abrir la solicitud para revisar los datos." };
  try {
    await assertRequestProject(prId, projectId, ctx, reviewed.data);
    await cancelPurchaseRequest(prId, ctx, reviewed.data);
    revalidatePr(projectId, prId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function createProcurementQuoteAction(
  projectId: string,
  data: CreateProcurementQuoteInput,
): Promise<{ id: string } | { error: string }> {
  const ctx = await getCtx();
  const parsed = createProcurementQuoteSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await assertRequestProject(parsed.data.purchaseRequestId, projectId, ctx);
    const quote = await createProcurementQuote(parsed.data, ctx);
    revalidatePr(projectId, parsed.data.purchaseRequestId);
    return { id: quote.id };
  } catch (err) {
    return handle(err);
  }
}

export async function updateProcurementQuoteAction(
  projectId: string,
  quoteId: string,
  purchaseRequestId: string,
  data: UpdateProcurementQuoteInput,
): Promise<{ id: string } | { error: string }> {
  const ctx = await getCtx();
  const parsed = updateProcurementQuoteSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await assertRequestProject(purchaseRequestId, projectId, ctx);
    const quote = await updateProcurementQuote(quoteId, purchaseRequestId, parsed.data, ctx);
    revalidatePr(projectId, purchaseRequestId);
    return { id: quote.id };
  } catch (err) {
    return handle(err);
  }
}

export async function deleteProcurementQuoteAction(
  quoteId: string,
  projectId: string,
  purchaseRequestId: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    await assertRequestProject(purchaseRequestId, projectId, ctx);
    await deleteProcurementQuote(quoteId, purchaseRequestId, ctx);
    revalidatePr(projectId, purchaseRequestId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

type AwardFailure = { error: string; refreshOffer?: boolean };

function awardFailure(err: unknown): AwardFailure {
  return { ...handle(err), refreshOffer: err instanceof ServiceError && err.code === "CONFLICT" };
}

export async function selectQuoteAndCreatePoAction(
  group: CreatePurchaseOrderFromQuoteLinesInput,
  projectId: string,
  purchaseRequestId: string,
): Promise<{ purchaseOrderId: string } | AwardFailure> {
  const ctx = await getCtx();
  const parsed = createPurchaseOrderFromQuoteLinesSchema.safeParse(group);
  if (!parsed.success) return { error: "Revisá los ítems y los importes antes de adjudicar.", refreshOffer: true };
  try {
    await assertRequestProject(purchaseRequestId, projectId, ctx);
    const quotes = await listProcurementQuotesForRequest(purchaseRequestId, ctx);
    if (!quotes.some((quote) => quote.id === parsed.data.procurementQuoteId)) return { error: "Cotización no encontrada", refreshOffer: true };
    const result = await selectProcurementQuoteAndCreatePo(parsed.data, ctx);
    revalidatePr(projectId, purchaseRequestId);
    revalidatePath(`/proyectos/${projectId}/ordenes-compra`);
    revalidatePath(`/proyectos/${projectId}/ordenes-compra/${result.purchaseOrderId}`);
    return { purchaseOrderId: result.purchaseOrderId };
  } catch (err) {
    return awardFailure(err);
  }
}

export async function createPurchaseOrdersFromAwardsAction(
  projectId: string,
  data: CreatePurchaseOrdersFromAwardsInput,
): Promise<{ purchaseOrderIds: string[] } | AwardFailure> {
  const ctx = await getCtx();
  const parsed = createPurchaseOrdersFromAwardsSchema.safeParse(data);
  if (!parsed.success) return { error: "Revisá los ítems y los importes antes de adjudicar.", refreshOffer: true };
  try {
    await assertRequestProject(parsed.data.purchaseRequestId, projectId, ctx);
    const result = await createPurchaseOrdersFromAwards(
      parsed.data.purchaseRequestId,
      parsed.data.groups,
      ctx,
    );
    revalidatePr(projectId, parsed.data.purchaseRequestId);
    revalidatePath(`/proyectos/${projectId}/ordenes-compra`);
    for (const poId of result.purchaseOrderIds) {
      revalidatePath(`/proyectos/${projectId}/ordenes-compra/${poId}`);
    }
    return { purchaseOrderIds: result.purchaseOrderIds };
  } catch (err) {
    return awardFailure(err);
  }
}
