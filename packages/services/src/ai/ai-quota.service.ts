import { lockAiQuotaBuckets, prisma, writeAiQuotaBuckets } from "@bloqer/database";
import { ServiceError, type ServiceContext } from "../types";
import { AiQuotaError, evaluateAiQuota, getAiQuotaConfig, type AiQuotaConfig } from "./ai-quota-policy";

/** Call after channel authorization/validation and immediately before provider work. */
export async function admitAiRequest(ctx: ServiceContext, config: AiQuotaConfig = getAiQuotaConfig(), db: Pick<typeof prisma, "$transaction"> = prisma): Promise<void> {
  if (!ctx.tenantId || !ctx.actorUserId) throw new ServiceError("UNAUTHORIZED", "Sesión requerida.");
  try {
    if (Object.values(config).some(value => !Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647)) throw new Error("Invalid AI quota configuration");
    await db.$transaction(async tx => {
      const buckets = await lockAiQuotaBuckets(tx, ctx.tenantId, ctx.actorUserId);
      if (!buckets) throw new ServiceError("FORBIDDEN", "La cuenta o membresía ya no está activa.");
      const result = evaluateAiQuota(buckets.user, buckets.tenant, buckets.now, config);
      if (!result.ok) throw new AiQuotaError(result.retryAfterSec);
      await writeAiQuotaBuckets(tx, ctx.tenantId, ctx.actorUserId, result);
    }, { maxWait: 2_000, timeout: 5_000 });
  } catch (error) {
    if (error instanceof AiQuotaError || error instanceof ServiceError) throw error;
    // Includes uncertain commit. Never retry or contact the provider on this path.
    throw new AiQuotaError();
  }
}
