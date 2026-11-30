import assert from "node:assert/strict";
import test from "node:test";
import { isWhatsAppInboundOptOut, matchesWhatsAppInboundSender, nextWhatsAppInboundVersion, whatsAppInboundDeliveryCutoff } from "./whatsapp-inbound-policy";

test("inbound identities require matching phone or an already-known BSUID and reject contradictions", () => {
  const recipient = { phoneNumber: "5492615550100", businessScopedUserId: "US.known" };
  assert.equal(matchesWhatsAppInboundSender({ senderPhoneNumber: recipient.phoneNumber, senderBusinessScopedUserId: null }, recipient), true);
  assert.equal(matchesWhatsAppInboundSender({ senderPhoneNumber: null, senderBusinessScopedUserId: recipient.businessScopedUserId }, recipient), true);
  assert.equal(matchesWhatsAppInboundSender({ senderPhoneNumber: "5492615559999", senderBusinessScopedUserId: recipient.businessScopedUserId }, recipient), false);
  assert.equal(matchesWhatsAppInboundSender({ senderPhoneNumber: recipient.phoneNumber, senderBusinessScopedUserId: "US.other" }, recipient), false);
  assert.equal(matchesWhatsAppInboundSender({ senderPhoneNumber: null, senderBusinessScopedUserId: "US.unknown" }, { ...recipient, businessScopedUserId: null }), false);
  assert.equal(matchesWhatsAppInboundSender({ senderPhoneNumber: recipient.phoneNumber, senderBusinessScopedUserId: "US.new" }, { ...recipient, businessScopedUserId: null }), true);
  assert.equal(matchesWhatsAppInboundSender({ senderPhoneNumber: null, senderBusinessScopedUserId: null }, recipient), false);
});

test("only complete text BAJA/STOP produces opt-out, never buttons, phrases or other commands", () => {
  for (const text of ["BAJA", " baja ", "\nStop\t"]) assert.equal(isWhatsAppInboundOptOut("text", text), true);
  for (const text of [null, "", "baja el precio", "STOP ahora", "ALTA", "START", "STOP\u200b", "<b>BAJA</b>"]) assert.equal(isWhatsAppInboundOptOut("text", text), false);
  for (const type of ["button", "interactive", "image", "document"]) assert.equal(isWhatsAppInboundOptOut(type, "STOP"), false);
});

test("optimistic review versions advance even within the same millisecond or with clock skew", () => {
  const previous = new Date("2026-11-30T10:00:00.000Z");
  assert.equal(nextWhatsAppInboundVersion(previous, previous).getTime(), previous.getTime() + 1);
  assert.equal(nextWhatsAppInboundVersion(previous, new Date(0)).getTime(), previous.getTime() + 1);
  assert.equal(nextWhatsAppInboundVersion(previous, new Date(previous.getTime() + 200)).getTime(), previous.getTime() + 200);
});

test("delivery matching includes the provider's whole second and excludes the next second", () => {
  const occurredAt = new Date("2026-11-30T10:00:00.000Z");
  const cutoff = whatsAppInboundDeliveryCutoff(occurredAt);
  assert.equal(cutoff.toISOString(), "2026-11-30T10:00:01.000Z");
  for (const offset of [-1, 0, 1, 999]) assert.ok(occurredAt.getTime() + offset < cutoff.getTime());
  for (const offset of [1000, 1001, 1999]) assert.ok(!(occurredAt.getTime() + offset < cutoff.getTime()));
  assert.equal(whatsAppInboundDeliveryCutoff(new Date("2026-11-30T23:59:59.999Z")).toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(occurredAt.toISOString(), "2026-11-30T10:00:00.000Z");
});
