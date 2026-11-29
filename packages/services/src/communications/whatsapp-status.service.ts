import { getWhatsAppEnv } from "@bloqer/config";
import { whatsappRepository as repo, type WhatsAppDb, type WhatsAppDeliveryEvent } from "@bloqer/database";
import { log } from "../audit/audit.service";
import type { ServiceContext } from "../types";
import { assertWhatsAppActor, whatsappScope } from "./whatsapp-access";
import { parseWhatsAppStatusWebhook, verifyWhatsAppChallenge } from "./whatsapp-webhook";

async function correlate(event: WhatsAppDeliveryEvent, db: WhatsAppDb) {
  const [byId, byToken] = await Promise.all([
    repo.attemptByMessage(event.providerMessageId, db),
    event.callbackToken ? repo.attemptByToken(event.callbackToken, db) : null,
  ]);
  // A conflicting token cannot override a bound wamid, even with a valid signature.
  if (byId && byToken && byId.id !== byToken.id) return false;
  const attempt = byId ?? byToken;
  if (!attempt || attempt.tenantId !== event.tenantId || attempt.companyId !== event.companyId
    || attempt.delivery.connectionId !== event.connectionId || !["DISPATCHING", "UNKNOWN", "ACCEPTED"].includes(attempt.status)
    || (event.callbackToken && event.callbackToken !== attempt.callbackToken)
    || (attempt.providerMessageId && attempt.providerMessageId !== event.providerMessageId)) return false;
  const recipient = attempt.delivery.recipient;
  if (event.recipientPhoneNumber && event.recipientPhoneNumber !== recipient.phoneNumber) return false;
  if (event.recipientBusinessScopedUserId && recipient.businessScopedUserId && event.recipientBusinessScopedUserId !== recipient.businessScopedUserId) return false;
  // An unknown BSUID alone requires the exact attempt token; never infer its owner.
  if (!event.recipientPhoneNumber && event.recipientBusinessScopedUserId && !recipient.businessScopedUserId && event.callbackToken !== attempt.callbackToken) return false;
  await repo.updateEvent(event.id, event, attempt.id, db);
  if (attempt.status !== "ACCEPTED") await repo.updateAttempt(attempt.id, event, { status: "ACCEPTED", providerMessageId: event.providerMessageId, completedAt: new Date(), errorCode: null }, db);
  return true;
}

export function whatsappWebhookChallenge(params: URLSearchParams) {
  const env = getWhatsAppEnv(); return env ? verifyWhatsAppChallenge(params, env.verifyToken) : null;
}

/** Success is returned only after each recognized event was committed. DB errors propagate for provider redelivery. */
export async function ingestWhatsAppWebhook(raw: Uint8Array, signature: string | null) {
  const env = getWhatsAppEnv();
  if (!env) return { ok: false as const, status: 503 };
  const parsed = parseWhatsAppStatusWebhook(raw, signature, env.appSecret);
  if (!parsed.ok) return { ok: false as const, status: parsed.reason === "invalid_signature" ? 401 : parsed.reason === "body_too_large" ? 413 : 400 };
  let stored = 0, duplicates = 0, unassigned = 0, unknownConnections = 0;
  for (const event of parsed.events) {
    const connection = await repo.connectionByNumber(event.wabaId, event.phoneNumberId);
    if (!connection) { unknownConnections++; continue; }
    const result = await repo.transaction(async db => {
      await repo.lockCompany(connection, db);
      if (await repo.event(connection.id, event.eventHash, db)) return "duplicate";
      const row = await repo.createEvent({ tenantId: connection.tenantId, companyId: connection.companyId, connectionId: connection.id, providerMessageId: event.messageId, providerStatus: event.status, occurredAt: new Date(event.timestamp * 1000), recipientPhoneNumber: event.recipientPhoneNumber, recipientBusinessScopedUserId: event.recipientBusinessScopedUserId, callbackToken: event.callbackToken, errorCodes: event.errorCodes, eventHash: event.eventHash }, db);
      const matched = await correlate(row, db);
      await log({ tenantId: connection.tenantId, companyId: connection.companyId, actorUserId: null, action: "whatsapp.status_received", entityType: "WhatsAppDeliveryEvent", entityId: row.id, after: { providerStatus: event.status, correlated: matched } }, db);
      return matched ? "stored" : "unassigned";
    });
    if (result === "duplicate") duplicates++; else { stored++; if (result === "unassigned") unassigned++; }
  }
  return { ok: true as const, stored, duplicates, unassigned, unknownConnections, unsupportedChanges: parsed.unsupportedChanges, unsupportedMessages: parsed.unsupportedMessages, unsupportedStatuses: parsed.unsupportedStatuses };
}

export async function reconcileWhatsAppEvents(ctx: ServiceContext) {
  const scope = await whatsappScope(ctx); await assertWhatsAppActor(ctx, scope, undefined, true);
  const connections = await repo.connections(scope); let correlated = 0, remaining = 0;
  for (const connection of connections) {
    await repo.transaction(async db => {
      await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db, true);
      for (const event of await repo.orphans(connection.id, scope, db)) {
        if (await correlate(event, db)) correlated++; else remaining++;
      }
    });
  }
  return { correlated, remaining };
}
