import type { ServiceContext } from "@bloqer/services";

export type AdvanceActor = {
  actorUserId: string;
  tenantId: string;
  activeCompanyId: string | null;
  projectId: string;
};

export type AdvanceOperation =
  | { kind: "register"; purchaseOrderId: string }
  | { kind: "refund"; advanceId: string }
  | { kind: "reverse"; advanceId: string; movementId: string };

export type AdvanceDestination = AdvanceActor & { companyId: string };

export function advanceAttemptPrefix(actor: AdvanceActor, kind: AdvanceOperation["kind"]) {
  return [actor.tenantId, actor.actorUserId, actor.activeCompanyId, actor.projectId, kind] as const;
}

export function advanceAttemptScope(actor: AdvanceActor, companyId: string, operation: AdvanceOperation) {
  return [...advanceAttemptPrefix(actor, operation.kind), companyId,
    operation.kind === "register" ? operation.purchaseOrderId : operation.advanceId] as const;
}

/** The server will independently check the OC or advance against this exact destination. */
export function advanceContext(ctx: ServiceContext | null, expected: AdvanceDestination): ServiceContext | null {
  if (!ctx?.actorUserId || !ctx.tenantId || ctx.actorUserId !== expected?.actorUserId ||
    ctx.tenantId !== expected.tenantId || ctx.companyId !== expected.activeCompanyId ||
    typeof expected.companyId !== "string" || !expected.companyId ||
    (ctx.companyId !== null && ctx.companyId !== expected.companyId) ||
    typeof expected.projectId !== "string" || !expected.projectId) return null;
  return { ...ctx, companyId: expected.companyId };
}
