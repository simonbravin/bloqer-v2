import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  getWhatsAppCompanySelection,
  linkWhatsAppInboundMessage,
  reconcileWhatsAppInboundMessages,
  reviewWhatsAppInboundMessage,
  ServiceError,
} from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { whatsappInboundHref, whatsappInboundPage, whatsappInboundReviewFilter } from "./whatsapp-inbound-query";

type InboundActionScope = { kind: "company" } | { kind: "order"; projectId: string; purchaseOrderId: string };

/** Shared orchestration for the two authenticated entry points. All authorization
 * and effects remain in services; the order route also binds its exact scope. */
export async function executeWhatsAppInboundAction(scope: InboundActionScope, form: FormData): Promise<string> {
  const originalCtx = await buildTenantServiceContext();
  if (!originalCtx) return "/login";
  if (scope.kind === "order" && (!z.uuid().safeParse(scope.projectId).success || !z.uuid().safeParse(scope.purchaseOrderId).success)) return "/proyectos";
  const path = scope.kind === "company" ? "/configuracion/whatsapp/respuestas"
    : `/proyectos/${scope.projectId}/ordenes-compra/${scope.purchaseOrderId}/whatsapp/respuestas`;
  const text = (key: string) => typeof form.get(key) === "string" ? String(form.get(key)).trim() : "";
  const destination: Record<string, string | undefined> = {
    page: String(whatsappInboundPage(text("page"))),
    revision: whatsappInboundReviewFilter(text("revision")),
  };
  if (z.uuid().safeParse(text("linkFor")).success) {
    destination.linkFor = text("linkFor");
    destination.linkPage = String(whatsappInboundPage(text("linkPage")));
  }
  if (z.uuid().safeParse(text("reconcileAfter")).success) destination.reconcileAfter = text("reconcileAfter");
  try {
    let ctx = originalCtx;
    if (scope.kind === "company") {
      const selection = await getWhatsAppCompanySelection(originalCtx, text("empresa"));
      if (!selection.company) throw new ServiceError("CONFLICT", "Elegí una empresa activa para revisar sus respuestas.");
      ctx = { ...originalCtx, companyId: selection.company.id };
      destination.empresa = selection.company.id;
    }
    const action = text("action");
    let changed: { projectId: string | null; purchaseOrderId: string | null } | null = null;
    if (action === "review") {
      const status = whatsappInboundReviewFilter(text("status"));
      if (!status) throw new ServiceError("VALIDATION", "Elegí un estado de revisión válido.");
      changed = await reviewWhatsAppInboundMessage(ctx, {
        messageId: text("messageId"), status, expectedUpdatedAt: text("expectedUpdatedAt"),
        ...(scope.kind === "order" ? { projectId: scope.projectId, purchaseOrderId: scope.purchaseOrderId } : {}),
      });
      destination.notice = status === "PENDING_REVIEW" ? "La respuesta volvió a por revisar."
        : status === "REVIEWED" ? "Respuesta marcada como revisada." : "Respuesta descartada. Se conserva el historial.";
    } else if (action === "link" && scope.kind === "company") {
      changed = await linkWhatsAppInboundMessage(ctx, {
        messageId: text("messageId"), deliveryId: text("deliveryId"), expectedUpdatedAt: text("expectedUpdatedAt"),
      });
      delete destination.linkFor;
      delete destination.linkPage;
      destination.notice = "Respuesta vinculada al envío. Quedó por revisar; la OC conserva su estado.";
    } else if (action === "reconcile" && scope.kind === "company") {
      const result = await reconcileWhatsAppInboundMessages(ctx, text("reconcileAfter") || null);
      destination.reconcileAfter = result.nextCursor ?? undefined;
      destination.notice = `${result.scanned} respuestas revisadas, ${result.correlated} asociadas y ${result.remaining} sin vínculo. ${result.nextCursor ? "Continuá con el próximo lote." : "Recorrido completo."} No se reenviaron mensajes ni se aplicaron nuevas bajas.`;
    } else {
      throw new ServiceError("VALIDATION", "Acción no válida.");
    }
    revalidatePath("/configuracion/whatsapp/respuestas");
    revalidatePath("/configuracion/whatsapp");
    revalidatePath(path);
    if (changed?.projectId && changed.purchaseOrderId) {
      revalidatePath(`/proyectos/${changed.projectId}/ordenes-compra/${changed.purchaseOrderId}/whatsapp/respuestas`);
    }
    return whatsappInboundHref(path, destination);
  } catch (error) {
    destination.actionError = error instanceof ServiceError ? error.message : "No se pudo confirmar el cambio. Actualizá la bandeja antes de volver a intentarlo.";
    return whatsappInboundHref(path, destination);
  }
}
