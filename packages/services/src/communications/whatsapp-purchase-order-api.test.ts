import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchWhatsAppDocumentTemplate, parseWhatsAppDocumentTemplate, renderWhatsAppTemplateText, uploadWhatsAppPdf } from "./whatsapp-purchase-order-api";

const connection = { graphVersion: "v26.0", phoneNumberId: "123", wabaId: "456", accessToken: "synthetic-token" };
const template = { id: "789", name: "oc_proveedor", language: "es_AR", status: "APPROVED", parameter_format: "POSITIONAL", components: [{ type: "HEADER", format: "DOCUMENT" }, { type: "BODY", text: "Hola {{1}}, adjuntamos {{2}}. {{1}}" }, { type: "FOOTER", text: "Solicitá la baja a la empresa." }] };
test("approved document template preview preserves exact values and repeated parameters", () => {
  const parsed = parseWhatsAppDocumentTemplate(template, template.name, template.language); assert.ok(parsed);
  assert.equal(parsed.parameterCount, 2);
  assert.equal(renderWhatsAppTemplateText(parsed, ["Proveedor $&", "OC-001"]), "Hola Proveedor $&, adjuntamos OC-001. Proveedor $&");
  assert.equal(renderWhatsAppTemplateText(parsed, ["Proveedor"]), null);
  assert.equal(renderWhatsAppTemplateText(parsed, ["Proveedor\n", "OC"]), null);
});
test("rejects unapproved, named, unsupported, missing and ambiguous components", () => {
  for (const patch of [
    { status: "PAUSED" }, { language: "en_US" }, { name: "other" }, { parameter_format: "NAMED" },
    { components: [...template.components, { type: "BUTTONS", buttons: [] }] },
    { components: [template.components[0], { type: "BODY", text: "{{2}}" }] },
    { components: [template.components[0], { type: "BODY", text: "{{name}}" }] },
    { components: [template.components[0], template.components[1], template.components[1]] },
    { components: [{ type: "HEADER", format: "IMAGE" }, template.components[1]] },
  ]) assert.equal(parseWhatsAppDocumentTemplate({ ...template, ...patch }, template.name, template.language), null);
});
test("exact lookup scans safe cursor pages and never follows provider next URL", async () => {
  let calls = 0;
  const transport = (async (url: string, init: RequestInit & { cache?: string }) => {
    calls++; assert.ok(url.startsWith("https://graph.facebook.com/v26.0/456/message_templates?"));
    assert.equal(init.redirect, "error"); assert.equal(init.cache, "no-store");
    assert.equal((init.headers as Record<string, string>).Authorization, "Bearer synthetic-token");
    return Response.json(calls === 1 ? { data: [{ ...template, language: "en_US" }], paging: { next: "https://evil.invalid", cursors: { after: "cursor+one" } } } : { data: [template] });
  }) as typeof fetch;
  assert.equal((await fetchWhatsAppDocumentTemplate(template.name, template.language, connection, transport))?.id, "789"); assert.equal(calls, 2);
});
test("duplicate template, oversized response and provider errors fail closed", async () => {
  for (const response of [Response.json({ data: [template, template] }), new Response("x".repeat(65537)), Response.json({ error: { message: "secret" } }, { status: 401 })]) {
    assert.equal(await fetchWhatsAppDocumentTemplate(template.name, template.language, connection, (async () => response) as typeof fetch), null);
  }
});
test("private PDF upload sends multipart bytes once with no public URL", async () => {
  let calls = 0;
  const bytes = Buffer.from("%PDF-synthetic");
  const transport = (async (url: string, init: RequestInit) => {
    calls++; assert.equal(url, "https://graph.facebook.com/v26.0/123/media"); assert.equal(init.method, "POST"); assert.equal(init.redirect, "error");
    const body = init.body as FormData;
    assert.equal(body.get("messaging_product"), "whatsapp"); assert.equal(body.get("type"), "application/pdf");
    const file = body.get("file") as File; assert.equal(file.name, "OC.pdf"); assert.equal(file.type, "application/pdf");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
    return Response.json({ id: "987" });
  }) as typeof fetch;
  assert.equal(await uploadWhatsAppPdf(bytes, "OC.pdf", connection, transport), "987"); assert.equal(calls, 1);
});
test("media rejects invalid bytes, configuration and uncertain upload results without retry", async () => {
  let calls = 0; const transport = (async () => { calls++; throw new Error("secret"); }) as typeof fetch;
  assert.equal(await uploadWhatsAppPdf(Buffer.from("%PDF-test"), "../OC.pdf", connection, transport), null);
  assert.equal(await uploadWhatsAppPdf(Buffer.from("invalid"), "OC.pdf", connection, transport), null);
  assert.equal(calls, 0);
  assert.equal(await uploadWhatsAppPdf(Buffer.from("%PDF-test"), "OC.pdf", connection, transport), null); assert.equal(calls, 1);
});
