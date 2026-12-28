import { getBloqerAiEnv, isCertificationPreviewEnabled } from "../env";

/** Builds validate configuration offline. Only explicit diagnostics may supply a catalog request. */
export async function checkCertificateModel(
  env: NodeJS.ProcessEnv,
  request?: typeof fetch,
): Promise<string> {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "production") return "skipped";
  if (!isCertificationPreviewEnabled(env)) return "disabled";
  const config = getBloqerAiEnv(env);
  if (
    config.providerId !== "openai" ||
    (env.BLOQER_AI_BASE_URL?.trim() && config.baseUrl?.replace(/\/$/, "") !== "https://api.openai.com/v1")
  ) {
    return "custom provider, check separately";
  }
  if (!config.openaiApiKey) return "missing configuration";
  const model = config.certificationModel ?? config.model;
  for (const id of [config.model, model]) {
    if (!/^[a-zA-Z0-9_:.-]+$/.test(id) || id === "." || id === "..") return "invalid model";
  }
  // A restricted key can read PDFs without api.model.read. Do not request wider access
  // or make a billable inference at every deploy. Never log arbitrary environment values.
  if (!request) {
    return model === "gpt-6.1-terra" && model === config.model
      ? "configured, base and certificates use gpt-6.1-terra (offline check)"
      : "configured (offline check)";
  }
  try {
    const response = await request(
      "https://api.openai.com/v1/models/" + encodeURIComponent(model),
      {
        headers: { Authorization: "Bearer " + config.openaiApiKey },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!response.ok) return "model lookup HTTP " + response.status;
    const data: unknown = await response.json();
    return data && typeof data === "object" && "id" in data && data.id === model
      ? "enabled, model verified"
      : "unexpected model metadata";
  } catch {
    return "model lookup unavailable";
  }
}
