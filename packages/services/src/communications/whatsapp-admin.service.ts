import { randomUUID } from "node:crypto";
import { getWhatsAppEnv } from "@bloqer/config";
import { whatsappRepository as repo } from "@bloqer/database";
import { z } from "zod";
import { log } from "../audit/audit.service";
import { ServiceError, type ServiceContext } from "../types";
import { assertWhatsAppActor, whatsappScope } from "./whatsapp-access";
import { closeLinks } from "./whatsapp-link-policy";
import { verifyWhatsAppAccount } from "./whatsapp-account-api";
import { encryptWhatsAppCredential } from "./whatsapp-credentials";
import { whatsappAttemptEvidence } from "./whatsapp-delivery-policy";

const connectionSchema = z.object({ wabaId: z.string().regex(/^\d{1,40}$/), phoneNumberId: z.string().regex(/^\d{1,40}$/), accessToken: z.string().min(1).max(8192).regex(/^[^\s\u0000-\u001f\u007f]+$/) }).strict();
const consentSchema = z.object({ connectionId: z.string().uuid(), contactId: z.string().uuid().nullable(), recipientUserId: z.string().uuid().nullable(), phoneNumber: z.string().regex(/^[1-9]\d{6,14}$/), consentEvidence: z.string().trim().min(10).max(1000) }).strict().refine(v => Boolean(v.contactId) !== Boolean(v.recipientUserId));

/** D-092: select an active company only within the actor's current membership. */
export async function getWhatsAppCompanySelection(ctx: ServiceContext, requestedCompanyId?: string | null) {
  const member = await repo.membership(ctx.actorUserId, ctx.tenantId);
  if (!member || !member.roles.some(role => role === "OWNER" || role === "ADMIN")
    || (member.companyId && ctx.companyId && member.companyId !== ctx.companyId)) {
    throw new ServiceError("FORBIDDEN", "No tenés permiso vigente para administrar WhatsApp.");
  }
  const fixedCompanyId = member.companyId ?? ctx.companyId;
  if (fixedCompanyId && requestedCompanyId && requestedCompanyId !== fixedCompanyId) {
    throw new ServiceError("FORBIDDEN", "No tenés acceso vigente a esta empresa.");
  }
  const companies = await repo.selectableCompanies(ctx.tenantId, fixedCompanyId);
  const candidate = fixedCompanyId ?? requestedCompanyId;
  const company = candidate ? companies.find(row => row.id === candidate) ?? null : companies.length === 1 ? companies[0]! : null;
  if (candidate && !company) throw new ServiceError("NOT_FOUND", "Empresa activa no disponible.");
  return { companies, company };
}

export async function configureWhatsAppConnection(input: unknown, ctx: ServiceContext) {
  const scope = await whatsappScope(ctx); await assertWhatsAppActor(ctx, scope, undefined, true);
  const parsed = connectionSchema.safeParse(input), env = getWhatsAppEnv();
  if (!parsed.success) throw new ServiceError("VALIDATION", "Revisá los identificadores de Meta y la credencial.");
  if (!env) throw new ServiceError("CONFLICT", "La configuración segura de WhatsApp aún no está disponible.");
  const verified = await verifyWhatsAppAccount(parsed.data.wabaId, { ...parsed.data, graphVersion: env.graphVersion });
  if (!verified) throw new ServiceError("VALIDATION", "No se pudo verificar que el número esté conectado y pertenezca a esta cuenta de Meta.");
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db, true);
    const active = await repo.activeConnection(scope, db);
    if (active && (active.wabaId !== parsed.data.wabaId || active.phoneNumberId !== parsed.data.phoneNumberId)) throw new ServiceError("CONFLICT", "Desconectá el número actual antes de conectar otro.");
    if (!active && await repo.numberUsed(parsed.data.phoneNumberId, db)) throw new ServiceError("CONFLICT", "El número ya tiene una conexión registrada. Requiere revisión de la configuración.");
    const id = active?.id ?? randomUUID();
    const credentials = encryptWhatsAppCredential(parsed.data.accessToken, { ...scope, id }, env.keyRing);
    const data = { ...credentials, verifiedAt: new Date(), updatedBy: ctx.actorUserId };
    if (active) await repo.updateConnection(id, scope, data, db);
    else await repo.createConnection({ id, ...scope, ...data, wabaId: parsed.data.wabaId, phoneNumberId: parsed.data.phoneNumberId, displayPhoneNumber: verified.displayPhoneNumber, createdBy: ctx.actorUserId }, db);
    await log({ ...scope, actorUserId: ctx.actorUserId, action: "whatsapp.connection_configured", entityType: "WhatsAppConnection", entityId: id, after: { rotated: Boolean(active) } }, db);
    return { id };
  });
}
export async function disableWhatsAppConnection(id: string, ctx: ServiceContext) {
  const scope = await whatsappScope(ctx);
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db, true);
    const connection = await repo.connection(id, scope, db);
    if (!connection) throw new ServiceError("NOT_FOUND", "Conexión no encontrada.");
    if (connection.status === "DISABLED") return;
    await closeLinks(db, { ...scope, connectionId: id }, ctx.actorUserId, "DISCONNECTED");
    await repo.updateConnection(id, scope, { status: "DISABLED", accessTokenCiphertext: null, credentialKeyVersion: null, disabledAt: new Date(), updatedBy: ctx.actorUserId }, db);
    await log({ ...scope, actorUserId: ctx.actorUserId, action: "whatsapp.connection_disabled", entityType: "WhatsAppConnection", entityId: id }, db);
  });
}
export async function recordWhatsAppConsent(input: unknown, ctx: ServiceContext) {
  const parsed = consentSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("VALIDATION", "Elegí un destinatario, un teléfono internacional explícito y la evidencia del consentimiento.");
  const scope = await whatsappScope(ctx), data = parsed.data;
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db, true);
    const connection = await repo.connection(data.connectionId, scope, db);
    if (connection?.status !== "ACTIVE") throw new ServiceError("CONFLICT", "La conexión no está activa.");
    if (data.contactId && !await repo.supplier(data.contactId, scope.tenantId, db)) throw new ServiceError("VALIDATION", "Proveedor no disponible en esta organización.");
    if (data.recipientUserId) await assertWhatsAppActor({ ...ctx, actorUserId: data.recipientUserId }, scope, db);
    const now = new Date();
    await repo.updateRecipients({ connectionId: data.connectionId, contactId: data.contactId, recipientUserId: data.recipientUserId, optedOutAt: null }, scope, { optedOutAt: now, updatedBy: ctx.actorUserId }, db);
    const recipient = await repo.createRecipient({ ...scope, ...data, consentGrantedAt: now, createdBy: ctx.actorUserId }, db);
    await log({ ...scope, actorUserId: ctx.actorUserId, action: "whatsapp.consent_recorded", entityType: "WhatsAppRecipient", entityId: recipient.id, after: { connectionId: connection.id } }, db);
    return { id: recipient.id };
  });
}
export async function optOutWhatsAppRecipient(id: string, ctx: ServiceContext) {
  const scope = await whatsappScope(ctx);
  return repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db, true);
    const row = await repo.recipient(id, scope, db);
    if (!row) throw new ServiceError("NOT_FOUND", "Destinatario no encontrado.");
    if (row.optedOutAt) return;
    await repo.updateRecipients({ id }, scope, { optedOutAt: new Date(), updatedBy: ctx.actorUserId }, db);
    await log({ ...scope, actorUserId: ctx.actorUserId, action: "whatsapp.recipient_opted_out", entityType: "WhatsAppRecipient", entityId: id }, db);
  });
}
export async function getWhatsAppAdministration(ctx: ServiceContext, page = 1, recipientPage = 1, evidence?: string) {
  const scope = await whatsappScope(ctx); await assertWhatsAppActor(ctx, scope, undefined, true);
  const safePage = Number.isSafeInteger(page) && page > 0 && page <= 10000 ? page : 1;
  const receiptFilter = evidence === "accepted-only" || evidence === "received" ? evidence : undefined;
  const recipientTotal = await repo.recipientCount(scope);
  const safeRecipientPage = Number.isSafeInteger(recipientPage) && recipientPage > 0 ? Math.min(recipientPage, Math.max(1, Math.ceil(recipientTotal / 50))) : 1;
  const [connections, recipients, choices, history, unassignedEvents] = await Promise.all([
    repo.connections(scope), repo.recipients(scope, (safeRecipientPage - 1) * 50), repo.choices(scope),
    repo.history(scope, (safePage - 1) * 20, receiptFilter), repo.unassignedCount(scope),
  ]);
  const env = getWhatsAppEnv();
  return { configured: Boolean(env), enabled: Boolean(env?.enabled), receiptFilter, page: safePage, hasMore: history.length > 20, unassignedEvents, recipientPage: safeRecipientPage, recipientTotal, recipientHasMore: recipients.length > 50,
    connections: connections.map(c => ({ id: c.id, wabaId: c.wabaId, phoneNumberId: c.phoneNumberId, displayPhoneNumber: c.displayPhoneNumber, status: c.status, verifiedAt: c.verifiedAt.toISOString() })),
    recipients: recipients.slice(0, 50).map(r => ({ id: r.id, connectionId: r.connectionId, name: r.contact?.legalName ?? r.recipientUser?.name ?? r.recipientUser?.email ?? "Destinatario", phoneNumber: r.phoneNumber, optedOut: Boolean(r.optedOutAt), consentGrantedAt: r.consentGrantedAt.toISOString() })),
    choices: { contacts: choices.contacts, members: choices.members.map(m => ({ id: m.userId, name: m.user.name ?? m.user.email })) },
    history: history.slice(0, 20).map(d => ({ id: d.id, createdAt: d.createdAt.toISOString(), cancelled: Boolean(d.cancelledAt), phoneNumber: d.recipient.phoneNumber, templateName: d.templateName, attempts: d.attempts.map(whatsappAttemptEvidence) })),
  };
}
