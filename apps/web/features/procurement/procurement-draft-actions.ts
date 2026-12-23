"use server";

import { getPurchaseOrderById, getPurchaseRequestById, ServiceError, type ServiceContext } from "@bloqer/services";
import { idempotencyKeySchema } from "@bloqer/validators";
import { getCurrentUser } from "@/lib/auth";

export type ProcurementDraftActor = Pick<ServiceContext, "actorUserId" | "tenantId">;

/** A local UUID is a lookup hint, never permission to return another actor's document. */
export async function verifyProcurementDraftAction(
  kind: "order" | "request",
  id: string,
  scope: ProcurementDraftActor & { companyId: string; projectId: string },
): Promise<boolean> {
  const current = await getCurrentUser();
  if (!current?.tenantCtx || !scope || current.session.user.id !== scope.actorUserId ||
      current.tenantCtx.tenantId !== scope.tenantId ||
      (current.tenantCtx.companyId && current.tenantCtx.companyId !== scope.companyId) ||
      (kind !== "order" && kind !== "request") || !idempotencyKeySchema.safeParse(id).success) return false;
  const ctx = {
    actorUserId: current.session.user.id,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };
  try {
    const document = kind === "order" ? await getPurchaseOrderById(id, ctx) : await getPurchaseRequestById(id, ctx);
    return document.createdBy === ctx.actorUserId && document.companyId === scope.companyId &&
      document.projectId === scope.projectId && document.tenantId === ctx.tenantId;
  } catch (error) {
    if (error instanceof ServiceError) return false;
    throw error;
  }
}
