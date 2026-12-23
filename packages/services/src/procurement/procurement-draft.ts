import { Prisma } from "@bloqer/database";
import type { CreatePurchaseOrderInput, CreatePurchaseRequestInput } from "@bloqer/validators";

import { assertManualDraftReplay, manualDraftIntent } from "../idempotency/manual-draft";
import { assertCurrentDocumentActor } from "../security/access";
import { assertTenantModuleEnabledWithGate, getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";

export function procurementDraftIntent({ idempotencyKey, ...input }: CreatePurchaseOrderInput | CreatePurchaseRequestInput) {
  return idempotencyKey === undefined ? null : manualDraftIntent(idempotencyKey, input);
}

/** Called after locking the active project and company, before numbering or applying new-draft rules. */
export async function findProcurementDraftReplay(
  tx: Prisma.TransactionClient,
  ctx: ServiceContext,
  scope: { companyId: string; projectId: string },
  entityType: "PurchaseRequest" | "PurchaseOrder",
  intent: ReturnType<typeof manualDraftIntent>,
) {
  const document = { ...scope, tenantId: ctx.tenantId };
  const [gate] = await Promise.all([getTenantModuleGate(ctx, tx), assertCurrentDocumentActor(tx, ctx, document)]);
  assertTenantModuleEnabledWithGate(gate, "PROCUREMENT");
  const where = { ...document, createdBy: ctx.actorUserId, id: intent.id };
  const existing = entityType === "PurchaseRequest"
    ? await tx.purchaseRequest.findFirst({ where, select: { id: true } })
    : await tx.purchaseOrder.findFirst({ where, select: { id: true } });
  if (!existing) return null;
  await assertManualDraftReplay(tx, ctx, {
    ...scope, ...intent, entityType,
    action: entityType === "PurchaseRequest" ? "purchase_request.created" : "purchase_order.created",
  });
  return existing;
}

/** A key outside the authorized scope is never retrieved to resolve a primary-key conflict. */
export function rejectDraftCollision(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    throw new ServiceError("CONFLICT", "No se pudo confirmar este intento. Revisá el listado antes de iniciar otro.");
  }
  throw error;
}
