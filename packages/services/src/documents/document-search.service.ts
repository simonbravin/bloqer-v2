import { prisma, rankDocumentSearchPages } from "@bloqer/database";
import { isUuid } from "@bloqer/utils";
import { companyScopeFilter } from "../company-scope";
import { canViewProjectDocuments, requireProjectAccess } from "../security/access";
import { ServiceError, type ServiceContext } from "../types";
import { filterProjectDocumentsByLink } from "./document-link-scope";
import { getDocumentById, getDocumentFileBytes } from "./document.service";

function missingSource(): ServiceError {
  return new ServiceError("NOT_FOUND", "La fuente no está disponible en esta obra.");
}

function requireSearchPermission(ctx: ServiceContext) {
  if (!canViewProjectDocuments(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin acceso a los documentos de la obra.");
}

async function searchDocument(projectId: string, documentId: string, ctx: ServiceContext) {
  requireSearchPermission(ctx);
  if (!isUuid(projectId) || !isUuid(documentId)) throw missingSource();
  const doc = await getDocumentById(documentId, ctx);
  if (doc.projectId !== projectId || doc.storageProvider !== "R2" || doc.mimeType !== "application/pdf" ||
    (doc.status !== "ACTIVE" && doc.status !== "ARCHIVED")) throw missingSource();
  return doc;
}

export async function getDocumentSearchPageCount(projectId: string, documentId: string, ctx: ServiceContext) {
  await searchDocument(projectId, documentId, ctx);
  return prisma.documentSearchPage.count({ where: { tenantId: ctx.tenantId, documentId } });
}

export async function setDocumentSearchIncluded(projectId: string, documentId: string, included: boolean, ctx: ServiceContext) {
  const requireEditor = async () => {
    const doc = await searchDocument(projectId, documentId, ctx);
    if (!doc.canMutate) throw new ServiceError("FORBIDDEN", "Necesitás permiso de edición sobre este documento.");
  };
  await requireEditor();
  const where = { tenantId: ctx.tenantId, documentId };
  let pages: string[] = [];
  if (included) {
    const count = await prisma.documentSearchPage.count({ where });
    if (count) return count;
    const file = await getDocumentFileBytes(documentId, ctx);
    const { extractPdfSearchPages } = await import("./extract-pdf-pages");
    pages = await extractPdfSearchPages(file.body);
    // Fetch permissions again after reading the original, before taking a pooled transaction connection.
    await requireEditor();
  }

  return prisma.$transaction(async tx => {
    // Serialize inclusion, withdrawal and deletion of this immutable revision.
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM document_attachments
      WHERE id = ${documentId} AND "tenantId" = ${ctx.tenantId} AND "projectId" = ${projectId}
      AND status IN ('ACTIVE','ARCHIVED') FOR UPDATE`;
    if (!locked.length) throw missingSource();
    if (!included) {
      await tx.documentSearchPage.deleteMany({ where });
      return 0;
    }
    const count = await tx.documentSearchPage.count({ where });
    if (count) return count;
    await tx.documentSearchPage.createMany({ data: pages.map((text, index) => ({ ...where, pageNumber: index + 1, text })) });
    return pages.length;
  }, { timeout: 20_000 });
}

export interface DocumentPageHit {
  documentId: string;
  fileName: string;
  registeredAt: string;
  archived: boolean;
  pageNumber: number;
  excerpt: string;
}

export async function searchProjectDocumentPages(projectId: string, query: string, includeArchived: boolean, ctx: ServiceContext) {
  requireSearchPermission(ctx);
  if (!isUuid(projectId)) throw missingSource();
  const project = await requireProjectAccess(projectId, ctx);
  const question = query.trim();
  if (question.length < 2 || question.length > 300) throw new ServiceError("VALIDATION", "Escribí entre 2 y 300 caracteres para buscar.");

  const candidates = await prisma.documentAttachment.findMany({
    where: {
      tenantId: ctx.tenantId, projectId, mimeType: "application/pdf", storageProvider: "R2",
      status: includeArchived ? { in: ["ACTIVE", "ARCHIVED"] } : "ACTIVE",
      searchPages: { some: { tenantId: ctx.tenantId } },
      AND: [companyScopeFilter(ctx), { OR: [{ folderId: null }, { folder: { tenantId: ctx.tenantId, projectId } }] }],
    },
    select: { id: true, originalFileName: true, createdAt: true, status: true, tenantId: true, companyId: true, projectId: true, linkedEntityType: true, linkedEntityId: true },
  });
  const readable = await filterProjectDocumentsByLink(candidates, project, ctx);
  const documents = new Map(readable.map(doc => [doc.id, doc]));
  const ranked = await rankDocumentSearchPages(ctx.tenantId, projectId, [...documents.keys()], question, includeArchived);
  const hits: DocumentPageHit[] = ranked.map(row => {
    const doc = documents.get(row.documentId)!;
    return { ...row, fileName: doc.originalFileName, registeredAt: doc.createdAt.toISOString(), archived: doc.status === "ARCHIVED" };
  });
  return { indexedDocuments: readable.length, hits };
}

export async function getDocumentPageCitation(projectId: string, documentId: string, pageNumber: number, ctx: ServiceContext) {
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) throw missingSource();
  const doc = await searchDocument(projectId, documentId, ctx);
  const page = await prisma.documentSearchPage.findUnique({
    where: { tenantId_documentId_pageNumber: { tenantId: ctx.tenantId, documentId, pageNumber } },
    select: { text: true, pageNumber: true },
  });
  if (!page) throw missingSource();
  return { ...page, fileName: doc.originalFileName, registeredAt: doc.createdAt, archived: doc.status === "ARCHIVED" };
}
