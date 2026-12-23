import { z } from "zod";
import { isWhatsAppInvoiceIntakeEnabled } from "@bloqer/config";
import { prisma, whatsappRepository as repo, type WhatsAppDb, type WhatsAppInvoiceReceipt } from "@bloqer/database";
import { deleteObject, getObjectByteRange, putObject } from "@bloqer/storage";
import { documentIntakeSourceSchema } from "@bloqer/validators";
import { confirmDocumentIntakeSource, prepareDocumentIntake } from "../ap/document-intake.service";
import { checkLegacyInvoiceOriginal } from "../ap/invoice-original";
import { receiptDestinations, requireReceiptAccess, unavailableReceipt } from "../ap/whatsapp-invoice-access";
import { log } from "../audit/audit.service";
import { ServiceError, type ServiceContext } from "../types";
import { verifyInvoiceBytes } from "./whatsapp-invoice-media";
import { canRemoveStaged, receiptStorageKey, stagingInclude } from "./whatsapp-invoice-staging";

const selection = z.object({ receiptId: z.string().guid(), projectId: z.string().guid().nullable() }).strict();
const owned = (ctx: ServiceContext) => ({ tenantId: ctx.tenantId, userId: ctx.actorUserId,
  ...(ctx.companyId ? { companyId: ctx.companyId } : {}) });

async function authorizedReceipt(db: WhatsAppDb, id: string, ctx: ServiceContext, purpose: "open" | "discard" | "cleanup" = "open") {
  if (!isWhatsAppInvoiceIntakeEnabled() || !selection.shape.receiptId.safeParse(id).success) throw unavailableReceipt();
  const row = await db.whatsAppInvoiceReceipt.findFirst({ where: { ...owned(ctx), id,
    ...(purpose === "cleanup"
      ? { OR: [{ storedAt: { not: null } }, { discardedAt: { not: null }, intakeId: null }] }
      : { storedAt: { not: null }, ...(purpose === "discard" ? { intakeId: null } : { discardedAt: null }) }),
  }, include: stagingInclude });
  if (!row) throw unavailableReceipt();
  const auth = await receiptDestinations(db, row, ctx);
  if (!auth) throw unavailableReceipt();
  if (row.intake) await requireReceiptAccess(db, row, row.intake, ctx);
  return { row, auth };
}

export type WhatsAppInvoiceInbox = {
  companyName: string; choices: { projectId: string | null; name: string }[];
  receipts: { id: string; receivedAt: string; mimeType: string; sizeBytes: number;
    intakeId: string | null; projectId: string | null; ready: boolean }[];
}[];

export async function listWhatsAppInvoices(ctx: ServiceContext, options: {
  filter?: "pending" | "finalized" | "discarded"; projectId?: string | null;
} = {}): Promise<WhatsAppInvoiceInbox> {
  if (!isWhatsAppInvoiceIntakeEnabled()) return [];
  const links = await prisma.whatsAppUserLink.findMany({ where: { ...owned(ctx), revokedAt: null, connection: { status: "ACTIVE" } },
    select: { id: true, tenantId: true, companyId: true, userId: true, connectionId: true } });
  const groups: WhatsAppInvoiceInbox = [];
  for (const link of links) {
    const holder = { tenantId: link.tenantId, companyId: link.companyId, connectionId: link.connectionId, userId: link.userId, linkId: link.id };
    const auth = await receiptDestinations(prisma, holder, ctx);
    if (!auth) continue;
    const choices = auth.choices.filter(c => !options.projectId || options.projectId === c.projectId);
    if (!choices.length) continue;
    const projects = choices.flatMap(c => c.projectId ? [c.projectId] : []);
    const rows = await prisma.whatsAppInvoiceReceipt.findMany({ where: { ...holder, discardedAt: null, storedAt: { not: null },
      link: { revokedAt: null, connection: { status: "ACTIVE" } },
      OR: [
        ...(!options.filter || options.filter === "pending" ? [{ intakeId: null }] : []),
        { intake: { tenantId: holder.tenantId, companyId: holder.companyId, createdBy: holder.userId,
          OR: [{ projectId: { in: projects } }, ...(choices.some(c => c.projectId === null) ? [{ projectId: null }] : [])],
          ...(options.filter === "finalized" ? { finalizedAt: { not: null } } :
            options.filter === "discarded" ? { discardedAt: { not: null } } : { discardedAt: null, finalizedAt: null }) } },
      ] }, orderBy: [{ storedAt: "desc" }, { id: "desc" }],
      select: { id: true, storedAt: true, mimeType: true, sizeBytes: true, projectId: true, intakeId: true,
        intake: { select: { projectId: true, sourceDocument: { select: { status: true } } } } } });
    const receipts = rows.flatMap(row => {
      if (!row.storedAt || !row.sizeBytes || (row.intakeId && (!row.intake || row.intake.projectId !== row.projectId))) return [];
      return [{ id: row.id, receivedAt: row.storedAt.toISOString(), mimeType: row.mimeType, sizeBytes: row.sizeBytes,
        intakeId: row.intakeId, projectId: row.projectId, ready: !!row.intake && row.intake.sourceDocument?.status !== "UPLOADING" }];
    });
    if (receipts.length) groups.push({ companyName: auth.companyName, choices, receipts });
  }
  return groups;
}

async function readStaged(row: WhatsAppInvoiceReceipt) {
  if (!row.sizeBytes) throw unavailableReceipt();
  const bytes = await getObjectByteRange(receiptStorageKey(row), 0, row.sizeBytes);
  if (!await verifyInvoiceBytes(bytes, row, row.sizeBytes)) throw unavailableReceipt();
  return bytes;
}

export async function readWhatsAppInvoiceOriginal(id: string, ctx: ServiceContext) {
  const { row } = await authorizedReceipt(prisma, id, ctx);
  if (row.intakeId) throw unavailableReceipt();
  const bytes = await readStaged(row);
  const current = await authorizedReceipt(prisma, id, ctx);
  if (current.row.intakeId) throw unavailableReceipt();
  return { bytes, mimeType: row.mimeType };
}

// The transfer/discard is durable before the storage operation. DELETE is
// idempotent, so a retry can finish this step even after losing the response.
async function removeStaged(row: WhatsAppInvoiceReceipt, discarded = false) {
  try {
    await deleteObject(receiptStorageKey(row));
  } catch {
    throw new ServiceError("CONFLICT", discarded
      ? "Comprobante descartado. Volvé a confirmar el descarte para eliminar la copia temporal."
      : "Original transferido. Reintentá con el mismo destino para eliminar la copia temporal.");
  }
}

async function finishTransfer(row: Awaited<ReturnType<typeof authorizedReceipt>>["row"], intakeId: string) {
  if (row.intakeId !== intakeId || !canRemoveStaged(row)) throw unavailableReceipt();
  await removeStaged(row);
  return { intakeId };
}

/** Recover only post-commit storage work. A browser marker cannot authorize
 * an assignment, a discard or deletion of the only copy of an original. */
export async function cleanupWhatsAppInvoiceStaging(id: string, ctx: ServiceContext) {
  const { row } = await authorizedReceipt(prisma, id, ctx, "cleanup");
  if (canRemoveStaged(row)) {
    await removeStaged(row, Boolean(row.discardedAt));
    return true;
  }
  return false;
}

/** The only inputs accepted from the browser are the receipt and an explicit destination.
 * The receipt ID doubles as D-154's stable idempotency key after a network interruption. */
export async function openWhatsAppInvoice(input: unknown, ctx: ServiceContext) {
  const parsed = selection.safeParse(input);
  if (!parsed.success) throw new ServiceError("VALIDATION", "Elegí un destino para continuar.");
  const { receiptId, projectId } = parsed.data;
  const { row, auth } = await authorizedReceipt(prisma, receiptId, ctx);
  if (!auth.choices.some(choice => choice.projectId === projectId) || (row.intakeId && row.projectId !== projectId)) throw unavailableReceipt();
  if (row.intake && row.intake.sourceDocument?.status !== "UPLOADING") {
    return finishTransfer(row, row.intake.id);
  }
  await checkLegacyInvoiceOriginal({ tenantId: row.tenantId, companyId: row.companyId, projectId }, row.sha256, row.sizeBytes);
  const extension = row.mimeType.split("/")[1];
  const source = documentIntakeSourceSchema.parse({ originalFileName: "WhatsApp-" + row.id.slice(0, 8) + "." + extension,
    sha256: row.sha256, sizeBytes: row.sizeBytes, mimeType: row.mimeType });
  const item = await prepareDocumentIntake({ idempotencyKey: receiptId, projectId, source }, auth.ctx, auth.chat, receiptId);
  if (!item.source) throw unavailableReceipt();
  if (item.source.verified) {
    return finishTransfer((await authorizedReceipt(prisma, receiptId, ctx)).row, item.id);
  }
  const doc = await prisma.documentAttachment.findFirst({ where: { id: item.source.id, tenantId: row.tenantId, companyId: row.companyId,
    projectId, linkedEntityId: item.id, linkedEntityType: "DOCUMENT_INTAKE_ITEM", uploadedBy: row.userId, storageProvider: "R2" },
    select: { storageKey: true, status: true } });
  if (!doc || !doc.storageKey.startsWith(row.tenantId + "/" + (projectId ?? "global") + "/")) throw unavailableReceipt();
  try {
    if (doc.status === "UPLOADING") {
      const bytes = await readStaged(row);
      await authorizedReceipt(prisma, receiptId, ctx);
      await putObject(doc.storageKey, bytes, source.mimeType);
    }
    await confirmDocumentIntakeSource(item.id, auth.ctx, auth.chat);
  } catch (error) {
    // A concurrent retry can finish the transfer and remove the staging object first.
    const fresh = await authorizedReceipt(prisma, receiptId, ctx);
    if (!canRemoveStaged(fresh.row)) throw error;
    return finishTransfer(fresh.row, item.id);
  }
  return finishTransfer((await authorizedReceipt(prisma, receiptId, ctx)).row, item.id);
}

export async function discardWhatsAppInvoice(id: string, ctx: ServiceContext) {
  const { row } = await authorizedReceipt(prisma, id, ctx, "discard");
  await repo.transaction(async db => {
    await repo.lockCompany(row, db);
    const current = await authorizedReceipt(db, id, ctx, "discard");
    if (current.row.discardedAt) return;
    await db.whatsAppInvoiceReceipt.update({ where: { id, intakeId: null }, data: { discardedAt: new Date(), updatedBy: ctx.actorUserId } });
    await log({ ...current.auth.ctx, action: "whatsapp.invoice_discarded", entityType: "WhatsAppInvoiceReceipt", entityId: id,
      after: { stored: false } }, db);
  });
  await removeStaged(row, true);
  return { discarded: true };
}
