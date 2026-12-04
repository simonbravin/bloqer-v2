"use server";

import { executeWhatsAppInboundAction } from "@/features/communications/whatsapp-inbound-action";

export async function whatsappInboundOrderAction(projectId: string, purchaseOrderId: string, form: FormData): Promise<string> {
  return executeWhatsAppInboundAction({ kind: "order", projectId, purchaseOrderId }, form);
}
