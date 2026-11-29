"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { configureWhatsAppConnection, disableWhatsAppConnection, recordWhatsAppConsent, optOutWhatsAppRecipient, recoverWhatsAppAttempts, reconcileWhatsAppEvents, getWhatsAppCompanySelection, ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

const path = "/configuracion/whatsapp";
export async function whatsappAdminAction(form: FormData) {
  const originalCtx = await buildTenantServiceContext(); if (!originalCtx) redirect("/login");
  const text = (key: string) => String(form.get(key) ?? "").trim();
  const destination = new URLSearchParams();
  for (const key of ["page", "recipientPage", "reconcileAfter"]) if (text(key)) destination.set(key, text(key));
  let message = "Cambios guardados.";
  try {
    const selection = await getWhatsAppCompanySelection(originalCtx, text("empresa"));
    if (!selection.company) throw new ServiceError("CONFLICT", "Elegí una empresa activa para gestionar WhatsApp.");
    destination.set("empresa", selection.company.id);
    const ctx = { ...originalCtx, companyId: selection.company.id };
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
        const recovered = await recoverWhatsAppAttempts(ctx), reconciled = await reconcileWhatsAppEvents(ctx, text("reconcileAfter") || null);
        if (reconciled.nextCursor) destination.set("reconcileAfter", reconciled.nextCursor); else destination.delete("reconcileAfter");
        message = `Revisión: ${recovered.uncertain} intentos inciertos, ${reconciled.scanned} estados revisados, ${reconciled.correlated} asociados y ${reconciled.remaining} pendientes en la empresa. ${reconciled.nextCursor ? "Continuá con el próximo lote." : "Recorrido completo."} No se reenviaron mensajes.`; break;
      }
      default: throw new ServiceError("VALIDATION", "Acción no válida.");
    }
  } catch (error) {
    destination.set("actionError", error instanceof ServiceError ? error.message : "No se pudo completar la operación. Intentá nuevamente.");
    redirect(`${path}?${destination}`);
  }
  revalidatePath(path);
  destination.set("notice", message);
  redirect(`${path}?${destination}`);
}
