"use server";

import { revalidatePath } from "next/cache";
import { cleanupWhatsAppInvoiceStaging, documentIntakeSession, openWhatsAppInvoice, discardWhatsAppInvoice, prepareDocumentIntake, recoverDocumentIntake, getDocumentIntake, resumeDocumentIntakeUpload,
  confirmDocumentIntakeSource, saveDocumentIntakeReview, finalizeDocumentIntake, listIntakeParentInvoices, getIntakeParentInvoice,
  setDocumentIntakeDiscarded, previewDocumentIntakeMatches, getDocumentDownloadUrl, ServiceError, type ServiceContext, type SupplierInvoiceCaptureScope } from "@bloqer/services";
import type { DocumentIntakeReview, IntakeParentSearch, PrepareDocumentIntakeInput } from "@bloqer/validators";
import { revalidateOperationalFinancePaths } from "@/lib/revalidate-project-paths";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

async function context() {
  const ctx = await buildTenantServiceContext();
  if (!ctx) throw new ServiceError("UNAUTHORIZED", "Iniciá sesión para continuar");
  return ctx;
}

const changed = () => new ServiceError("FORBIDDEN",
  "Cambió la sesión, la empresa o la obra. Volvé a abrir la bandeja en el destino correcto y seleccioná los archivos pendientes.");

// The browser identifies its original workspace. Only the server session and the
// personal receipt, when present, can supply the effective company.
async function intakeContext(expected: SupplierInvoiceCaptureScope, id?: string) {
  const session = await context();
  if (!expected || expected.tenantId !== session.tenantId || expected.actorUserId !== session.actorUserId ||
    expected.activeCompanyId !== session.companyId ||
    (expected.projectId !== null && (typeof expected.projectId !== "string" || !expected.projectId))) throw changed();
  const ctx = id ? (await documentIntakeSession(id, session).catch(error => {
    // D-166 conceals revoked personal links as unavailable receipts.
    if (error instanceof ServiceError && error.code === "NOT_FOUND") throw changed();
    throw error;
  })).ctx : session;
  if (!ctx.companyId || expected.companyId !== ctx.companyId) throw changed();
  return ctx;
}
async function execute<T>(work: () => Promise<T>, missingIntakeDeniesAccess = false) {
  try { return { data: await work() }; }
  catch (error) { return { error: error instanceof ServiceError ? error.message : "No se pudo confirmar la respuesta. Recuperá el ingreso antes de repetir la operación.",
    uncertain: !(error instanceof ServiceError),
    denied: error instanceof ServiceError && (["UNAUTHORIZED", "FORBIDDEN"].includes(error.code)
      || (missingIntakeDeniesAccess && error.code === "NOT_FOUND")) }; }
}
// A lost reply needs the same next step as an acknowledged preparation,
// without returning private review content or document metadata.
function intakeResult(item: Awaited<ReturnType<typeof getDocumentIntake>>) {
  return { id: item.id, finalized: Boolean(item.resultInvoiceId), discarded: Boolean(item.discardedAt), verified: Boolean(item.source?.verified) };
}
export async function prepareIntakeAction(input: PrepareDocumentIntakeInput, expected: SupplierInvoiceCaptureScope) {
  return execute(async () => {
    const ctx = await intakeContext(expected);
    if ((input?.projectId ?? null) !== expected.projectId) throw changed();
    const item = await prepareDocumentIntake(input, ctx);
    return intakeResult(item);
  });
}
export async function recoverIntakeAction(key: string, expected: SupplierInvoiceCaptureScope) {
  return execute(async () => {
    const item = await recoverDocumentIntake(key, await intakeContext(expected), expected.projectId);
    return item && item.projectId === expected.projectId ? intakeResult(item) : null;
  });
}
export async function getIntakeAction(id: string, expected: SupplierInvoiceCaptureScope) {
  return execute(async () => {
    return getDocumentIntake(id, await intakeContext(expected, id), undefined, expected.projectId);
  }, true);
}
// A linked invoice may disappear without revoking the intake. Distinguish it
// from a private receipt revoked while an operation waited for its locks.
async function withIntake<T>(id: string, expected: SupplierInvoiceCaptureScope, work: (ctx: ServiceContext) => Promise<T>) {
  return execute(async () => {
    const ctx = await intakeContext(expected, id);
    try { return await work(ctx); }
    catch (error) {
      if (error instanceof ServiceError && error.code === "NOT_FOUND" && (await getIntakeAction(id, expected)).denied) throw changed();
      throw error;
    }
  });
}
export async function intakeNoteParentsAction(id: string, input: IntakeParentSearch, expected: SupplierInvoiceCaptureScope) {
  return withIntake(id, expected, ctx => listIntakeParentInvoices(id, input, ctx, expected.projectId));
}
export async function intakeNoteParentAction(id: string, parentId: string, expected: SupplierInvoiceCaptureScope) {
  return withIntake(id, expected, ctx => getIntakeParentInvoice(id, parentId, ctx, expected.projectId));
}
export async function resumeIntakeUploadAction(id: string, expected: SupplierInvoiceCaptureScope) {
  return withIntake(id, expected, ctx => resumeDocumentIntakeUpload(id, ctx, undefined, expected.projectId));
}
export async function confirmIntakeSourceAction(id: string, expected: SupplierInvoiceCaptureScope) {
  return withIntake(id, expected, ctx => confirmDocumentIntakeSource(id, ctx, undefined, expected.projectId));
}
export async function saveIntakeReviewAction(input: { id: string; expectedVersion: number; review: DocumentIntakeReview }, expected: SupplierInvoiceCaptureScope) {
  return withIntake(input?.id, expected, ctx => saveDocumentIntakeReview(input, ctx, undefined, expected.projectId));
}
export async function finalizeIntakeAction(input: { id: string; expectedVersion: number }, expected: SupplierInvoiceCaptureScope) {
  return withIntake(input?.id, expected, async ctx => {
    const result = await finalizeDocumentIntake(input, ctx, undefined, expected.projectId);
    // Revalidation is best effort after commit. Recovery always uses the durable result.
    try {
      revalidateOperationalFinancePaths(result.projectId);
      revalidatePath("/ingreso-documental");
      revalidatePath(`/ingreso-documental/${input.id}`);
    } catch { /* committed */ }
    return result;
  });
}
export async function discardIntakeAction(input: { id: string; expectedVersion: number }, discarded: boolean, expected: SupplierInvoiceCaptureScope) {
  return withIntake(input?.id, expected, ctx => setDocumentIntakeDiscarded(input, discarded, ctx, expected.projectId));
}
export async function intakeMatchesAction(id: string, review: DocumentIntakeReview, expected: SupplierInvoiceCaptureScope) {
  return withIntake(id, expected, ctx => previewDocumentIntakeMatches(id, review, ctx, expected.projectId));
}
export async function intakeOriginalAction(id: string, expected: SupplierInvoiceCaptureScope) {
  return execute(async () => {
    const ctx = await intakeContext(expected, id);
    const item = await getDocumentIntake(id, ctx, undefined, expected.projectId);
    if (!item.source?.verified) throw new ServiceError("CONFLICT", "Subí y verificá el original para consultarlo");
    return { url: await getDocumentDownloadUrl(item.source.id, ctx, { disposition: "inline" }), source: item.source };
  }, true);
}

export async function openWhatsAppInvoiceAction(input: { receiptId: string; projectId: string | null }) {
  return execute(async () => {
    const data = await openWhatsAppInvoice(input, await context());
    revalidatePath("/ingreso-documental");
    return data;
  });
}

export async function cleanupWhatsAppInvoiceAction(id: string) {
  return execute(async () => cleanupWhatsAppInvoiceStaging(id, await context()));
}

export async function discardWhatsAppInvoiceAction(id: string) {
  return execute(async () => {
    const data = await discardWhatsAppInvoice(id, await context());
    revalidatePath("/ingreso-documental");
    return data;
  });
}
