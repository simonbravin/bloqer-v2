import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { decryptWhatsAppCredential, encryptWhatsAppCredential } from "./whatsapp-credentials";
import { summarizeWhatsAppEvents } from "./whatsapp-delivery-policy";
import { verifyWhatsAppAccount } from "./whatsapp-account-api";

const scope = { tenantId: "tenant-a", companyId: "company-a", id: "connection-a" };
const ring = { current: "k1", keys: { k1: randomBytes(32).toString("hex") } };
test("credentials bind tenant, company and connection and use a fresh authenticated nonce", () => {
  const first = encryptWhatsAppCredential("synthetic-token", scope, ring), second = encryptWhatsAppCredential("synthetic-token", scope, ring);
  assert.notEqual(first.accessTokenCiphertext, second.accessTokenCiphertext);
  assert.ok(!first.accessTokenCiphertext.includes("synthetic-token"));
  assert.equal(decryptWhatsAppCredential({ ...scope, ...first }, ring), "synthetic-token");
  for (const key of ["tenantId", "companyId", "id"]) assert.throws(() => decryptWhatsAppCredential({ ...scope, ...first, [key]: "other" }, ring), /unavailable/);
  const parts = first.accessTokenCiphertext.split("."); parts[2] = Buffer.alloc(16).toString("base64url");
  assert.throws(() => decryptWhatsAppCredential({ ...scope, ...first, accessTokenCiphertext: parts.join(".") }, ring), /unavailable/);
});
test("key rotation reads old keys, writes current, and has no plaintext or missing-key fallback", () => {
  const old = encryptWhatsAppCredential("synthetic-token", scope, ring);
  const next = { current: "k2", keys: { ...ring.keys, k2: randomBytes(32).toString("hex") } };
  assert.equal(decryptWhatsAppCredential({ ...scope, ...old }, next), "synthetic-token");
  assert.equal(encryptWhatsAppCredential("new-token", scope, next).credentialKeyVersion, "k2");
  assert.throws(() => decryptWhatsAppCredential({ ...scope, ...old }, { current: "k2", keys: { k2: next.keys.k2 } }), /unavailable/);
  assert.throws(() => decryptWhatsAppCredential({ ...scope, credentialKeyVersion: null, accessTokenCiphertext: null }, ring), /unavailable/);
});
test("out-of-order status summaries never regress or fabricate delivery dates", () => {
  const events = [{ providerStatus: "read", occurredAt: new Date("2026-01-01T10:00:00Z") }, { providerStatus: "sent", occurredAt: new Date("2026-01-01T10:01:00Z") }, { providerStatus: "failed", occurredAt: new Date("2026-01-01T10:02:00Z") }];
  const result = summarizeWhatsAppEvents(events);
  assert.equal(result.progress, "read"); assert.equal(result.deliveredAt, null); assert.equal(result.requiresReview, true);
  assert.deepEqual(result, summarizeWhatsAppEvents([...events].reverse()));
});
test("account verification scopes to WABA, requires connected number and never follows arbitrary pagination URLs", async () => {
  const connection = { graphVersion: "v26.0", phoneNumberId: "1001", accessToken: "synthetic" };
  const calls: string[] = [];
  const transport = (async (url: string, init: RequestInit & { cache?: string }) => {
    calls.push(url); assert.equal(init.redirect, "error"); assert.equal(init.cache, "no-store"); assert.ok(!url.includes("synthetic"));
    return Response.json(calls.length === 1 ? { data: [], paging: { next: "https://evil.invalid/steal", cursors: { after: "cursor" } } } : { data: [{ id: "1001", display_phone_number: "+54 9 1112345678", status: "CONNECTED" }] });
  }) as typeof fetch;
  assert.deepEqual(await verifyWhatsAppAccount("2001", connection, transport), { displayPhoneNumber: "+54 9 1112345678" });
  assert.equal(calls.length, 2); assert.ok(calls.every(url => url.startsWith("https://graph.facebook.com/v26.0/2001/phone_numbers?")));
  for (const data of [{ data: [{ id: "other", status: "CONNECTED" }] }, { data: [{ id: "1001", display_phone_number: "+5491112345678", status: "PENDING" }] }, { error: { message: "secret" } }]) {
    assert.equal(await verifyWhatsAppAccount("2001", connection, (async () => Response.json(data)) as typeof fetch), null);
  }
});
