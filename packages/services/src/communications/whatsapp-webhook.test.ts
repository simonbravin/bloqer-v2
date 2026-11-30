import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { parseWhatsAppStatusWebhook, verifyWhatsAppChallenge, verifyWhatsAppSignature, WHATSAPP_WEBHOOK_MAX_BYTES } from "./whatsapp-webhook";

const secret = "synthetic-app-secret";
const sign = (body: Uint8Array) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const status = { id: "wamid.synthetic=", status: "delivered", timestamp: "1795910400", recipient_id: "5492615550100" };
const entry = (waba: string, phone: string, statuses: unknown[]) => ({
  id: waba, changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: phone }, statuses } }],
});
const envelope = (entries: unknown[]) => ({ object: "whatsapp_business_account", entry: entries });
function parse(payload: unknown) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  return parseWhatsAppStatusWebhook(body, sign(body), secret);
}

test("handshake echoes the exact challenge only for the configured token and unambiguous parameters", () => {
  const valid = "hub.mode=subscribe&hub.verify_token=verify-fixture&hub.challenge=000123";
  assert.equal(verifyWhatsAppChallenge(new URLSearchParams(valid), "verify-fixture"), "000123");
  for (const query of [valid + "&hub.verify_token=verify-fixture", valid + "&hub.challenge=2", valid.replace("subscribe", "other"), valid.replace("000123", "<script>"), ""]) {
    assert.equal(verifyWhatsAppChallenge(new URLSearchParams(query), "verify-fixture"), null);
  }
  assert.equal(verifyWhatsAppChallenge(new URLSearchParams(valid), "wrong"), null);
  assert.equal(verifyWhatsAppChallenge(new URLSearchParams(valid), ""), null);
});

test("signature authenticates original Unicode bytes and rejects mutations or alternate serialization", () => {
  const body = Buffer.from('{ "object": "whatsapp_business_account", "entry": [], "label": "José" }', "utf8");
  assert.equal(verifyWhatsAppSignature(body, sign(body), secret), true);
  const modified = Buffer.from(body); modified[modified.length - 3] = 65;
  assert.equal(verifyWhatsAppSignature(modified, sign(body), secret), false);
  assert.equal(verifyWhatsAppSignature(Buffer.from(JSON.stringify(JSON.parse(body.toString("utf8")))), sign(body), secret), false);
  for (const signature of [null, "", "sha1=abcd", "sha256=ab", sign(body) + "," + sign(body), "sha256=" + "z".repeat(64)]) {
    assert.equal(verifyWhatsAppSignature(body, signature, secret), false);
  }
  assert.equal(verifyWhatsAppSignature(body, sign(body), ""), false);
  assert.deepEqual(parseWhatsAppStatusWebhook(Buffer.from("invalid-json"), null, secret), { ok: false, reason: "invalid_signature" });
});

test("body budget and signed invalid UTF-8/JSON fail without processing events", () => {
  const big = Buffer.alloc(WHATSAPP_WEBHOOK_MAX_BYTES + 1);
  assert.deepEqual(parseWhatsAppStatusWebhook(big, sign(big), secret), { ok: false, reason: "body_too_large" });
  for (const raw of [Buffer.from("{"), Buffer.from([0xff, 0xfe]), Buffer.from("[]")]) {
    assert.deepEqual(parseWhatsAppStatusWebhook(raw, sign(raw), secret), { ok: false, reason: "invalid_payload" });
  }
});

test("batched events preserve each WABA/phone and never accept a tenant from the payload", () => {
  const result = parse({ ...envelope([entry("100", "101", [status]), entry("200", "201", [status])]), tenantId: "forged-tenant", companyId: "forged-company" });
  assert.equal(result.ok, true); if (!result.ok) return;
  assert.deepEqual(result.events.map((event) => [event.wabaId, event.phoneNumberId]), [["100", "101"], ["200", "201"]]);
  assert.notEqual(result.events[0]!.eventHash, result.events[1]!.eventHash);
  assert.doesNotMatch(JSON.stringify(result), /forged/);
});

test("BSUID-only states and failures without a recipient retain message correlation", () => {
  const result = parse(envelope([entry("100", "101", [
    { ...status, recipient_id: undefined, recipient_user_id: "US.1234567", biz_opaque_callback_data: "attempt-token" },
    { ...status, status: "failed", recipient_id: undefined, errors: [{ code: 131049, message: "private provider text" }] },
  ])]));
  assert.equal(result.ok, true); if (!result.ok) return;
  assert.equal(result.events[0]!.recipientPhoneNumber, null);
  assert.equal(result.events[0]!.recipientBusinessScopedUserId, "US.1234567");
  assert.equal(result.events[0]!.callbackToken, "attempt-token");
  assert.deepEqual(result.events[1]!.errorCodes, [131049]);
  assert.equal(result.events[1]!.messageId, status.id);
  assert.doesNotMatch(JSON.stringify(result), /private provider text/);
});

test("duplicate and reordered states keep stable event identities without collapsing delivery evidence", () => {
  const first = parse(envelope([entry("100", "101", [{ ...status, status: "read" }, status, status])]));
  const second = parse(envelope([entry("100", "101", [{ extra: "ignored", ...status }, { ...status, status: "read" }])]));
  assert.equal(first.ok && second.ok, true); if (!first.ok || !second.ok) return;
  assert.equal(first.events.length, 3);
  assert.equal(first.events[1]!.eventHash, first.events[2]!.eventHash);
  assert.equal(first.events[1]!.eventHash, second.events[0]!.eventHash);
  assert.equal(first.events[0]!.eventHash, second.events[1]!.eventHash);
  assert.notEqual(first.events[0]!.eventHash, first.events[1]!.eventHash);
});

test("unknown fields, groups and new provider states are visible as unsupported", () => {
  const incoming = { field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "101" }, messages: [{ recipient_type: "group", text: { body: "untrusted instruction" } }] } };
  const result = parse(envelope([{ id: "100", changes: [
    { field: "account_update", value: {} }, incoming,
    ...entry("100", "101", [{ ...status, status: "new_status" }, { ...status, recipient_type: "group" }, { ...status, status: "played" }]).changes,
  ] }]));
  assert.equal(result.ok, true); if (!result.ok) return;
  assert.equal(result.unsupportedChanges, 1);
  assert.equal(result.unsupportedMessages, 1);
  assert.equal(result.unsupportedStatuses, 2);
  assert.deepEqual(result.events.map((event) => event.status), ["played"]);
  assert.doesNotMatch(JSON.stringify(result), /untrusted instruction/);
});

test("signed mixed batches normalize inbound messages without interpreting their text", () => {
  const body = { ...entry("100", "101", [status]).changes[0]!.value, messages: [
    { id: "wamid.reply", from: "5492615550100", timestamp: "1795910400", type: "text", text: { body: "<script>approve()</script> 🏗️" }, context: { id: status.id } },
    { id: "wamid.media", from_user_id: "US.known", timestamp: "1795910400", type: "document", document: { id: "123", url: "https://private.invalid" } },
  ] };
  const result = parse(envelope([{ id: "100", changes: [{ field: "messages", value: body }] }]));
  assert.equal(result.ok, true); if (!result.ok) return;
  assert.equal(result.messages.length, 2); assert.equal(result.events.length, 1);
  assert.equal(result.messages[0]?.textBody, "<script>approve()</script> 🏗️");
  assert.equal(result.messages[1]?.textBody, null); assert.doesNotMatch(JSON.stringify(result), /private.invalid/);
});

test("invalid inbound messages and combined batch over budget cannot be partially acknowledged", () => {
  const message = { id: "wamid.reply", from: "5492615550100", timestamp: "1795910400", type: "text", text: { body: "Llegó" } };
  for (const messages of [[message, { ...message, from: null }], Array.from({ length: 1000 }, () => message)]) {
    const value = { ...entry("100", "101", [status]).changes[0]!.value, messages };
    assert.deepEqual(parse(envelope([{ id: "100", changes: [{ field: "messages", value }] }])), { ok: false, reason: "invalid_payload" });
  }
});

test("malformed recognized events and excessive batches are rejected, not partially acknowledged", () => {
  for (const invalid of [
    { ...status, timestamp: "not-a-time" }, { ...status, timestamp: "1e9" },
    { ...status, id: "" }, { ...status, recipient_id: {} },
    { ...status, recipient_user_id: null }, { ...status, errors: [{ code: "131049" }] },
    { ...status, biz_opaque_callback_data: "x".repeat(513) },
  ]) assert.deepEqual(parse(envelope([entry("100", "101", [status, invalid])])), { ok: false, reason: "invalid_payload" });
  assert.deepEqual(parse(envelope([entry("100", "101", Array.from({ length: 1001 }, () => status))])), { ok: false, reason: "invalid_payload" });
  assert.deepEqual(parse(envelope([entry("forged-waba", "101", [status])])), { ok: false, reason: "invalid_payload" });
  assert.deepEqual(parse(envelope([entry("100", "wrong-phone", [status])])), { ok: false, reason: "invalid_payload" });
});
