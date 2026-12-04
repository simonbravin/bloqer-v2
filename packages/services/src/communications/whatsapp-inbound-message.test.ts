import assert from "node:assert/strict";
import test from "node:test";
import { normalizeWhatsAppInboundMessage as normalize } from "./whatsapp-inbound-message";

const scope = { wabaId: "100", phoneNumberId: "101" };
const input = { id: "wamid.inbound", from: "5492615550000", from_user_id: "US.12345", timestamp: "1795996800", type: "text", text: { body: "Llega mañana.\nConfirmá horario 🏗️" }, context: { id: "wamid.outbound" } };

test("normalizes quoted Unicode text and keeps provider scope separate from the sender", () => {
  const result = normalize(input, scope);
  assert.equal(result.kind, "message"); if (result.kind !== "message") return;
  assert.equal(result.message.textBody, input.text.body);
  assert.equal(result.message.senderPhoneNumber, input.from);
  assert.equal(result.message.senderBusinessScopedUserId, input.from_user_id);
  assert.equal(result.message.inReplyToMessageId, input.context.id);
  assert.equal(result.message.wabaId, scope.wabaId);
  assert.equal(result.message.phoneNumberId, scope.phoneNumberId);
});

test("accepts a BSUID without phone, and forwarded context without a reply ID", () => {
  const result = normalize({ ...input, from: undefined, context: { forwarded: true } }, scope);
  assert.equal(result.kind, "message"); if (result.kind !== "message") return;
  assert.equal(result.message.senderPhoneNumber, null);
  assert.equal(result.message.senderBusinessScopedUserId, input.from_user_id);
  assert.equal(result.message.inReplyToMessageId, null);
  assert.deepEqual(normalize({ ...input, from: undefined, from_user_id: undefined }, scope), { kind: "invalid" });
});

test("normalizes an explicit plus without inferring a country or learning profile data", () => {
  const a = normalize(input, scope);
  const b = normalize({ ...input, from: `+${input.from}`, profile: { name: "Ignored" }, tenantId: "forged", companyId: "forged" }, scope);
  assert.deepEqual(b, a);
  assert.deepEqual(normalize({ ...input, from: "(261) 555-0000" }, scope), { kind: "invalid" });
});

test("preserves only visible button/list labels, excluding action payloads and URLs", () => {
  for (const message of [
    { ...input, type: "button", button: { text: "Consultar entrega", payload: "secret-action" } },
    { ...input, type: "interactive", interactive: { type: "button_reply", button_reply: { title: "Consultar entrega", id: "secret-action" } } },
    { ...input, type: "interactive", interactive: { type: "list_reply", list_reply: { title: "Consultar entrega", id: "secret-action", description: "private-extra" } } },
  ]) {
    const result = normalize(message, scope);
    assert.equal(result.kind, "message"); if (result.kind !== "message") continue;
    assert.equal(result.message.textBody, "Consultar entrega");
    assert.doesNotMatch(JSON.stringify(result), /secret-action|private-extra/);
  }
});

test("unsupported media keeps minimal metadata without following or retaining content", () => {
  for (const type of ["audio", "document", "image", "future_type", "unsupported"]) {
    const result = normalize({ ...input, type, document: { url: "https://untrusted.invalid/private", caption: "private-caption" }, text: undefined }, scope);
    assert.equal(result.kind, "message"); if (result.kind !== "message") continue;
    assert.equal(result.message.textBody, null);
    assert.equal(result.message.messageType, type);
    assert.doesNotMatch(JSON.stringify(result), /untrusted|private-caption/);
  }
  const result = normalize({ ...input, type: "interactive", interactive: { type: "product", product: { url: "https://untrusted.invalid" } } }, scope);
  assert.equal(result.kind === "message" && result.message.textBody, null);
});

test("duplicate normalization is stable and content, scope, sender or reply changes alter the hash", () => {
  const original = normalize(input, scope);
  assert.deepEqual(normalize({ extra: "ignored", ...input }, scope), original);
  assert.equal(original.kind, "message"); if (original.kind !== "message") return;
  for (const [message, source] of [
    [{ ...input, text: { body: "Otro contenido" } }, scope],
    [{ ...input, from: "5492615550001" }, scope],
    [{ ...input, from_user_id: "US.other" }, scope],
    [{ ...input, context: { id: "wamid.other" } }, scope],
    [input, { wabaId: "200", phoneNumberId: "201" }],
  ] as const) {
    const result = normalize(message, source);
    assert.equal(result.kind, "message"); if (result.kind !== "message") continue;
    assert.notEqual(result.message.payloadHash, original.message.payloadHash);
  }
});

test("rejects malformed supported content, unsafe identifiers, invalid dates and limits", () => {
  for (const message of [
    null, [], { ...input, id: "not-wamid" }, { ...input, id: "wamid.x\n" },
    { ...input, from: null }, { ...input, from_user_id: "US. space" },
    { ...input, timestamp: "1e9" }, { ...input, timestamp: "253402300800" },
    { ...input, type: "x".repeat(33) }, { ...input, context: { id: "bad" } },
    { ...input, text: { body: "" } }, { ...input, text: { body: "x".repeat(4097) } },
    { ...input, text: { body: "invalid\u0000text" } }, { ...input, text: [] },
    { ...input, text: { body: "invalid\ud800text" } }, { ...input, from_user_id: "US.\udfff" },
    { ...input, type: "button", button: { payload: "no label" } },
    { ...input, type: "interactive", interactive: { type: "list_reply", list_reply: { title: 123 } } },
  ]) assert.deepEqual(normalize(message, scope), { kind: "invalid" });
  assert.equal(normalize({ ...input, text: { body: "x".repeat(4096) } }, scope).kind, "message");
  assert.deepEqual(normalize(input, { wabaId: "forged", phoneNumberId: "101" }), { kind: "invalid" });
});

test("group messages are explicitly excluded from the individual reply boundary", () => {
  assert.deepEqual(normalize({ ...input, group_id: "group" }, scope), { kind: "group" });
  assert.deepEqual(normalize({ ...input, recipient_type: "group" }, scope), { kind: "group" });
});
