"use server";

import { revalidatePath } from "next/cache";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { revalidateOperationalFinancePaths } from "@/lib/revalidate-project-paths";
import { prepareDocumentIntake, recoverDocumentIntake, getDocumentIntake, resumeDocumentIntakeUpload,
  confirmDocumentIntakeSource, saveDocumentIntakeReview, finalizeDocumentIntake, listIntakeParentInvoices, getIntakeParentInvoice,
  setDocumentIntakeDiscarded, previewDocumentIntakeMatches, getDocumentDownloadUrl, ServiceError } from "@bloqer/services";
import type { DocumentIntakeReview, IntakeParentSearch, PrepareDocumentIntakeInput } from "@bloqer/validators";

async function context() {
  const ctx = await buildTenantServiceContext();
  if (!ctx) throw new ServiceError("UNAUTHORIZED", "Iniciá sesión para continuar");
  return ctx;
}
async function execute<T>(work: () => Promise<T>) {
  try { return { data: await work() }; }
  catch (error) { return { error: error instanceof ServiceError ? error.message : "No se pudo confirmar la respuesta. Recuperá el ingreso antes de repetir la operación.",
    uncertain: !(error instanceof ServiceError) }; }
}
export async function prepareIntakeAction(input: PrepareDocumentIntakeInput, expectedCompanyId: string) {
  return execute(async () => {
    const ctx = await context();
    if (ctx.companyId !== expectedCompanyId) throw new ServiceError("CONFLICT", "La empresa activa cambió. Recargá la bandeja antes de cargar documentos.");
    return prepareDocumentIntake(input, ctx);
  });
}
export async function recoverIntakeAction(key: string) {
  return execute(async () => recoverDocumentIntake(key, await context()));
}
export async function getIntakeAction(id: string) {
  return execute(async () => getDocumentIntake(id, await context()));
}
export async function intakeNoteParentsAction(id: string, input: IntakeParentSearch) {
  return execute(async () => listIntakeParentInvoices(id, input, await context()));
}
export async function intakeNoteParentAction(id: string, parentId: string) {
  return execute(async () => getIntakeParentInvoice(id, parentId, await context()));
}
export async function resumeIntakeUploadAction(id: string) {
  return execute(async () => resumeDocumentIntakeUpload(id, await context()));
}
export async function confirmIntakeSourceAction(id: string) {
  return execute(async () => confirmDocumentIntakeSource(id, await context()));
}
export async function saveIntakeReviewAction(input: { id: string; expectedVersion: number; review: DocumentIntakeReview }) {
  return execute(async () => saveDocumentIntakeReview(input, await context()));
}
export async function finalizeIntakeAction(input: { id: string; expectedVersion: number }) {
  return execute(async () => {
    const result = await finalizeDocumentIntake(input, await context());
    // Revalidation is best effort after commit. Recovery always uses the durable result.
    try {
      revalidateOperationalFinancePaths(result.projectId);
      revalidatePath("/ingreso-documental");
      revalidatePath(`/ingreso-documental/${input.id}`);
    } catch { /* committed */ }
    return result;
  });
}
export async function discardIntakeAction(input: { id: string; expectedVersion: number }, discarded: boolean) {
  return execute(async () => setDocumentIntakeDiscarded(input, discarded, await context()));
}
export async function intakeMatchesAction(id: string, review: DocumentIntakeReview) {
  return execute(async () => previewDocumentIntakeMatches(id, review, await context()));
}
export async function intakeOriginalAction(id: string) {
  return execute(async () => {
    const ctx = await context();
    const item = await getDocumentIntake(id, ctx);
    if (!item.source?.verified) throw new ServiceError("CONFLICT", "Subí y verificá el original para consultarlo");
    return { url: await getDocumentDownloadUrl(item.source.id, ctx, { disposition: "inline" }), source: item.source };
  });
}
