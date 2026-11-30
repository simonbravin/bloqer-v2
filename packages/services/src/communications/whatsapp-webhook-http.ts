import { WHATSAPP_WEBHOOK_MAX_BYTES } from "./whatsapp-webhook";
import { ingestWhatsAppWebhook, whatsappWebhookChallenge } from "./whatsapp-status.service";

/** No cookies/session: the exact public endpoint authenticates raw bytes using the Meta App Secret. */
export async function handleWhatsAppWebhook(request: Request): Promise<Response> {
  const headers = { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" };
  if (request.method === "GET") {
    const challenge = whatsappWebhookChallenge(new URL(request.url).searchParams);
    return new Response(challenge ?? "Verification failed", { status: challenge === null ? 403 : 200, headers });
  }
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers });
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > WHATSAPP_WEBHOOK_MAX_BYTES)) return new Response("Body too large", { status: 413, headers });
  const reader = request.body?.getReader();
  if (!reader) return new Response("Invalid body", { status: 400, headers });
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > WHATSAPP_WEBHOOK_MAX_BYTES) return new Response("Body too large", { status: 413, headers });
      chunks.push(part.value);
    }
    const result = await ingestWhatsAppWebhook(Buffer.concat(chunks), request.headers.get("x-hub-signature-256"));
    if (!result.ok) return new Response("Webhook rejected", { status: result.status, headers });
    if (result.unassigned || result.unknownConnections || result.messageConflicts || result.unsupportedMessages || result.unsupportedStatuses || result.unsupportedChanges) {
      console.warn(JSON.stringify({ message: "whatsapp_webhook_review", ...result }));
    }
    return new Response("EVENT_RECEIVED", { status: 200, headers });
  } catch {
    console.error(JSON.stringify({ message: "whatsapp_webhook_persistence_failed" }));
    return new Response("Retry later", { status: 503, headers });
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
