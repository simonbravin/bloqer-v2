import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizeInboundEmailMailbox } from "@bloqer/config";

const PROVIDER_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const CONTROL = /[\x00-\x1F\x7F]/;
const MIME_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
type MimeType = typeof MIME_TYPES[number];
export type ResendInboundAttachment = {
  id: string;
  filename: string | null;
  contentType: MimeType;
  contentDisposition: "attachment" | null;
  contentId: string | null;
};
export type ResendInboundReceived = {
  emailId: string;
  messageId: string;
  receivedAt: string;
  to: string[];
  cc: string[];
  bcc: string[];
  attachments: ResendInboundAttachment[];
};

type ErrorCode = "INVALID_EVENT" | "TOO_MANY_ATTACHMENTS" | "PROVIDER_UNAVAILABLE";

export class ResendInboundError extends Error {
  readonly retryable: boolean;
  constructor(readonly code: ErrorCode) {
    const message = {
      INVALID_EVENT: "El evento de recepción de correo no es válido.",
      TOO_MANY_ATTACHMENTS: "El mensaje supera los 20 adjuntos admitidos. Reenviá los originales en lotes de hasta 20.",
      PROVIDER_UNAVAILABLE: "No se pudo recuperar el original del proveedor. Reintentá la entrega.",
    }[code];
    super(message);
    this.name = "ResendInboundError";
    this.retryable = code === "PROVIDER_UNAVAILABLE";
  }
}

function canonicalBase64(value: string): Buffer | null {
  if (!BASE64.test(value)) return null;
  const bytes = Buffer.from(value, "base64");
  const encoded = bytes.toString("base64");
  return bytes.length && (encoded === value || encoded.replace(/=+$/, "") === value) ? bytes : null;
}

/** Svix signs the original octets, including whitespace and the exact UTF-8 encoding. */
export function verifyResendInboundWebhook(rawBody: Uint8Array, headers: Headers, signingSecret: string, now = new Date()): boolean {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id) || !timestamp || !/^\d{1,15}$/.test(timestamp) || !signatures) return false;
  const clock = now.getTime();
  if (!Number.isFinite(clock) || Math.abs(Math.floor(clock / 1000) - Number(timestamp)) > 300) return false;
  const key = signingSecret.startsWith("whsec_") ? canonicalBase64(signingSecret.slice(6)) : null;
  if (!key) return false;
  const digest = createHmac("sha256", key).update(id + "." + timestamp + ".").update(rawBody).digest();
  // Old and new signatures can coexist during rotation. Ignore unknown signature versions.
  return signatures.split(/\s+/).some(signature => {
    if (!signature.startsWith("v1,")) return false;
    const actual = canonicalBase64(signature.slice(3));
    return actual !== null && actual.length === digest.length && timingSafeEqual(actual, digest);
  });
}

export function objectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function providerId(value: unknown): value is string {
  return typeof value === "string" && PROVIDER_ID.test(value);
}

export function inboundMime(value: unknown): MimeType | null {
  if (typeof value !== "string") return null;
  const mime = value.split(";", 1)[0]?.trim().toLowerCase();
  return MIME_TYPES.find(candidate => candidate === mime) ?? null;
}

function recipients(value: unknown, optional = false): string[] {
  if (optional && value == null) return [];
  if (!Array.isArray(value)) throw new ResendInboundError("INVALID_EVENT");
  const addresses = new Set<string>();
  for (const entry of value) {
    const address = normalizeInboundEmailMailbox(entry);
    if (!address) throw new ResendInboundError("INVALID_EVENT");
    addresses.add(address);
  }
  return [...addresses];
}

function receivedDate(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) {
    throw new ResendInboundError("INVALID_EVENT");
  }
  const millis = Date.parse(value);
  const day = value.slice(0, 10);
  // Date.parse can silently roll an impossible February date into March.
  const midnight = new Date(day + "T00:00:00Z");
  if (!Number.isFinite(millis) || !Number.isFinite(midnight.getTime()) || !midnight.toISOString().startsWith(day + "T")) {
    throw new ResendInboundError("INVALID_EVENT");
  }
  return new Date(millis).toISOString();
}

/** Null means this is not a document candidate, including inline parts without a filename. */
export function attachmentFromRecord(part: Record<string, unknown>): ResendInboundAttachment | null {
  const contentType = inboundMime(part.content_type);
  const disposition = typeof part.content_disposition === "string" ? part.content_disposition.trim().toLowerCase() : part.content_disposition;
  const contentId = typeof part.content_id === "string" && part.content_id.trim() ? part.content_id.trim() : null;
  if (!contentType || (disposition != null && disposition !== "attachment") || (contentId && disposition !== "attachment")) return null;
  if (!providerId(part.id)) throw new ResendInboundError("INVALID_EVENT");
  if (part.filename != null && typeof part.filename !== "string") throw new ResendInboundError("INVALID_EVENT");
  if (part.content_id != null && typeof part.content_id !== "string") throw new ResendInboundError("INVALID_EVENT");
  return {
    id: part.id.toLowerCase(), filename: typeof part.filename === "string" ? part.filename.trim() || null : null,
    contentType, contentDisposition: disposition === "attachment" ? "attachment" : null, contentId,
  };
}

/** Parse only verified payloads. Forwarding headers, body text and embedded URLs are never routing inputs. */
export function parseResendInboundEvent(rawBody: Uint8Array): ResendInboundReceived | null {
  let event: unknown;
  try { event = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawBody)); }
  catch { throw new ResendInboundError("INVALID_EVENT"); }
  if (!objectRecord(event) || typeof event.type !== "string" || !event.type.trim()) throw new ResendInboundError("INVALID_EVENT");
  if (event.type !== "email.received") return null;
  const data = event.data;
  if (!objectRecord(data) || !providerId(data.email_id) || typeof data.message_id !== "string" ||
    !data.message_id.trim() || CONTROL.test(data.message_id) || !Array.isArray(data.attachments)) {
    throw new ResendInboundError("INVALID_EVENT");
  }
  const to = recipients(data.to);
  const cc = recipients(data.cc, true);
  const bcc = recipients(data.bcc, true);
  if (!to.length && !cc.length && !bcc.length) throw new ResendInboundError("INVALID_EVENT");

  const attachments: ResendInboundAttachment[] = [];
  const seen = new Set<string>();
  for (const part of data.attachments) {
    if (!objectRecord(part)) throw new ResendInboundError("INVALID_EVENT");
    const document = attachmentFromRecord(part);
    if (!document) continue;
    if (seen.has(document.id)) throw new ResendInboundError("INVALID_EVENT");
    seen.add(document.id);
    attachments.push(document);
    if (attachments.length > 20) throw new ResendInboundError("TOO_MANY_ATTACHMENTS");
  }
  return {
    emailId: data.email_id.toLowerCase(), messageId: data.message_id.trim(),
    receivedAt: receivedDate(data.created_at), to, cc, bcc, attachments,
  };
}
