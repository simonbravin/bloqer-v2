/** HTTP mapping only; admission lives in packages/services after channel validation. */
export function aiQuotaErrorResponse(error: unknown): Response | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  if (error.code === "AI_QUOTA_UNAVAILABLE") return Response.json({
    error: "No se pudo verificar la disponibilidad de IA. Reintentá o continuá con la carga manual.",
    code: error.code,
  }, { status: 503, headers: { "Cache-Control": "no-store" } });
  if (error.code !== "AI_QUOTA_EXCEEDED" || !("retryAfterSec" in error) ||
      typeof error.retryAfterSec !== "number" || !Number.isSafeInteger(error.retryAfterSec) || error.retryAfterSec < 1) return null;
  return Response.json({
    error: "Alcanzaste temporalmente el límite de consultas de Bloqer AI.",
    code: error.code, retryAfterSec: error.retryAfterSec,
  }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(error.retryAfterSec) } });
}
