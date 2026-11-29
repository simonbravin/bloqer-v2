"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { configureWhatsAppConnection, disableWhatsAppConnection, recordWhatsAppConsent, optOutWhatsAppRecipient, recoverWhatsAppAttempts, reconcileWhatsAppEvents, ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

const path = "/configuracion/whatsapp";
export async function whatsappAdminAction(form: FormData) {
  const ctx = await buildTenantServiceContext(); if (!ctx) redirect("/login");
  const text = (key: string) => String(form.get(key) ?? "").trim();
  let message = "Cambios guardados.";
  try {
    switch (text("action")) {
      case "connect": await configureWhatsAppConnection({ wabaId: text("wabaId"), phoneNumberId: text("phoneNumberId"), accessToken: text("accessToken") }, ctx); message = "Conexión verificada y credencial guardada."; break;
      case "disconnect": await disableWhatsAppConnection(text("id"), ctx); message = "Conexión deshabilitada. Se conservó el historial."; break;
      case "consent": {
        const target = text("recipient").split(":");
        await recordWhatsAppConsent({ connectionId: text("connectionId"), contactId: target[0] === "contact" ? target[1] : null, recipientUserId: target[0] === "user" ? target[1] : null, phoneNumber: text("phoneNumber"), consentEvidence: text("consentEvidence") }, ctx);
        message = "Consentimiento registrado. No se envió ningún mensaje."; break;
      }
      case "optout": await optOutWhatsAppRecipient(text("id"), ctx); message = "Baja registrada."; break;
      case "recover": {
        const recovered = await recoverWhatsAppAttempts(ctx), reconciled = await reconcileWhatsAppEvents(ctx);
        message = `Revisión: ${recovered.uncertain} intentos inciertos, ${reconciled.correlated} estados asociados y ${reconciled.remaining} sin asociar en este lote. No se reenviaron mensajes.`; break;
      }
      default: throw new ServiceError("VALIDATION", "Acción no válida.");
    }
  } catch (error) {
    redirect(`${path}?err=${encodeURIComponent(error instanceof ServiceError ? error.message : "No se pudo completar la operación. Intentá nuevamente.")}`);
  }
  revalidatePath(path);
  redirect(`${path}?ok=${encodeURIComponent(message)}`);
}
