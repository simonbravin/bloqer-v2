import type { WhatsAppCloudConnection } from "./whatsapp-cloud-api";

export type WhatsAppDocumentTemplate = {
  id: string;
  name: string;
  language: string;
  body: string;
  footer: string | null;
  parameterCount: number;
};
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** B2 supports document headers and positional text only. Reject unsupported components, never omit them silently. */
export function parseWhatsAppDocumentTemplate(value: unknown, name: string, language: string): WhatsAppDocumentTemplate | null {
  if (!record(value) || value.name !== name || value.language !== language || value.status !== "APPROVED"
    || typeof value.id !== "string" || !/^\d{1,40}$/.test(value.id)
    || (value.parameter_format !== undefined && value.parameter_format !== "POSITIONAL") || !Array.isArray(value.components)) return null;
  const components = value.components;
  if (components.length < 2 || components.length > 3 || components.some(c => !record(c))) return null;
  const headers = components.filter(c => c.type === "HEADER"), bodies = components.filter(c => c.type === "BODY"), footers = components.filter(c => c.type === "FOOTER");
  if (headers.length !== 1 || headers[0]?.format !== "DOCUMENT" || bodies.length !== 1 || footers.length > 1
    || components.length !== headers.length + bodies.length + footers.length) return null;
  const text = parseWhatsAppTemplateText(bodies[0]?.text, footers[0]?.text ?? null);
  return text ? { id: value.id, name, language, ...text } : null;
}

export function parseWhatsAppTemplateText(body: unknown, footer: unknown) {
  if (typeof body !== "string" || !body.trim() || body.length > 4096 || (footer !== null && (typeof footer !== "string" || footer.length > 1024 || /[{}]/.test(footer)))) return null;
  const tokens = [...body.matchAll(/\{\{([1-9]\d?)\}\}/g)].map(m => Number(m[1]));
  if (/[{}]/.test(body.replace(/\{\{([1-9]\d?)\}\}/g, ""))) return null;
  const count = Math.max(0, ...tokens);
  if (count > 20 || new Set(tokens).size !== count) return null;
  return { body, footer: footer as string | null, parameterCount: count };
}

export function renderWhatsAppTemplateText(template: WhatsAppDocumentTemplate, parameters: readonly string[]): string | null {
  if (parameters.length !== template.parameterCount || parameters.some(v => !v.trim() || v.length > 4096 || /[\u0000-\u001f\u007f]/.test(v))) return null;
  return template.body.replace(/\{\{([1-9]\d?)\}\}/g, (_, n: string) => parameters[Number(n) - 1]!);
}

function configured(connection: WhatsAppCloudConnection) {
  return /^v[1-9]\d{0,2}\.0$/.test(connection.graphVersion) && /^\d{1,40}$/.test(connection.phoneNumberId)
    && connection.accessToken.length > 0 && connection.accessToken.length <= 8192 && !/[\s\u0000-\u001f\u007f]/.test(connection.accessToken);
}
async function readJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error("provider_unavailable"); }
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length; if (size > 64 * 1024) throw new Error("response_too_large");
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

/** Exact lookup, fixed origin, bounded pages; a provider-supplied next URL is never fetched. */
export async function fetchWhatsAppTemplate<T>(name: string, language: string, connection: WhatsAppCloudConnection & { wabaId: string }, parse: (value: unknown, name: string, language: string) => T | null, transport: typeof fetch = fetch): Promise<T | null> {
  if (!configured(connection) || !/^\d{1,40}$/.test(connection.wabaId) || !/^[a-z0-9_]{1,512}$/.test(name) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)) return null;
  let after: string | null = null;
  const matches: T[] = [];
  try {
    for (let page = 0; page < 5; page++) {
      const query = new URLSearchParams({ name, fields: "id,name,language,status,category,parameter_format,components", limit: "25", ...(after ? { after } : {}) });
      const options: RequestInit & { cache: "no-store" } = {
        headers: { Authorization: `Bearer ${connection.accessToken}` }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
      };
      const response = await transport(`https://graph.facebook.com/${connection.graphVersion}/${connection.wabaId}/message_templates?${query}`, options);
      const data = await readJson(response);
      if (!record(data) || !Array.isArray(data.data) || data.data.length > 25) return null;
      for (const item of data.data) {
        if (record(item) && item.name === name && item.language === language) {
          const template = parse(item, name, language); if (!template) return null;
          matches.push(template);
        }
      }
      if (!record(data.paging) || !data.paging.next) return matches.length === 1 ? matches[0]! : null;
      const cursor = record(data.paging.cursors) ? data.paging.cursors.after : null;
      if (typeof cursor !== "string" || !cursor || cursor.length > 2048 || cursor === after) return null;
      after = cursor;
    }
  } catch { /* Never expose provider bodies or credentials. */ }
  return null;
}

export async function fetchWhatsAppDocumentTemplate(name: string, language: string, connection: WhatsAppCloudConnection & { wabaId: string }, transport: typeof fetch = fetch) {
  return fetchWhatsAppTemplate(name, language, connection, parseWhatsAppDocumentTemplate, transport);
}

/** Uploads bytes, never an R2 URL. An upload failure has not sent a message. */
export async function uploadWhatsAppPdf(bytes: Buffer, filename: string, connection: WhatsAppCloudConnection, transport: typeof fetch = fetch): Promise<string | null> {
  if (!configured(connection) || bytes.length < 5 || bytes.length > 50 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== "%PDF-"
    || !filename.endsWith(".pdf") || filename.length > 128 || /[\\/\u0000-\u001f\u007f]/.test(filename)) return null;
  try {
    const form = new FormData();
    form.set("messaging_product", "whatsapp"); form.set("type", "application/pdf");
    form.set("file", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), filename);
    const response = await transport(`https://graph.facebook.com/${connection.graphVersion}/${connection.phoneNumberId}/media`, {
      method: "POST", headers: { Authorization: `Bearer ${connection.accessToken}` }, body: form, redirect: "error", signal: AbortSignal.timeout(20_000),
    });
    const data = await readJson(response);
    return record(data) && !data.error && typeof data.id === "string" && /^\d{1,40}$/.test(data.id) ? data.id : null;
  } catch { return null; }
}
