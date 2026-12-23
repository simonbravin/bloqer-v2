import { createHash } from "node:crypto";
import type { Prisma } from "@bloqer/database";
import { ServiceError, type ServiceContext } from "../types";
import { requireIdempotencyKey } from "./idempotency";

/** As in contracts and RFIs, use the UUID as the draft's ID and seal the validated
 * request in its creation audit. A later edit is not the original request. */
export function manualDraftIntent(key: string, input: unknown) {
  const id = requireIdempotencyKey(key);
  const serialized = JSON.stringify(input, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]]))
      : value);
  return { id, requestHash: createHash("sha256").update(serialized).digest("hex") };
}

/** Manual invoices use the document UUID. Paid and consolidated invoices
 * use the existing idempotencyKey column. Serialize a shared intent across
 * both namespaces, including requests racing with a change of destination. */
export async function lockInvoiceAttempt(tx: Prisma.TransactionClient, tenantId: string, key: string) {
  const intent = JSON.stringify(["supplier-invoice", tenantId, requireIdempotencyKey(key)]);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${intent}, 0))`;
}

/** Call only after authorizing and locking the document destination. Never use
 * the submitted ID alone to recover a record from another actor or context. */
export async function assertManualDraftReplay(
  tx: Prisma.TransactionClient,
  ctx: ServiceContext,
  draft: ReturnType<typeof manualDraftIntent> & {
    companyId: string;
    projectId: string | null;
    entityType: "PurchaseRequest" | "PurchaseOrder" | "SupplierInvoice";
    action: string;
  },
) {
  const { companyId, projectId, entityType, action, id, requestHash } = draft;
  const match = await tx.auditLog.findFirst({
    where: { tenantId: ctx.tenantId, actorUserId: ctx.actorUserId, companyId, projectId,
      entityType, entityId: id, action, after: { path: ["requestHash"], equals: requestHash } },
    select: { id: true },
  });
  if (!match) throw new ServiceError("CONFLICT",
    "Este intento no coincide con el guardado original. Revisá el listado antes de iniciar otra carga.");
}
