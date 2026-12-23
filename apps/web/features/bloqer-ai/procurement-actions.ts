"use server";

import { isProcurementChatEnabled } from "@bloqer/ai/env";
import { AiQuotaError, confirmProcurementDraft, interpretProcurementRequest, procurementChatDestinations,
  procurementReceiptOptions, procurementReceiptOrders, procurementRequestOptions, reviewProcurementDraft,
  ProcurementBudgetsDisabledError, ServiceError, type ProcurementChatDraft, type ProcurementOperation, type ServiceContext } from "@bloqer/services";
import { revalidateProcurementPaths } from "@/features/procurement/lib/revalidate-procurement-paths";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

type Destination = { projectId: string; companyId: string };
async function execute<T>(identity: string, work: (ctx: ServiceContext) => Promise<T>, write = false) {
  try {
    const ctx = await buildTenantServiceContext();
    if (!ctx || !isProcurementChatEnabled() ||
        identity !== JSON.stringify([ctx.actorUserId, ctx.tenantId, ctx.companyId, [...ctx.roles].sort()])) {
      throw new ServiceError("FORBIDDEN", "Cambió la sesión.");
    }
    return { data: await work(ctx) } as const;
  } catch (err) {
    if (err instanceof ServiceError) {
      const denied = ["FORBIDDEN", "NOT_FOUND", "UNAUTHORIZED"].includes(err.code);
      const error = denied && !(err instanceof ProcurementBudgetsDisabledError)
        ? "No tenés acceso a esta operación en esta obra." : err.message;
      return { error, denied, uncertain: false } as const;
    }
    if (err instanceof AiQuotaError) return { error: err.message + " Podés completar la solicitud a mano.", denied: false, uncertain: false } as const;
    return { error: write ? "No se pudo verificar el resultado. Reintentá esta misma confirmación."
      : "No se completó la consulta. Revisá la conexión e intentá de nuevo.", denied: false, uncertain: write } as const;
  }
}

export async function procurementDestinationsAction(identity: string, kind: ProcurementOperation, currentProjectId?: string) {
  return execute(identity, ctx => procurementChatDestinations({ kind, currentProjectId }, ctx));
}
export async function requestOptionsAction(identity: string, target: Destination) {
  return execute(identity, ctx => procurementRequestOptions(target, ctx));
}
export async function interpretRequestAction(identity: string, target: Destination, text: string) {
  return execute(identity, ctx => interpretProcurementRequest({ ...target, text }, ctx));
}
export async function receiptOrdersAction(identity: string, target: Destination) {
  return execute(identity, ctx => procurementReceiptOrders(target, ctx));
}
export async function receiptOptionsAction(identity: string, target: Destination, purchaseOrderId: string) {
  return execute(identity, ctx => procurementReceiptOptions({ ...target, purchaseOrderId }, ctx));
}
export async function reviewProcurementAction(identity: string, draft: ProcurementChatDraft) {
  return execute(identity, ctx => reviewProcurementDraft(draft, ctx));
}
export async function confirmProcurementAction(identity: string, input: { token: string; confirmed: true }) {
  return execute(identity, async ctx => {
    const result = await confirmProcurementDraft(input, ctx);
    try { revalidateProcurementPaths(result.projectId); } catch { /* Already saved. Never create a second draft. */ }
    return result;
  }, true);
}
