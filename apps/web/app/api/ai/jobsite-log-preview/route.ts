import { AiProviderError, JOBSITE_LOG_PREVIEW_MAX_BYTES, userFacingAiProviderErrorMessage } from "@bloqer/ai";
import { getPublicAppBaseUrl } from "@bloqer/config";
import { jobsiteLogPreviewAvailable, previewJobsiteLogPhoto, previewJobsiteLogText, transcribeJobsiteLogAudio, ServiceError } from "@bloqer/services";
import { aiQuotaErrorResponse } from "@/lib/ai-rate-limit";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  const ctx = await buildTenantServiceContext();
  if (!ctx) return Response.json({ error: "Sesión requerida." }, { status: 401, headers });
  return Response.json({ enabled: jobsiteLogPreviewAvailable() }, { headers });
}

async function boundedBody(req: Request, limit: number): Promise<Buffer> {
  if (!req.body || Number(req.headers.get("content-length")) > limit) throw new ServiceError("VALIDATION", "El contenido supera el límite permitido.");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new ServiceError("VALIDATION", "El contenido supera el límite permitido."); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

export async function POST(req: Request) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) return Response.json({ error: "Sesión requerida." }, { status: 401, headers });
  const origin = req.headers.get("origin");
  const fetchSite = req.headers.get("sec-fetch-site");
  // Behind a reverse proxy, Next can see an internal URL for a same-origin browser request.
  const fromPublicApp = (fetchSite === null || fetchSite === "same-origin") && origin === getPublicAppBaseUrl();
  if (fetchSite === "cross-site" || (origin && origin !== new URL(req.url).origin && !fromPublicApp)) {
    return Response.json({ error: "Origen no permitido." }, { status: 403, headers });
  }
  if (!jobsiteLogPreviewAvailable()) return Response.json({ error: "La preparación asistida de partes no está disponible." }, { status: 503, headers });
  try {
    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.toLowerCase().startsWith("multipart/form-data;")) {
      const bytes = await boundedBody(req, JOBSITE_LOG_PREVIEW_MAX_BYTES + 64 * 1024);
      let form: FormData;
      try { form = await new Response(new Uint8Array(bytes), { headers: { "Content-Type": contentType } }).formData(); }
      catch { throw new ServiceError("VALIDATION", "El formulario del archivo es inválido."); }
      if ([...form.keys()].some((key) => key !== "file" && key !== "projectId" && key !== "kind") ||
        form.getAll("file").length !== 1 || form.getAll("projectId").length !== 1 || form.getAll("kind").length !== 1) {
        throw new ServiceError("VALIDATION", "El formulario del archivo es inválido.");
      }
      const file = form.get("file"), projectId = form.get("projectId"), kind = form.get("kind");
      if (!(file instanceof File) || typeof projectId !== "string" || (kind !== "audio" && kind !== "photo")) {
        throw new ServiceError("VALIDATION", "Seleccioná un audio o una foto y una obra.");
      }
      const input = { projectId, bytes: new Uint8Array(await file.arrayBuffer()), mimeType: file.type, signal: req.signal };
      if (kind === "audio") return Response.json({ transcript: await transcribeJobsiteLogAudio(input, ctx) }, { headers });
      return Response.json({ proposal: await previewJobsiteLogPhoto(input, ctx) }, { headers });
    }
    if (contentType.split(";")[0]?.trim().toLowerCase() !== "application/json") throw new ServiceError("VALIDATION", "Formato de solicitud inválido.");
    const json = (await boundedBody(req, 40_000)).toString("utf8");
    let body: unknown;
    try { body = JSON.parse(json); }
    catch { throw new ServiceError("VALIDATION", "El relato es inválido."); }
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "projectId" && key !== "text") ||
      !("projectId" in body) || typeof body.projectId !== "string" || !("text" in body) || typeof body.text !== "string") {
      throw new ServiceError("VALIDATION", "Revisá el relato y la obra.");
    }
    return Response.json({ proposal: await previewJobsiteLogText({ projectId: body.projectId, text: body.text, signal: req.signal }, ctx) }, { headers });
  } catch (error) {
    const quotaResponse = aiQuotaErrorResponse(error);
    if (quotaResponse) return quotaResponse;
    if (error instanceof ServiceError) return Response.json({ error: error.message }, { status: error.code === "UNAUTHORIZED" ? 401 : error.code === "FORBIDDEN" ? 403 : error.code === "NOT_FOUND" ? 404 : 400, headers });
    if (error instanceof AiProviderError) return Response.json({ error: userFacingAiProviderErrorMessage(error.code) }, { status: 502, headers });
    // Content, raw provider failures and personal identifiers never enter shared telemetry.
    return Response.json({ error: "No se pudo preparar el parte. Podés continuar manualmente." }, { status: 500, headers });
  }
}
