import type { ScheduledReportRunStatus, ScheduledReportStatus } from "@bloqer/database";
import type { EmailDeliveryStatus } from "@bloqer/database";

export const SCHEDULED_REPORT_STATUS_LABEL: Record<ScheduledReportStatus, string> = {
  ACTIVE: "Activo",
  PAUSED: "Pausado",
  DELETED: "Eliminado",
};

export const SCHEDULED_REPORT_FREQUENCY_LABEL: Record<string, string> = {
  DAILY: "Diario",
  WEEKLY: "Semanal",
  MONTHLY: "Mensual",
};

export const SCHEDULED_REPORT_RUN_STATUS_LABEL: Record<ScheduledReportRunStatus, string> = {
  SUCCESS: "Correcto",
  PARTIAL: "Parcial",
  FAILED: "Fallido",
  SKIPPED: "Omitido",
};

/** Short tooltip / help under run badges — ops should not need server logs. */
export const SCHEDULED_REPORT_RUN_STATUS_HINT: Record<ScheduledReportRunStatus, string> = {
  SUCCESS: "El proveedor aceptó los nuevos envíos de la corrida; no confirma su entrega o lectura.",
  PARTIAL: "Algunos destinatarios se enviaron y otros fallaron u omitieron.",
  FAILED: "La corrida no pudo confirmar el envío del reporte (error de generación o de envío).",
  SKIPPED:
    "La corrida no envió mails (p. ej. Resend no configurado, sin destinatarios, envío pausado o destinatarios ya procesados).",
};

export const EMAIL_DELIVERY_STATUS_LABEL: Record<EmailDeliveryStatus, string> = {
  PENDING: "Pendiente",
  SENT: "Enviado",
  SKIPPED: "Omitido",
  FAILED: "Fallido",
};

/** Clarifies SKIPPED (config) vs FAILED (error) for ops. */
export const EMAIL_DELIVERY_STATUS_HINT: Record<EmailDeliveryStatus, string> = {
  PENDING: "El intento quedó registrado y aún no tiene resultado final.",
  SENT: "El proveedor aceptó el envío; no confirma su entrega al destinatario ni su lectura.",
  SKIPPED:
    "No se intentó enviar (p. ej. Resend apagado, email inválido o destinatario sin casilla). No es un fallo del proveedor.",
  FAILED: "Se intentó enviar y el proveedor o la validación devolvieron error.",
};

export function scheduledReportDeliveryLabel(status: EmailDeliveryStatus): string {
  return status === "PENDING" ? "Sin confirmar" : EMAIL_DELIVERY_STATUS_LABEL[status];
}

export function digestDeliveryPresentation(row: {
  status: EmailDeliveryStatus; errorMessage: string | null; providerMessageId?: string | null; createdAt: Date;
}, now = new Date()): { label: string; hint: string } {
  if (row.status === "SENT") return { label: "Enviado", hint: EMAIL_DELIVERY_STATUS_HINT.SENT };
  if (row.providerMessageId) return { label: "Pendiente de registro", hint: "El proveedor confirmó la aceptación. Se completará el registro local sin volver a enviar el resumen." };
  if (row.status === "PENDING" || (row.status === "FAILED" && !row.errorMessage?.startsWith("provider_rejected: "))) {
    const review = row.status === "FAILED" || now.getTime() - row.createdAt.getTime() >= 15 * 60 * 1000;
    return { label: "Sin confirmar", hint: `${review ? "Requiere revisión. " : ""}No hay confirmación del proveedor. No se repetirá este resumen para evitar duplicados; el día siguiente conserva su programación.` };
  }
  return { label: EMAIL_DELIVERY_STATUS_LABEL[row.status], hint: EMAIL_DELIVERY_STATUS_HINT[row.status] };
}

const PROVIDER_REJECTED_PREFIX = "provider_rejected: ";

export function scheduledReportDeliveryHint(status: EmailDeliveryStatus, errorMessage: string | null): string {
  if (status === "FAILED" && !errorMessage?.startsWith(PROVIDER_REJECTED_PREFIX)) {
    return "No hay constancia de un rechazo del proveedor. No entra en Reintentar fallidos.";
  }
  return status === "PENDING"
    ? "Todavía no se confirmó la aceptación del envío por el proveedor. No entra en Reintentar fallidos."
    : EMAIL_DELIVERY_STATUS_HINT[status];
}

export function scheduledReportDeliveryDetail(row: {
  status: EmailDeliveryStatus;
  skippedReason: string | null;
  errorMessage: string | null;
  providerMessageId?: string | null;
}): string {
  if (row.status === "PENDING" ||
    (row.status === "FAILED" && !row.errorMessage?.startsWith(PROVIDER_REJECTED_PREFIX))) {
    return scheduledReportDeliveryHint(row.status, row.errorMessage);
  }
  const error = row.errorMessage?.startsWith(PROVIDER_REJECTED_PREFIX)
    ? row.errorMessage.slice(PROVIDER_REJECTED_PREFIX.length)
    : row.errorMessage;
  return row.skippedReason ?? error ?? row.providerMessageId ?? scheduledReportDeliveryHint(row.status, row.errorMessage);
}

export function runStatusBadgeVariant(
  status: ScheduledReportRunStatus | null | undefined,
): "default" | "secondary" | "destructive" | "outline" {
  if (!status) return "outline";
  if (status === "SUCCESS") return "default";
  if (status === "FAILED") return "destructive";
  if (status === "SKIPPED") return "outline";
  return "secondary";
}

export function deliveryStatusBadgeVariant(
  status: EmailDeliveryStatus,
): "default" | "secondary" | "destructive" | "outline" {
  if (status === "SENT") return "default";
  if (status === "FAILED") return "destructive";
  return "secondary";
}
