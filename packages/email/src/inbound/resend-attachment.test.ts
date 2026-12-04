import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { downloadResendInboundAttachment } from "./resend-attachment";
import { ResendInboundError, type ResendInboundAttachment } from "./resend-event";

const emailId = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
const part: ResendInboundAttachment = { id, filename: "Factura original.pdf", contentType: "application/pdf", contentDisposition: "attachment", contentId: null };
const pdf = Buffer.from("%PDF-1.7\nOriginal sintético\n%%EOF");
const api = `https://api.resend.com/emails/receiving/${emailId}/attachments/${id}`;
const objectUrl = "https://objects.provider.example/original?signature=demo-only";
const key = "re_fixture_only";
const limit = 3 * 1024 * 1024;
const unavailable = (err: unknown) => err instanceof ResendInboundError && err.code === "PROVIDER_UNAVAILABLE" && err.retryable &&
  !err.message.includes(key) && !err.message.includes("signature");
const metadata = (data: Record<string, unknown> = {}) => Response.json({
  object: "attachment", id, content_type: "application/pdf", content_disposition: "attachment", content_id: null,
  filename: part.filename, size: pdf.length, download_url: objectUrl, ...data,
});

function fixture(responses: Array<() => Response>) {
  const calls: Array<{ url: string; options: RequestInit }> = [];
  const fetchImpl: typeof fetch = async (url, options) => {
    calls.push({ url: String(url), options: options ?? {} });
    const next = responses.shift();
    assert.ok(next, "unexpected provider request");
    return next();
  };
  return { calls, options: { apiKey: key, fetchImpl } };
}

describe("Resend original attachments", () => {
  it("retrieves the URL by provider IDs and sends credentials only to the fixed API", async () => {
    const f = fixture([metadata, () => new Response(pdf)]);
    const result = await downloadResendInboundAttachment(emailId, part, f.options);
    assert.ok(result);
    assert.deepEqual(Buffer.from(result.bytes), pdf);
    assert.equal(result.fileName, part.filename);
    assert.equal(result.mimeType, "application/pdf");
    assert.deepEqual(f.calls.map(call => call.url), [api, objectUrl]);
    assert.equal(new Headers(f.calls[0]!.options.headers).get("authorization"), "Bearer " + key);
    assert.equal(f.calls[1]!.options.headers, undefined);
    assert.ok(f.calls.every(call => call.options.redirect === "error" && call.options.credentials === "omit"));
  });

  it("checks PNG, JPEG and WebP signatures and supports nameless originals", async () => {
    const cases = [
      ["image/png", Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), "png"],
      ["image/jpeg", Buffer.from([0xff,0xd8,0xff,0xe0]), "jpg"],
      ["image/webp", Buffer.from("RIFF0000WEBPVP8 "), "webp"],
    ] as const;
    for (const [mime, bytes, ext] of cases) {
      const f = fixture([() => metadata({ content_type: mime, filename: null, size: bytes.length }), () => new Response(bytes)]);
      const result = await downloadResendInboundAttachment(emailId, { ...part, filename: null, contentType: mime }, f.options);
      assert.ok(result);
      assert.equal(result.fileName, `adjunto-${id}.${ext}`);
      assert.deepEqual(Buffer.from(result.bytes), bytes);
    }
    const pngDeclaredAsPdf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const other = fixture([() => metadata({ size: pngDeclaredAsPdf.length }), () => new Response(pngDeclaredAsPdf)]);
    assert.equal(await downloadResendInboundAttachment(emailId, part, other.options), null);
  });

  it("skips known oversized, unsupported and inline parts before fetching any original", async () => {
    for (const invalid of [{ size: 0 }, { size: limit + 1 }, { content_type: "application/zip" }, { content_type: "image/png" },
      { content_disposition: "inline" }, { content_disposition: null, content_id: "logo" }]) {
      const f = fixture([() => metadata(invalid)]);
      assert.equal(await downloadResendInboundAttachment(emailId, part, f.options), null);
      assert.equal(f.calls.length, 1);
    }
  });

  it("enforces byte limits even when the CDN omits or misstates Content-Length", async () => {
    for (const headers of [new Headers(), new Headers({ "Content-Length": String(pdf.length) })]) {
      let cancelled = false;
      let chunks = 0;
      const f = fixture([metadata, () => new Response(new ReadableStream<Uint8Array>({
        pull(controller) { chunks++; controller.enqueue(Buffer.alloc(1024 * 1024)); },
        cancel() { cancelled = true; },
      }), { headers })]);
      assert.equal(await downloadResendInboundAttachment(emailId, part, f.options), null);
      assert.equal(cancelled, true);
      assert.ok(chunks <= 5, "the stream stops at the first over-limit chunk");
    }
    const exact = Buffer.alloc(limit, 0x20);
    pdf.copy(exact);
    const f = fixture([() => metadata({ size: limit }), () => new Response(exact)]);
    assert.equal((await downloadResendInboundAttachment(emailId, part, f.options))?.bytes.length, limit);
  });

  it("never follows an API/CDN redirect and rejects unsafe object locations", async () => {
    for (const invalid of ["http://files.provider.example/file", "https://localhost/file",
      "https://127.0.0.1/file", "https://user:password@files.provider.example/file"]) {
      const f = fixture([() => metadata({ download_url: invalid })]);
      await assert.rejects(downloadResendInboundAttachment(emailId, part, f.options), unavailable);
      assert.equal(f.calls.length, 1);
    }
    for (const sequence of [[() => Response.redirect(objectUrl)], [metadata, () => Response.redirect("https://other.invalid/next")]]) {
      const f = fixture(sequence);
      await assert.rejects(downloadResendInboundAttachment(emailId, part, f.options), unavailable);
      assert.equal(f.calls.some(c => c.url.includes("other.invalid")), false);
    }
  });

  it("propagates an unavailable, truncated or inconsistent provider response and fetches a fresh URL on retry", async () => {
    for (const responses of [[() => new Response(null, { status: 429 })], [metadata, () => new Response(null, { status: 503 })],
      [() => metadata({ id: emailId })], [metadata, () => new Response("%PDF")]]) {
      await assert.rejects(downloadResendInboundAttachment(emailId, part, fixture(responses).options), unavailable);
    }
    const newUrl = "https://objects.provider.example/renewed?signature=fresh";
    const f = fixture([metadata, () => new Response(null, { status: 403 }), () => metadata({ download_url: newUrl }), () => new Response(pdf)]);
    await assert.rejects(downloadResendInboundAttachment(emailId, part, f.options), unavailable);
    assert.ok(await downloadResendInboundAttachment(emailId, part, f.options));
    assert.deepEqual(f.calls.map(call => call.url), [api, objectUrl, api, newUrl]);
  });
});
