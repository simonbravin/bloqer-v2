import { createHash } from "node:crypto";
import { prisma, Prisma, type DocumentIntakeItem } from "@bloqer/database";
import { getPresignedPutUrl } from "@bloqer/storage";
import {
  prepareDocumentIntakeSchema, documentIntakeReviewSchema, documentIntakeVersionSchema,
  saveDocumentIntakeReviewSchema, intakeHasOrderAllocations, intakeCurrency, intakeParentSearchSchema, type IntakeParentSearch,
  type PrepareDocumentIntakeInput, type DocumentIntakeReview,
} from "@bloqer/validators";
import { ServiceError, type ServiceContext } from "../types";
import { log } from "../audit/audit.service";
import { canMutateApForScope, canViewApProjectArea, canViewCompanyAp } from "./ap-access";
import { resolveAccessibleProjectScope } from "../security/access";
import { lockProjectForMutation } from "../project/project-write-lock";
import { createDocumentIntakeSourceMetadata, confirmDocumentUpload } from "../documents/document.service";
import { resolveFolderIdForUpload } from "../documents/document-folder.service";
import { requireDocumentLinkAccess, canViewDocumentByLink } from "../documents/document-link-scope";
import { getSupplierInvoiceById } from "./supplier-invoice.service";
import { intakeContext, intakeInboxContext, intakeMutationContext, type IntakeAccess, type IntakeChatContext } from "./document-intake-access";
import { checkIntakeFiscalLinks, createIntakeFiscalDraft, intakeParentDetails } from "./document-intake-fiscal";
import { checkReceiptDuplicate, invoiceAuthority, requireReceiptAccess, unavailableReceipt } from "./whatsapp-invoice-access";
import { findDocumentIntakeMatches } from "./document-intake-matches";
import { assertWebInvoiceOriginal, checkLegacyInvoiceOriginal } from "./invoice-original";
import { reviewedFiscalReference } from "./intake-fiscal-reference";
import { checkIntakeOrderLinks, confirmedIntakeAllocations } from "./document-intake-order-links";

type Db = Prisma.TransactionClient;
const transactionOptions = { maxWait: 10_000, timeout: 30_000 };
const sourceSelect = { id: true, originalFileName: true, mimeType: true, sizeBytes: true,
  status: true, contentSha256: true, companyId: true, projectId: true, linkedEntityId: true, linkedEntityType: true } as const;

function parse<T>(result: { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } }): T {
  if (!result.success) throw new ServiceError("VALIDATION", result.error.issues[0]?.message ?? "Datos inválidos");
  return result.data;
}

function activeCompany(ctx: ServiceContext): string {
  if (!ctx.companyId) throw new ServiceError("VALIDATION", "Seleccioná una empresa para abrir el ingreso documental");
  return ctx.companyId;
}

function assertCanEdit(item: Pick<DocumentIntakeItem, "projectId" | "finalizedAt" | "discardedAt">, ctx: ServiceContext, allowDiscarded = false) {
  if (!canMutateApForScope(ctx.roles, item.projectId)) throw new ServiceError("FORBIDDEN", "Sin permisos para modificar este ingreso");
  if (item.finalizedAt) throw new ServiceError("CONFLICT", "Este ingreso ya creó un borrador. Abrí la factura existente.");
  if (item.discardedAt && !allowDiscarded) throw new ServiceError("CONFLICT", "Reabrí el ingreso antes de continuar");
}

async function findIntake(id: string, ctx: ServiceContext, db: Db, expectedProjectId?: string | null) {
  const item = await db.documentIntakeItem.findFirst({ where: { id, tenantId: ctx.tenantId, companyId: activeCompany(ctx),
      ...(expectedProjectId !== undefined ? { projectId: expectedProjectId } : {}) },
    include: { whatsAppReceipt: true } });
  if (!item) throw new ServiceError("NOT_FOUND", "Ingreso no encontrado");
  return item;
}

async function load(id: string, ctx: ServiceContext, expectedProjectId?: string | null) {
  const item = await findIntake(id, ctx, prisma, expectedProjectId);
  if (item.whatsAppReceipt) await requireReceiptAccess(prisma, item.whatsAppReceipt, item, ctx);
  const actor = await intakeContext(prisma, item, ctx, "VIEW");
  return { item, actor };
}

async function lockAndLoad(tx: Db, initial: DocumentIntakeItem, ctx: ServiceContext, action: IntakeAccess | "FINALIZE", chat?: IntakeChatContext) {
  if (initial.projectId) await lockProjectForMutation(tx, initial.projectId, ctx.tenantId);
  await tx.$queryRaw`SELECT id FROM companies WHERE id = ${initial.companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
  await tx.$queryRaw`SELECT id FROM document_intake_items WHERE id = ${initial.id} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
  const item = await findIntake(initial.id, ctx, tx);
  if (item.projectId !== initial.projectId) throw new ServiceError("CONFLICT", "La obra del ingreso cambió. Recargá la bandeja.");
  if (chat && item.createdBy !== ctx.actorUserId) throw new ServiceError("FORBIDDEN", "No tenés acceso a esta carga.");
  const creating = action === "FINALIZE" && !(item.resultInvoiceId && item.finalizedAt);
  if (creating && item.sourceDocumentId) {
    await tx.$queryRaw`SELECT id FROM document_attachments WHERE id = ${item.sourceDocumentId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
  }
  if (item.whatsAppReceipt) await requireReceiptAccess(tx, item.whatsAppReceipt, item, ctx);
  const access = action === "FINALIZE" ? (creating ? "EDIT_REVIEW" : "VIEW") : action;
  const actor = await intakeContext(tx, item, ctx, access, chat);
  return { item, actor };
}

function checkVersion(item: DocumentIntakeItem, expected: number) {
  if (item.reviewVersion !== expected) throw new ServiceError("CONFLICT", "La revisión cambió en otra sesión. Recargá antes de continuar.");
}

async function audit(item: DocumentIntakeItem, action: string, ctx: ServiceContext, tx: Db) {
  await log({ ...ctx, companyId: item.companyId, projectId: item.projectId, action,
    entityType: "DocumentIntakeItem", entityId: item.id,
    after: { reviewVersion: item.reviewVersion, sourceDocumentId: item.sourceDocumentId,
      resultInvoiceId: item.resultInvoiceId, submittedPayloadHash: item.submittedPayloadHash } }, tx);
}

async function view(item: DocumentIntakeItem, ctx: ServiceContext, includeReview = true) {
  const source = item.sourceDocumentId ? await prisma.documentAttachment.findFirst({
    where: { id: item.sourceDocumentId, tenantId: ctx.tenantId }, select: sourceSelect,
  }) : null;
  if (item.sourceDocumentId && (!source || source.companyId !== item.companyId || source.projectId !== item.projectId ||
    source.linkedEntityId !== (item.resultInvoiceId ?? item.id) ||
    source.linkedEntityType !== (item.resultInvoiceId ? "SUPPLIER_INVOICE" : "DOCUMENT_INTAKE_ITEM"))) {
    throw new ServiceError("CONFLICT", "El original no corresponde a este ingreso");
  }
  const result = item.resultInvoiceId ? await getSupplierInvoiceById(item.resultInvoiceId, ctx, item.projectId) : null;
  const review = includeReview && item.reviewPayload ? parse(documentIntakeReviewSchema.safeParse(item.reviewPayload)) : null;
  // A saved, incomplete review can contain unvalidated IDs. Resolve only labels
  // within the already-authorized AP scope, never an arbitrary related record.
  const wbsIds = [...new Set(review?.invoice.lines.flatMap(line => line.wbsNodeId ? [line.wbsNodeId] : []) ?? [])];
  const [supplier, order, nodes, linkedOrders, parent] = await Promise.all([
    review?.invoice.supplierContactId ? prisma.contact.findFirst({
      where: { id: review.invoice.supplierContactId, tenantId: item.tenantId }, select: { legalName: true },
    }) : null,
    review?.invoice.purchaseOrderId && item.projectId ? prisma.purchaseOrder.findFirst({
      where: { id: review.invoice.purchaseOrderId, tenantId: item.tenantId, companyId: item.companyId, projectId: item.projectId },
      select: { number: true },
    }) : null,
    wbsIds.length && item.projectId ? prisma.wbsNode.findMany({
      where: { id: { in: wbsIds }, budget: { tenantId: item.tenantId, projectId: item.projectId,
        OR: [{ companyId: item.companyId }, { companyId: null }] } },
      select: { id: true, code: true, name: true },
    }) : [],
    review && intakeHasOrderAllocations(review) && review.orderAllocations.length && item.projectId && review.invoice.supplierContactId ? prisma.purchaseOrder.findMany({
      where: { id: { in: review.orderAllocations.map(row => row.purchaseOrderId) }, tenantId: item.tenantId,
        companyId: item.companyId, projectId: item.projectId, supplierContactId: review.invoice.supplierContactId, currency: intakeCurrency(review) },
      select: { id: true, number: true },
    }) : [],
    review?.version === 3 && review.parentInvoiceId ? intakeParentDetails(prisma, item, review.parentInvoiceId, ctx).catch(error => {
      if (error instanceof ServiceError && ["NOT_FOUND", "CONFLICT", "FORBIDDEN"].includes(error.code)) return null;
      throw error;
    }) : null,
  ]);
  return {
    id: item.id, projectId: item.projectId, batchKey: item.batchKey, reviewVersion: item.reviewVersion,
    hasReview: item.reviewPayload !== null,
    review, resultKind: result?.documentKind ?? null, resultCurrency: result?.currency ?? null,
    reviewLabels: { supplierName: supplier?.legalName ?? null, parent,
      purchaseOrderCode: order ? `OC-${String(order.number).padStart(3, "0")}` : null,
      orderCodes: Object.fromEntries(linkedOrders.map(row => [row.id, `OC-${String(row.number).padStart(3, "0")}`])),
      wbsNames: Object.fromEntries(nodes.map(node => [node.id, `${node.code} · ${node.name}`])) },
    source: source ? { id: source.id, originalFileName: source.originalFileName, mimeType: source.mimeType,
      sizeBytes: source.sizeBytes, status: source.status, verified: (source.status === "ACTIVE" || Boolean(item.finalizedAt && source.status === "ARCHIVED")) && source.contentSha256 === item.declaredSourceSha256 } : null,
    resultInvoiceId: item.resultInvoiceId, finalizedAt: item.finalizedAt?.toISOString() ?? null,
    discardedAt: item.discardedAt?.toISOString() ?? null, createdAt: item.createdAt.toISOString(), updatedAt: item.updatedAt.toISOString(),
    canEdit: canMutateApForScope(ctx.roles, item.projectId) && !item.finalizedAt,
  };
}
export type DocumentIntakeView = Awaited<ReturnType<typeof view>>;

export async function listIntakeParentInvoices(id: string, input: IntakeParentSearch, ctx: ServiceContext, expectedProjectId?: string | null) {
  const { item, actor } = await load(id, ctx, expectedProjectId);
  assertCanEdit(item, actor);
  const { supplierContactId, currency, search, page } = parse(intakeParentSearchSchema.safeParse(input));
  const number = search.match(/^(?:FP-)?0*(\d{1,9})$/i)?.[1];
  if (search && !number) return { rows: [], hasNext: false };
  const rows = await prisma.supplierInvoice.findMany({ where: { tenantId: item.tenantId, companyId: item.companyId,
    projectId: item.projectId, documentKind: "INVOICE", status: "ISSUED", supplierContactId, supplierContact: { tenantId: item.tenantId },
    currency, ...(number ? { number: Number(number) } : {}) }, orderBy: { number: "desc" }, skip: (page - 1) * 20, take: 21,
    select: { id: true, number: true, invoiceLetter: true } });
  return { rows: rows.slice(0, 20).map(row => ({ id: row.id, code: `FP-${String(row.number).padStart(5, "0")}`, letter: row.invoiceLetter })), hasNext: rows.length > 20 };
}

export async function getIntakeParentInvoice(id: string, parentId: string, ctx: ServiceContext, expectedProjectId?: string | null) {
  const { item, actor } = await load(id, ctx, expectedProjectId);
  return intakeParentDetails(prisma, item, parse(documentIntakeVersionSchema.shape.id.safeParse(parentId)), actor);
}

export async function getDocumentIntake(id: string, ctx: ServiceContext, chat?: IntakeChatContext, expectedProjectId?: string | null): Promise<DocumentIntakeView> {
  parse(documentIntakeVersionSchema.safeParse({ id, expectedVersion: 0 }));
  const { item: initial } = await load(id, ctx, expectedProjectId);
  // Recovery waits for an in-flight finalization; never observes a second creation opportunity.
  const { item, actor } = await prisma.$transaction(tx => lockAndLoad(tx, initial, ctx, "VIEW", chat), transactionOptions);
  return view(item, actor);
}

export async function assertDocumentIntakeReadingSource(id: string, projectId: string | null, mimeType: string, bytes: Uint8Array, ctx: ServiceContext) {
  const { item, actor } = await load(parse(documentIntakeVersionSchema.shape.id.safeParse(id)), ctx);
  assertCanEdit(item, actor);
  if (projectId !== item.projectId || !item.sourceDocumentId || item.declaredSourceSha256 !== createHash("sha256").update(bytes).digest("hex") ||
    !await prisma.documentAttachment.findFirst({ where: { id: item.sourceDocumentId, tenantId: item.tenantId, projectId, companyId: item.companyId,
      linkedEntityId: id, linkedEntityType: "DOCUMENT_INTAKE_ITEM", status: "ACTIVE", contentSha256: item.declaredSourceSha256, mimeType, sizeBytes: bytes.length }, select: { id: true } })) {
    throw new ServiceError("CONFLICT", "Volvé a abrir el original verificado de este ingreso.");
  }
  return Boolean(item.whatsAppReceipt);
}

const attemptConflict = () => new ServiceError("CONFLICT", "Esta clave corresponde a otro ingreso. Recuperá el original desde la bandeja.");

// The unique key is text. New writes use lowercase, while an existing attempt
// may have any casing. Never pick an arbitrary row from a legacy collision.
async function intakeAttempt(tx: Db, tenantId: string, key: string, scope?: { companyId: string; projectId?: string | null }) {
  const rows = await tx.documentIntakeItem.findMany({
    where: { tenantId, ...scope, idempotencyKey: { equals: key, mode: "insensitive" } },
    select: { id: true, companyId: true, projectId: true }, take: 2,
  });
  if (rows.length > 1) throw attemptConflict();
  return rows[0];
}

export async function recoverDocumentIntake(key: string, ctx: ServiceContext, expectedProjectId?: string | null) {
  const idempotencyKey = parse(prepareDocumentIntakeSchema.shape.idempotencyKey.safeParse(key));
  const companyId = activeCompany(ctx);
  const item = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    await intakeInboxContext(tx, ctx);
    return intakeAttempt(tx, ctx.tenantId, idempotencyKey, { companyId,
      ...(expectedProjectId !== undefined ? { projectId: expectedProjectId } : {}) });
  }, transactionOptions);
  return item ? getDocumentIntake(item.id, ctx, undefined, expectedProjectId) : null;
}

export async function prepareDocumentIntake(input: PrepareDocumentIntakeInput, ctx: ServiceContext, chat?: IntakeChatContext, receiptId?: string) {
  input = parse(prepareDocumentIntakeSchema.safeParse(input));
  const scope = { tenantId: ctx.tenantId, companyId: activeCompany(ctx), projectId: input.projectId ?? null };
  const initial = await intakeMutationContext(prisma, scope, ctx, chat);
  const folderId = input.source ? await resolveFolderIdForUpload({ projectId: scope.projectId, linkedEntityType: "DOCUMENT_INTAKE_ITEM", ctx: initial }) : null;
  const { item, actor } = await prisma.$transaction(async tx => {
    if (scope.projectId) await lockProjectForMutation(tx, scope.projectId, ctx.tenantId);
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${scope.companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    const actor = await intakeMutationContext(tx, scope, ctx, chat);
    const receipt = receiptId ? await tx.whatsAppInvoiceReceipt.findFirst({ where: { id: receiptId,
      tenantId: scope.tenantId, companyId: scope.companyId, userId: actor.actorUserId, storedAt: { not: null }, discardedAt: null } }) : null;
    if (receiptId && (!receipt || !chat || !input.source || receipt.id.toLowerCase() !== input.idempotencyKey ||
        receipt.sha256 !== input.source.sha256 || receipt.sizeBytes !== input.source.sizeBytes ||
        receipt.mimeType !== input.source.mimeType || (receipt.intakeId && receipt.projectId !== scope.projectId) ||
        !await invoiceAuthority(tx, receipt, actor))) throw unavailableReceipt();
    const prior = await intakeAttempt(tx, scope.tenantId, input.idempotencyKey);
    if (prior) {
      if (prior.companyId !== scope.companyId || prior.projectId !== scope.projectId) throw attemptConflict();
      const existing = await tx.documentIntakeItem.findFirstOrThrow({ where: { ...scope, id: prior.id },
        include: { sourceDocument: true, whatsAppReceipt: true } });
      if (existing.whatsAppReceipt?.id !== receiptId) throw unavailableReceipt();
      if (existing.whatsAppReceipt) await requireReceiptAccess(tx, existing.whatsAppReceipt, existing, actor);
      if (chat && existing.createdBy !== ctx.actorUserId) throw new ServiceError("FORBIDDEN", "No tenés acceso a esta carga.");
      const source = existing.sourceDocument;
      if ((existing.batchKey?.toLowerCase() ?? null) !== (input.batchKey ?? null) ||
        existing.declaredSourceSha256 !== (input.source?.sha256 ?? null) || Boolean(source) !== Boolean(input.source) ||
        (source && input.source && (source.originalFileName !== input.source.originalFileName || source.mimeType !== input.source.mimeType || source.sizeBytes !== input.source.sizeBytes))) {
        throw attemptConflict();
      }
      return { item: existing, actor };
    }
    if (receipt) {
      if (receipt.intakeId) throw unavailableReceipt();
      await checkReceiptDuplicate(tx, scope, receipt.sha256);
    }
    let created = await tx.documentIntakeItem.create({ data: { ...scope, idempotencyKey: input.idempotencyKey,
      batchKey: input.batchKey ?? null, declaredSourceSha256: input.source?.sha256 ?? null,
      createdBy: ctx.actorUserId, updatedBy: ctx.actorUserId } }).catch(error => {
        // Different companies do not share a row lock. A concurrent claim in
        // another company still competes for the tenant-wide unique key.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw attemptConflict();
        throw error;
      });
    if (input.source) {
      const doc = await createDocumentIntakeSourceMetadata(tx, created, input.source, folderId, actor);
      created = await tx.documentIntakeItem.update({ where: { id: created.id }, data: { sourceDocumentId: doc.id } });
    }
    if (receipt) {
      const bound = await tx.whatsAppInvoiceReceipt.update({ where: { id: receipt.id, intakeId: null, discardedAt: null },
        data: { intakeId: created.id, projectId: scope.projectId, updatedBy: actor.actorUserId } });
      await requireReceiptAccess(tx, bound, created, actor);
      await log({ ...actor, ...scope, action: "whatsapp.invoice_assigned", entityType: "WhatsAppInvoiceReceipt",
        entityId: receipt.id, after: { intakeId: created.id } }, tx);
    }
    await audit(created, "document_intake.created", actor, tx);
    return { item: created, actor };
  }, transactionOptions);
  return view(item, actor);
}

export async function resumeDocumentIntakeUpload(id: string, ctx: ServiceContext, chat?: IntakeChatContext, expectedProjectId?: string | null) {
  const { item: initial } = await load(id, ctx, expectedProjectId);
  if (initial.whatsAppReceipt) throw new ServiceError("CONFLICT", "Retomá la transferencia desde WhatsApp en Ingreso documental.");
  const doc = await prisma.$transaction(async tx => {
    const { item, actor } = await lockAndLoad(tx, initial, ctx, "EDIT", chat);
    assertCanEdit(item, actor);
    const document = item.sourceDocumentId ? await tx.documentAttachment.findFirst({ where: {
      id: item.sourceDocumentId, tenantId: ctx.tenantId, companyId: item.companyId, projectId: item.projectId,
      linkedEntityType: "DOCUMENT_INTAKE_ITEM", linkedEntityId: id, storageProvider: "R2", status: { in: ["UPLOADING", "ACTIVE"] },
    } }) : null;
    if (!document) throw new ServiceError("CONFLICT", "El original no está disponible para continuar. Conservá el archivo; una nueva carga requiere otro ingreso explícito.");
    await log({ ...actor, projectId: item.projectId, companyId: item.companyId, action: "document.upload_initiated",
      entityType: "DocumentAttachment", entityId: document.id, after: { intakeItemId: id, resumed: true } }, tx);
    return document;
  }, transactionOptions);
  const [tenant, project] = doc.storageKey.split("/");
  if (tenant !== ctx.tenantId || project !== (doc.projectId ?? "global")) throw new ServiceError("CONFLICT", "Original no disponible");
  return { documentId: doc.id, status: doc.status, source: { originalFileName: doc.originalFileName, mimeType: doc.mimeType, sizeBytes: doc.sizeBytes,
    sha256: initial.declaredSourceSha256 }, uploadUrl: doc.status === "UPLOADING"
    ? await getPresignedPutUrl(doc.storageKey, doc.mimeType, doc.sizeBytes) : null };
}

export async function confirmDocumentIntakeSource(id: string, ctx: ServiceContext, chat?: IntakeChatContext, expectedProjectId?: string | null) {
  const { item, actor } = await load(id, ctx, expectedProjectId);
  assertCanEdit(item, actor);
  if (!item.sourceDocumentId) throw new ServiceError("CONFLICT", "Este ingreso no tiene archivo");
  await confirmDocumentUpload(item.sourceDocumentId, actor, chat);
  return getDocumentIntake(id, actor, chat, expectedProjectId);
}

export async function saveDocumentIntakeReview(input: { id: string; expectedVersion: number; review: DocumentIntakeReview }, ctx: ServiceContext, chat?: IntakeChatContext, expectedProjectId?: string | null) {
  input = parse(saveDocumentIntakeReviewSchema.safeParse(input));
  reviewedFiscalReference(input.review.fiscalReference, input.review.invoice.invoiceLetter);
  const { item: initial } = await load(input.id, ctx, expectedProjectId);
  const { item, actor } = await prisma.$transaction(async tx => {
    const { item: current, actor } = await lockAndLoad(tx, initial, ctx, "EDIT_REVIEW", chat);
    assertCanEdit(current, actor); checkVersion(current, input.expectedVersion);
    await checkIntakeFiscalLinks(tx, current, input.review, actor);
    if (intakeHasOrderAllocations(input.review)) await checkIntakeOrderLinks(tx, current, input.review);
    const updated = await tx.documentIntakeItem.update({ where: { id: current.id }, data: {
      reviewPayload: input.review as unknown as Prisma.InputJsonValue, reviewVersion: { increment: 1 }, updatedBy: ctx.actorUserId,
    } });
    await audit(updated, "document_intake.review_saved", actor, tx);
    return { item: updated, actor };
  }, transactionOptions);
  return view(item, actor);
}

export async function setDocumentIntakeDiscarded(input: { id: string; expectedVersion: number }, discarded: boolean, ctx: ServiceContext, expectedProjectId?: string | null) {
  input = parse(documentIntakeVersionSchema.safeParse(input));
  const { item: initial } = await load(input.id, ctx, expectedProjectId);
  const { item, actor } = await prisma.$transaction(async tx => {
    const { item: current, actor } = await lockAndLoad(tx, initial, ctx, "EDIT");
    assertCanEdit(current, actor, true); checkVersion(current, input.expectedVersion);
    if (Boolean(current.discardedAt) === discarded) return { item: current, actor };
    const updated = await tx.documentIntakeItem.update({ where: { id: current.id }, data: {
      discardedAt: discarded ? new Date() : null, updatedBy: ctx.actorUserId, reviewVersion: { increment: 1 },
    } });
    await audit(updated, discarded ? "document_intake.discarded" : "document_intake.reopened", actor, tx);
    return { item: updated, actor };
  }, transactionOptions);
  return view(item, actor);
}

export async function previewDocumentIntakeMatches(id: string, review: DocumentIntakeReview, ctx: ServiceContext, expectedProjectId?: string | null) {
  review = parse(documentIntakeReviewSchema.safeParse(review));
  const { item, actor } = await load(id, ctx, expectedProjectId);
  const fiscal = await findDocumentIntakeMatches(item.companyId, review, actor, { excludeInvoiceId: item.resultInvoiceId ?? undefined });
  const sameFile = await hasIdenticalIntakeSource(item, actor);
  return { ...fiscal, sameFile };
}


async function hasIdenticalIntakeSource(item: DocumentIntakeItem, ctx: ServiceContext, db: Db = prisma): Promise<boolean> {
  let sameFile = false;
  const own = item.sourceDocumentId ? await db.documentAttachment.findFirst({ where: { id: item.sourceDocumentId, tenantId: ctx.tenantId } }) : null;
  if (own?.status === "ACTIVE" && own.contentSha256 && own.contentSha256 === item.declaredSourceSha256) {
    const candidates = await db.documentAttachment.findMany({ where: { tenantId: ctx.tenantId, companyId: item.companyId,
      contentSha256: own.contentSha256, id: { not: own.id }, status: { in: ["ACTIVE", "ARCHIVED"] } } });
    for (const doc of candidates) {
      if (!canViewDocumentByLink(doc.linkedEntityType, ctx.roles, doc.projectId)) continue;
      try { await requireDocumentLinkAccess(doc, ctx); sameFile = true; break; }
      catch (err) { if (!(err instanceof ServiceError)) throw err; }
    }
  }
  return sameFile;
}

export async function finalizeDocumentIntake(input: { id: string; expectedVersion: number }, ctx: ServiceContext, chat?: IntakeChatContext, expectedProjectId?: string | null) {
  input = parse(documentIntakeVersionSchema.safeParse(input));
  const { item: initial } = await load(input.id, ctx, expectedProjectId);
  if (initial.whatsAppReceipt && !initial.finalizedAt && !initial.discardedAt) {
    await checkLegacyInvoiceOriginal(initial, initial.whatsAppReceipt.sha256, initial.whatsAppReceipt.sizeBytes);
  }
  const { actor, ...result } = await prisma.$transaction(async tx => {
    const { item, actor } = await lockAndLoad(tx, initial, ctx, "FINALIZE", chat);
    checkVersion(item, input.expectedVersion);
    if (item.resultInvoiceId && item.finalizedAt) {
      return { actor, invoiceId: item.resultInvoiceId, replayed: true, warnings: null };
    }
    assertCanEdit(item, actor);
    if ((await intakeAttempt(tx, item.tenantId, item.idempotencyKey))?.id !== item.id) throw attemptConflict();
    const review = parse(documentIntakeReviewSchema.safeParse(item.reviewPayload));
    const reference = reviewedFiscalReference(review.fiscalReference, review.invoice.invoiceLetter);
    await checkIntakeFiscalLinks(tx, item, review, actor);
    const orderAllocations = intakeHasOrderAllocations(review) ? confirmedIntakeAllocations(review) : undefined;
    if (intakeHasOrderAllocations(review)) await checkIntakeOrderLinks(tx, item, review);
    let source = null;
    if (item.sourceDocumentId) {
      source = await tx.documentAttachment.findFirst({ where: { id: item.sourceDocumentId, tenantId: ctx.tenantId,
        companyId: item.companyId, projectId: item.projectId, linkedEntityType: "DOCUMENT_INTAKE_ITEM", linkedEntityId: item.id,
        status: "ACTIVE", storageProvider: "R2", contentSha256: item.declaredSourceSha256 } });
      if (!source || !source.contentSha256) throw new ServiceError("CONFLICT", "Subí y verificá el original antes de crear el borrador");
    }
    if (item.whatsAppReceipt) {
      if (!source || source.contentSha256 !== item.whatsAppReceipt.sha256) throw unavailableReceipt();
      await checkReceiptDuplicate(tx, item, item.whatsAppReceipt.sha256);
    } else if (source?.contentSha256) {
      await assertWebInvoiceOriginal(tx, item, source.contentSha256);
    }
    const invoice = await createIntakeFiscalDraft(tx, item, review, actor, orderAllocations);
    if (invoice.companyId !== item.companyId || invoice.projectId !== item.projectId) throw new ServiceError("CONFLICT", "La factura no corresponde al ingreso");
    // Supplier and order locks may have delayed creation. Resolve matches only with the current scope.
    const currentActor = await intakeContext(tx, item, actor, "EDIT_REVIEW", chat);
    const { reviewed, ...fiscalFields } = reference;
    await tx.supplierInvoice.update({ where: { id: invoice.id }, data: { ...fiscalFields,
      fiscalReferenceReviewedAt: reviewed ? new Date() : null, fiscalReferenceReviewedBy: reviewed ? ctx.actorUserId : null } });
    const warnings = { ...await findDocumentIntakeMatches(item.companyId, review, currentActor, { tx, excludeInvoiceId: invoice.id }),
      sameFile: await hasIdenticalIntakeSource(item, currentActor, tx) };
    // Seal normalized effective creation (defaults and money kernel already applied), never a later invoice edit.
    const submittedPayloadHash = createHash("sha256").update(JSON.stringify({ version: review.version,
      tenantId: item.tenantId, companyId: item.companyId, projectId: item.projectId,
      supplierContactId: invoice.supplierContactId, issueDate: invoice.issueDate.toISOString().slice(0, 10),
      dueDate: invoice.dueDate.toISOString().slice(0, 10), currency: invoice.currency, fxRate: invoice.fxRate,
      invoiceLetter: invoice.invoiceLetter, iibbPerceptionRate: invoice.iibbPerceptionRate,
      purchaseOrderId: invoice.purchaseOrderId, notes: invoice.notes, ...fiscalFields, reviewed,
      ...(review.version === 3 ? { documentKind: invoice.documentKind, parentInvoiceId: invoice.referencedSupplierInvoiceId,
        consolidatedNote: review.consolidatedNote, perceptionAmount: invoice.iibbPerceptionAmount } : {}),
      sourceDocumentId: source?.id ?? null, sourceSha256: source?.contentSha256 ?? null,
      ...(orderAllocations ? { orderAllocations: [...orderAllocations].sort((a, b) => a.purchaseOrderId.localeCompare(b.purchaseOrderId)) } : {}),
      lines: invoice.lines.map(({ description, quantity, unitPrice, taxRate, discountPct, wbsNodeId, purchaseOrderLineId, costAnalysisLineId, costType, sortOrder }) =>
        ({ description, quantity, unitPrice, taxRate, discountPct, wbsNodeId, purchaseOrderLineId, costAnalysisLineId, costType, sortOrder })),
    })).digest("hex");
    if (source) {
      await tx.documentAttachment.update({ where: { id: source.id }, data: { linkedEntityType: "SUPPLIER_INVOICE", linkedEntityId: invoice.id } });
      await log({ ...actor, companyId: item.companyId, projectId: item.projectId, action: "document.intake_original_linked",
        entityType: "DocumentAttachment", entityId: source.id, after: { intakeItemId: item.id, invoiceId: invoice.id } }, tx);
    }
    // The finalization constraint requires a SQL NULL. A JSON null or an object from
    // a separately bundled Prisma runtime leaves the review open and rolls back the invoice.
    const [finalized] = await tx.$queryRaw<DocumentIntakeItem[]>`
      UPDATE "document_intake_items"
      SET "resultInvoiceId" = ${invoice.id}, "submittedPayloadHash" = ${submittedPayloadHash},
          "reviewPayload" = NULL, "finalizedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP, "updatedBy" = ${ctx.actorUserId}
      WHERE id = ${item.id} AND "tenantId" = ${item.tenantId} AND "companyId" = ${item.companyId}
        AND "reviewVersion" = ${input.expectedVersion} AND "finalizedAt" IS NULL AND "discardedAt" IS NULL
      RETURNING *`;
    if (!finalized) throw new ServiceError("CONFLICT", "La revisión cambió. Recuperá este ingreso antes de continuar.");
    if (item.whatsAppReceipt) {
      await requireReceiptAccess(tx, item.whatsAppReceipt, item, actor);
      await tx.whatsAppInvoiceReceipt.update({ where: { id: item.whatsAppReceipt.id, intakeId: item.id, finalizedAt: null },
        data: { finalizedAt: finalized.finalizedAt, updatedBy: actor.actorUserId } });
      await log({ ...actor, companyId: item.companyId, projectId: item.projectId, action: "whatsapp.invoice_finalized",
        entityType: "WhatsAppInvoiceReceipt", entityId: item.whatsAppReceipt.id, after: { intakeId: item.id, invoiceId: invoice.id } }, tx);
    }
    await audit(finalized, "document_intake.finalized", actor, tx);
    const finalActor = await intakeContext(tx, item, currentActor, "EDIT_REVIEW", chat);
    return { actor: finalActor, invoiceId: invoice.id, replayed: false, warnings };
  }, transactionOptions);
  await getSupplierInvoiceById(result.invoiceId, actor, initial.projectId);
  return { ...result, projectId: initial.projectId };
}

export async function listDocumentIntakes(ctx: ServiceContext, options: {
  projectId?: string | null; batchKey?: string; filter?: "pending" | "finalized" | "discarded";
  cursor?: { createdAt: string; id: string };
} = {}) {
  const companyId = activeCompany(ctx);
  const actor = await intakeInboxContext(prisma, ctx);
  const scope = await resolveAccessibleProjectScope(actor);
  const or: Prisma.DocumentIntakeItemWhereInput[] = [];
  if (canViewCompanyAp(actor.roles)) or.push({ projectId: null });
  if (canViewApProjectArea(actor.roles)) or.push({ projectId: scope === "ALL" ? { not: null } : { in: scope.projectIds } });
  if (!or.length) throw new ServiceError("FORBIDDEN", "Sin permisos para consultar ingresos");
  const where: Prisma.DocumentIntakeItemWhereInput = { tenantId: ctx.tenantId, companyId, whatsAppReceipt: null, AND: [{ OR: or }],
    ...(options.projectId !== undefined ? { projectId: options.projectId } : {}),
    ...(options.batchKey ? { batchKey: { equals: parse(prepareDocumentIntakeSchema.shape.idempotencyKey.safeParse(options.batchKey)),
      mode: "insensitive" as const } } : {}),
    ...(options.filter === "finalized" ? { finalizedAt: { not: null } } : options.filter === "discarded" ? { discardedAt: { not: null } } : { finalizedAt: null, discardedAt: null }),
  };
  if (options.cursor) {
    const date = new Date(options.cursor.createdAt);
    if (!Number.isFinite(date.getTime())) throw new ServiceError("VALIDATION", "Cursor inválido");
    (where.AND as Prisma.DocumentIntakeItemWhereInput[]).push({ OR: [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: options.cursor.id } }] });
  }
  const rows = await prisma.documentIntakeItem.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 21 });
  const data = [];
  for (const item of rows.slice(0, 20)) data.push(await view(item, actor, false));
  const last = rows[19];
  return { data, nextCursor: rows.length > 20 && last ? { createdAt: last.createdAt.toISOString(), id: last.id } : null };
}
