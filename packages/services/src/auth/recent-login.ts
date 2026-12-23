import { ServiceError } from "../types";

export type LoginProof = { loginInstance?: string; verifiedLoginAt?: number };
export const proofWindow = 5 * 60_000;

export function freshLogin(ctx: LoginProof, now = Date.now()) {
  const at = ctx.verifiedLoginAt;
  return Boolean(ctx.loginInstance && typeof at === "number" && at <= now && now - at < proofWindow);
}

export function requireFreshLogin(ctx: LoginProof) {
  if (!freshLogin(ctx)) throw new ServiceError("UNAUTHORIZED", "Volvé a verificar tu identidad en Bloqer.");
}
