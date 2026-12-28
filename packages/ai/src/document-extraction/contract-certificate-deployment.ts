import { getBloqerAiEnv, isCertificationPreviewEnabled } from "../env";

/** Check only the production provider catalog. Never log/request documents or send a key to a custom endpoint. */
export async function checkCertificateModel(
  env: NodeJS.ProcessEnv,
  request: typeof fetch = fetch,
): Promise<string> {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "production") return "skipped";
  if (!isCertificationPreviewEnabled(env)) return "disabled";
  const config = getBloqerAiEnv(env);
  if (
    config.providerId !== "openai" ||
    (config.baseUrl && config.baseUrl.replace(/\/$/, "") !== "https://api.openai.com/v1")
  ) {
    return "custom provider, check separately";
  }
  if (!config.openaiApiKey) return "missing configuration";
  const model = config.certificationModel ?? config.model;
  if (!/^[a-zA-Z0-9_:.-]+$/.test(model) || model === "." || model === "..") return "invalid model";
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
