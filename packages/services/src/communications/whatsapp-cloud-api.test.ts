import assert from "node:assert/strict";
import { test } from "node:test";
import { buildWhatsAppTemplatePayload, sendWhatsAppTemplate, type WhatsAppTemplateInput } from "./whatsapp-cloud-api";

const input: WhatsAppTemplateInput = {
  to: "5492615550100", templateName: "bloqer_purchase_order", language: "es_AR",
  bodyParameters: ["Empresa de prueba", "OC-001"], document: { mediaId: "123456", filename: "OC-001.pdf" },
  callbackToken: "00000000-0000-4000-8000-000000000001",
};
// Version and credentials are fixtures, not a claim about a configured Meta app.
const connection = { graphVersion: "v26.0", phoneNumberId: "1234567", accessToken: "synthetic-token" };
const accepted = { messaging_product: "whatsapp", messages: [{ id: "wamid.synthetic=", message_status: "accepted" }] };

test("one explicit template POST carries only approved fields and reports acceptance, not delivery", async () => {
  let calls = 0;
  const transport: typeof fetch = async (url, options) => {
    calls += 1;
    assert.equal(url, "https://graph.facebook.com/v26.0/1234567/messages");
    assert.equal(options?.method, "POST");
    assert.equal(options?.redirect, "error");
    assert.equal(new Headers(options?.headers).get("Authorization"), "Bearer synthetic-token");
    assert.ok(options?.signal);
    const body = JSON.parse(String(options?.body));
    assert.equal(body.biz_opaque_callback_data, input.callbackToken);
    assert.deepEqual(body.template.components, [
      { type: "header", parameters: [{ type: "document", document: { id: "123456", filename: "OC-001.pdf" } }] },
      { type: "body", parameters: [{ type: "text", text: "Empresa de prueba" }, { type: "text", text: "OC-001" }] },
    ]);
    assert.equal(body.tenantId, undefined);
    return Response.json(accepted);
  };
  assert.deepEqual(await sendWhatsAppTemplate({ ...input, tenantId: "untrusted-extra" } as WhatsAppTemplateInput, connection, transport), {
    kind: "accepted", messageId: "wamid.synthetic=",
  });
  assert.equal(calls, 1);
});

test("approval template supports a dynamic URL suffix without permitting arbitrary request properties", () => {
  const body = buildWhatsAppTemplatePayload({ ...input, document: undefined, bodyParameters: [], urlButton: { index: 0, value: "proyectos/fixture/ordenes-compra/fixture" } });
  assert.ok(body);
  assert.deepEqual((body.template as Record<string, unknown>).components, [
    { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "proyectos/fixture/ordenes-compra/fixture" }] },
  ]);
});

test("invalid addresses, template data and configuration never call transport", async () => {
  let calls = 0;
  const transport: typeof fetch = async () => { calls += 1; throw new Error("must not run"); };
  const invalidInputs: WhatsAppTemplateInput[] = [
    { ...input, to: "+54 9 261 5550100" }, { ...input, to: "" },
    { ...input, language: "../../token" }, { ...input, templateName: "wrong/name" },
    { ...input, callbackToken: "tenant-123-user-456" },
    { ...input, document: { mediaId: "https://private.example/document", filename: "file.pdf" } },
    { ...input, document: { mediaId: "123", filename: "../file.pdf" } },
    { ...input, document: { mediaId: "123", filename: "file.pdf\nsecret" } },
    { ...input, urlButton: { index: -1, value: "path" } },
    { ...input, bodyParameters: [""] },
    { ...input, bodyParameters: Array.from({ length: 20 }, () => "á".repeat(4096)) },
  ];
  for (const value of invalidInputs) assert.deepEqual(await sendWhatsAppTemplate(value, connection, transport), { kind: "not_sent", reason: "invalid_input" });
  for (const config of [
    { ...connection, graphVersion: "v26.0/../../" }, { ...connection, phoneNumberId: "1?access_token=bad" },
    { ...connection, accessToken: "" }, { ...connection, accessToken: "token\r\nOther: value" },
  ]) assert.deepEqual(await sendWhatsAppTemplate(input, config, transport), { kind: "not_sent", reason: "invalid_configuration" });
  assert.equal(calls, 0);
});

for (const status of [400, 401, 403, 429]) {
  test(`explicit Graph rejection ${status} preserves a safe code, with no retry or secret exposure`, async () => {
    let calls = 0;
    const transport: typeof fetch = async () => { calls += 1; return Response.json({ error: { code: 190, message: "synthetic-token recipient=5492615550100" } }, { status }); };
    assert.deepEqual(await sendWhatsAppTemplate(input, connection, transport), { kind: "rejected", httpStatus: status, errorCode: 190 });
    assert.equal(calls, 1);
  });
}

for (const [label, response] of [
  ["missing confirmation", () => Response.json({ messaging_product: "whatsapp", messages: [] })],
  ["multiple IDs", () => Response.json({ messaging_product: "whatsapp", messages: [...accepted.messages, ...accepted.messages] })],
  ["invalid ID", () => Response.json({ messaging_product: "whatsapp", messages: [{ id: "not-a-wamid" }] })],
  ["conflicting error", () => Response.json({ ...accepted, error: { code: 190 } })],
  ["malformed JSON", () => new Response("secret-invalid-json", { status: 200 })],
  ["unstructured rejection", () => new Response("secret-proxy-error", { status: 403 })],
  ["timeout response", () => Response.json({ error: { code: 1 } }, { status: 408 })],
  ["server failure", () => Response.json({ error: { code: 1 } }, { status: 500 })],
  ["redirect", () => new Response(null, { status: 302, headers: { location: "https://untrusted.example" } })],
] as const) {
  test(`${label} remains unconfirmed and is never resent`, async () => {
    let calls = 0;
    const result = await sendWhatsAppTemplate(input, connection, async () => { calls += 1; return response(); });
    assert.equal(result.kind, "unconfirmed");
    assert.equal(calls, 1);
    assert.doesNotMatch(JSON.stringify(result), /secret|token|untrusted|549261/);
  });
}

test("network loss cannot be mistaken for rejection and never leaks exception details", async () => {
  let calls = 0;
  const result = await sendWhatsAppTemplate(input, connection, async () => { calls += 1; throw new Error("synthetic-token accepted before disconnect"); });
  assert.deepEqual(result, { kind: "unconfirmed", reason: "transport" });
  assert.equal(calls, 1);
});

test("response bytes are bounded and the oversized stream is cancelled", async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(64 * 1024 + 1)); },
    cancel() { cancelled = true; },
  });
  const result = await sendWhatsAppTemplate(input, connection, async () => new Response(stream));
  assert.equal(result.kind, "unconfirmed");
  assert.equal(cancelled, true);
});
