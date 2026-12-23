import { getWhatsAppEnv } from "@bloqer/config";
import { whatsappRepository as repo, type WhatsAppDb, type WhatsAppDeliveryEvent } from "@bloqer/database";
import { z } from "zod";
import { log } from "../audit/audit.service";
import { ServiceError, type ServiceContext } from "../types";
import { assertWhatsAppActor, whatsappScope } from "./whatsapp-access";
import { parseWhatsAppStatusWebhook, verifyWhatsAppChallenge } from "./whatsapp-webhook";
import { processLinkReceipt } from "./whatsapp-link-webhook";
import { storeWhatsAppInboundMessage } from "./whatsapp-inbound.service";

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
      const verification = await processLinkReceipt(db, { tenantId: connection.tenantId, companyId: connection.companyId, connectionId: connection.id }, event);
      if (verification) return verification;
      if (await repo.event(connection.id, event.eventHash, db)) return "duplicate";
      const row = await repo.createEvent({ tenantId: connection.tenantId, companyId: connection.companyId, connectionId: connection.id, providerMessageId: event.messageId, providerStatus: event.status, occurredAt: new Date(event.timestamp * 1000), recipientPhoneNumber: event.recipientPhoneNumber, recipientBusinessScopedUserId: event.recipientBusinessScopedUserId, callbackToken: event.callbackToken, errorCodes: event.errorCodes, eventHash: event.eventHash }, db);
      const matched = await correlate(row, db);
      await log({ tenantId: connection.tenantId, companyId: connection.companyId, actorUserId: null, action: "whatsapp.status_received", entityType: "WhatsAppDeliveryEvent", entityId: row.id, after: { providerStatus: event.status, correlated: matched } }, db);
      return matched ? "stored" : "unassigned";
    });
    if (result === "duplicate") duplicates++; else { stored++; if (result === "unassigned") unassigned++; }
  }
  let messagesStored = 0, messageDuplicates = 0, messageConflicts = 0, unlinkedMessages = 0, optOutsApplied = 0;
  for (const message of parsed.messages) {
    const result = await storeWhatsAppInboundMessage(message);
    if (result.kind === "stored") { messagesStored++; if (!result.correlated) unlinkedMessages++; optOutsApplied += result.optedOut; }
    else if (result.kind === "private") continue;
    else if (result.kind === "duplicate") messageDuplicates++;
    else if (result.kind === "conflict") messageConflicts++;
    else unknownConnections++;
  }
  return { ok: true as const, stored, duplicates, unassigned, unknownConnections, messagesStored, messageDuplicates, messageConflicts, unlinkedMessages, optOutsApplied,
    unsupportedChanges: parsed.unsupportedChanges, unsupportedMessages: parsed.unsupportedMessages, unsupportedStatuses: parsed.unsupportedStatuses };
}

export async function reconcileWhatsAppEvents(ctx: ServiceContext, afterId: string | null = null) {
  if (afterId !== null && !z.string().uuid().safeParse(afterId).success) throw new ServiceError("VALIDATION", "Reiniciá la revisión de estados pendientes.");
  const scope = await whatsappScope(ctx); await assertWhatsAppActor(ctx, scope, undefined, true);
  const batch = await repo.transaction(async db => {
    await repo.lockCompany(scope, db); await assertWhatsAppActor(ctx, scope, db, true);
    const rows = await repo.orphans(scope, afterId, db), events = rows.slice(0, 100);
    let correlated = 0;
    for (const event of events) if (await correlate(event, db)) correlated++;
    return { correlated, scanned: events.length, nextCursor: rows.length > 100 ? events[events.length - 1]!.id : null };
  });
  return { ...batch, remaining: await repo.unassignedCount(scope) };
}
