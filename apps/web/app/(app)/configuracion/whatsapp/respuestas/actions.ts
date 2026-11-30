"use server";

import { executeWhatsAppInboundAction } from "@/features/communications/whatsapp-inbound-action";

export async function whatsappInboundAdminAction(form: FormData): Promise<string> {
  return executeWhatsAppInboundAction({ kind: "company" }, form);
}
