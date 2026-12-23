import { createHash } from "node:crypto";
import { prisma, type Prisma } from "@bloqer/database";
import { getObjectByteRange } from "@bloqer/storage";
import { DOCUMENT_INTAKE_MAX_BYTES } from "@bloqer/validators";
import { ServiceError } from "../types";

type Scope = { tenantId: string; companyId: string; projectId: string | null };

export const duplicateInvoiceOriginal = () => new ServiceError("CONFLICT",
  "Este archivo ya generó una factura en ese destino. Revisá las facturas antes de continuar.");

export function invoiceOriginalSha256(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
    throw new ServiceError("VALIDATION", "Volvé a seleccionar el archivo original de la factura.");
  }
  return value;
}

/** Older signed uploads have no digest. Only read same-size originals from
 * invoices in this exact destination. Never rewrite history or hold a SQL lock
 * during storage I/O. All new confirmations persist a server-verified digest. */
export async function checkLegacyInvoiceOriginal(scope: Scope, sha256: string, sizeBytes: number | null) {
  if (!sizeBytes || sizeBytes < 1 || sizeBytes > DOCUMENT_INTAKE_MAX_BYTES) {
    throw new ServiceError("VALIDATION", "No se pudo verificar el tamaño del original.");
  }
  const { tenantId, companyId, projectId } = scope;
  const legacy = await prisma.documentAttachment.findMany({
    where: { tenantId, projectId, sizeBytes, storageProvider: "R2", linkedEntityType: "SUPPLIER_INVOICE",
      linkedEntityId: { not: null }, status: { in: ["ACTIVE", "ARCHIVED"] },
      OR: [{ companyId, contentSha256: null }, { companyId: null, OR: [{ contentSha256: null }, { contentSha256: sha256 }] }] },
    select: { linkedEntityId: true, storageKey: true, contentSha256: true },
  });
  if (!legacy.length) return;
  const parents = await prisma.supplierInvoice.findMany({ where: { tenantId, companyId, projectId,
    id: { in: legacy.map(row => row.linkedEntityId!) } }, select: { id: true } });
  const ids = new Set(parents.map(row => row.id));
  for (const doc of legacy) {
    if (!ids.has(doc.linkedEntityId!)) continue;
    if (doc.contentSha256 === sha256) throw duplicateInvoiceOriginal();
    const [org, site, object, name, ...rest] = doc.storageKey.split("/");
    const unavailable = () => new ServiceError("CONFLICT",
      "No se pudo comparar un comprobante anterior. Reintentá con el mismo archivo y destino.");
    if (org !== tenantId || site !== (projectId ?? "global") || !object || !name || rest.length) throw unavailable();
    const bytes: Buffer = await getObjectByteRange(doc.storageKey, 0, sizeBytes).catch(() => { throw unavailable(); });
    if (bytes.length !== sizeBytes) throw unavailable();
    if (createHash("sha256").update(bytes).digest("hex") === sha256) throw duplicateInvoiceOriginal();
  }
}

/** D-166 in the reverse direction. The caller holds the destination company lock.
 * Pending personal receipts are private and have not created an invoice.
 * Ordinary fiscal similarities retain the D-154 review and warning flow. */
export async function assertWebInvoiceOriginal(
  tx: Prisma.TransactionClient, scope: Scope, digest: string, currentInvoiceId?: string,
) {
  const sha256 = invoiceOriginalSha256(digest);
  if (!sha256) return;
  const { tenantId, companyId, projectId } = scope;
  const existing = await tx.whatsAppInvoiceReceipt.findFirst({
    where: { tenantId, companyId, projectId, sha256, finalizedAt: { not: null }, discardedAt: null,
      intake: { tenantId, companyId, projectId, declaredSourceSha256: sha256,
        resultInvoiceId: { not: currentInvoiceId ?? null }, finalizedAt: { not: null } } },
    select: { id: true },
  });
  if (existing) throw duplicateInvoiceOriginal();
}
