import "server-only";

import { Prisma } from "@bloqer/database";
import { AUTH_TOKEN_RESEND_COOLDOWN_MS, generateRawAuthToken, hashAuthToken } from "./credentials-token";

// Separate lock namespace from first-tenant onboarding (824_014_001).
const AUTH_TOKEN_ADVISORY_CLASS_ID = 824_014_002;

export const changePrefix = (userId: string) => `email-change:${userId}:`;

export async function lockAuthIdentity(tx: Prisma.TransactionClient, emailNorm: string): Promise<void> {
  // One identity lock for all token purposes keeps issuance, consumption and
  // takeover in the same lock order, including cross-purpose token cleanup.
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(${AUTH_TOKEN_ADVISORY_CLASS_ID}::integer, hashtext(${emailNorm}::text))`,
  );
}

/** Caller holds the identity lock. A new change replaces every destination for that user. */
export async function issueLockedAuthToken(
  tx: Prisma.TransactionClient, identifier: string, ttlMs: number, replacePrefix?: string,
) {
  const where = { identifier: replacePrefix ? { startsWith: replacePrefix } : identifier };
  const existing = await tx.verificationToken.findFirst({ where, orderBy: { expires: "desc" } });
  const now = Date.now();
  if (existing && existing.expires.getTime() - ttlMs + AUTH_TOKEN_RESEND_COOLDOWN_MS > now) {
    return null;
  }
  const rawToken = generateRawAuthToken();
  const token = hashAuthToken(rawToken);
  await tx.verificationToken.deleteMany({ where });
  await tx.verificationToken.create({ data: { identifier, token, expires: new Date(now + ttlMs) } });
  return { rawToken, token, identifier };
}
