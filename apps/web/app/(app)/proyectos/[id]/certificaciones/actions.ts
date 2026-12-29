"use server";

import {
  createCertification,
  setProjectCertificationMode,
  deleteCertificationDraft,
  updateCertification,
  issueCertification,
  approveCertification,
  rejectCertification,
  cancelCertification,
  addCertificationLine,
  updateCertificationLine,
  removeCertificationLine,
  refreshPreviousQty,
  saveCertificationMeasurement,
  listContractSheetOptions,
  listContractSheets,
  listContractLinkCandidates,
  publishContractSheet,
  saveContractMeasurement,
  getContractMeasurementSheet,
  previewContractMeasurementXlsx,
  previewContractCertificatePdf,
  previewContractSheetXlsx,
  reviewContractMeasurementImport,
  type ContractMeasurementImportOptions,
  getCertificationById,
  ServiceError,
} from "@bloqer/services";
import { can } from "@bloqer/domain";
import {
  DOCUMENT_INTAKE_MAX_BYTES,
  type SetCertificationModeInput,
  publishContractSheetSchema,
  saveContractMeasurementSchema,
  reviewContractMeasurementSchema,
  type PublishContractSheetInput,
  type SaveContractMeasurementInput,
  certificationIssueDateSchema,
  createCertificationSchema,
  updateCertificationSchema,
  addCertificationLineSchema,
  updateCertificationLineSchema,
  saveCertificationMeasurementSchema,
  type CreateCertificationInput,
  type UpdateCertificationInput,
  type AddCertificationLineInput,
  type UpdateCertificationLineInput,
  type SaveCertificationMeasurementInput,
} from "@bloqer/validators";
import { getCurrentUser } from "@/lib/auth";
import { revalidateProjectCostAndFinancePaths } from "@/lib/revalidate-project-paths";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

type Ok = { ok: true };
type Err = { error: string };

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

function handle(err: unknown): Err {
  if (err instanceof ServiceError) return { error: err.message };
  return { error: "Error inesperado" };
}

async function assertCertificationPath(
  certId: string,
  projectId: string,
  ctx: Awaited<ReturnType<typeof getCtx>>,
  lineId?: string,
) {
  const cert = await getCertificationById(certId, ctx);
  if (cert.projectId !== projectId || (lineId && !cert.lines.some((line) => line.id === lineId))) {
    throw new ServiceError("CONFLICT", "La certificación o su línea no corresponde a esta obra.");
  }
  return cert;
}

// ─── Certification ────────────────────────────────────────────────────────────

export async function setCertificationModeAction(
  projectId: string,
  expectedMode: SetCertificationModeInput["expectedMode"],
  mode: SetCertificationModeInput["mode"],
): Promise<Ok | Err> {
  const ctx = await getCtx();
  try {
    await setProjectCertificationMode({ projectId, expectedMode, mode }, ctx);
    revalidatePath(`/proyectos/${projectId}`, "layout");
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function deleteCertificationDraftAction(
  projectId: string,
  certificationId: string,
  expectedRevision: string,
  acknowledgeNotes: boolean,
): Promise<Ok | Err> {
  const ctx = await getCtx();
  try {
    await deleteCertificationDraft(
      { projectId, certificationId, expectedRevision, acknowledgeNotes },
      ctx,
    );
    revalidateCertificationPaths(projectId, certificationId);
  } catch (err) {
    return handle(err);
  }
  redirect(`/proyectos/${projectId}/certificaciones`);
}

export async function createCertificationAction(
  projectId: string,
  data: CreateCertificationInput,
): Promise<{ id: string } | Err> {
  const ctx = await getCtx();
  const parsed = createCertificationSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  if (parsed.data.projectId !== projectId)
    return { error: "La certificación no corresponde a esta obra." };
  try {
    const cert = await createCertification(parsed.data, ctx);
    revalidateCertificationPaths(cert.projectId, cert.id);
    return { id: cert.id };
  } catch (err) {
    return handle(err);
  }
}

export async function updateCertificationAction(
  certId: string,
  projectId: string,
  expectedRevision: string,
  data: UpdateCertificationInput,
): Promise<Ok | Err> {
  const ctx = await getCtx();
  const revision = saveContractMeasurementSchema.shape.expectedRevision.safeParse(expectedRevision);
  if (!revision.success)
    return { error: "La versión del borrador no es válida. Recargá la página." };
  const parsed = updateCertificationSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await assertCertificationPath(certId, projectId, ctx);
    await updateCertification(certId, parsed.data, ctx, revision.data);
    revalidateCertificationPaths(projectId, certId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

async function contractFile(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || !file.size || file.size > DOCUMENT_INTAKE_MAX_BYTES)
    throw new ServiceError("VALIDATION", "Elegí un archivo de hasta 3 MB.");
  return new Uint8Array(await file.arrayBuffer());
}

function sheetName(form: FormData) {
  const value = form.get("sheetName");
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

export async function listPublishedContractSheetsAction(projectId: string, budgetId: string) {
  const ctx = await getCtx();
  const parsed = publishContractSheetSchema
    .pick({ projectId: true, budgetId: true })
    .safeParse({ projectId, budgetId });
  if (!parsed.success) return { error: "Revisá la obra y el presupuesto." };
  try {
    return { sheets: await listContractSheets(projectId, budgetId, ctx) };
  } catch (err) {
    return handle(err);
  }
}

export async function previewContractSheetAction(
  projectId: string,
  contractId: string,
  addendumId: string | undefined,
  form: FormData,
) {
  const ctx = await getCtx();
  try {
    const options = await listContractSheetOptions(projectId, ctx);
    if (!options.canPublish)
      throw new ServiceError("FORBIDDEN", "Sin permiso para publicar una planilla.");
    const contract = options.contracts.find((c) => c.id === contractId);
    const expectedAmount = addendumId
      ? contract?.addenda.find((a) => a.id === addendumId)?.afterAmount
      : contract?.baseAmount;
    if (!expectedAmount)
      throw new ServiceError("CONFLICT", "Revisá el contrato y la adenda de esta obra.");
    const budgetId = form.get("budgetId");
    if (typeof budgetId !== "string" || !budgetId)
      throw new ServiceError("VALIDATION", "Elegí un presupuesto de la obra.");
    const nodes = await listContractLinkCandidates(projectId, budgetId, contractId, ctx);
    return {
      preview: {
        ...previewContractSheetXlsx(await contractFile(form), {
          sheetName: sheetName(form),
          expectedAmount,
        }),
        nodes,
      },
    };
  } catch (err) {
    return handle(err);
  }
}

export async function publishContractSheetAction(
  projectId: string,
  data: PublishContractSheetInput,
) {
  const ctx = await getCtx();
  const parsed = publishContractSheetSchema.safeParse(data);
  if (!parsed.success || parsed.data.projectId !== projectId)
    return { error: "Revisá las partidas y el contrato de esta obra." };
  try {
    const result = await publishContractSheet(parsed.data, ctx);
    revalidatePath(`/proyectos/${projectId}/certificaciones`);
    revalidatePath(`/proyectos/${projectId}/certificaciones/nueva`);
    revalidatePath(`/proyectos/${projectId}/reportes/certificaciones`);
    revalidateProjectCostAndFinancePaths(projectId);
    return result;
  } catch (err) {
    return handle(err);
  }
}

async function assertMeasurementDraft(
  projectId: string,
  certId: string,
  ctx: Awaited<ReturnType<typeof getCtx>>,
) {
  if (!can(ctx.roles, "EDIT", "CERTIFICATIONS"))
    throw new ServiceError("FORBIDDEN", "Sin permiso para medir.");
  const cert = await assertCertificationPath(certId, projectId, ctx);
  if (!cert.contractSheetId || cert.status !== "DRAFT")
    throw new ServiceError("CONFLICT", "Elegí un borrador con planilla contractual.");
}

export async function listMeasurementBlocksAction(
  projectId: string,
  certId: string,
  form: FormData,
) {
  const ctx = await getCtx();
  try {
    await assertMeasurementDraft(projectId, certId, ctx);
    const sheet = await getContractMeasurementSheet(certId, ctx);
    const { blocks } = previewContractMeasurementXlsx(await contractFile(form), {
      sheetName: sheetName(form),
      expectedAmount: sheet.amount,
    });
    return { blocks };
  } catch (err) {
    return handle(err);
  }
}

export async function reviewContractMeasurementAction(
  projectId: string,
  certId: string,
  form: FormData,
  options: ContractMeasurementImportOptions,
) {
  const ctx = await getCtx();
  const parsed = reviewContractMeasurementSchema.safeParse(options);
  if (!parsed.success) return { error: "Revisá el período elegido y las partidas seleccionadas." };
  try {
    await assertMeasurementDraft(projectId, certId, ctx);
    const preview = await reviewContractMeasurementImport(
      certId,
      await contractFile(form),
      parsed.data,
      ctx,
    );
    return { preview };
  } catch (err) {
    return handle(err);
  }
}

export async function previewContractCertificateAction(
  projectId: string,
  certId: string,
  form: FormData,
) {
  const ctx = await getCtx();
  try {
    await assertMeasurementDraft(projectId, certId, ctx);
    await getContractMeasurementSheet(certId, ctx);
    return { preview: await previewContractCertificatePdf(await contractFile(form)) };
  } catch (err) {
    return handle(err);
  }
}

export async function saveContractMeasurementAction(
  projectId: string,
  data: SaveContractMeasurementInput,
) {
  const ctx = await getCtx();
  const parsed = saveContractMeasurementSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Revisá la medición." };
  try {
    await assertMeasurementDraft(projectId, parsed.data.certificationId, ctx);
    const result = await saveContractMeasurement(parsed.data, ctx);
    revalidateCertificationPaths(projectId, parsed.data.certificationId);
    return { ok: true as const, ...result };
  } catch (err) {
    return handle(err);
  }
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

function revalidateCertificationPaths(projectId: string, certId: string) {
  revalidatePath(`/proyectos/${projectId}/certificaciones`);
  revalidatePath(`/proyectos/${projectId}/certificaciones/${certId}`);
  revalidatePath(`/proyectos/${projectId}/certificaciones/${certId}/editar`);
  revalidatePath(`/proyectos/${projectId}/reportes/certificaciones`);
  revalidatePath(`/proyectos/${projectId}/reportes/avances`);
  revalidatePath("/finanzas");
  revalidatePath("/pendientes");
  revalidateProjectCostAndFinancePaths(projectId);
}

async function lifecycleAction(
  certId: string,
  projectId: string,
  fn: (id: string, ctx: Awaited<ReturnType<typeof getCtx>>) => Promise<unknown>,
): Promise<Ok | Err> {
  const ctx = await getCtx();
  try {
    await assertCertificationPath(certId, projectId, ctx);
    await fn(certId, ctx);
    revalidateCertificationPaths(projectId, certId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function issueCertificationAction(
  id: string,
  projectId: string,
  issueDate?: string,
  expectedRevision?: string,
) {
  const parsed = certificationIssueDateSchema.safeParse(issueDate);
  if (!parsed.success) return { error: "Fecha de emisión inválida" };
  const revision = saveContractMeasurementSchema.shape.expectedRevision.safeParse(expectedRevision);
  if (!revision.success)
    return { error: "La versión del borrador no es válida. Recargá la página." };
  return lifecycleAction(id, projectId, (certId, ctx) =>
    issueCertification(certId, ctx, parsed.data, revision.data),
  );
}
export async function approveCertificationAction(id: string, projectId: string) {
  return lifecycleAction(id, projectId, approveCertification);
}
export async function rejectCertificationAction(id: string, projectId: string) {
  return lifecycleAction(id, projectId, rejectCertification);
}
export async function cancelCertificationAction(id: string, projectId: string, reason?: string) {
  return lifecycleAction(id, projectId, (certId, ctx) => cancelCertification(certId, ctx, reason));
}

// ─── Lines ────────────────────────────────────────────────────────────────────

export async function addCertificationLineAction(
  projectId: string,
  data: AddCertificationLineInput,
): Promise<{ id: string } | Err> {
  const ctx = await getCtx();
  const parsed = addCertificationLineSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await assertCertificationPath(parsed.data.certificationId, projectId, ctx);
    const result = await addCertificationLine(parsed.data, ctx);
    revalidateCertificationPaths(projectId, data.certificationId);
    return result;
  } catch (err) {
    return handle(err);
  }
}

export async function updateCertificationLineAction(
  projectId: string,
  certId: string,
  lineId: string,
  data: UpdateCertificationLineInput,
): Promise<Ok | Err> {
  const ctx = await getCtx();
  const parsed = updateCertificationLineSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await assertCertificationPath(certId, projectId, ctx, lineId);
    await updateCertificationLine(lineId, parsed.data, ctx);
    revalidateCertificationPaths(projectId, certId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function removeCertificationLineAction(
  projectId: string,
  certId: string,
  lineId: string,
): Promise<Ok | Err> {
  const ctx = await getCtx();
  try {
    await assertCertificationPath(certId, projectId, ctx, lineId);
    await removeCertificationLine(lineId, ctx);
    revalidateCertificationPaths(projectId, certId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function saveCertificationMeasurementAction(
  projectId: string,
  data: SaveCertificationMeasurementInput,
): Promise<Ok | Err> {
  const ctx = await getCtx();
  const parsed = saveCertificationMeasurementSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await assertCertificationPath(parsed.data.certificationId, projectId, ctx);
    await saveCertificationMeasurement(parsed.data, ctx);
    revalidateCertificationPaths(projectId, data.certificationId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}

export async function refreshPreviousQtyAction(
  projectId: string,
  certId: string,
): Promise<Ok | Err> {
  const ctx = await getCtx();
  try {
    await assertCertificationPath(certId, projectId, ctx);
    await refreshPreviousQty(certId, ctx);
    revalidateCertificationPaths(projectId, certId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}
