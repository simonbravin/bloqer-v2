import { createHash } from "node:crypto";

/** Provider data only. The caller must verify the raw webhook signature first.
 * D-152: normalization only; persistence, routing and opt-out effects remain in services.
 */
export type WhatsAppInboundMessageData = {
  wabaId: string;
  phoneNumberId: string;
  messageId: string;
  senderPhoneNumber: string | null;
  senderBusinessScopedUserId: string | null;
  inReplyToMessageId: string | null;
  messageType: string;
  textBody: string | null;
  timestamp: number;
  payloadHash: string;
};

type NormalizedInbound =
  | { kind: "invalid" }
  | { kind: "group" }
  | { kind: "message"; message: WhatsAppInboundMessageData };

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const boundedIdentifier = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max
  && !/[\u0000-\u0020\u007f]/.test(value) && !/[\uD800-\uDFFF]/u.test(value);
const messageId = (value: unknown): value is string =>
  boundedIdentifier(value, 512) && value.startsWith("wamid.");
const textBody = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 4096
  && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) && !/[\uD800-\uDFFF]/u.test(value);

export function normalizeWhatsAppInboundMessage(
  input: unknown,
  scope: { wabaId: string; phoneNumberId: string },
): NormalizedInbound {
  const invalid: NormalizedInbound = { kind: "invalid" };
  if (!/^\d{1,40}$/.test(scope.wabaId) || !/^\d{1,40}$/.test(scope.phoneNumberId) || !record(input)) return invalid;
  if (input.group_id !== undefined || input.recipient_type === "group") return { kind: "group" };
  if (!messageId(input.id) || typeof input.type !== "string" || !/^[a-z][a-z0-9_]{0,31}$/.test(input.type)
    || typeof input.timestamp !== "string" || !/^\d{1,12}$/.test(input.timestamp)
    || Number(input.timestamp) > 253402300799) return invalid;
  if (input.from !== undefined && (typeof input.from !== "string" || !/^\+?[1-9]\d{6,14}$/.test(input.from))) return invalid;
  if (input.from_user_id !== undefined && !boundedIdentifier(input.from_user_id, 256)) return invalid;
  if (input.from === undefined && input.from_user_id === undefined) return invalid;
  let inReplyToMessageId: string | null = null;
  if (input.context !== undefined) {
    if (!record(input.context)) return invalid;
    // Forwarded messages may have context without a quoted message ID.
    if (input.context.id !== undefined) {
      if (!messageId(input.context.id)) return invalid;
      inReplyToMessageId = input.context.id;
    }
  }
  let body: string | null = null;
  if (input.type === "text") {
    if (!record(input.text) || !textBody(input.text.body)) return invalid;
    body = input.text.body;
  } else if (input.type === "button") {
    if (!record(input.button) || !textBody(input.button.text)) return invalid;
    body = input.button.text;
  } else if (input.type === "interactive") {
    if (!record(input.interactive) || !boundedIdentifier(input.interactive.type, 32)) return invalid;
    if (input.interactive.type === "button_reply" || input.interactive.type === "list_reply") {
      const reply = input.interactive[input.interactive.type];
      if (!record(reply) || !textBody(reply.title)) return invalid;
      body = reply.title;
    }
  }
  const normalized = {
    wabaId: scope.wabaId, phoneNumberId: scope.phoneNumberId, messageId: input.id,
    senderPhoneNumber: typeof input.from === "string" ? input.from.replace(/^\+/, "") : null,
    senderBusinessScopedUserId: typeof input.from_user_id === "string" ? input.from_user_id : null,
    inReplyToMessageId, messageType: input.type, textBody: body, timestamp: Number(input.timestamp),
  };
  return { kind: "message", message: { ...normalized, payloadHash: createHash("sha256").update(JSON.stringify(normalized), "utf8").digest("hex") } };
}
