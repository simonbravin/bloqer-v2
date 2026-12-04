import { getInboundEmailEnv, resolveInboundEmailRoute } from "@bloqer/config";
import {
  downloadResendInboundAttachment,
  parseResendInboundEvent,
  ResendInboundError,
  verifyResendInboundWebhook,
} from "@bloqer/email";
import {
  assertDocumentIntakeEmailRoute,
  getCompletedDocumentIntakeEmailAttachment,
  InvalidDocumentIntakeEmailOriginal,
  receiveDocumentIntakeEmailAttachment,
} from "../ap/document-intake-email.service";

const MAX_EVENT_BYTES = 256 * 1024;
type Dependencies = {
  getConfig?: typeof getInboundEmailEnv;
  fetchImpl?: typeof fetch;
};

function reply(status: number): Response {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (status === 503) headers.set("Retry-After", "60");
  return new Response(null, { status, headers });
}

async function readEvent(request: Request): Promise<Buffer | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_EVENT_BYTES)) return null;
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > MAX_EVENT_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      if (value.byteLength) chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

/** Inbound delivery only stages original files. The normal AP review owns every fiscal action. */
export async function handleDocumentIntakeEmailWebhook(request: Request, dependencies: Dependencies = {}): Promise<Response> {
  if (request.method !== "POST") return reply(405);
  const config = (dependencies.getConfig ?? getInboundEmailEnv)();
  if (!config) return reply(404);

  try {
    const raw = await readEvent(request);
    if (raw === null) return reply(413);
    if (!raw.length) return reply(400);
    if (!verifyResendInboundWebhook(raw, request.headers, config.signingSecret)) return reply(401);
    const event = parseResendInboundEvent(raw);
    if (!event?.attachments.length) return reply(204);
    const route = resolveInboundEmailRoute(config.routes, event);
    if (!route) return reply(204);

    await assertDocumentIntakeEmailRoute(route);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(50_000)]);
    let pendingDownload: ResendInboundError | undefined;
    for (const attachment of event.attachments) {
      signal.throwIfAborted();
      // Resend attachment IDs are immutable. Resume after the last durable original on a retry.
      if (await getCompletedDocumentIntakeEmailAttachment(route, event.emailId, attachment.id)) continue;
      try {
        const original = await downloadResendInboundAttachment(event.emailId, attachment, {
          apiKey: config.apiKey, fetchImpl: dependencies.fetchImpl, signal,
        });
        if (!original) continue;
        await receiveDocumentIntakeEmailAttachment(route, {
          emailId: event.emailId, attachmentId: attachment.id, originalFileName: original.fileName,
          mimeType: original.mimeType, bytes: original.bytes,
        });
      } catch (error) {
        if (error instanceof InvalidDocumentIntakeEmailOriginal) continue;
        if (!(error instanceof ResendInboundError && error.retryable)) throw error;
        pendingDownload = error;
      }
    }
    if (pendingDownload) throw pendingDownload;
    return reply(204);
  } catch (error) {
    if (error instanceof ResendInboundError && !error.retryable) {
      return reply(error.code === "TOO_MANY_ATTACHMENTS" ? 422 : 400);
    }
    // A retry must be possible even when some attachments have already reached the inbox.
    console.error(JSON.stringify({ message: "document_intake_email_delivery_incomplete" }));
    return reply(503);
  }
}
