import type { Prisma } from "@bloqer/database";
import type { ProcurementDocumentReview } from "@bloqer/validators";

import { ServiceError } from "../types";

type Document = { id: string; tenantId: string; projectId: string; companyId: string; updatedAt: Date };

/** Compare only after the document and its scope have been authorized. */
export function assertProcurementDocumentReview(document: Document, review: ProcurementDocumentReview) {
  if (!review || document.id !== review.id || document.projectId !== review.projectId || document.companyId !== review.companyId) {
    throw new ServiceError("CONFLICT", "Volvé a abrir el documento para verificar la empresa y la obra.");
  }
  if (document.updatedAt.toISOString() !== review.expectedUpdatedAt) {
    throw new ServiceError("CONFLICT", "El documento cambió desde que lo abriste. Recargá y revisá los cambios antes de continuar.");
  }
}

/** Call after the project and company locks, before reading the order and its lines. */
export async function lockReviewedPurchaseOrder(tx: Prisma.TransactionClient, order: Document) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM purchase_orders
    WHERE id = ${order.id} AND "tenantId" = ${order.tenantId}
      AND "projectId" = ${order.projectId} AND "companyId" = ${order.companyId}
    FOR UPDATE`;
  if (rows.length !== 1) throw new ServiceError("CONFLICT", "La orden cambió de empresa u obra. Volvé a abrirla.");
}

/** An edit always invalidates the prior review, even within one timestamp tick. */
export function nextProcurementRevision(previous: Date): Date {
  return new Date(Math.max(Date.now(), previous.getTime() + 1));
}
