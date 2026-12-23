import { createHmac, timingSafeEqual } from "node:crypto";
import { getWhatsAppLinkEnv } from "@bloqer/config";
import { whatsappRepository as repo, type WhatsAppDb, type WhatsAppLinkRequest, type WhatsAppScope } from "@bloqer/database";
import { z } from "zod";
import { log } from "../audit/audit.service";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { assertWhatsAppActor } from "./whatsapp-access";

export type LinkEnv = NonNullable<ReturnType<typeof getWhatsAppLinkEnv>>;
export type LinkConnection = WhatsAppScope & { connectionId: string };
export type LinkSession = ServiceContext & { loginInstance?: string; verifiedLoginAt?: number };
export const openStatus = ["VERIFYING", "PENDING_APPROVAL"] as const;
export const concealed = { codeDigest: null, sessionDigest: null };
export const denyLink = () => new ServiceError("FORBIDDEN", "No tenés acceso vigente a esta vinculación.");
export const changedLink = () => new ServiceError("CONFLICT", "La solicitud cambió o ya no está disponible. Actualizá la página.");
export const proofWindow = 5 * 60_000;
export const approvalWindow = 24 * 60 * 60_000;
export const companySchema = z.string().uuid();

export function requireLinkEnv() {
  const config = getWhatsAppLinkEnv();
  if (!config) throw new ServiceError("CONFLICT", "La verificación por WhatsApp no está habilitada.");
  return config;
}

export function freshLogin(ctx: LinkSession, now = Date.now()) {
  const at = ctx.verifiedLoginAt;
  return Boolean(ctx.loginInstance && typeof at === "number" && at <= now && now - at < proofWindow);
}

export function requireFreshLogin(ctx: LinkSession) {
  if (!freshLogin(ctx)) throw new ServiceError("UNAUTHORIZED", "Volvé a verificar tu identidad en Bloqer.");
}

export function fingerprint(env: Pick<LinkEnv, "secret">, scope: LinkConnection, kind: "phone" | "sender" | "session" | "code" | "origin", ...values: string[]) {
  return createHmac("sha256", Buffer.from(env.secret, "hex"))
    .update(JSON.stringify(["bloqer/whatsapp-link/v1", kind, scope.tenantId, scope.companyId, scope.connectionId, ...values])).digest("hex");
}

export function equalDigest(stored: string | null, expected: string) {
  return !!stored && /^[0-9a-f]{64}$/.test(stored) && timingSafeEqual(Buffer.from(stored, "hex"), Buffer.from(expected, "hex"));
}

export async function linkAuthority(db: WhatsAppDb, ctx: ServiceContext, companyId: string, admin = false) {
  if (!companySchema.safeParse(companyId).success || (ctx.companyId && ctx.companyId !== companyId)) throw denyLink();
  const scope = { tenantId: ctx.tenantId, companyId };
  // Serialize with Equipo (tenant first), disconnection and callbacks (company).
  await db.$queryRaw`SELECT id FROM tenants WHERE id = ${ctx.tenantId} FOR SHARE`;
  await repo.lockCompany(scope, db);
  await lockMember(db, scope, ctx.actorUserId);
  const actor = await assertWhatsAppActor(ctx, scope, db, admin);
  if (!actor.roles.length || (admin && !(await getTenantModuleGate(actor, db)).isEnabled("USERS_PERMISSIONS"))) throw denyLink();
  return scope;
}

async function lockMember(db: WhatsAppDb, scope: WhatsAppScope, userId: string) {
  await db.$queryRaw`SELECT m.id FROM user_memberships m JOIN users u ON m."userId" = u.id
    WHERE m."tenantId" = ${scope.tenantId} AND m."userId" = ${userId} FOR SHARE OF m, u`;
}

export async function checkHolder(db: WhatsAppDb, scope: WhatsAppScope, userId: string) {
  await lockMember(db, scope, userId);
  const member = await repo.membership(userId, scope.tenantId, db);
  if (!member?.roles.length || (member.companyId && member.companyId !== scope.companyId)) throw denyLink();
}

export async function requestAudit(db: WhatsAppDb, request: WhatsAppLinkRequest, actorUserId: string | null, action: string) {
  await log({ tenantId: request.tenantId, companyId: request.companyId, actorUserId, entityType: "WhatsAppLinkRequest",
    entityId: request.id, action: "whatsapp.link_" + action, after: { status: request.status } }, db);
}

export async function expireRequests(db: WhatsAppDb, scope: WhatsAppScope, now: Date) {
  await db.whatsAppLinkRequest.updateMany({ where: { tenantId: scope.tenantId, companyId: scope.companyId,
    status: { in: [...openStatus] }, expiresAt: { lte: now } }, data: { ...concealed, status: "EXPIRED", updatedBy: null } });
}

export async function closeLinks(db: WhatsAppDb, scope: { tenantId: string; companyId?: string; connectionId?: string; userId?: string },
  actor: string | null, reason: "REPLACED" | "BLOCKED" | "DISCONNECTED" | "MEMBERSHIP" | "IDENTITY_CHANGED") {
  const now = new Date();
  if (reason !== "REPLACED") {
    const pending = await db.whatsAppLinkRequest.findMany({ where: { ...scope, status: { in: [...openStatus] } } });
    for (const request of pending) {
      const row = await db.whatsAppLinkRequest.update({ where: { id: request.id }, data: { ...concealed, status: "CANCELLED", updatedBy: actor } });
      await requestAudit(db, row, actor, "cancelled");
    }
  }
  const links = await db.whatsAppUserLink.findMany({ where: { ...scope, revokedAt: null } });
  for (const link of links) {
    const changed = await db.whatsAppUserLink.updateMany({ where: { id: link.id, revokedAt: null },
      data: { revokedAt: now, revokedBy: actor, updatedBy: actor, revocationReason: reason } });
    if (changed.count) await log({ tenantId: link.tenantId, companyId: link.companyId, actorUserId: actor,
      entityId: link.id, entityType: "WhatsAppUserLink", action: "whatsapp.link_revoked", after: { reason } }, db);
  }
}

/** Consume either half of the proof under the same company lock. No callback
 * or OTP alone can make a request available for an administrator. */
export async function advanceProof(db: WhatsAppDb, request: WhatsAppLinkRequest,
  patch: Partial<Pick<WhatsAppLinkRequest, "providerMessageId" | "acceptedAt" | "deliveredAt" | "senderDigest" | "codeVerifiedAt">>,
  actor: string | null, failed = false) {
  if (request.status !== "VERIFYING") return request;
  const now = new Date();
  const next = { ...request, ...patch };
  const ready = next.providerMessageId && next.acceptedAt && next.deliveredAt && next.senderDigest && next.codeVerifiedAt;
  const status = request.expiresAt <= now ? "EXPIRED" : failed ? "FAILED" : ready ? "PENDING_APPROVAL" : "VERIFYING";
  const row = await db.whatsAppLinkRequest.update({ where: { id: request.id }, data: {
    ...patch, status, updatedBy: actor, ...(next.codeVerifiedAt ? { codeDigest: null } : {}),
    ...(status !== "VERIFYING" ? concealed : {}),
    ...(status === "PENDING_APPROVAL" ? { verifiedAt: now, expiresAt: new Date(now.getTime() + approvalWindow) } : {}),
  } });
  if (status !== "VERIFYING") await requestAudit(db, row, actor, status === "PENDING_APPROVAL" ? "verified" : "closed");
  return row;
}
