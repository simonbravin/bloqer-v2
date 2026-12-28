"use server";

import { headers } from "next/headers";
import { AiProviderError, userFacingAiProviderErrorMessage } from "@bloqer/ai";
import {
  AiQuotaError,
  previewContractCertificateWithAi,
  ServiceError,
  type ContractCertificateAiPreview,
} from "@bloqer/services";
import { DOCUMENT_INTAKE_MAX_BYTES } from "@bloqer/validators";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export async function previewCertificateAiAction(
  projectId: string,
  certificationId: string,
  form: FormData,
): Promise<{ preview: ContractCertificateAiPreview } | { error: string; retryAfterSec?: number }> {
  try {
    const ctx = await buildTenantServiceContext();
    if (!ctx) return { error: "Sesión requerida." };
    // Server Actions validate Origin against Host. Also refuse missing origins and cross-site posts.
    const h = await headers();
    const site = h.get("sec-fetch-site");
    if (!h.get("origin") || (site && site !== "same-origin"))
      return { error: "Origen no permitido." };
    const keys = ["file", "consent", "revision"];
    if (
      !(form instanceof FormData) ||
      keys.some((k) => form.getAll(k).length !== 1) ||
      [...form.keys()].some((k) => !keys.includes(k)) ||
      form.get("consent") !== "yes"
    )
      return { error: "Confirmá que autorizás el envío de este PDF al proveedor de IA." };
    const file = form.get("file");
    const revision = form.get("revision");
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > DOCUMENT_INTAKE_MAX_BYTES ||
      file.type !== "application/pdf" ||
      typeof revision !== "string"
    )
      return { error: "Seleccioná un certificado PDF de hasta 3 MB." };
    const preview = await previewContractCertificateWithAi(
      {
        projectId,
        certificationId,
        expectedRevision: revision,
        consent: true,
        bytes: new Uint8Array(await file.arrayBuffer()),
        mimeType: "application/pdf",
      },
      ctx,
    );
    return { preview };
  } catch (error) {
    if (error instanceof AiQuotaError)
      return { error: error.message, retryAfterSec: error.retryAfterSec };
    if (error instanceof ServiceError) return { error: error.message };
    if (error instanceof AiProviderError)
      return { error: userFacingAiProviderErrorMessage(error.code) };
    return {
      error:
        "No se pudo revisar el PDF con IA. Podés continuar con la lectura local o la carga manual.",
    };
  }
}
