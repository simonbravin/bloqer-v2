import { isIP } from "node:net";
import { attachmentFromRecord, objectRecord, providerId, ResendInboundError, type ResendInboundAttachment } from "./resend-event";

type DownloadOptions = { apiKey: string; fetchImpl?: typeof fetch; signal?: AbortSignal };
type MimeType = ResendInboundAttachment["contentType"];
type Original = { bytes: Uint8Array; fileName: string; mimeType: MimeType };

const MAX_ORIGINAL_BYTES = 3 * 1024 * 1024;
const MAX_METADATA_BYTES = 64 * 1024;
const EXTENSIONS: Record<MimeType, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const providerUnavailable = () => new ResendInboundError("PROVIDER_UNAVAILABLE");

function downloadUrl(raw: unknown): URL {
  if (typeof raw !== "string") throw providerUnavailable();
  const url = new URL(raw);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  // Resend returns a short-lived HTTPS object URL. The API does not guarantee a fixed CDN hostname.
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash || !host.includes(".") ||
    /(?:^|\.)(?:localhost|local|internal|localdomain)$/.test(host) || host.includes(":") || isIP(host)) {
    throw providerUnavailable();
  }
  return url;
}

async function cancel(response: Response) {
  await response.body?.cancel().catch(() => undefined);
}

async function request(url: URL, fetchImpl: typeof fetch, signal: AbortSignal, apiKey?: string): Promise<Response> {
  const init = {
    method: "GET", signal, redirect: "error", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
    ...(apiKey && { headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" } }),
  } as const;
  const response = await fetchImpl(url, init);
  if (response.status !== 200 || response.redirected || !response.body) {
    await cancel(response);
    throw providerUnavailable();
  }
  return response;
}

/** Refuse an oversized body before reading it, or stop as soon as the streamed bytes exceed the limit. */
async function readBounded(response: Response, limit: number): Promise<Buffer | null> {
  const length = response.headers.get("content-length");
  if (length !== null && /^\d+$/.test(length) && Number(length) > limit) {
    await cancel(response);
    return null;
  }
  const reader = response.body!.getReader();
  let size = 0;
  // Retain at most one byte buffer even when a provider streams many tiny chunks.
  let bytes = Buffer.alloc(Math.min(16 * 1024, limit));
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const nextSize = size + value.byteLength;
      if (nextSize > limit) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      if (nextSize > bytes.length) {
        const expanded = Buffer.alloc(Math.min(limit, Math.max(nextSize, bytes.length * 2)));
        bytes.copy(expanded, 0, 0, size);
        bytes = expanded;
      }
      bytes.set(value, size);
      size = nextSize;
    }
    return bytes.subarray(0, size);
  } finally { reader.releaseLock(); }
}

function matchesType(bytes: Buffer, mime: MimeType): boolean {
  switch (mime) {
    case "application/pdf": return bytes.subarray(0, 5).equals(Buffer.from("%PDF-"));
    case "image/jpeg": return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/png": return bytes.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
    case "image/webp": return bytes.subarray(0, 4).equals(Buffer.from("RIFF")) && bytes.subarray(8, 12).equals(Buffer.from("WEBP"));
  }
}

function originalFileName(part: ResendInboundAttachment): string {
  const name = part.filename?.split(/[\\/]/).pop()?.trim();
  if (!name || name === "." || name === ".." || /[\x00-\x1f\x7f]/.test(name) || name.length > 500) {
    return "adjunto-" + part.id + "." + EXTENSIONS[part.contentType];
  }
  return name;
}

/** Retrieve one immutable attachment by the provider IDs; no attachment listing/pagination is needed. */
export async function downloadResendInboundAttachment(emailId: string, attachment: ResendInboundAttachment, options: DownloadOptions): Promise<Original | null> {
  if (!providerId(emailId) || !providerId(attachment.id)) throw new ResendInboundError("INVALID_EVENT");
  const declared = attachmentFromRecord({
    id: attachment.id, filename: attachment.filename, content_type: attachment.contentType,
    content_disposition: attachment.contentDisposition, content_id: attachment.contentId,
  });
  if (!declared) return null;
  if (!options.apiKey.trim() || /[\r\n]/.test(options.apiKey)) throw providerUnavailable();
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(15_000);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  try {
    const metaUrl = new URL(`https://api.resend.com/emails/receiving/${emailId}/attachments/${attachment.id}`);
    const metaResponse = await request(metaUrl, fetchImpl, signal, options.apiKey);
    const body = await readBounded(metaResponse, MAX_METADATA_BYTES);
    if (!body) throw providerUnavailable();
    const meta: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    if (!objectRecord(meta) || meta.object !== "attachment" || !providerId(meta.id) || meta.id.toLowerCase() !== attachment.id.toLowerCase()) {
      throw providerUnavailable();
    }
    const candidate = attachmentFromRecord(meta);
    if (!candidate) return null;
    if (candidate.contentType !== declared.contentType) return null;
    if (typeof meta.size !== "number" || !Number.isSafeInteger(meta.size) || meta.size < 0) {
      throw providerUnavailable();
    }
    if (meta.size === 0 || meta.size > MAX_ORIGINAL_BYTES) return null;
    const originalResponse = await request(downloadUrl(meta.download_url), fetchImpl, signal);
    const bytes = await readBounded(originalResponse, MAX_ORIGINAL_BYTES);
    if (!bytes) return null;
    if (bytes.length !== meta.size) throw providerUnavailable();
    if (!matchesType(bytes, candidate.contentType)) return null;
    return { bytes, fileName: originalFileName({ ...candidate, filename: candidate.filename ?? attachment.filename }), mimeType: candidate.contentType };
  } catch {
    // Do not surface provider responses, signed URLs, fetch exceptions, or credentials to handlers/logs.
    throw providerUnavailable();
  }
}
