import type { WhatsAppCloudConnection } from "./whatsapp-cloud-api";

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Fixed Graph origin; never follows provider-supplied pagination URLs or leaks errors. */
export async function verifyWhatsAppAccount(wabaId: string, connection: WhatsAppCloudConnection, transport: typeof fetch = fetch): Promise<{ displayPhoneNumber: string } | null> {
  if (!/^\d{1,40}$/.test(wabaId) || !/^\d{1,40}$/.test(connection.phoneNumberId)
    || !/^v[1-9]\d{0,2}\.0$/.test(connection.graphVersion) || !connection.accessToken || connection.accessToken.length > 8192 || /[\s\u0000-\u001f\u007f]/.test(connection.accessToken)) return null;
  try {
    let after: string | null = null;
    // Administrative pilot: bounded enumeration, fail closed when the number cannot be verified.
    for (let page = 0; page < 5; page++) {
      const url = new URL(`https://graph.facebook.com/${connection.graphVersion}/${wabaId}/phone_numbers`);
      url.searchParams.set("fields", "id,display_phone_number,status"); url.searchParams.set("limit", "100");
      if (after) url.searchParams.set("after", after);
      const options: RequestInit & { cache: "no-store" } = { method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${connection.accessToken}` } };
      const response = await transport(url.toString(), options);
      if (!response.ok || !response.body) { await response.body?.cancel(); return null; }
      const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let bytes = 0;
      try {
        for (;;) { const part = await reader.read(); if (part.done) break; bytes += part.value.byteLength; if (bytes > 64 * 1024) return null; chunks.push(part.value); }
      } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
      const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!record(data) || data.error || !Array.isArray(data.data)) return null;
      const found = data.data.filter((row: unknown) => record(row) && row.id === connection.phoneNumberId);
      if (found.length) {
        const row = found[0] as Record<string, unknown>;
        return found.length === 1 && row.status === "CONNECTED" && typeof row.display_phone_number === "string" && /^\+?[\d ()-]{7,40}$/.test(row.display_phone_number)
          ? { displayPhoneNumber: row.display_phone_number } : null;
      }
      const paging = data.paging;
      after = record(paging) && paging.next && record(paging.cursors) && typeof paging.cursors.after === "string" && paging.cursors.after.length < 2048 ? paging.cursors.after : null;
      if (!after) return null;
    }
  } catch { /* No raw provider responses or secrets in exceptions. */ }
  return null;
}
