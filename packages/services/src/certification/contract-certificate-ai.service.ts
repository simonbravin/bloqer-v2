import { z } from "zod";
import {
  createAiProviderFromEnv,
  extractContractCertificateDocument,
  getBloqerAiEnv,
  isCertificationPreviewEnabled,
  type AiProvider,
  type ContractCertificateEvidence,
} from "@bloqer/ai";
import { prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { addDecimal, compareDecimal } from "@bloqer/utils";
import { DOCUMENT_INTAKE_MAX_BYTES } from "@bloqer/validators";
import { admitAiRequest } from "../ai/ai-quota.service";
import { canViewContract, requireContractPermission } from "../contracts/contract-access";
import { assertUploadContentMatchesDeclaredMime } from "../documents/sniff-upload-content";
import { ServiceError, type ServiceContext } from "../types";
import { authorizeCertification, requireCertificationAccess } from "./certification-scope";
import { getContractMeasurementSheet } from "./contract-measurement.service";

function supportsCertificate(provider: AiProvider) {
  return provider.capabilities.supportsVision && provider.capabilities.supportsStructuredOutput;
}

export function contractCertificateAiAvailable() {
  if (!isCertificationPreviewEnabled()) return false;
  try {
    return supportsCertificate(createAiProviderFromEnv());
  } catch {
    return false;
  }
}

const request = z.strictObject({
  projectId: z.string().guid(),
  certificationId: z.string().guid(),
  expectedRevision: z.string().datetime(),
  consent: z.boolean().refine((value) => value),
  bytes: z
    .instanceof(Uint8Array)
    .refine((b) => b.byteLength > 0 && b.byteLength <= DOCUMENT_INTAKE_MAX_BYTES),
  mimeType: z.literal("application/pdf"),
});

type Sheet = Awaited<ReturnType<typeof getContractMeasurementSheet>>;
type Reference = Pick<Sheet, "revision" | "amount" | "periodStart" | "periodEnd" | "currency"> & {
  rows: Pick<Sheet["rows"][number], "code" | "name" | "previousPct" | "periodPct">[];
};

async function readReference(
  input: z.infer<typeof request>,
  ctx: ServiceContext,
): Promise<Reference> {
  await authorizeCertification(ctx, "EDIT");
  const cert = await requireCertificationAccess(input.certificationId, ctx);
  if (cert.projectId !== input.projectId || cert.status !== "DRAFT" || !cert.contractSheet)
    throw new ServiceError("CONFLICT", "Elegí un borrador de esta obra con planilla contractual.");
  await requireContractPermission(
    prisma,
    cert.contractSheet,
    ctx,
    (roles) =>
      canViewContract(roles) &&
      can(roles, "EDIT", "CERTIFICATIONS") &&
      can(roles, "VIEW", "CERTIFICATIONS"),
  );
  return getContractMeasurementSheet(cert.id, ctx);
}

/** Validate even scans locally, without requiring extractable text or reading links. */
async function validateFile(bytes: Uint8Array) {
  await assertUploadContentMatchesDeclaredMime(Buffer.from(bytes), "application/pdf");
  const { getDocument, VerbosityLevel } = await import(
    /* webpackIgnore: true */ "pdfjs-dist/legacy/build/pdf.mjs"
  );
  const loading = getDocument({
    data: Uint8Array.from(bytes),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    stopAtErrors: true,
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const pdf = await loading.promise;
    if (pdf.numPages < 1 || pdf.numPages > 100) throw new Error("Page limit");
    return pdf.numPages;
  } catch {
    throw new ServiceError(
      "VALIDATION",
      "Usá un PDF legible, sin contraseña, de hasta 100 páginas.",
    );
  } finally {
    await loading.destroy();
  }
}

function compareEvidence(evidence: ContractCertificateEvidence, sheet: Reference) {
  if (!evidence.documentKind || evidence.documentKind === "OTHER")
    throw new ServiceError(
      "VALIDATION",
      "No se reconoció un único certificado o acta de obra. Revisá el original.",
    );
  const warnings: string[] = [];
  if (evidence.partial)
    warnings.push("La lectura es parcial. Revisá las páginas y partidas faltantes.");
  if (!evidence.periodStart || !evidence.periodEnd)
    warnings.push("No se identificaron los dos extremos del período.");
  if (
    (evidence.periodStart && evidence.periodStart !== sheet.periodStart) ||
    (evidence.periodEnd && evidence.periodEnd !== sheet.periodEnd)
  )
    warnings.push("El período leído difiere del borrador.");
  if (!evidence.currency) warnings.push("No se pudo comprobar la moneda.");
  else if (evidence.currency !== sheet.currency)
    warnings.push("La moneda difiere de la planilla contractual.");
  if (!evidence.contractAmount) warnings.push("No se identificó un importe adjudicado.");
  else if (compareDecimal(evidence.contractAmount, sheet.amount) !== 0)
    warnings.push("El importe adjudicado leído difiere de la planilla contractual.");
  const hasStockpiling =
    evidence.documentKind !== "PROGRESS" ||
    evidence.lines.some((row) => row.stockpilingPct && compareDecimal(row.stockpilingPct, "0") > 0);
  if (hasStockpiling)
    warnings.push(
      "Hay indicios de acopio. Revisá su liquidación y sus recuperos por separado. Se omite el avance ordinario.",
    );
  if (!evidence.lines.length) warnings.push("No se reconocieron partidas de detalle.");
  const local = new Map(sheet.rows.map((row) => [row.code, row]));
  const counts = new Map<string, number>();
  for (const row of evidence.lines) counts.set(row.code, (counts.get(row.code) ?? 0) + 1);
  const lines = evidence.lines.map((row) => {
    const item = local.get(row.code);
    const issues: string[] = [];
    if (!item) issues.push("Código ausente en la planilla contractual.");
    if (counts.get(row.code)! > 1) issues.push("Código repetido en el PDF.");
    if (item && !hasStockpiling) {
      if (row.periodPct === null) issues.push("Sin porcentaje del período identificable.");
      else {
        const cumulative = addDecimal(item.previousPct, row.periodPct);
        if (compareDecimal(cumulative, "100") > 0)
          issues.push("El anterior más el período supera el 100 %.");
        if (row.cumulativePct && compareDecimal(cumulative, row.cumulativePct) !== 0)
          issues.push("El acumulado leído difiere del anterior de Bloqer más el período.");
        if (item.periodPct && compareDecimal(item.periodPct, row.periodPct) !== 0)
          issues.push("El porcentaje del período difiere del borrador guardado.");
      }
    }
    return {
      ...row,
      periodPct: hasStockpiling ? null : row.periodPct,
      cumulativePct: hasStockpiling ? null : row.cumulativePct,
      name: item?.name ?? null,
      issues,
    };
  });
  return { ...evidence, lines, warnings, hasStockpiling };
}

const defaults = {
  enabled: isCertificationPreviewEnabled,
  reference: readReference,
  validate: validateFile,
  config: getBloqerAiEnv,
  provider: createAiProviderFromEnv,
  admit: admitAiRequest,
};

/** A single quota admission and ephemeral PDF exchange. No project data is added to the request. */
export async function previewContractCertificateWithAi(
  input: z.infer<typeof request>,
  ctx: ServiceContext,
  deps: typeof defaults = defaults,
) {
  if (!ctx.actorUserId || !ctx.tenantId)
    throw new ServiceError("UNAUTHORIZED", "Sesión requerida.");
  if (!deps.enabled() || !can(ctx.roles, "EDIT", "CERTIFICATIONS") || !canViewContract(ctx.roles))
    throw new ServiceError("FORBIDDEN", "No tenés habilitada la lectura de certificados con IA.");
  const parsed = request.safeParse(input);
  if (!parsed.success)
    throw new ServiceError("VALIDATION", "Revisá el PDF y confirmá que autorizás su envío.");
  const sheet = await deps.reference(parsed.data, ctx);
  if (sheet.revision !== input.expectedRevision)
    throw new ServiceError("CONFLICT", "El borrador cambió. Actualizalo antes de comparar.");
  const pageCount = await deps.validate(parsed.data.bytes);
  const config = deps.config();
  const provider = deps.provider();
  if (!supportsCertificate(provider))
    throw new ServiceError("FORBIDDEN", "El proveedor no permite revisar certificados.");
  const signal = AbortSignal.timeout(Math.min(config.timeoutMs, 55_000));
  await deps.admit(ctx);
  signal.throwIfAborted();
  const evidence = await extractContractCertificateDocument({
    provider,
    signal,
    pageCount,
    model: config.certificationModel ?? config.model,
    bytes: parsed.data.bytes,
  });
  return compareEvidence(evidence, sheet);
}

export type ContractCertificateAiPreview = Awaited<
  ReturnType<typeof previewContractCertificateWithAi>
>;
