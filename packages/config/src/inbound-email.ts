import { z } from "zod";

const mailboxAddress = /^[a-z0-9!#$%&'*+/=?^_{|}~\x60-]+(?:\.[a-z0-9!#$%&'*+/=?^_{|}~\x60-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const containsControl = /[\x00-\x1f\x7f]/;
const addressSchema = z.string().refine(value => !containsControl.test(value)).trim().toLowerCase()
  .max(254).regex(mailboxAddress).refine(value => value.indexOf("@") <= 64);
const idSchema = z.string().refine(value => !containsControl.test(value)).trim().toLowerCase().pipe(z.guid());
const routeSchema = z.strictObject({
  address: addressSchema,
  tenantId: idSchema,
  companyId: idSchema,
  actorUserId: idSchema,
});

export type InboundEmailRoute = Readonly<z.infer<typeof routeSchema>>;
export type InboundEmailEnv = {
  signingSecret: string;
  apiKey: string;
  routes: readonly InboundEmailRoute[];
};
type Env = Readonly<Record<string, string | undefined>>;
export type InboundEmailRecipients = {
  to: readonly string[];
  cc?: readonly string[];
  bcc?: readonly string[];
};

function isDemoEnvironment(env: Env): boolean {
  if (env.APP_ENV && !["development", "test"].includes(env.APP_ENV)) return false;
  if (env.VERCEL_ENV && !["preview", "development"].includes(env.VERCEL_ENV)) return false;
  if (env.VERCEL_TARGET_ENV === "production" || (env.VERCEL === "1" && !env.VERCEL_ENV)) return false;
  if (env.NODE_ENV === "production" && !env.VERCEL_ENV && !env.APP_ENV) return false;

  for (const raw of [env.AUTH_URL, env.NEXT_PUBLIC_APP_URL, env.APP_URL, env.DATABASE_URL, env.DIRECT_URL]) {
    if (!raw) continue;
    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase().replace(/\.$/, "");
      if (host === "portal.bloqer.app" || host.split(".")[0]?.replace(/-pooler$/, "") === "ep-cold-mouse-appkpn84") return false;
      if (url.searchParams.has("host") || url.searchParams.get("options")?.includes("ep-cold-mouse-appkpn84")) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Read only on the server. An incomplete route table disables the whole demo receiver. */
export function getInboundEmailEnv(env: Env = process.env): InboundEmailEnv | null {
  if ("window" in globalThis || env.BLOQER_INBOUND_EMAIL_ENABLED !== "true" || !isDemoEnvironment(env)) return null;
  const signingSecret = env.BLOQER_INBOUND_EMAIL_SIGNING_SECRET;
  const apiKey = env.BLOQER_INBOUND_EMAIL_API_KEY;
  const rawRoutes = env.BLOQER_INBOUND_EMAIL_ROUTES;
  if (!signingSecret?.startsWith("whsec_") || !apiKey || !/^[!-~]+$/.test(apiKey) || !rawRoutes) return null;
  const secret = signingSecret.slice("whsec_".length);
  const padded = secret.includes("=") ? secret : secret.padEnd(Math.ceil(secret.length / 4) * 4, "=");
  if (!padded || !z.base64().safeParse(padded).success || Buffer.from(padded, "base64").toString("base64") !== padded) return null;
  let raw: unknown;
  try { raw = JSON.parse(rawRoutes); }
  catch { return null; }
  const parsed = z.array(routeSchema).min(1).safeParse(raw);
  if (!parsed.success) return null;
  const routes = parsed.data;
  if (new Set(routes.map(route => route.address)).size !== routes.length ||
      new Set(routes.map(route => route.companyId)).size !== routes.length) return null;
  return { signingSecret, apiKey, routes };
}

/** Resend can supply a single mailbox or a display name followed by its mailbox. */
export function normalizeInboundEmailMailbox(value: unknown): string | null {
  if (typeof value !== "string" || containsControl.test(value)) return null;
  const input = value.trim();
  const named = /^(?:"(?:[^"\\]|\\.)*"|[^<>@,():;"\\]*)\s*<([^<>]+)>$/.exec(input);
  const address = addressSchema.safeParse(named?.[1] ?? input);
  return address.success ? address.data : null;
}

/** Only To selects a company. Every other recognized recipient must resolve to that same company. */
export function resolveInboundEmailRoute(routes: readonly InboundEmailRoute[], recipients: InboundEmailRecipients): InboundEmailRoute | null {
  if (!Array.isArray(recipients.to) || (recipients.cc != null && !Array.isArray(recipients.cc)) ||
      (recipients.bcc != null && !Array.isArray(recipients.bcc))) return null;
  const direct = new Set(recipients.to.map(normalizeInboundEmailMailbox));
  const copied = new Set([...(recipients.cc ?? []), ...(recipients.bcc ?? [])].map(normalizeInboundEmailMailbox));
  if (direct.has(null) || copied.has(null)) return null;
  const matching = routes.filter(route => direct.has(route.address));
  if (matching.length !== 1) return null;
  const destination = matching[0]!;
  if (routes.some(route => route.companyId !== destination.companyId && copied.has(route.address))) return null;
  return destination;
}
