/** D-156: request admissions, not tokens or monetary spend. */
export type AiQuotaConfig = { userPerMinute: number; tenantPerHour: number };
export type AiQuotaBucket = { count: number; resetAt: Date };

export class AiQuotaError extends Error {
  readonly code: "AI_QUOTA_EXCEEDED" | "AI_QUOTA_UNAVAILABLE";
  constructor(public readonly retryAfterSec?: number) {
    super(retryAfterSec === undefined
      ? "No se pudo verificar la disponibilidad de IA. Reintentá o continuá con la carga manual."
      : "Alcanzaste temporalmente el límite de consultas de Bloqer AI.");
    this.name = "AiQuotaError";
    this.code = retryAfterSec === undefined ? "AI_QUOTA_UNAVAILABLE" : "AI_QUOTA_EXCEEDED";
  }
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647 ? value : fallback;
}

export function getAiQuotaConfig(env: Record<string, string | undefined> = process.env): AiQuotaConfig {
  return {
    userPerMinute: positiveInt(env.BLOQER_AI_RATE_LIMIT_USER_PER_MINUTE, 20),
    tenantPerHour: positiveInt(env.BLOQER_AI_RATE_LIMIT_TENANT_PER_HOUR, 200),
  };
}

export function evaluateAiQuota(user: AiQuotaBucket, tenant: AiQuotaBucket, now: Date, config: AiQuotaConfig) {
  const current = now.getTime();
  const next = (bucket: AiQuotaBucket, window: number) => bucket.resetAt.getTime() <= current
    ? { count: 1, resetAt: new Date(current + window) }
    : { count: bucket.count + 1, resetAt: bucket.resetAt };
  const blocked = [[user, config.userPerMinute], [tenant, config.tenantPerHour]] as const;
  const wait = Math.max(0, ...blocked.map(([bucket, limit]) =>
    bucket.resetAt.getTime() > current && bucket.count >= limit ? bucket.resetAt.getTime() - current : 0));
  if (wait) return { ok: false as const, retryAfterSec: Math.max(1, Math.ceil(wait / 1000)) };
  return { ok: true as const, user: next(user, 60_000), tenant: next(tenant, 3_600_000) };
}
