import { createHash } from "node:crypto";
import { prisma, type Prisma, type DocumentIntakeItem } from "@bloqer/database";
import { getPresignedPutUrl } from "@bloqer/storage";
import {
  prepareDocumentIntakeSchema, documentIntakeReviewSchema, documentIntakeVersionSchema,
  saveDocumentIntakeReviewSchema, intakeHasOrderAllocations, intakeCurrency, intakeParentSearchSchema, type IntakeParentSearch,
  type PrepareDocumentIntakeInput, type DocumentIntakeReview,
} from "@bloqer/validators";
import { ServiceError, type ServiceContext } from "../types";
import { log } from "../audit/audit.service";
import { assertApTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { assertApTransactionModules } from "./ap-integrity";
import { canMutateApForScope, canViewApProjectArea, canViewCompanyAp } from "./ap-access";
import { requireProjectAccess, resolveAccessibleProjectScope } from "../security/access";
import { lockProjectForMutation } from "../project/project-write-lock";
import { getProjectOperationalMutationBlockReason } from "../project/project-operational-guard";
import { createDocumentIntakeSourceMetadata, confirmDocumentUpload } from "../documents/document.service";
import { resolveFolderIdForUpload } from "../documents/document-folder.service";
import { requireDocumentLinkAccess, canViewDocumentByLink } from "../documents/document-link-scope";
import { getSupplierInvoiceById } from "./supplier-invoice.service";
import { checkIntakeFiscalLinks, createIntakeFiscalDraft, intakeParentDetails } from "./document-intake-fiscal";
import { findDocumentIntakeMatches } from "./document-intake-matches";
import { reviewedFiscalReference } from "./intake-fiscal-reference";
import { checkIntakeOrderLinks, confirmedIntakeAllocations } from "./document-intake-order-links";
import { documentIntakeEmailContext, type DocumentIntakeEmailRoute } from "./document-intake-email-access";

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

async function assertScope(item: Pick<DocumentIntakeItem, "tenantId" | "companyId" | "projectId">, ctx: ServiceContext, db: Db = prisma) {
  await assertApTenantModule(ctx);
  if (item.tenantId !== ctx.tenantId || item.companyId !== activeCompany(ctx)) throw new ServiceError("NOT_FOUND", "Ingreso no encontrado");
  if (!(item.projectId ? canViewApProjectArea(ctx.roles) : canViewCompanyAp(ctx.roles))) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para consultar este ingreso");
  }
  if (!await db.company.findFirst({ where: { id: item.companyId, tenantId: ctx.tenantId }, select: { id: true } })) {
    throw new ServiceError("NOT_FOUND", "Empresa no encontrada");
  }
  if (item.projectId) {
    await requireProjectAccess(item.projectId, ctx);
    const project = await db.project.findFirst({ where: { id: item.projectId, tenantId: ctx.tenantId }, select: { companyId: true } });
    if (!project || (project.companyId !== null && project.companyId !== item.companyId)) {
      throw new ServiceError("CONFLICT", "La obra no corresponde a la empresa del ingreso");
    }
  }
}

function assertCanEdit(item: Pick<DocumentIntakeItem, "projectId" | "finalizedAt" | "discardedAt">, ctx: ServiceContext, allowDiscarded = false) {
  if (!canMutateApForScope(ctx.roles, item.projectId)) throw new ServiceError("FORBIDDEN", "Sin permisos para modificar este ingreso");
  if (item.finalizedAt) throw new ServiceError("CONFLICT", "Este ingreso ya creó un borrador. Abrí la factura existente.");
  if (item.discardedAt && !allowDiscarded) throw new ServiceError("CONFLICT", "Reabrí el ingreso antes de continuar");
}

async function load(id: string, ctx: ServiceContext, db: Db = prisma) {
  const item = await db.documentIntakeItem.findFirst({ where: { id, tenantId: ctx.tenantId, companyId: activeCompany(ctx) } });
  if (!item) throw new ServiceError("NOT_FOUND", "Ingreso no encontrado");
  await assertScope(item, ctx, db);
  return item;
}

async function lockScope(tx: Db, item: Pick<DocumentIntakeItem, "id" | "projectId" | "companyId">, ctx: ServiceContext) {
  if (item.projectId) {
    const project = await lockProjectForMutation(tx, item.projectId, ctx.tenantId);
    if (project.companyId !== null && project.companyId !== item.companyId) throw new ServiceError("CONFLICT", "La obra cambió de empresa");
  }
  await tx.$queryRaw`SELECT id FROM companies WHERE id = ${item.companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
  await tx.$queryRaw`SELECT id FROM document_intake_items WHERE id = ${item.id} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
  await assertApTransactionModules(tx, ctx);
}

async function assertOperationalProject(tx: Db, item: Pick<DocumentIntakeItem, "projectId">, ctx: ServiceContext) {
  if (!item.projectId) return;
  const project = await tx.project.findFirstOrThrow({ where: { id: item.projectId, tenantId: ctx.tenantId } });
  const reason = getProjectOperationalMutationBlockReason(project.status);
  if (reason) throw new ServiceError("CONFLICT", reason);
}

function checkVersion(item: DocumentIntakeItem, expected: number) {
  if (item.reviewVersion !== expected) throw new ServiceError("CONFLICT", "La revisión cambió en otra sesión. Recargá antes de continuar.");
}

async function audit(item: DocumentIntakeItem, action: string, ctx: ServiceContext, tx: Db, origin?: "EMAIL") {
  await log({ ...ctx, companyId: item.companyId, projectId: item.projectId, action,
    entityType: "DocumentIntakeItem", entityId: item.id,
    after: { ...(origin ? { origin } : {}), reviewVersion: item.reviewVersion, sourceDocumentId: item.sourceDocumentId,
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

export async function listIntakeParentInvoices(id: string, input: IntakeParentSearch, ctx: ServiceContext) {
  const item = await load(id, ctx);
  assertCanEdit(item, ctx);
  const { supplierContactId, currency, search, page } = parse(intakeParentSearchSchema.safeParse(input));
  const number = search.match(/^(?:FP-)?0*(\d{1,9})$/i)?.[1];
  if (search && !number) return { rows: [], hasNext: false };
  const rows = await prisma.supplierInvoice.findMany({ where: { tenantId: item.tenantId, companyId: item.companyId,
    projectId: item.projectId, documentKind: "INVOICE", status: "ISSUED", supplierContactId, supplierContact: { tenantId: item.tenantId },
    currency, ...(number ? { number: Number(number) } : {}) }, orderBy: { number: "desc" }, skip: (page - 1) * 20, take: 21,
    select: { id: true, number: true, invoiceLetter: true } });
  return { rows: rows.slice(0, 20).map(row => ({ id: row.id, code: `FP-${String(row.number).padStart(5, "0")}`, letter: row.invoiceLetter })), hasNext: rows.length > 20 };
}

export async function getIntakeParentInvoice(id: string, parentId: string, ctx: ServiceContext) {
  const item = await load(id, ctx);
  return intakeParentDetails(prisma, item, parse(documentIntakeVersionSchema.shape.id.safeParse(parentId)), ctx);
}

export async function getDocumentIntake(id: string, ctx: ServiceContext): Promise<DocumentIntakeView> {
  parse(documentIntakeVersionSchema.safeParse({ id, expectedVersion: 0 }));
  const initial = await load(id, ctx);
  // Recovery waits for an in-flight finalization; never observes a second creation opportunity.
  const item = await prisma.$transaction(async tx => { await lockScope(tx, initial, ctx); return load(id, ctx, tx); }, transactionOptions);
  return view(item, ctx);
}

export async function assertDocumentIntakeReadingSource(id: string, projectId: string | null, mimeType: string, bytes: Uint8Array, ctx: ServiceContext) {
  const item = await load(parse(documentIntakeVersionSchema.shape.id.safeParse(id)), ctx);
  assertCanEdit(item, ctx);
  if (projectId !== item.projectId || !item.sourceDocumentId || item.declaredSourceSha256 !== createHash("sha256").update(bytes).digest("hex") ||
    !await prisma.documentAttachment.findFirst({ where: { id: item.sourceDocumentId, tenantId: item.tenantId, projectId, companyId: item.companyId,
      linkedEntityId: id, linkedEntityType: "DOCUMENT_INTAKE_ITEM", status: "ACTIVE", contentSha256: item.declaredSourceSha256, mimeType, sizeBytes: bytes.length }, select: { id: true } })) {
    throw new ServiceError("CONFLICT", "Volvé a abrir el original verificado de este ingreso.");
  }
}

export async function recoverDocumentIntake(key: string, ctx: ServiceContext) {
  parse(prepareDocumentIntakeSchema.safeParse({ idempotencyKey: key }));
  const companyId = activeCompany(ctx);
  const item = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    return tx.documentIntakeItem.findFirst({ where: { tenantId: ctx.tenantId, companyId, idempotencyKey: key } });
  }, transactionOptions);
  return item ? getDocumentIntake(item.id, ctx) : null;
}

async function prepareIntakeRecord(input: PrepareDocumentIntakeInput, ctx: ServiceContext, emailRoute?: DocumentIntakeEmailRoute) {
  input = parse(prepareDocumentIntakeSchema.safeParse(input));
  const scope = { tenantId: ctx.tenantId, companyId: activeCompany(ctx), projectId: input.projectId ?? null };
  if (!emailRoute) {
    await assertScope(scope, ctx);
    if (!canMutateApForScope(ctx.roles, scope.projectId)) throw new ServiceError("FORBIDDEN", "Sin permisos para crear ingresos");
  }
  const folderId = input.source ? await resolveFolderIdForUpload({ projectId: scope.projectId, linkedEntityType: "DOCUMENT_INTAKE_ITEM", ctx }) : null;
  return prisma.$transaction(async tx => {
    if (scope.projectId) await lockProjectForMutation(tx, scope.projectId, ctx.tenantId);
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${scope.companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    if (emailRoute) ctx = await documentIntakeEmailContext(emailRoute, tx);
    else {
      await assertApTransactionModules(tx, ctx);
      await assertScope(scope, ctx, tx);
    }
    const existing = await tx.documentIntakeItem.findUnique({ where: { tenantId_idempotencyKey: { tenantId: ctx.tenantId, idempotencyKey: input.idempotencyKey } }, include: { sourceDocument: true } });
    if (existing) {
      const source = existing.sourceDocument;
      if (existing.companyId !== scope.companyId || existing.projectId !== scope.projectId || existing.batchKey !== (input.batchKey ?? null) ||
        existing.declaredSourceSha256 !== (input.source?.sha256 ?? null) || Boolean(source) !== Boolean(input.source) ||
        (source && input.source && (source.originalFileName !== input.source.originalFileName || source.mimeType !== input.source.mimeType || source.sizeBytes !== input.source.sizeBytes))) {
        throw new ServiceError("CONFLICT", "Esta clave corresponde a otro ingreso. Recuperá el original desde la bandeja.");
      }
      return existing;
    }
    await assertOperationalProject(tx, scope, ctx);
    let created = await tx.documentIntakeItem.create({ data: { ...scope, idempotencyKey: input.idempotencyKey,
      batchKey: input.batchKey ?? null, declaredSourceSha256: input.source?.sha256 ?? null,
      createdBy: ctx.actorUserId, updatedBy: ctx.actorUserId } });
    if (input.source) {
      const doc = await createDocumentIntakeSourceMetadata(tx, created, input.source, folderId, ctx);
      created = await tx.documentIntakeItem.update({ where: { id: created.id }, data: { sourceDocumentId: doc.id } });
    }
    await audit(created, "document_intake.created", ctx, tx, emailRoute ? "EMAIL" : undefined);
    return created;
  }, transactionOptions);
}

export async function prepareDocumentIntake(input: PrepareDocumentIntakeInput, ctx: ServiceContext) {
  return view(await prepareIntakeRecord(input, ctx), ctx);
}

/** Internal, server-configured email actor. Manual intake cannot set its origin. */
export async function prepareEmailIntakeRecord(key: string, source: NonNullable<PrepareDocumentIntakeInput["source"]>, ctx: ServiceContext) {
  return prepareIntakeRecord({ idempotencyKey: key, source }, ctx, { tenantId: ctx.tenantId, companyId: activeCompany(ctx), actorUserId: ctx.actorUserId });
}

export async function resumeDocumentIntakeUpload(id: string, ctx: ServiceContext) {
  const initial = await load(id, ctx);
  const doc = await prisma.$transaction(async tx => {
    await lockScope(tx, initial, ctx);
    const item = await load(id, ctx, tx);
    assertCanEdit(item, ctx);
    await assertOperationalProject(tx, item, ctx);
    const document = item.sourceDocumentId ? await tx.documentAttachment.findFirst({ where: {
      id: item.sourceDocumentId, tenantId: ctx.tenantId, companyId: item.companyId, projectId: item.projectId,
      linkedEntityType: "DOCUMENT_INTAKE_ITEM", linkedEntityId: id, storageProvider: "R2", status: { in: ["UPLOADING", "ACTIVE"] },
    } }) : null;
    if (!document) throw new ServiceError("CONFLICT", "El original no está disponible para continuar. Conservá el archivo; una nueva carga requiere otro ingreso explícito.");
    await log({ ...ctx, projectId: item.projectId, companyId: item.companyId, action: "document.upload_initiated",
      entityType: "DocumentAttachment", entityId: document.id, after: { intakeItemId: id, resumed: true } }, tx);
    return document;
  }, transactionOptions);
  const [tenant, project] = doc.storageKey.split("/");
  if (tenant !== ctx.tenantId || project !== (doc.projectId ?? "global")) throw new ServiceError("CONFLICT", "Original no disponible");
  return { documentId: doc.id, status: doc.status, source: { originalFileName: doc.originalFileName, mimeType: doc.mimeType, sizeBytes: doc.sizeBytes,
    sha256: initial.declaredSourceSha256 }, uploadUrl: doc.status === "UPLOADING"
    ? await getPresignedPutUrl(doc.storageKey, doc.mimeType, doc.sizeBytes) : null };
}

export async function confirmDocumentIntakeSource(id: string, ctx: ServiceContext) {
  const item = await load(id, ctx);
  assertCanEdit(item, ctx);
  if (!item.sourceDocumentId) throw new ServiceError("CONFLICT", "Este ingreso no tiene archivo");
  await confirmDocumentUpload(item.sourceDocumentId, ctx);
  return getDocumentIntake(id, ctx);
}

export async function saveDocumentIntakeReview(input: { id: string; expectedVersion: number; review: DocumentIntakeReview }, ctx: ServiceContext) {
  input = parse(saveDocumentIntakeReviewSchema.safeParse(input));
  reviewedFiscalReference(input.review.fiscalReference, input.review.invoice.invoiceLetter);
  const initial = await load(input.id, ctx);
  const item = await prisma.$transaction(async tx => {
    await lockScope(tx, initial, ctx);
    const current = await load(input.id, ctx, tx);
    assertCanEdit(current, ctx); checkVersion(current, input.expectedVersion);
    await assertOperationalProject(tx, current, ctx);
    await checkIntakeFiscalLinks(tx, current, input.review, ctx);
    if (intakeHasOrderAllocations(input.review)) await checkIntakeOrderLinks(tx, current, input.review);
    const updated = await tx.documentIntakeItem.update({ where: { id: current.id }, data: {
      reviewPayload: input.review as unknown as Prisma.InputJsonValue, reviewVersion: { increment: 1 }, updatedBy: ctx.actorUserId,
    } });
    await audit(updated, "document_intake.review_saved", ctx, tx);
    return updated;
  }, transactionOptions);
  return view(item, ctx);
}

export async function setDocumentIntakeDiscarded(input: { id: string; expectedVersion: number }, discarded: boolean, ctx: ServiceContext) {
  input = parse(documentIntakeVersionSchema.safeParse(input));
  const initial = await load(input.id, ctx);
  const item = await prisma.$transaction(async tx => {
    await lockScope(tx, initial, ctx);
    const current = await load(input.id, ctx, tx);
    assertCanEdit(current, ctx, true); checkVersion(current, input.expectedVersion);
    await assertOperationalProject(tx, current, ctx);
    if (Boolean(current.discardedAt) === discarded) return current;
    const updated = await tx.documentIntakeItem.update({ where: { id: current.id }, data: {
      discardedAt: discarded ? new Date() : null, updatedBy: ctx.actorUserId, reviewVersion: { increment: 1 },
    } });
    await audit(updated, discarded ? "document_intake.discarded" : "document_intake.reopened", ctx, tx);
    return updated;
  }, transactionOptions);
  return view(item, ctx);
}

export async function previewDocumentIntakeMatches(id: string, review: DocumentIntakeReview, ctx: ServiceContext) {
  review = parse(documentIntakeReviewSchema.safeParse(review));
  const item = await load(id, ctx);
  const fiscal = await findDocumentIntakeMatches(item.companyId, review, ctx, { excludeInvoiceId: item.resultInvoiceId ?? undefined });
  const sameFile = await hasIdenticalIntakeSource(item, ctx);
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

export async function finalizeDocumentIntake(input: { id: string; expectedVersion: number }, ctx: ServiceContext) {
  input = parse(documentIntakeVersionSchema.safeParse(input));
  const initial = await load(input.id, ctx);
  const result = await prisma.$transaction(async tx => {
    await lockScope(tx, initial, ctx);
    const item = await load(input.id, ctx, tx);
    checkVersion(item, input.expectedVersion);
    if (item.resultInvoiceId && item.finalizedAt) return { invoiceId: item.resultInvoiceId, replayed: true, warnings: null };
    assertCanEdit(item, ctx);
    await assertOperationalProject(tx, item, ctx);
    const review = parse(documentIntakeReviewSchema.safeParse(item.reviewPayload));
    const reference = reviewedFiscalReference(review.fiscalReference, review.invoice.invoiceLetter);
    await checkIntakeFiscalLinks(tx, item, review, ctx);
    const orderAllocations = intakeHasOrderAllocations(review) ? confirmedIntakeAllocations(review) : undefined;
    if (intakeHasOrderAllocations(review)) await checkIntakeOrderLinks(tx, item, review);
    let source = null;
    if (item.sourceDocumentId) {
      await tx.$queryRaw`SELECT id FROM document_attachments WHERE id = ${item.sourceDocumentId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
      source = await tx.documentAttachment.findFirst({ where: { id: item.sourceDocumentId, tenantId: ctx.tenantId,
        companyId: item.companyId, projectId: item.projectId, linkedEntityType: "DOCUMENT_INTAKE_ITEM", linkedEntityId: item.id,
        status: "ACTIVE", storageProvider: "R2", contentSha256: item.declaredSourceSha256 } });
      if (!source || !source.contentSha256) throw new ServiceError("CONFLICT", "Subí y verificá el original antes de crear el borrador");
    }
    const invoice = await createIntakeFiscalDraft(tx, item, review, ctx, orderAllocations);
    if (invoice.companyId !== item.companyId || invoice.projectId !== item.projectId) throw new ServiceError("CONFLICT", "La factura no corresponde al ingreso");
    const { reviewed, ...fiscalFields } = reference;
    await tx.supplierInvoice.update({ where: { id: invoice.id }, data: { ...fiscalFields,
      fiscalReferenceReviewedAt: reviewed ? new Date() : null, fiscalReferenceReviewedBy: reviewed ? ctx.actorUserId : null } });
    const warnings = { ...await findDocumentIntakeMatches(item.companyId, review, ctx, { tx, excludeInvoiceId: invoice.id }),
      sameFile: await hasIdenticalIntakeSource(item, ctx, tx) };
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
      await log({ ...ctx, companyId: item.companyId, projectId: item.projectId, action: "document.intake_original_linked",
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
    await audit(finalized, "document_intake.finalized", ctx, tx);
    return { invoiceId: invoice.id, replayed: false, warnings };
  }, transactionOptions);
  await getSupplierInvoiceById(result.invoiceId, ctx, initial.projectId);
  return { ...result, projectId: initial.projectId };
}

export async function listDocumentIntakes(ctx: ServiceContext, options: {
  projectId?: string | null; batchKey?: string; filter?: "pending" | "finalized" | "discarded";
  cursor?: { createdAt: string; id: string };
} = {}) {
  await assertApTenantModule(ctx);
  const companyId = activeCompany(ctx);
  const scope = await resolveAccessibleProjectScope(ctx);
  const or: Prisma.DocumentIntakeItemWhereInput[] = [];
  if (canViewCompanyAp(ctx.roles)) or.push({ projectId: null });
  if (canViewApProjectArea(ctx.roles)) or.push({ projectId: scope === "ALL" ? { not: null } : { in: scope.projectIds } });
  if (!or.length) throw new ServiceError("FORBIDDEN", "Sin permisos para consultar ingresos");
  const where: Prisma.DocumentIntakeItemWhereInput = { tenantId: ctx.tenantId, companyId, AND: [{ OR: or }],
    ...(options.projectId !== undefined ? { projectId: options.projectId } : {}),
    ...(options.batchKey ? { batchKey: options.batchKey } : {}),
    ...(options.filter === "finalized" ? { finalizedAt: { not: null } } : options.filter === "discarded" ? { discardedAt: { not: null } } : { finalizedAt: null, discardedAt: null }),
  };
  if (options.cursor) {
    const date = new Date(options.cursor.createdAt);
    if (!Number.isFinite(date.getTime())) throw new ServiceError("VALIDATION", "Cursor inválido");
    (where.AND as Prisma.DocumentIntakeItemWhereInput[]).push({ OR: [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: options.cursor.id } }] });
  }
  const rows = await prisma.documentIntakeItem.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 21 });
  const data = [];
  for (const item of rows.slice(0, 20)) { await assertScope(item, ctx); data.push(await view(item, ctx, false)); }
  const last = rows[19];
  return { data, nextCursor: rows.length > 20 && last ? { createdAt: last.createdAt.toISOString(), id: last.id } : null };
}
