import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import type { InboundEmailEnv } from "@bloqer/config";
import { handleDocumentIntakeEmailWebhook } from "./document-intake-email-webhook-http";

const secret = randomBytes(32);
const alias = "documentos@demo.example.invalid";
const config: InboundEmailEnv = {
  signingSecret: "whsec_" + secret.toString("base64"),
  apiKey: "synthetic",
  routes: [alias, "otro@demo.example.invalid"].map(address => ({
    address, tenantId: randomUUID(), companyId: randomUUID(), actorUserId: randomUUID(),
  })),
};
const endpoint = "https://example.invalid/api/integrations/document-intake/email";
const dependencies = {
  getConfig: () => config,
  fetchImpl: async () => { throw new Error("This event should never require a provider download"); },
};

function delivery(body: string, key = secret): Request {
  const id = randomUUID();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", key).update([id, timestamp, body].join(".")).digest("base64");
  return new Request(endpoint, {
    method: "POST", body, headers: { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": "v1," + signature },
  });
}

function received(to: string[], cc: string[] = [], count = 1): string {
  const now = new Date().toISOString();
  return JSON.stringify({ type: "email.received", created_at: now, data: {
    email_id: randomUUID(), message_id: "<demo@example.invalid>", created_at: now, from: "demo@example.invalid",
    to, cc, bcc: [], subject: "Comprobante demo",
    attachments: Array.from({ length: count }, () => ({
      id: randomUUID(), filename: "original.pdf", content_type: "application/pdf", content_disposition: "attachment",
    })),
  } });
}

test("an inactive receiver returns before reading the event, and only POST is supported", async () => {
  const req = delivery(received([alias]));
  assert.equal((await handleDocumentIntakeEmailWebhook(req, { getConfig: () => null })).status, 404);
  assert.equal(req.bodyUsed, false);
  assert.equal((await handleDocumentIntakeEmailWebhook(new Request(endpoint), dependencies)).status, 405);
});

test("the receiver checks the raw signed body before interpreting provider metadata", async () => {
  assert.equal((await handleDocumentIntakeEmailWebhook(delivery("incompleto", randomBytes(32)), dependencies)).status, 401);
  assert.equal((await handleDocumentIntakeEmailWebhook(delivery("incompleto"), dependencies)).status, 400);
  const oversized = " ".repeat(256 * 1024 + 1);
  assert.equal((await handleDocumentIntakeEmailWebhook(delivery(oversized), dependencies)).status, 413);
  assert.equal((await handleDocumentIntakeEmailWebhook(delivery(received([alias], [], 21)), dependencies)).status, 422);
});

test("unrelated events, empty deliveries and ambiguous recipients create no intake", async () => {
  for (const body of [
    JSON.stringify({ type: "email.delivered" }), received([alias], [], 0), received(["sin-ruta@example.invalid"]),
    received(["sin-ruta@example.invalid"], [alias]), received([alias], [config.routes[1]!.address]),
  ]) {
    const response = await handleDocumentIntakeEmailWebhook(delivery(body), dependencies);
    assert.equal(response.status, 204);
    assert.equal(await response.text(), "");
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});
