import {
  APP_NAME,
  notificationEyebrow,
  renderTransactionalEmailHtml,
  renderTransactionalEmailText,
  type EmailContextField,
} from "./transactional-layout";

export type AuthEmailTemplateInput = {
  title: string;
  body: string;
  actionLabel: string;
  actionUrlAbsolute: string;
  organizationName?: string | null;
  contextFields?: EmailContextField[];
};

const AUTH_FOOTER = "Si no pediste este correo, podés ignorarlo.";

export function renderAuthEmailHtml(input: AuthEmailTemplateInput): string {
  return renderTransactionalEmailHtml({
    eyebrow: notificationEyebrow(input.organizationName),
    title: input.title,
    body: input.body,
    contextFields: input.contextFields,
    actionUrlAbsolute: input.actionUrlAbsolute,
    actionLabel: input.actionLabel,
    footer: AUTH_FOOTER,
    showFallbackLink: true,
  });
}

export function renderAuthEmailText(input: AuthEmailTemplateInput): string {
  return renderTransactionalEmailText({
    eyebrow: notificationEyebrow(input.organizationName),
    title: input.title,
    body: input.body,
    contextFields: input.contextFields,
    actionUrlAbsolute: input.actionUrlAbsolute,
    actionLabel: input.actionLabel,
    footer: AUTH_FOOTER,
  });
}

export { APP_NAME };

export function renderRegistrationNotice(input: {
  name: string | null;
  email: string;
  createdAt: Date;
  method: "google" | "credentials";
}) {
  const title = "Nuevo registro en Bloqer";
  const registeredAt = input.createdAt.toLocaleString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    dateStyle: "short",
    timeStyle: "short",
  });
  const notice = {
    eyebrow: notificationEyebrow(null),
    title,
    body: input.method === "google"
      ? "Google confirmó el correo al crear la cuenta."
      : "Al crear la cuenta, el correo quedó pendiente de confirmación. La persona debe verificarlo para ingresar.",
    contextFields: [
      { label: "Nombre", value: input.name?.replace(/\s+/g, " ").trim() || "Sin informar" },
      { label: "Correo", value: input.email },
      { label: "Registro", value: input.method === "google" ? "Google" : "Correo y contraseña" },
      { label: "Fecha y hora (Argentina)", value: registeredAt },
    ],
    actionUrlAbsolute: null,
  };
  return { subject: title, html: renderTransactionalEmailHtml(notice), text: renderTransactionalEmailText(notice) };
}

export function renderSecurityNotice(title: string) {
  const notice = {
    eyebrow: notificationEyebrow(null),
    title,
    body: "Si hiciste este cambio, no necesitás hacer nada más. Si no lo reconocés, contactá de inmediato al administrador de tu organización.",
    actionUrlAbsolute: null,
  };
  return { html: renderTransactionalEmailHtml(notice), text: renderTransactionalEmailText(notice) };
}
