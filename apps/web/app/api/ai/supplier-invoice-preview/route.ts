import { AiProviderError, SUPPLIER_INVOICE_PREVIEW_MAX_BYTES, userFacingAiProviderErrorMessage } from "@bloqer/ai";
import { isBloqerAiEnabled } from "@bloqer/ai/env";
import { isStorageConfigured } from "@bloqer/config";
import { documentIntakeSession, invoiceChatContext, sealInvoiceChatReading, readInvoiceCaptureScope, supplierInvoiceCaptureContext, previewSupplierInvoiceDocument, ServiceError, supplierInvoiceDocumentPreviewAvailable } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { isSameOriginAiRequest } from "@/lib/ai-request-origin";
import { aiQuotaErrorResponse } from "@/lib/ai-rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const headers = { "Cache-Control": "no-store" };

export async function GET(req: Request) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) return Response.json({ error: "Sesión requerida." }, { status: 401, headers });
  const scope = req?.headers.get("x-bloqer-invoice-scope");
  if (scope != null) {
    const expected = readInvoiceCaptureScope(scope);
    try {
      await supplierInvoiceCaptureContext(ctx, expected, expected?.projectId ?? null);
    } catch (error) {
      if (error instanceof ServiceError) return Response.json({ error: error.message }, {
        status: error.code === "CONFLICT" ? 409 : 403, headers,
      });
      return Response.json({ error: "No se pudo verificar el acceso. Volvé a intentar." }, { status: 503, headers });
    }
  }
  return Response.json({ enabled: supplierInvoiceDocumentPreviewAvailable() }, { headers });
}

/** Bound the body even without Content-Length, before the multipart parser allocates it. */
async function readFormData(req: Request): Promise<FormData> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data;")) {
    throw new ServiceError("VALIDATION", "Enviá un comprobante mediante el formulario.");
  }
  const maxBody = SUPPLIER_INVOICE_PREVIEW_MAX_BYTES + 64 * 1024;
  const length = Number(req.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxBody) throw new ServiceError("VALIDATION", "Elegí un comprobante de hasta 3 MiB.");
  if (!req.body) throw new ServiceError("VALIDATION", "Falta el comprobante.");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBody) {
        await reader.cancel();
        throw new ServiceError("VALIDATION", "Elegí un comprobante de hasta 3 MiB.");
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return await new Response(Buffer.concat(chunks), { headers: { "Content-Type": contentType } }).formData();
  } catch {
    throw new ServiceError("VALIDATION", "No se pudo leer el formulario del comprobante.");
  }
}

export async function POST(req: Request) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) return Response.json({ error: "Sesión requerida." }, { status: 401, headers });
  if (!isSameOriginAiRequest(req)) {
    return Response.json({ error: "Origen no permitido." }, { status: 403, headers });
  }
  if (!supplierInvoiceDocumentPreviewAvailable()) {
    return Response.json({ error: "La lectura de comprobantes con IA no está disponible." }, { status: 503, headers });
  }
  try {
    const form = await readFormData(req);
    if ([...form.keys()].some((key) => key !== "file" && key !== "projectId" && key !== "intakeId") ||
      form.getAll("file").length !== 1 || form.getAll("projectId").length > 1 || form.getAll("intakeId").length > 1) {
      throw new ServiceError("VALIDATION", "El formulario del comprobante es inválido.");
    }
    const file = form.get("file");
    const project = form.get("projectId");
    const intake = form.get("intakeId");
    if (!(file instanceof File) || (project !== null && typeof project !== "string") || (intake !== null && typeof intake !== "string")) {
      throw new ServiceError("VALIDATION", "Seleccioná un comprobante válido.");
    }
    const projectId = typeof project === "string" && project.trim() ? project.trim() : null;
    // The effective company can come from a private worksite, even when the
    // session has no active company. Pin both identities across the extraction.
    const fromChat = req.headers.get("x-bloqer-invoice-chat") === "1";
    if (fromChat && (!isBloqerAiEnabled() || !isStorageConfigured())) {
      throw new ServiceError("FORBIDDEN", "La carga desde el chat no está habilitada.");
    }
    const expected = readInvoiceCaptureScope(req.headers.get("x-bloqer-invoice-scope"));
    if (!expected || expected.actorUserId !== ctx.actorUserId || expected.tenantId !== ctx.tenantId ||
        expected.activeCompanyId !== ctx.companyId || expected.projectId !== projectId || (fromChat && intake !== null)) {
      throw new ServiceError("CONFLICT", "Revisá el destino del comprobante.");
    }
    const captureCtx = fromChat ? await invoiceChatContext(expected, ctx)
      : intake === null ? await supplierInvoiceCaptureContext(ctx, expected, projectId)
        : (await documentIntakeSession(intake, ctx)).ctx;
    if (!captureCtx.companyId || captureCtx.companyId !== expected.companyId) {
      throw new ServiceError("CONFLICT", "Revisá la empresa del comprobante.");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const preview = await previewSupplierInvoiceDocument({
      projectId,
      mimeType: file.type,
      bytes,
      ...(fromChat ? { forChat: true } : {}),
      signal: req.signal,
      ...(typeof intake === "string" ? { intakeId: intake } : {}),
    }, captureCtx);
    const fresh = await buildTenantServiceContext();
    if (!fresh || fresh.actorUserId !== ctx.actorUserId || fresh.tenantId !== ctx.tenantId ||
        fresh.companyId !== ctx.companyId || !ctx.roles.every(role => fresh.roles.includes(role))) {
      throw new ServiceError("FORBIDDEN", "Cambió el acceso a la lectura. Volvé a abrir la carga.");
    }
    if (fromChat) {
      return Response.json(await sealInvoiceChatReading(expected, preview, bytes, fresh, req.headers.get("x-bloqer-resume-intake")), { headers });
    }
    if (intake === null) {
      await supplierInvoiceCaptureContext(fresh, expected, projectId);
    } else if ((await documentIntakeSession(intake, fresh)).ctx.companyId !== captureCtx.companyId) {
      throw new ServiceError("CONFLICT", "Revisá la empresa del comprobante.");
    }
    return Response.json({ preview }, { headers });
  } catch (error) {
    const quotaResponse = aiQuotaErrorResponse(error);
    if (quotaResponse) return quotaResponse;
    if (error instanceof ServiceError) return Response.json({ error: error.message }, {
      status: error.code === "UNAUTHORIZED" ? 401 : error.code === "FORBIDDEN" ? 403 : error.code === "NOT_FOUND" ? 404 : error.code === "CONFLICT" ? 409 : 400,
      headers,
    });
    if (error instanceof AiProviderError) return Response.json({ error: userFacingAiProviderErrorMessage(error.code) }, { status: 502, headers });
    // Never log a file, extraction, provider payload, or raw error to shared telemetry.
    return Response.json({ error: "No se pudo leer el comprobante. Podés continuar con la carga manual." }, { status: 500, headers });
  }
}
