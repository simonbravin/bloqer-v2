import { createHash } from "node:crypto";

export function whatsappPayloadHash(value: unknown) { return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex"); }
export function summarizeWhatsAppEvents(events: readonly { providerStatus: string; occurredAt: Date }[]) {
  const time = (status: string) => events.filter(e => e.providerStatus === status).map(e => e.occurredAt).sort((a, b) => a.getTime() - b.getTime())[0]?.toISOString() ?? null;
  const readAt = time("read"), deliveredAt = time("delivered"), sentAt = time("sent"), failedAt = time("failed");
  return { progress: readAt ? "read" : deliveredAt ? "delivered" : sentAt ? "sent" : null, readAt, deliveredAt, sentAt, failedAt, requiresReview: Boolean(failedAt && (sentAt || deliveredAt || readAt)) };
}
