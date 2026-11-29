"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getPurchaseOrderWhatsApp, getPurchaseOrderWhatsAppReview, inspectPurchaseOrderWhatsAppTemplate, preparePurchaseOrderWhatsApp, sendPurchaseOrderWhatsApp, ServiceError, type ServiceContext, type PreparePurchaseOrderWhatsAppInput } from "@bloqer/services";
import { renderPurchaseOrderPdf } from "@bloqer/report-pdf";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

async function execute<T>(projectId: string, purchaseOrderId: string, work: (ctx: ServiceContext) => Promise<T>) {
  try {
    if (!z.string().uuid().safeParse(projectId).success || !z.string().uuid().safeParse(purchaseOrderId).success) throw new ServiceError("VALIDATION", "Orden inválida.");
    const ctx = await buildTenantServiceContext(); if (!ctx) throw new ServiceError("FORBIDDEN", "Tu sesión venció. Iniciá sesión nuevamente.");
    return { ok: true as const, data: await work(ctx) };
  } catch (error) {
    return { ok: false as const, error: error instanceof ServiceError ? error.message : "No se pudo completar la operación. Actualizá el seguimiento para comprobar el resultado antes de volver a confirmar." };
  }
}
export async function loadOrderWhatsAppAction(projectId: string, purchaseOrderId: string, page: number) {
  return execute(projectId, purchaseOrderId, ctx => getPurchaseOrderWhatsApp(purchaseOrderId, projectId, ctx, page));
}
export async function inspectOrderWhatsAppAction(projectId: string, purchaseOrderId: string, name: string, language: string) {
  return execute(projectId, purchaseOrderId, ctx => inspectPurchaseOrderWhatsAppTemplate(purchaseOrderId, projectId, { name, language }, ctx));
}
export async function prepareOrderWhatsAppAction(projectId: string, purchaseOrderId: string, input: PreparePurchaseOrderWhatsAppInput) {
  return execute(projectId, purchaseOrderId, async ctx => {
    const result = await preparePurchaseOrderWhatsApp(purchaseOrderId, projectId, input, ctx, renderPurchaseOrderPdf);
    revalidatePath(`/proyectos/${projectId}/ordenes-compra/${purchaseOrderId}`);
    return getPurchaseOrderWhatsAppReview(purchaseOrderId, projectId, result.id, ctx);
  });
}
export async function reviewOrderWhatsAppAction(projectId: string, purchaseOrderId: string, deliveryId: string) {
  return execute(projectId, purchaseOrderId, ctx => getPurchaseOrderWhatsAppReview(purchaseOrderId, projectId, deliveryId, ctx));
}
export async function sendOrderWhatsAppAction(projectId: string, purchaseOrderId: string, deliveryId: string, attemptId: string, confirmed: boolean) {
  return execute(projectId, purchaseOrderId, async ctx => {
    if (confirmed !== true) throw new ServiceError("VALIDATION", "Confirmá el destinatario, el mensaje y el PDF antes de enviar.");
    const result = await sendPurchaseOrderWhatsApp(purchaseOrderId, projectId, deliveryId, attemptId, ctx);
    revalidatePath(`/proyectos/${projectId}/ordenes-compra/${purchaseOrderId}`);
    revalidatePath("/configuracion/whatsapp");
    return result;
  });
}
