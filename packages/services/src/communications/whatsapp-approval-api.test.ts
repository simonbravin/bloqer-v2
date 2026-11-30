import assert from "node:assert/strict";
import { it } from "node:test";
import { buildWhatsAppApprovalLink, fetchWhatsAppApprovalTemplate, parseWhatsAppApprovalTemplate } from "./whatsapp-approval-api";
import { renderWhatsAppTemplateText } from "./whatsapp-purchase-order-api";

const projectId = "a0000010-0000-4000-8000-000000000010", orderId = "a0000020-0000-4000-8000-000000000020";
const link = buildWhatsAppApprovalLink("https://bloqer.example", projectId, orderId)!;
const raw = () => ({ id: "12345", name: "approval", language: "es_AR", status: "APPROVED", parameter_format: "POSITIONAL", components: [
  { type: "BODY", text: "Revisá {{1}} de {{2}}." }, { type: "FOOTER", text: "Abrí Bloqer para decidir." },
  { type: "BUTTONS", buttons: [{ type: "URL", text: "Revisar OC", url: link.templateUrl }] },
] });

it("builds only an HTTPS authenticated app route from UUIDs, without client redirects or tokens", () => {
  assert.equal(link.actionUrl, `https://bloqer.example/proyectos/${projectId}/ordenes-compra/${orderId}`);
  assert.equal(link.suffix, `${projectId}/ordenes-compra/${orderId}`);
  for (const base of [null, "http://bloqer.example", "https://user:pass@bloqer.example", "https://bloqer.example/?next=evil", "//evil.example", "https://bloqer.example/path", "https://bloqer.example#fragment"]) assert.equal(buildWhatsAppApprovalLink(base, projectId, orderId), null);
  assert.equal(buildWhatsAppApprovalLink("https://bloqer.example", "../", orderId), null);
});
it("preserves the approved body, footer and single dynamic button in the preview", () => {
  const template = parseWhatsAppApprovalTemplate(raw(), "approval", "es_AR", link.templateUrl);
  assert.ok(template); assert.equal(template.button.text, "Revisar OC");
  assert.equal(renderWhatsAppTemplateText(template, ["OC-001", "$& Compras"]), "Revisá OC-001 de $& Compras.");
  assert.equal(renderWhatsAppTemplateText(template, ["OC-001"]), null);
});
it("rejects unapproved, foreign, hidden and unsupported template components", () => {
  for (const override of [{ status: "PAUSED" }, { language: "en_US" }, { parameter_format: "NAMED" }, { name: "other" }]) assert.equal(parseWhatsAppApprovalTemplate({ ...raw(), ...override }, "approval", "es_AR", link.templateUrl), null);
  for (const url of ["https://evil.example/proyectos/{{1}}", `${link.templateUrl}?token=secret`, "https://bloqer.example/login?next={{1}}", "https://bloqer.example/proyectos/fixed"]) {
    const value = raw(); value.components[2]!.buttons![0]!.url = url;
    assert.equal(parseWhatsAppApprovalTemplate(value, "approval", "es_AR", link.templateUrl), null);
  }
  for (const extra of [{ type: "HEADER", format: "TEXT", text: "Hidden" }, { type: "BODY", text: "Duplicate" }]) assert.equal(parseWhatsAppApprovalTemplate({ ...raw(), components: [...raw().components, extra] }, "approval", "es_AR", link.templateUrl), null);
  const multiple = raw(); multiple.components[2]!.buttons!.push({ type: "URL", text: "Other", url: link.templateUrl });
  assert.equal(parseWhatsAppApprovalTemplate(multiple, "approval", "es_AR", link.templateUrl), null);
  const sparse = raw(); sparse.components[0]!.text = "{{2}}";
  assert.equal(parseWhatsAppApprovalTemplate(sparse, "approval", "es_AR", link.templateUrl), null);
});
it("uses the shared bounded lookup without sending a message", async () => {
  let calls = 0;
  const template = await fetchWhatsAppApprovalTemplate("approval", "es_AR", link.templateUrl, { graphVersion: "v26.0", wabaId: "123", phoneNumberId: "456", accessToken: "synthetic" }, (async (url, options) => {
    calls++; assert.match(String(url), /^https:\/\/graph.facebook.com\/v26\.0\/123\/message_templates\?/);
    assert.equal(options?.method, undefined); assert.equal(options?.redirect, "error");
    return Response.json({ data: [raw()] });
  }) as typeof fetch);
  assert.equal(calls, 1); assert.equal(template?.button.url, link.templateUrl);
});
