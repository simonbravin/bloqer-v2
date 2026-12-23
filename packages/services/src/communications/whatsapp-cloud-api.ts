/**
 * Internal transport only (ADR-022). The caller must authorize, persist an attempt
 * and resolve consent/template/credentials before calling. B2 supplies that boundary.
 * Never retries: an absent acknowledgment may still mean Meta accepted a message.
 */
export type WhatsAppTemplateInput = {
  to: string;
  templateName: string;
  language: string;
  bodyParameters?: readonly string[];
  document?: { mediaId: string; filename: string };
  urlButton?: { index: number; value: string };
  callbackToken: string;
  authentication?: true;
};

export type WhatsAppCloudConnection = {
  graphVersion: string;
  phoneNumberId: string;
  accessToken: string;
};

export type WhatsAppSendResult =
  | { kind: "accepted"; messageId: string }
  | { kind: "rejected"; httpStatus: number; errorCode: number }
  | { kind: "unconfirmed"; reason: "transport" | "unexpected_response"; httpStatus?: number }
  | { kind: "not_sent"; reason: "invalid_input" | "invalid_configuration" };

const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_REQUEST_BYTES = 32 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTROL = /[\u0000-\u001f\u007f]/;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Bloqer transport limits, not a claim that every template accepts these values. */
export function buildWhatsAppTemplatePayload(input: WhatsAppTemplateInput): Record<string, unknown> | null {
  if (!input || typeof input.to !== "string" || !/^[1-9]\d{6,14}$/.test(input.to)
    || typeof input.templateName !== "string" || !/^[a-z0-9_]{1,512}$/.test(input.templateName)
    || typeof input.language !== "string" || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(input.language)
    || typeof input.callbackToken !== "string" || !UUID.test(input.callbackToken)) return null;
  const components: Record<string, unknown>[] = [];
  if (input.document !== undefined) {
    const doc = input.document;
    if (!doc || typeof doc.mediaId !== "string" || !/^\d{1,64}$/.test(doc.mediaId)
      || typeof doc.filename !== "string" || !doc.filename.endsWith(".pdf")
      || doc.filename.length > 128 || CONTROL.test(doc.filename) || /[\\/]/.test(doc.filename)) return null;
    components.push({ type: "header", parameters: [{ type: "document", document: { id: doc.mediaId, filename: doc.filename } }] });
  }
  if (input.bodyParameters !== undefined) {
    if (!Array.isArray(input.bodyParameters) || input.bodyParameters.length > 20
      || input.bodyParameters.some((value) => typeof value !== "string" || !value.trim() || value.length > 4096 || CONTROL.test(value))) return null;
    if (input.bodyParameters.length) components.push({ type: "body", parameters: input.bodyParameters.map((text) => ({ type: "text", text })) });
  }
  if (input.urlButton !== undefined) {
    const button = input.urlButton;
    if (!button || !Number.isInteger(button.index) || button.index < 0 || button.index > 9
      || typeof button.value !== "string" || !button.value.trim() || button.value.length > 1024 || CONTROL.test(button.value)) return null;
    components.push({ type: "button", sub_type: "url", index: String(button.index), parameters: [{ type: "text", text: button.value }] });
  }
  const payload = {
    messaging_product: "whatsapp", recipient_type: "individual", to: input.to, type: "template",
    template: { name: input.templateName, language: { code: input.language }, ...(components.length ? { components } : {}) },
    biz_opaque_callback_data: input.authentication ? "link:" + input.callbackToken : input.callbackToken,
  };
  return Buffer.byteLength(JSON.stringify(payload), "utf8") <= MAX_REQUEST_BYTES ? payload : null;
}

async function readResponse(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("missing_body");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error("response_too_large");
      chunks.push(next.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function sendWhatsAppTemplate(
  input: WhatsAppTemplateInput,
  connection: WhatsAppCloudConnection,
  transport: typeof fetch = fetch,
): Promise<WhatsAppSendResult> {
  const payload = buildWhatsAppTemplatePayload(input);
  if (!payload) return { kind: "not_sent", reason: "invalid_input" };
  if (!connection || typeof connection.graphVersion !== "string" || !/^v[1-9]\d{0,2}\.0$/.test(connection.graphVersion)
    || typeof connection.phoneNumberId !== "string" || !/^\d{1,40}$/.test(connection.phoneNumberId)
    || typeof connection.accessToken !== "string" || connection.accessToken.length === 0 || connection.accessToken.length > 8192
    || /[\u0000-\u0020\u007f]/.test(connection.accessToken)) return { kind: "not_sent", reason: "invalid_configuration" };
  let httpStatus: number | undefined;
  try {
    const response = await transport(`https://graph.facebook.com/${connection.graphVersion}/${connection.phoneNumberId}/messages`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${connection.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    httpStatus = response.status;
    const data = await readResponse(response);
    if (record(data) && response.ok && data.messaging_product === "whatsapp" && !data.error
      && Array.isArray(data.messages) && data.messages.length === 1) {
      const message = data.messages[0] as unknown;
      if (record(message) && typeof message.id === "string" && /^wamid\.[A-Za-z0-9+/=_-]{1,500}$/.test(message.id)) {
        return { kind: "accepted", messageId: message.id };
      }
    }
    if (record(data) && !data.messages && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408
      && record(data.error) && Number.isSafeInteger(data.error.code) && Number(data.error.code) > 0) {
      return { kind: "rejected", httpStatus, errorCode: Number(data.error.code) };
    }
    return { kind: "unconfirmed", reason: "unexpected_response", httpStatus };
  } catch {
    // Provider bodies and exception strings can contain tokens or recipient data.
    return { kind: "unconfirmed", reason: httpStatus === undefined ? "transport" : "unexpected_response", ...(httpStatus === undefined ? {} : { httpStatus }) };
  }
}
