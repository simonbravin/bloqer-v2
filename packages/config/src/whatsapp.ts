import { z } from "zod";
import { isStorageConfigured } from "./env";

const schema = z.object({
  BLOQER_WHATSAPP_ENABLED: z.enum(["true", "false"]).default("false"),
  WHATSAPP_GRAPH_VERSION: z.string().regex(/^v\d{1,3}\.0$/),
  WHATSAPP_CREDENTIAL_KEY_VERSION: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  WHATSAPP_CREDENTIAL_KEYS: z.string().transform((value, ctx) => {
    try { return z.record(z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), z.string().regex(/^[a-f0-9]{64}$/i)).parse(JSON.parse(value)); }
    catch { ctx.addIssue({ code: "custom", message: "Invalid key ring" }); return z.NEVER; }
  }),
  WHATSAPP_APP_SECRET: z.string().min(16).max(512),
  WHATSAPP_VERIFY_TOKEN: z.string().min(32).max(512),
});
/** Lazy and silent: invalid configuration never logs secret values. */
export function getWhatsAppEnv() {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success || !parsed.data.WHATSAPP_CREDENTIAL_KEYS[parsed.data.WHATSAPP_CREDENTIAL_KEY_VERSION]) return null;
  const e = parsed.data;
  return { enabled: e.BLOQER_WHATSAPP_ENABLED === "true", graphVersion: e.WHATSAPP_GRAPH_VERSION,
    keyRing: { current: e.WHATSAPP_CREDENTIAL_KEY_VERSION, keys: e.WHATSAPP_CREDENTIAL_KEYS },
    appSecret: e.WHATSAPP_APP_SECRET, verifyToken: e.WHATSAPP_VERIFY_TOKEN };
}

// Enrollment is a separate opt-in. Disabling dispatch must never disable revocation.
const linkSchema = z.object({
  BLOQER_WHATSAPP_LINKS_ENABLED: z.literal("true"),
  WHATSAPP_LINK_SECRET: z.string().regex(/^[a-f0-9]{64}$/i),
  WHATSAPP_AUTH_TEMPLATE: z.string().regex(/^[a-z0-9_]{1,512}$/),
  WHATSAPP_AUTH_LANGUAGE: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
});

/** Keep separating private traffic and processing revocations even when dispatch is off. */
export function getWhatsAppLinkSecret() {
  const value = linkSchema.shape.WHATSAPP_LINK_SECRET.safeParse(process.env.WHATSAPP_LINK_SECRET);
  return value.success ? { secret: value.data } : null;
}

export function getWhatsAppLinkEnv() {
  const parsed = linkSchema.safeParse(process.env);
  const channel = getWhatsAppEnv();
  if (!channel?.enabled || !parsed.success) return null;
  return {
    ...channel, secret: parsed.data.WHATSAPP_LINK_SECRET, template: parsed.data.WHATSAPP_AUTH_TEMPLATE,
    language: parsed.data.WHATSAPP_AUTH_LANGUAGE,
  };
}

export function isWhatsAppInvoiceIntakeEnabled() {
  return process.env.BLOQER_WHATSAPP_INVOICES_ENABLED === "true" && getWhatsAppLinkEnv() !== null && isStorageConfigured();
}
