import { z } from "zod";
import {
  AiProviderError, createAiProviderFromEnv, getBloqerAiEnv, getPurchaseRequestTranscriptionModel, isJobsiteLogPreviewEnabled,
  JOBSITE_LOG_PREVIEW_MAX_BYTES, prepareJobsiteLogProposal, validateJobsiteLogNarrative,
  type AiProvider, type JobsiteLogPhotoMime,
} from "@bloqer/ai";
import { admitAiRequest } from "../ai/ai-quota.service";
import { validateAudioPreview } from "../ai/audio-input";
import { resolveActiveCompanyId } from "../company/company.service";
import { isCrossCompany } from "../company-scope";
import { assertUploadContentMatchesDeclaredMime } from "../documents/sniff-upload-content";
import { assertProjectAllowsOperationalMutation } from "../project/project-operational-guard";
import { assertJobsiteLogTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { ServiceError, type ServiceContext } from "../types";
import { canMutateJobsiteLogAsContributor } from "./jobsite-log-access";

type Dependencies = {
  admit: (ctx: ServiceContext) => Promise<void>;
  enabled: typeof isJobsiteLogPreviewEnabled;
  assertModule: typeof assertJobsiteLogTenantModule;
  assertProject: typeof assertProjectAllowsOperationalMutation;
  resolveCompany: typeof resolveActiveCompanyId;
  provider: () => AiProvider;
  config: typeof getBloqerAiEnv;
  transcriptionModel: typeof getPurchaseRequestTranscriptionModel;
  sniff: typeof assertUploadContentMatchesDeclaredMime;
};
const defaults: Dependencies = {
  admit: admitAiRequest,
  enabled: isJobsiteLogPreviewEnabled, assertModule: assertJobsiteLogTenantModule,
  assertProject: assertProjectAllowsOperationalMutation, resolveCompany: resolveActiveCompanyId,
  provider: createAiProviderFromEnv, config: getBloqerAiEnv,
  transcriptionModel: getPurchaseRequestTranscriptionModel, sniff: assertUploadContentMatchesDeclaredMime,
};

/** Advisory UI capability, without a provider call. POST repeats authorization. */
export function jobsiteLogPreviewAvailable(): boolean {
  if (!isJobsiteLogPreviewEnabled()) return false;
  try { return createAiProviderFromEnv().capabilities.supportsStructuredOutput; }
  catch { return false; }
}

async function authorize(projectId: string, ctx: ServiceContext, deps: Dependencies) {
  if (!ctx.actorUserId || !ctx.tenantId) throw new ServiceError("UNAUTHORIZED", "Sesión requerida.");
  if (!deps.enabled()) throw new ServiceError("FORBIDDEN", "La preparación asistida de partes no está habilitada.");
  if (!z.string().guid().safeParse(projectId).success) throw new ServiceError("VALIDATION", "Obra inválida.");
  await deps.assertModule(ctx);
  if (!canMutateJobsiteLogAsContributor(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permiso para preparar partes de obra.");
  const project = await deps.assertProject(projectId, ctx);
  if (project.tenantId !== ctx.tenantId || isCrossCompany(project.companyId, ctx)) throw new ServiceError("FORBIDDEN", "La obra está fuera de tu alcance.");
  const companyId = await deps.resolveCompany(ctx, project.companyId);
  if (!companyId) throw new ServiceError("VALIDATION", "No hay una empresa activa para registrar el parte.");
  if (isCrossCompany(companyId, ctx)) throw new ServiceError("FORBIDDEN", "La empresa está fuera de tu alcance.");
}

function boundedSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(Math.min(timeoutMs, 55_000));
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function validateNarrativeInput(text: string): string {
  try {
    return validateJobsiteLogNarrative(text);
  } catch (error) {
    if (error instanceof AiProviderError && error.code === "BAD_REQUEST") {
      throw new ServiceError("VALIDATION", error.message);
    }
    throw error;
  }
}

export async function transcribeJobsiteLogAudio(input: {
  projectId: string; bytes: Uint8Array; mimeType: string; signal?: AbortSignal;
}, ctx: ServiceContext, deps: Dependencies = defaults): Promise<string> {
  await authorize(input.projectId, ctx, deps);
  const mimeType = validateAudioPreview(input.bytes, input.mimeType, JOBSITE_LOG_PREVIEW_MAX_BYTES);
  const provider = deps.provider();
  if (!provider.transcribeAudio) throw new ServiceError("VALIDATION", "El proveedor no admite audio. Podés escribir el relato.");
  const signal = boundedSignal(input.signal, deps.config().timeoutMs);
  signal.throwIfAborted();
  await deps.admit(ctx);
  signal.throwIfAborted();
  const transcript = await provider.transcribeAudio({ model: deps.transcriptionModel(), bytes: input.bytes, mimeType, signal });
  signal.throwIfAborted();
  if (!transcript.trim()) {
    throw new ServiceError("VALIDATION", "No se reconoció voz en el audio. Podés grabar otro relato o escribirlo.");
  }
  return validateNarrativeInput(transcript);
}

export async function previewJobsiteLogText(input: {
  projectId: string; text: string; signal?: AbortSignal;
}, ctx: ServiceContext, deps: Dependencies = defaults) {
  await authorize(input.projectId, ctx, deps);
  const text = validateNarrativeInput(input.text);
  const config = deps.config();
  input.signal?.throwIfAborted();
  await deps.admit(ctx);
  input.signal?.throwIfAborted();
  return prepareJobsiteLogProposal({ provider: deps.provider(), model: config.model,
    source: { kind: "text", text }, signal: boundedSignal(input.signal, config.timeoutMs) });
}

export async function previewJobsiteLogPhoto(input: {
  projectId: string; bytes: Uint8Array; mimeType: string; signal?: AbortSignal;
}, ctx: ServiceContext, deps: Dependencies = defaults) {
  await authorize(input.projectId, ctx, deps);
  if (!input.bytes.length || input.bytes.length > JOBSITE_LOG_PREVIEW_MAX_BYTES) throw new ServiceError("VALIDATION", "Elegí una foto de hasta 3 MiB.");
  const mimeType = input.mimeType.trim().toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) throw new ServiceError("VALIDATION", "Elegí una foto JPEG, PNG o WebP.");
  await deps.sniff(Buffer.from(input.bytes), mimeType);
  const config = deps.config();
  input.signal?.throwIfAborted();
  await deps.admit(ctx);
  input.signal?.throwIfAborted();
  return prepareJobsiteLogProposal({ provider: deps.provider(), model: config.model,
    source: { kind: "photo", bytes: input.bytes, mimeType: mimeType as JobsiteLogPhotoMime },
    signal: boundedSignal(input.signal, config.timeoutMs) });
}
