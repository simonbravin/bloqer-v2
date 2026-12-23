import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { DOCUMENT_INTAKE_MAX_BYTES } from "@bloqer/validators";
import { mediaDigest, normalizeWhatsAppInboundMessage } from "./whatsapp-inbound-message";
import { downloadInvoiceMedia } from "./whatsapp-invoice-media";

const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const sha256 = createHash("sha256").update(pdf).digest("hex");
const media = { mediaId: "987", sha256, mimeType: "application/pdf" };
const transport = { graphVersion: "v26.0", accessToken: "synthetic-test", phoneNumberId: "654" };
const info = { id: media.mediaId, sha256, mime_type: media.mimeType, file_size: pdf.length,
  url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=987", messaging_product: "whatsapp" };

test("only a canonical digest and supported signed descriptor survive normalization", () => {
  const base64 = Buffer.from(sha256, "hex").toString("base64");
  assert.equal(mediaDigest(base64), sha256);
  assert.equal(mediaDigest(sha256.toUpperCase()), sha256);
  for (const invalid of ["x", "q".repeat(43) + "=", true, {}, null, "" ]) assert.equal(mediaDigest(invalid), null);
  const input = { type: "document", from: "5491112345678", timestamp: "123", id: "wamid.example" };
  const descriptor = { id: "987", sha256: base64, mime_type: media.mimeType, url: "https://example.invalid", caption: "private words" };
  function normalize(patch: object) {
    const result = normalizeWhatsAppInboundMessage({ ...input, document: { ...descriptor, ...patch } }, { wabaId: "123", phoneNumberId: "456" });
    assert.ok(result.kind === "message");
    assert.doesNotMatch(JSON.stringify(result), /private words|example.invalid/);
    return result.message;
  }
  assert.deepEqual(normalize({}).media, media);
  assert.notEqual(normalize({}).payloadHash, normalize({ id: "123" }).payloadHash);
  for (const patch of [{ id: "../123" }, { mime_type: "text/html" }, { sha256: "123" }]) assert.equal(normalize(patch).media, undefined);
});

test("metadata cannot redirect the bearer or substitute another file or recipient", async t => {
  let patch: object = {};
  const mock = t.mock.method(globalThis, "fetch", async (url: URL, options: RequestInit) => {
    assert.equal(String(url), "https://graph.facebook.com/v26.0/987?phone_number_id=654");
    assert.equal(options.redirect, "error");
    return Response.json({ ...info, ...patch });
  });
  for (patch of [{ id: "123" }, { mime_type: "image/png" }, { sha256: "0".repeat(64) }, { file_size: "5e2" },
      { file_size: DOCUMENT_INTAKE_MAX_BYTES + 1 }, { messaging_product: "other" }, { url: "https://example.invalid" },
      { url: info.url.replace("https:", "http:") }, { url: info.url.replace("987", "456") },
      { url: info.url.replace("lookaside", "test@lookaside") }, { url: info.url.replace(".com/", ".com:8080/") }]) {
    const before = mock.mock.callCount();
    assert.equal(await downloadInvoiceMedia(media, transport), null);
    assert.equal(mock.mock.callCount(), before + 1);
  }
});

test("media is bounded while streaming, verified by content and hash, and transient errors stay private", async t => {
  let bytes = pdf;
  let meta = info;
  let status = 200;
  t.mock.method(globalThis, "fetch", async (url: URL) => url.host === "graph.facebook.com"
    ? Response.json(meta) : new Response(new Uint8Array(bytes), { status }));
  assert.deepEqual(await downloadInvoiceMedia(media, transport), pdf);
  bytes = Buffer.concat([pdf, pdf]);
  assert.equal(await downloadInvoiceMedia(media, transport), null);
  bytes = Buffer.alloc(pdf.length, 97);
  assert.equal(await downloadInvoiceMedia(media, transport), null);
  meta = { ...info, sha256: createHash("sha256").update(bytes).digest("hex") };
  assert.equal(await downloadInvoiceMedia({ ...media, sha256: meta.sha256 }, transport), null);
  status = 302;
  meta = info;
  assert.equal(await downloadInvoiceMedia(media, transport), null);
  status = 503;
  await assert.rejects(downloadInvoiceMedia(media, transport), { message: "No se pudo recibir el archivo de WhatsApp." });
});
