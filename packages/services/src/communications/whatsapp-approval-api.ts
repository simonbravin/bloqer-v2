import type { WhatsAppCloudConnection } from "./whatsapp-cloud-api";
import { fetchWhatsAppTemplate, parseWhatsAppTemplateText, type WhatsAppDocumentTemplate } from "./whatsapp-purchase-order-api";

export type WhatsAppApprovalTemplate = WhatsAppDocumentTemplate & { button: { text: string; url: string } };
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** baseUrl is server configuration, never a request header, notice.actionUrl or HTTP input. */
export function buildWhatsAppApprovalLink(baseUrl: string | null, projectId: string, orderId: string) {
  if (!baseUrl || !uuid.test(projectId) || !uuid.test(orderId)) return null;
  try {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.origin !== baseUrl || base.username || base.password) return null;
    const suffix = `${projectId}/ordenes-compra/${orderId}`;
    return { actionUrl: `${base.origin}/proyectos/${suffix}`, templateUrl: `${base.origin}/proyectos/{{1}}`, suffix };
  } catch { return null; }
}

/** B3 has one authenticated URL action. Extra/header/unknown components fail closed. */
export function parseWhatsAppApprovalTemplate(value: unknown, name: string, language: string, templateUrl: string): WhatsAppApprovalTemplate | null {
  if (!record(value) || value.name !== name || value.language !== language || value.status !== "APPROVED"
    || typeof value.id !== "string" || !/^\d{1,40}$/.test(value.id)
    || (value.parameter_format !== undefined && value.parameter_format !== "POSITIONAL") || !Array.isArray(value.components)) return null;
  const components = value.components;
  if (components.length < 2 || components.length > 3 || components.some(c => !record(c))) return null;
  const bodies = components.filter(c => c.type === "BODY"), footers = components.filter(c => c.type === "FOOTER"), buttons = components.filter(c => c.type === "BUTTONS");
  if (bodies.length !== 1 || footers.length > 1 || buttons.length !== 1 || components.length !== bodies.length + footers.length + buttons.length) return null;
  const list: unknown = buttons[0]?.buttons;
  if (!Array.isArray(list) || list.length !== 1 || !record(list[0])) return null;
  const button = list[0];
  if (button.type !== "URL" || button.url !== templateUrl || typeof button.text !== "string" || !button.text.trim()
    || button.text.length > 256 || /[{}\u0000-\u001f\u007f]/.test(button.text)) return null;
  const text = parseWhatsAppTemplateText(bodies[0]?.text, footers[0]?.text ?? null);
  return text ? { id: value.id, name, language, ...text, button: { text: button.text, url: templateUrl } } : null;
}

export async function fetchWhatsAppApprovalTemplate(name: string, language: string, templateUrl: string, connection: WhatsAppCloudConnection & { wabaId: string }, transport: typeof fetch = fetch) {
  return fetchWhatsAppTemplate(name, language, connection, (value, n, l) => parseWhatsAppApprovalTemplate(value, n, l, templateUrl), transport);
}
