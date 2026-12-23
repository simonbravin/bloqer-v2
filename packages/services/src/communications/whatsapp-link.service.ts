import { randomInt, randomUUID } from "node:crypto";
import { getWhatsAppLinkEnv, isEmailConfigured } from "@bloqer/config";
import { prisma, whatsappRepository as repo, type WhatsAppDb, type WhatsAppLinkRequest } from "@bloqer/database";
import { sendEmail } from "@bloqer/email";
import { z } from "zod";
import { receiptDestinations } from "../ap/whatsapp-invoice-access";
import { log } from "../audit/audit.service";
import { ServiceError, type ServiceContext } from "../types";
import { sendWhatsAppTemplate } from "./whatsapp-cloud-api";
import { decryptWhatsAppCredential } from "./whatsapp-credentials";
import { advanceProof, changedLink, checkHolder, closeLinks, companySchema, concealed, denyLink, equalDigest, expireRequests,
  fingerprint, freshLogin, linkAuthority, openStatus, proofWindow, requestAudit, requireFreshLogin, requireLinkEnv, type LinkSession } from "./whatsapp-link-policy";
import { fetchWhatsAppTemplate } from "./whatsapp-purchase-order-api";

const id = z.string().uuid();
const startSchema = z.object({
  companyId: companySchema, connectionId: id, requestKey: id, replacesLinkId: id.nullable(),
  phoneNumber: z.string().trim().max(32).regex(/^\+?[1-9][\d ()-]+$/).transform(v => v.replace(/[+ ()-]/g, "")).pipe(z.string().regex(/^[1-9]\d{6,14}$/)),
}).strict();
const target = z.object({ companyId: companySchema, requestId: id }).strict();
const verification = target.extend({ code: z.string().regex(/^\d{6}$/) });
const decision = target.extend({ approve: z.boolean() });
const block = z.object({ companyId: companySchema, linkId: id }).strict();
const unavailable = "No se pudo comprobar la vinculación. Revisá la solicitud en Mi perfil.";

function authTemplate(value: unknown, name: string, language: string) {
  const result = z.object({ name: z.literal(name), language: z.literal(language), status: z.literal("APPROVED"),
    category: z.literal("AUTHENTICATION"), components: z.array(z.object({ type: z.string(),
      buttons: z.array(z.object({ type: z.string(), otp_type: z.string().optional() })).optional() })) }).safeParse(value);
  if (!result.success) return null;
  const parts = result.data.components;
  const buttons = parts.filter(p => p.type === "BUTTONS");
  const button = buttons[0]?.buttons?.[0];
  if (parts.some(p => !["BODY", "FOOTER", "BUTTONS"].includes(p.type)) || parts.filter(p => p.type === "BODY").length !== 1 ||
      buttons.length !== 1 || buttons[0]?.buttons?.length !== 1 || !button ||
      !(button.type === "URL" || (button.type === "OTP" && button.otp_type === "COPY_CODE"))) return null;
  return true;
}

/** Independent notice only. Losing email cannot undo a committed revocation or trigger another OTP. */
async function notifyHolder(userId: string, event: string) {
  if (!isEmailConfigured()) return;
  try {
    const user = await prisma.user.findFirst({ where: { id: userId, emailVerified: { not: null }, status: "ACTIVE" }, select: { email: true } });
    if (!user) return;
    const text = "WhatsApp en Bloqer. " + event + " Si no reconocés esta actividad, bloqueá el acceso en Mi perfil y contactá a tu administrador.";
    const sent = await sendEmail({ to: user.email, subject: "Seguridad de tu cuenta de Bloqer", text, html: "<p>" + text + "</p>" });
    if (!sent.ok) console.warn("whatsapp_link_notice_failed");
  } catch { console.warn("whatsapp_link_notice_failed"); }
}

export async function requestWhatsAppLink(input: unknown, ctx: LinkSession) {
  const parsed = startSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("VALIDATION", "Revisá el número con código de país y la empresa.");
  requireFreshLogin(ctx);
  const { companyId, connectionId, requestKey, replacesLinkId, phoneNumber } = parsed.data;
  const env = requireLinkEnv();
  const scope = { tenantId: ctx.tenantId, companyId, connectionId };
  const userId = ctx.actorUserId;
  const phoneDigest = fingerprint(env, scope, "phone", phoneNumber);
  const originDigest = fingerprint(env, scope, "origin", ctx.ipAddress || userId);
  const sessionDigest = fingerprint(env, scope, "session", userId, ctx.loginInstance!);
  const requestId = randomUUID();
  const code = randomInt(1_000_000).toString().padStart(6, "0");
  // Check template outside the transaction. Recheck the credential and authority under lock before dispatch.
  const prepare = (ready?: Date) => repo.transaction(async db => {
    const company = await linkAuthority(db, ctx, companyId);
    requireFreshLogin(ctx);
    const connection = await repo.activeConnection(company, db);
    if (!connection || connection.id !== connectionId || (ready && connection.updatedAt.getTime() !== ready.getTime())) throw changedLink();
    const now = new Date();
    await expireRequests(db, company, now);
    const subject = { ...company, userId };
    const retry = await db.whatsAppLinkRequest.findFirst({ where: { ...subject, requestKey } });
    if (retry) {
      if (retry.connectionId !== connectionId || retry.phoneDigest !== phoneDigest || retry.replacesLinkId !== replacesLinkId) throw changedLink();
      return { retry: retry.id };
    }
    const existing = await db.whatsAppUserLink.findFirst({ where: { ...subject, revokedAt: null } });
    if ((existing?.id ?? null) !== replacesLinkId || existing?.phoneDigest === phoneDigest) throw changedLink();
    const recent = { gte: new Date(now.getTime() - 3600_000) };
    const [pending, own, destination, origin, volume] = await Promise.all([
      db.whatsAppLinkRequest.findFirst({ where: { ...subject, status: { in: [...openStatus] } } }),
      db.whatsAppLinkRequest.count({ where: { ...subject, createdAt: recent } }),
      db.whatsAppLinkRequest.count({ where: { ...scope, phoneDigest, createdAt: recent } }),
      db.whatsAppLinkRequest.count({ where: { ...scope, originDigest, createdAt: recent } }),
      db.whatsAppLinkRequest.count({ where: { ...company, createdAt: recent } }),
    ]);
    if (pending?.status === "PENDING_APPROVAL" || (pending && pending.sessionDigest !== sessionDigest)) throw changedLink();
    if (own >= 5 || destination >= 5 || origin >= 30 || volume >= 100 ||
      await db.whatsAppLinkRequest.findFirst({ where: { ...scope, OR: [{ userId }, { phoneDigest }],
        createdAt: { gt: new Date(now.getTime() - 60_000) } }, select: { id: true } })) {
      throw new ServiceError("CONFLICT", "Esperá antes de pedir otro código. Revisá si ya hay una solicitud en curso.");
    }
    if (!ready) return { connection };
    if (pending) await db.whatsAppLinkRequest.update({ where: { id: pending.id }, data: { status: "CANCELLED", ...concealed, updatedBy: userId } });
    const row = await db.whatsAppLinkRequest.create({ data: {
      ...scope, userId, id: requestId, requestKey, replacesLinkId, phoneDigest, originDigest, sessionDigest,
      phoneSuffix: phoneNumber.slice(-4), callbackToken: randomUUID(), createdBy: userId, updatedBy: userId,
      codeDigest: fingerprint(env, scope, "code", requestId, sessionDigest, code), expiresAt: new Date(now.getTime() + proofWindow),
    } });
    await requestAudit(db, row, userId, "requested");
    return { row };
  });
  const preflight = await prepare();
  if (preflight.retry) return { requestId: preflight.retry };
  const connection = preflight.connection;
  if (!connection) throw changedLink();
  const transport = { accessToken: decryptWhatsAppCredential(connection, env.keyRing), graphVersion: env.graphVersion,
    wabaId: connection.wabaId, phoneNumberId: connection.phoneNumberId };
  if (!await fetchWhatsAppTemplate(env.template, env.language, transport, authTemplate)) {
    throw new ServiceError("CONFLICT", "La plantilla de verificación no está disponible. Consultá con tu administrador.");
  }
  const reserved = await prepare(connection.updatedAt);
  if (reserved.retry) return { requestId: reserved.retry };
  if (!reserved.row) throw changedLink();
  const sent = await sendWhatsAppTemplate({ to: phoneNumber, templateName: env.template, language: env.language,
    authentication: true, bodyParameters: [code], urlButton: { index: 0, value: code }, callbackToken: reserved.row.callbackToken }, transport);
  const failed = await repo.transaction(async db => {
    await repo.lockCompany(scope, db);
    const row = await db.whatsAppLinkRequest.findFirstOrThrow({ where: { ...scope, id: requestId, userId } });
    if (row.status !== "VERIFYING") return true;
    if (sent.kind === "unconfirmed") return false;
    const accepted = sent.kind === "accepted" && (!row.providerMessageId || row.providerMessageId === sent.messageId);
    await advanceProof(db, row, accepted ? { providerMessageId: sent.messageId, acceptedAt: new Date() } : {}, null, !accepted);
    return !accepted;
  });
  if (failed) throw new ServiceError("CONFLICT", "No se pudo verificar el envío. Revisá el número y solicitá otro código.");
  await notifyHolder(userId, "Se solicitó una vinculación.");
  return { requestId };
}

export async function verifyWhatsAppLink(input: unknown, ctx: LinkSession) {
  const parsed = verification.safeParse(input);
  if (!parsed.success || !ctx.loginInstance) throw new ServiceError("VALIDATION", "Ingresá los seis dígitos en la sesión donde pediste el código.");
  const env = requireLinkEnv();
  const { companyId, requestId, code } = parsed.data;
  const result = await repo.transaction(async db => {
    const scope = await linkAuthority(db, ctx, companyId);
    const row = await db.whatsAppLinkRequest.findFirst({ where: { ...scope, userId: ctx.actorUserId, id: requestId } });
    if (!row || row.status !== "VERIFYING" || row.connectionId !== (await repo.activeConnection(scope, db))?.id) throw changedLink();
    const digest = fingerprint(env, row, "session", ctx.actorUserId, ctx.loginInstance!);
    if (!equalDigest(row.sessionDigest, digest)) throw denyLink();
    if (row.expiresAt.getTime() <= Date.now()) {
      await expireRequests(db, scope, new Date());
      return { error: "El código venció. Solicitá otro." };
    }
    if (row.codeVerifiedAt) return { status: row.status };
    if (!equalDigest(row.codeDigest, fingerprint(env, row, "code", requestId, digest, code))) {
      const exhausted = row.attempts >= 4;
      const updated = await db.whatsAppLinkRequest.update({ where: { id: requestId }, data: { attempts: { increment: 1 },
        ...(exhausted ? { status: "LOCKED", ...concealed } : {}), updatedBy: ctx.actorUserId } });
      if (exhausted) await requestAudit(db, updated, ctx.actorUserId, "locked");
      // Commit the counter before reporting a rejected attempt.
      return { error: exhausted ? "Se agotaron los intentos. Solicitá otro código." : "El código no coincide." };
    }
    return { status: (await advanceProof(db, row, { codeVerifiedAt: new Date() }, ctx.actorUserId)).status };
  });
  if (result.error) throw new ServiceError("VALIDATION", result.error);
  return { status: result.status };
}

async function approvalTarget(db: WhatsAppDb, ctx: LinkSession, companyId: string, requestId: string) {
  const scope = await linkAuthority(db, ctx, companyId, true);
  requireFreshLogin(ctx);
  const row = await db.whatsAppLinkRequest.findFirst({ where: { ...scope, id: requestId } });
  if (!row || row.userId === ctx.actorUserId) throw denyLink();
  if (row.connectionId !== (await repo.activeConnection(scope, db))?.id) throw changedLink();
  await checkHolder(db, scope, row.userId);
  return row;
}

export async function decideWhatsAppLink(input: unknown, ctx: LinkSession) {
  const parsed = decision.safeParse(input);
  if (!parsed.success) throw changedLink();
  const { companyId, requestId, approve } = parsed.data;
  if (approve) requireLinkEnv();
  const result = await repo.transaction(async db => {
    const row = await approvalTarget(db, ctx, companyId, requestId);
    const { userId, connectionId, tenantId, senderDigest, phoneDigest, phoneSuffix } = row;
    const subject = { tenantId, companyId, connectionId, userId };
    const status = approve ? "APPROVED" : "REJECTED";
    if (row.status === status && row.decidedBy === ctx.actorUserId) return { userId, replay: true };
    if (row.status !== "PENDING_APPROVAL" || !senderDigest || !row.verifiedAt || !row.codeVerifiedAt || !row.deliveredAt ||
        !row.acceptedAt || !row.providerMessageId || row.expiresAt.getTime() <= Date.now()) throw changedLink();
    if (approve) {
      const current = await db.whatsAppUserLink.findFirst({ where: { tenantId, companyId, userId, revokedAt: null } });
      if ((current?.id ?? null) !== row.replacesLinkId || (current && current.connectionId !== connectionId)) throw changedLink();
      const collision = await db.whatsAppUserLink.findFirst({ where: { tenantId, companyId, connectionId, revokedAt: null,
        userId: { not: userId }, OR: [{ phoneDigest }, { senderDigest }] }, select: { id: true } });
      if (collision) throw new ServiceError("CONFLICT", unavailable);
      if (current) await closeLinks(db, subject, ctx.actorUserId, "REPLACED");
    }
    const resolved = await db.whatsAppLinkRequest.update({ where: { id: requestId, status: "PENDING_APPROVAL" },
      data: { status, decidedAt: new Date(), decidedBy: ctx.actorUserId, updatedBy: ctx.actorUserId } });
    await requestAudit(db, resolved, ctx.actorUserId, approve ? "approved" : "rejected");
    if (approve) {
      const link = await db.whatsAppUserLink.create({ data: { ...subject, requestId, senderDigest, phoneDigest, phoneSuffix,
        createdBy: ctx.actorUserId, updatedBy: ctx.actorUserId } });
      await log({ tenantId, companyId, actorUserId: ctx.actorUserId, action: "whatsapp.link_activated",
        entityType: "WhatsAppUserLink", entityId: link.id, after: { requestId } }, db);
    }
    return { userId, replay: false };
  });
  if (!result.replay) await notifyHolder(result.userId, approve ? "Se aprobó la vinculación." : "Se rechazó la vinculación.");
  return { approved: approve };
}

export async function cancelWhatsAppLink(input: unknown, ctx: ServiceContext) {
  const parsed = target.safeParse(input);
  if (!parsed.success) throw changedLink();
  await repo.transaction(async db => {
    const scope = await linkAuthority(db, ctx, parsed.data.companyId);
    const row = await db.whatsAppLinkRequest.findFirst({ where: { ...scope, id: parsed.data.requestId, userId: ctx.actorUserId } });
    if (!row || !openStatus.some(status => status === row.status)) throw changedLink();
    const updated = await db.whatsAppLinkRequest.update({ where: { id: row.id }, data: { ...concealed, status: "CANCELLED", updatedBy: ctx.actorUserId } });
    await requestAudit(db, updated, ctx.actorUserId, "cancelled");
  });
}

export async function blockWhatsAppLink(input: unknown, ctx: ServiceContext) {
  const parsed = block.safeParse(input);
  if (!parsed.success) throw changedLink();
  const { companyId, linkId } = parsed.data;
  const holder = await repo.transaction(async db => {
    const scope = await linkAuthority(db, ctx, companyId);
    const row = await db.whatsAppUserLink.findFirst({ where: { ...scope, id: linkId, revokedAt: null } });
    if (!row) throw changedLink();
    if (row.userId !== ctx.actorUserId) await linkAuthority(db, ctx, companyId, true);
    await closeLinks(db, { ...scope, userId: row.userId }, ctx.actorUserId, "BLOCKED");
    return row.userId;
  });
  await notifyHolder(holder, "Se bloqueó el acceso desde WhatsApp.");
}

function holderLabel(user: { name: string | null; email: string }) {
  // A self-edited display name must not be the only clue to the account being approved.
  return user.name ? user.name + " · " + user.email : user.email;
}

const person = { user: { select: { name: true, email: true } } } as const;
function summary(row: Pick<WhatsAppLinkRequest,"id" | "phoneSuffix" | "status" | "expiresAt" | "codeVerifiedAt" | "createdAt">) {
  return { id: row.id, suffix: row.phoneSuffix, status: row.status, expiresAt: row.expiresAt.toISOString(),
    codeChecked: Boolean(row.codeVerifiedAt), requestedAt: row.createdAt.toISOString() };
}

export async function getMyWhatsAppLinks(ctx: LinkSession) {
  const member = await repo.membership(ctx.actorUserId, ctx.tenantId);
  if (!member?.roles.length || (member.companyId && ctx.companyId && member.companyId !== ctx.companyId)) throw denyLink();
  const companyId = member.companyId ?? ctx.companyId;
  const scope = { tenantId: ctx.tenantId, ...(companyId ? { companyId } : {}), userId: ctx.actorUserId };
  const companies = await repo.selectableCompanies(ctx.tenantId, companyId);
  const config = getWhatsAppLinkEnv();
  const [connections, links, requests] = await Promise.all([
    prisma.whatsAppConnection.findMany({ where: { tenantId: ctx.tenantId, companyId: { in: companies.map(c => c.id) }, status: "ACTIVE" },
      select: { id: true, companyId: true, displayPhoneNumber: true } }),
    prisma.whatsAppUserLink.findMany({ where: { ...scope, revokedAt: null }, select: { id: true, connectionId: true, companyId: true, phoneSuffix: true } }),
    prisma.whatsAppLinkRequest.findMany({ where: { ...scope, status: { in: [...openStatus] }, expiresAt: { gt: new Date() } } }),
  ]);
  const invoiceLinks = new Set(await Promise.all(links.map(async link => {
    const allowed = await receiptDestinations(prisma, { tenantId: ctx.tenantId, companyId: link.companyId,
      userId: ctx.actorUserId, connectionId: link.connectionId, linkId: link.id }, ctx);
    return allowed ? link.id : null;
  })));
  return { fresh: freshLogin(ctx), enabled: Boolean(config), companies: companies.flatMap(company => {
    const connection = connections.find(c => c.companyId === company.id);
    const link = links.find(r => r.companyId === company.id);
    const row = requests.find(r => r.companyId === company.id);
    if (!connection && !link && !row) return [];
    const sameSession = !!(row && ctx.loginInstance && config &&
      equalDigest(row.sessionDigest, fingerprint(config, row, "session", ctx.actorUserId, ctx.loginInstance)));
    return [{ ...company, invoiceIntake: !!link && invoiceLinks.has(link.id), connection: connection ?? null, link: link ? { id: link.id, suffix: link.phoneSuffix } : null,
      pending: row ? { ...summary(row), sameSession } : null }];
  }) };
}

export async function getWhatsAppLinkAdministration(companyId: string, ctx: LinkSession) {
  return repo.transaction(async db => {
    const scope = await linkAuthority(db, ctx, companyId, true);
    const [requests, active] = await Promise.all([
      db.whatsAppLinkRequest.findMany({ where: { ...scope, status: "PENDING_APPROVAL", expiresAt: { gt: new Date() },
        userId: { not: ctx.actorUserId } }, include: { holder: { select: person }, previous: { select: { phoneSuffix: true } } },
        orderBy: { verifiedAt: "asc" } }),
      db.whatsAppUserLink.findMany({ where: { ...scope, revokedAt: null }, include: { holder: { select: person } }, orderBy: { createdAt: "desc" } }),
    ]);
    return { fresh: freshLogin(ctx), enabled: !!getWhatsAppLinkEnv(),
      pending: requests.map(row => ({ ...summary(row), name: holderLabel(row.holder.user),
        previous: row.previous?.phoneSuffix ?? null, verifiedAt: row.verifiedAt!.toISOString() })),
      active: active.map(row => ({ id: row.id, suffix: row.phoneSuffix, name: holderLabel(row.holder.user) })) };
  });
}
