import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { normalizeWhatsAppInboundMessage, type WhatsAppInboundMessageData } from "./whatsapp-inbound-message";

/** Internal provider boundary (ADR-022); no authorization, persistence or HTTP acknowledgment. */
export const WHATSAPP_WEBHOOK_MAX_BYTES = 1024 * 1024;
const MAX_EVENTS = 1000;
const STATUSES = ["sent", "delivered", "read", "failed", "played"] as const;
export type WhatsAppProviderStatus = typeof STATUSES[number];
export type WhatsAppStatusEvent = {
  wabaId: string;
  phoneNumberId: string;
  messageId: string;
  status: WhatsAppProviderStatus;
  timestamp: number;
  recipientPhoneNumber: string | null;
  recipientBusinessScopedUserId: string | null;
  callbackToken: string | null;
  errorCodes: number[];
  eventHash: string;
};
export type WhatsAppWebhookResult =
  | { ok: false; reason: "body_too_large" | "invalid_signature" | "invalid_payload" }
  | { ok: true; events: WhatsAppStatusEvent[]; messages: WhatsAppInboundMessageData[]; unsupportedChanges: number; unsupportedMessages: number; unsupportedStatuses: number };

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === "string" && /^\d{1,40}$/.test(value);
const boundedString = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= limit && !/[\u0000-\u001f\u007f]/.test(value);

export function verifyWhatsAppChallenge(params: URLSearchParams, verifyToken: string): string | null {
  if (!verifyToken || verifyToken.length > 512
    || ["hub.mode", "hub.verify_token", "hub.challenge"].some((key) => params.getAll(key).length !== 1)
    || params.get("hub.mode") !== "subscribe") return null;
  const token = params.get("hub.verify_token")!, challenge = params.get("hub.challenge")!;
  if (!token || token.length > 512 || !/^\d{1,256}$/.test(challenge)) return null;
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(token), digest(verifyToken)) ? challenge : null;
}

export function verifyWhatsAppSignature(rawBody: Uint8Array, signature: string | null, appSecret: string): boolean {
  if (!appSecret || rawBody.byteLength > WHATSAPP_WEBHOOK_MAX_BYTES || !signature) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(signature);
  if (!match) return false;
  return timingSafeEqual(createHmac("sha256", appSecret).update(rawBody).digest(), Buffer.from(match[1]!, "hex"));
}

export function parseWhatsAppStatusWebhook(rawBody: Uint8Array, signature: string | null, appSecret: string): WhatsAppWebhookResult {
  if (rawBody.byteLength > WHATSAPP_WEBHOOK_MAX_BYTES) return { ok: false, reason: "body_too_large" };
  if (!verifyWhatsAppSignature(rawBody, signature, appSecret)) return { ok: false, reason: "invalid_signature" };
  const invalid = (): WhatsAppWebhookResult => ({ ok: false, reason: "invalid_payload" });
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawBody)); } catch { return invalid(); }
  if (!record(payload) || payload.object !== "whatsapp_business_account" || !Array.isArray(payload.entry) || payload.entry.length > MAX_EVENTS) return invalid();
  const events: WhatsAppStatusEvent[] = [];
  const messages: WhatsAppInboundMessageData[] = [];
  let unsupportedChanges = 0, unsupportedMessages = 0, unsupportedStatuses = 0, changesSeen = 0, eventsSeen = 0;
  for (const entry of payload.entry as unknown[]) {
    if (!record(entry) || !identifier(entry.id) || !Array.isArray(entry.changes)) return invalid();
    for (const change of entry.changes as unknown[]) {
      if (++changesSeen > MAX_EVENTS || !record(change)) return invalid();
      if (change.field !== "messages") { unsupportedChanges += 1; continue; }
      const value = change.value;
      if (!record(value) || value.messaging_product !== "whatsapp" || !record(value.metadata) || !identifier(value.metadata.phone_number_id)) return invalid();
      if (value.messages !== undefined) {
        if (!Array.isArray(value.messages)) return invalid();
        for (const input of value.messages as unknown[]) {
          if (++eventsSeen > MAX_EVENTS) return invalid();
          const normalized = normalizeWhatsAppInboundMessage(input, { wabaId: entry.id, phoneNumberId: value.metadata.phone_number_id });
          if (normalized.kind === "invalid") return invalid();
          if (normalized.kind === "group") unsupportedMessages++;
          else messages.push(normalized.message);
        }
      }
      if (value.statuses === undefined) { if (value.messages === undefined) unsupportedChanges += 1; continue; }
      if (!Array.isArray(value.statuses)) return invalid();
      for (const status of value.statuses as unknown[]) {
        if (++eventsSeen > MAX_EVENTS || !record(status) || typeof status.status !== "string") return invalid();
        if (!(STATUSES as readonly string[]).includes(status.status) || status.recipient_type === "group") { unsupportedStatuses += 1; continue; }
        if (!boundedString(status.id, 512) || !status.id.startsWith("wamid.")
          || typeof status.timestamp !== "string" || !/^\d{1,12}$/.test(status.timestamp)) return invalid();
        if (status.recipient_id !== undefined && !identifier(status.recipient_id)) return invalid();
        if (status.recipient_user_id !== undefined && !boundedString(status.recipient_user_id, 256)) return invalid();
        if (status.biz_opaque_callback_data !== undefined && !boundedString(status.biz_opaque_callback_data, 512)) return invalid();
        const errors = status.errors ?? [];
        if (!Array.isArray(errors) || errors.length > 20 || errors.some((error: unknown) => !record(error) || !Number.isSafeInteger(error.code) || Number(error.code) < 0)) return invalid();
        const normalized = {
          wabaId: entry.id, phoneNumberId: value.metadata.phone_number_id, messageId: status.id,
          status: status.status as WhatsAppProviderStatus, timestamp: Number(status.timestamp),
          recipientPhoneNumber: (status.recipient_id as string | undefined) ?? null,
          recipientBusinessScopedUserId: (status.recipient_user_id as string | undefined) ?? null,
          callbackToken: (status.biz_opaque_callback_data as string | undefined) ?? null,
          errorCodes: [...new Set(errors.map((error: Record<string, unknown>) => Number(error.code)))].sort((a, b) => a - b),
        };
        events.push({ ...normalized, eventHash: createHash("sha256").update(JSON.stringify(normalized), "utf8").digest("hex") });
      }
    }
  }
  return { ok: true, events, messages, unsupportedChanges, unsupportedMessages, unsupportedStatuses };
}
