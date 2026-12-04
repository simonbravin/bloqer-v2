import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { parseResendInboundEvent, ResendInboundError, verifyResendInboundWebhook } from "./resend-event";

const bytes = (text: string) => new TextEncoder().encode(text);
const id = "00000000-0000-4000-8000-000000000001";
const part = { id, filename: "Factura.pdf", content_type: "application/pdf", content_disposition: "attachment", content_id: null };
const fields = {
  email_id: "11111111-1111-4111-8111-111111111111", message_id: "<factura-demo@example.invalid>",
  created_at: "2026-12-04T09:00:12.987654-03:00", to: ["Compras <Compras+DEMO@Obra.Invalid>"], attachments: [part],
};
const encoded = (overrides: Record<string, unknown> = {}) => bytes(JSON.stringify({ type: "email.received", data: { ...fields, ...overrides } }));
const errorCode = (code: string) => (e: unknown) => e instanceof ResendInboundError && e.code === code && e.retryable === false;

describe("Resend signed notifications", () => {
  it("verifies the published Svix conformance vector at its original timestamp", () => {
    // https://docs.svix.com/receiving/verifying-payloads/how-manual#example-signatures
    const headers = new Headers({
      "svix-id": "msg_loFOjxBNrRLzqYUf", "svix-timestamp": "1731705121",
      "svix-signature": "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=",
    });
    const raw = bytes('{"event_type":"ping","data":{"success":true}}');
    assert.equal(verifyResendInboundWebhook(raw, headers, "whsec_plJ3nmyCDGBKInavdOK15jsl", new Date(1731705121000)), true);
  });

  it("matches any v1 signature during rotation and signs exact octets including Unicode", () => {
    const raw = bytes('{\n "subject": "Percepción Nº 2" }');
    const key = Buffer.from("test fixture, not a provider signing key");
    const headers = new Headers({ "svix-id": "msg_fixture", "svix-timestamp": "1731705121" });
    const signature = createHmac("sha256", key).update(Buffer.concat([Buffer.from("msg_fixture.1731705121."), raw])).digest("base64");
    const secret = "whsec_" + key.toString("base64");
    const timestamp = 1_731_705_121_000;
    headers.set("svix-signature", "v2,unsupported v1,AAAA v1," + signature);
    for (const offset of [-300_000, 0, 300_000]) assert.equal(verifyResendInboundWebhook(raw, headers, secret, new Date(timestamp + offset)), true);
    for (const offset of [-301_000, 301_000]) assert.equal(verifyResendInboundWebhook(raw, headers, secret, new Date(timestamp + offset)), false);
    assert.equal(verifyResendInboundWebhook(bytes('{"subject":"Percepción Nº 2"}'), headers, secret, new Date(timestamp)), false);
    headers.set("svix-signature", "v2," + signature);
    assert.equal(verifyResendInboundWebhook(raw, headers, secret, new Date(timestamp)), false);
    headers.set("svix-signature", "v1," + signature);
    headers.set("svix-timestamp", "1731705121junk");
    assert.equal(verifyResendInboundWebhook(raw, headers, secret, new Date(timestamp)), false);
    headers.delete("svix-timestamp");
    assert.equal(verifyResendInboundWebhook(raw, headers, secret, new Date(timestamp)), false);
  });
});

describe("Resend inbound event metadata", () => {
  it("keeps separate normalised recipient lists and only eligible unique attachment IDs", () => {
    const message = parseResendInboundEvent(encoded({
      from: "Do not retain", subject: "Do not retain",
      cc: ['"Jefe, Norte" <JEFE@NORTE.Invalid>'], bcc: ["CONTADORA@OBRA.INVALID"], received_for: ["forward@other.invalid"],
      attachments: [part,
        { ...part, id: randomUUID(), filename: "logo.png", content_type: "image/png", content_disposition: "inline" },
        { ...part, id: randomUUID(), content_type: "image/png", content_disposition: null, content_id: "logo-embebido" },
        { ...part, id: randomUUID(), content_type: "text/html" }],
    }));
    assert.equal(message?.emailId, fields.email_id);
    assert.equal(message.receivedAt, "2026-12-04T12:00:12.987Z");
    assert.deepEqual(message.to, ["compras+demo@obra.invalid"]);
    assert.deepEqual(message.cc, ["jefe@norte.invalid"]);
    assert.deepEqual(message.bcc, ["contadora@obra.invalid"]);
    assert.equal("received_for" in message || "subject" in message || "from" in message, false);
    assert.deepEqual(message.attachments, [{ id, filename: "Factura.pdf", contentType: "application/pdf", contentDisposition: "attachment", contentId: null }]);
  });

  it("preserves Bcc-only deliveries and optional disposition/filename", () => {
    const message = parseResendInboundEvent(encoded({ to: [], bcc: ["demo@obra.invalid"],
      attachments: [{ ...part, filename: null, content_disposition: null }] }));
    assert.deepEqual(message?.to, []);
    assert.deepEqual(message.cc, []);
    assert.equal(message.attachments[0]?.filename, null);
    assert.equal(message.attachments[0]?.contentDisposition, null);
  });

  it("rejects ambiguous recipient strings, invalid provider IDs, duplicate IDs and broken UTF-8", () => {
    for (const data of [{ cc: ["dos@obra.invalid, Jefe <uno@obra.invalid>"] }, { bcc: "demo@obra.invalid" },
      { to: ["demo@obra.invalid\r\nCc: alguien@otra.invalid"] }, { email_id: "../otra-ruta" },
      { attachments: [part, part] }, { created_at: "ayer" }, { created_at: "2026-02-30T10:00:00Z" }, { created_at: "2026-12-04T24:00:00Z" }]) {
      assert.throws(() => parseResendInboundEvent(encoded(data)), errorCode("INVALID_EVENT"));
    }
    assert.throws(() => parseResendInboundEvent(new Uint8Array([0xff])), errorCode("INVALID_EVENT"));
    assert.equal(parseResendInboundEvent(bytes('{"type":"email.sent"}')), null);
  });

  it("refuses the whole message above 20 eligible parts and excludes inline images from the count", () => {
    const items = Array.from({ length: 20 }, () => ({ ...part, id: randomUUID() }));
    assert.equal(parseResendInboundEvent(encoded({ attachments: [...items, { ...part, content_disposition: "inline" }] }))?.attachments.length, 20);
    assert.throws(() => parseResendInboundEvent(encoded({ attachments: [...items, part] })), errorCode("TOO_MANY_ATTACHMENTS"));
  });
});
