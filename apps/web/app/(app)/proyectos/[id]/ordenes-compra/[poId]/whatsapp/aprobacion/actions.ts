"use server";

import { z } from "zod";
import { getApprovalWhatsApp, getApprovalWhatsAppReview, inspectApprovalWhatsAppTemplate, prepareApprovalWhatsApp, sendApprovalWhatsApp, discardApprovalWhatsApp, ServiceError, type ServiceContext, type InspectApprovalWhatsAppInput, type PrepareApprovalWhatsAppInput } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

async function execute<T>(projectId: string, orderId: string, work: (ctx: ServiceContext) => Promise<T>) {
  try {
    if (!z.string().uuid().safeParse(projectId).success || !z.string().uuid().safeParse(orderId).success) throw new ServiceError("VALIDATION", "Orden inválida.");
    const ctx = await buildTenantServiceContext(); if (!ctx) throw new ServiceError("FORBIDDEN", "Tu sesión venció. Iniciá sesión nuevamente.");
    return { ok: true as const, data: await work(ctx) };
  } catch (error) {
    return { ok: false as const, error: error instanceof ServiceError ? error.message : "No se pudo completar. Actualizá el seguimiento antes de volver a confirmar." };
  }
}
export async function loadApprovalWhatsAppAction(projectId: string, orderId: string, page: number, recipientPage: number) {
  return execute(projectId, orderId, ctx => getApprovalWhatsApp(orderId, projectId, ctx, page, recipientPage));
}
export async function inspectApprovalWhatsAppAction(projectId: string, orderId: string, input: InspectApprovalWhatsAppInput) {
  return execute(projectId, orderId, ctx => inspectApprovalWhatsAppTemplate(orderId, projectId, input, ctx));
}
export async function prepareApprovalWhatsAppAction(projectId: string, orderId: string, input: PrepareApprovalWhatsAppInput) {
  return execute(projectId, orderId, async ctx => {
    const result = await prepareApprovalWhatsApp(orderId, projectId, input, ctx);
    return getApprovalWhatsAppReview(orderId, projectId, result.id, ctx);
  });
}
export async function reviewApprovalWhatsAppAction(projectId: string, orderId: string, deliveryId: string) {
  return execute(projectId, orderId, ctx => getApprovalWhatsAppReview(orderId, projectId, deliveryId, ctx));
}
export async function sendApprovalWhatsAppAction(projectId: string, orderId: string, deliveryId: string, attemptId: string, confirmed: boolean) {
  return execute(projectId, orderId, ctx => {
    if (confirmed !== true) throw new ServiceError("VALIDATION", "Confirmá el destinatario, el mensaje y el enlace antes de enviar.");
    return sendApprovalWhatsApp(orderId, projectId, deliveryId, attemptId, ctx);
  });
}
export async function discardApprovalWhatsAppAction(projectId: string, orderId: string, deliveryId: string, attemptId: string) {
  return execute(projectId, orderId, ctx => discardApprovalWhatsApp(orderId, projectId, deliveryId, attemptId, ctx));
}
