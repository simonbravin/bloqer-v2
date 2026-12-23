"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { blockWhatsAppLink, cancelWhatsAppLink, decideWhatsAppLink, requestWhatsAppLink,
  ServiceError, verifyWhatsAppLink } from "@bloqer/services";
import { getCurrentUser } from "@/lib/auth";

export async function whatsappLinkAction(form: FormData) {
  try {
    const current = await getCurrentUser();
    const user = current?.session.user;
    const tenant = current?.tenantCtx;
    if (!user?.id || !tenant || form.get("user") !== user.id || form.get("tenant") !== tenant.tenantId ||
        form.get("activeCompany") !== (tenant.companyId ?? "")) {
      return { error: "Cambió tu sesión. Volvé a abrir la página." };
    }
    const ctx = { actorUserId: user.id, tenantId: tenant.tenantId, companyId: tenant.companyId, roles: tenant.roles,
      ipAddress: (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || null,
      loginInstance: user.loginInstance, verifiedLoginAt: user.verifiedLoginAt };
    const companyId = form.get("companyId");
    const requestId = form.get("requestId");
    const operation = form.get("operation");
    let message: string;
    switch (operation) {
      case "request":
        await requestWhatsAppLink({ companyId, connectionId: form.get("connectionId"),
          requestKey: form.get("requestKey"), phoneNumber: form.get("phoneNumber"),
          replacesLinkId: form.get("replacesLinkId") || null }, ctx);
        message = "Solicitud registrada. Si recibís el código, ingresalo acá.";
        break;
      case "verify": {
        const proof = await verifyWhatsAppLink({ companyId, requestId, code: form.get("code") }, ctx);
        message = proof.status === "PENDING_APPROVAL" ? "Número verificado. Falta la aprobación." : "Falta comprobar la entrega del código.";
        break;
      }
      case "approve":
      case "reject":
        await decideWhatsAppLink({ companyId, requestId, approve: operation === "approve" }, ctx);
        message = operation === "approve" ? "Vinculación aprobada." : "Solicitud rechazada.";
        break;
      case "cancel":
        await cancelWhatsAppLink({ companyId, requestId }, ctx);
        message = "Solicitud cancelada.";
        break;
      case "block":
        await blockWhatsAppLink({ companyId, linkId: form.get("linkId") }, ctx);
        message = "Acceso por WhatsApp bloqueado.";
        break;
      default: return { error: "Operación no disponible." };
    }
    revalidatePath("/configuracion/perfil");
    revalidatePath("/configuracion/whatsapp");
    return { message };
  } catch (error) {
    if (error instanceof ServiceError) return { error: error.message };
    return { error: "No se pudo comprobar el resultado. Actualizá la página antes de volver a intentar." };
  }
}
