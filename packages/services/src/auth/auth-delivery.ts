import "server-only";

import { getPublicAppBaseUrl, isEmailConfigured } from "@bloqer/config";
import {
  renderAuthEmailHtml,
  renderAuthEmailText,
  renderSecurityNotice,
  sendEmail,
  type EmailSendResult,
} from "@bloqer/email";

export type CredentialsEmailDispatch = {
  dispatched: boolean;
  /** Absolute link; only returned when email is not configured and not production (dev flash). */
  flashLink: string | null;
  skipReason?: "email_not_configured" | "app_url_missing";
  providerError?: string;
  failureKind?: EmailSendResult["failureKind"];
};

function sanitizeEmailSubject(s: string): string {
  return s.replace(/[\r\n\u2028\u2029]+/g, " ").trim().slice(0, 998);
}

function isNonProduction(): boolean {
  return process.env.NODE_ENV !== "production";
}

function buildAuthLink(path: string, rawToken: string): string | null {
  const base = getPublicAppBaseUrl()?.replace(/\/$/, "") ?? "";
  if (!base) return null;
  const url = new URL(path, `${base}/`);
  url.searchParams.set("token", rawToken);
  return url.toString();
}

export async function dispatchAuthEmail(params: {
  toEmail: string;
  subject: string;
  title: string;
  body: string;
  actionLabel: string;
  linkPath: string;
  rawToken: string;
}): Promise<CredentialsEmailDispatch> {
  const absolute = buildAuthLink(params.linkPath, params.rawToken);
  if (!absolute) {
    return { dispatched: false, flashLink: null, skipReason: "app_url_missing" };
  }

  if (!isEmailConfigured()) {
    return {
      dispatched: false,
      flashLink: isNonProduction() ? absolute : null,
      skipReason: "email_not_configured",
    };
  }

  const html = renderAuthEmailHtml({
    title: params.title,
    body: params.body,
    actionLabel: params.actionLabel,
    actionUrlAbsolute: absolute,
  });
  const text = renderAuthEmailText({
    title: params.title,
    body: params.body,
    actionLabel: params.actionLabel,
    actionUrlAbsolute: absolute,
  });

  const res = await sendEmail({
    to: params.toEmail,
    subject: sanitizeEmailSubject(params.subject),
    html,
    text,
  });

  if (res.ok && res.provider === "resend") {
    return { dispatched: true, flashLink: null };
  }

  return {
    dispatched: false,
    flashLink: isNonProduction() ? absolute : null,
    failureKind: res.failureKind ?? "unconfirmed",
    providerError: res.error ?? "send_failed",
  };
}

export function dispatchPasswordReset(emailNorm: string, rawToken: string) {
  return dispatchAuthEmail({
    toEmail: emailNorm,
    subject: "Restablecé tu contraseña en Bloqer",
    title: "Restablecer contraseña",
    body: "Usá el enlace para elegir una contraseña nueva. El enlace vence en una hora.",
    actionLabel: "Elegir contraseña",
    linkPath: "/restablecer-contrasena",
    rawToken,
  });
}

export async function notifyCredentialChange(to: string, title: string) {
  if (!isEmailConfigured()) return;
  try {
    const result = await sendEmail({ to, subject: title, ...renderSecurityNotice(title) });
    if (!result.ok) console.warn("No se confirmó el envío del aviso de seguridad de Bloqer.");
  } catch {
    // The change was committed. Do not expose provider errors or suggest retrying the mutation.
    console.warn("No se pudo enviar el aviso de seguridad de Bloqer.");
  }
}
