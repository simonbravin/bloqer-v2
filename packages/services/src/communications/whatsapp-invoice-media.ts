import { createHash } from "node:crypto";
import { DOCUMENT_INTAKE_MAX_BYTES } from "@bloqer/validators";
import { assertUploadContentMatchesDeclaredMime } from "../documents/sniff-upload-content";
import { mediaDigest, type WhatsAppMedia } from "./whatsapp-inbound-message";

type Transport = { accessToken: string; phoneNumberId: string; graphVersion: string };
class RejectedMedia extends Error {}

async function readBounded(url: URL, transport: Transport, limit: number, signal: AbortSignal) {
  const options = {
    headers: { Authorization: "Bearer " + transport.accessToken }, cache: "no-store", redirect: "error", signal,
  } as const;
  const response = await fetch(url, options);
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    if (response.status >= 300 && response.status < 400) throw new RejectedMedia();
    throw new Error("Media unavailable");
  }
  const reader = response.body.getReader();
  const parts: Buffer[] = [];
  let size = 0;
  try {
    if (Number(response.headers.get("content-length")) > limit) throw new RejectedMedia();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new RejectedMedia();
      parts.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(parts, size);
}

export async function verifyInvoiceBytes(bytes: Buffer, media: Pick<WhatsAppMedia, "sha256" | "mimeType">, size: number) {
  if (bytes.length !== size || size < 1 || size > DOCUMENT_INTAKE_MAX_BYTES ||
      createHash("sha256").update(bytes).digest("hex") !== media.sha256) return false;
  try { await assertUploadContentMatchesDeclaredMime(bytes, media.mimeType); }
  catch { return false; }
  return true;
}

/** A null result is a permanent rejection. Transient failures request a webhook retry.
 * No provider errors, temporary URLs or credentials may appear in the returned error. */
export async function downloadInvoiceMedia(media: WhatsAppMedia, transport: Transport): Promise<Buffer | null> {
  if (!/^\d{1,40}$/.test(media.mediaId) || !/^\d{1,40}$/.test(transport.phoneNumberId) ||
      !/^v\d{1,3}\.0$/.test(transport.graphVersion)) return null;
  const signal = AbortSignal.timeout(12_000);
  try {
    const graph = new URL("https://graph.facebook.com/" + transport.graphVersion + "/" + media.mediaId);
    graph.searchParams.set("phone_number_id", transport.phoneNumberId);
    const info = JSON.parse((await readBounded(graph, transport, 16384, signal)).toString("utf8"));
    const size = typeof info?.file_size === "string" && /^\d+$/.test(info.file_size) ? Number(info.file_size) : info?.file_size;
    if (info?.id !== media.mediaId || info.messaging_product !== "whatsapp" || info.mime_type !== media.mimeType ||
        mediaDigest(info.sha256) !== media.sha256 || !Number.isSafeInteger(size) || size < 1 ||
        size > DOCUMENT_INTAKE_MAX_BYTES || typeof info.url !== "string" || !URL.canParse(info.url)) return null;
    const url = new URL(info.url);
    if (url.origin !== "https://lookaside.fbsbx.com" || url.username || url.password || url.hash ||
        !url.pathname.startsWith("/whatsapp_business/attachments/") ||
        url.searchParams.getAll("mid").some(id => id !== media.mediaId)) return null;
    const bytes = await readBounded(url, transport, size, signal);
    return await verifyInvoiceBytes(bytes, media, size) ? bytes : null;
  } catch (error) {
    if (error instanceof RejectedMedia) return null;
    throw new Error("No se pudo recibir el archivo de WhatsApp.");
  }
}
