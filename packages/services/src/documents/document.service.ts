import { createHash } from "node:crypto";
import { prisma } from "@bloqer/database";
import type { DocumentAttachment, DocumentIntakeItem, LinkedEntityType, Prisma } from "@bloqer/database";
import {
  buildStorageKey,
  putObject,
  getObjectBytes,
  getObjectStream,
  getObjectByteRange,
  getPresignedPutUrl,
  getPresignedGetUrl,
  deleteObject,
  headObject,
  buildContentDispositionHeader,
  type ContentDispositionKind,
} from "@bloqer/storage";
import { isStorageConfigured } from "@bloqer/config";
import { can, type PermissionModule } from "@bloqer/domain";
import { requireReceiptAccess } from "../ap/whatsapp-invoice-access";
import { assertWebInvoiceOriginal } from "../ap/invoice-original";
import { intakeMutationContext, type IntakeChatContext } from "../ap/document-intake-access";
import { ServiceContext, ServiceError } from "../types";
import { companyScopeFilter } from "../company-scope";
import { log } from "../audit/audit.service";
import { resolveUserDisplayNames } from "../user/resolve-user-display-names";
import { createSystemNotification } from "../notifications/notification.service";
import { filterNotificationAudienceForScope, resolveNotificationAudience } from "../notifications/notification-audience.service";
import {
  documentUploadConfirmedCopy,
  resolveDocumentNotificationEntityLabel,
} from "../notifications/notification-copy";
import type { CreateDocumentMetadataInput, InitiateUploadInput, ListProjectDocumentsInput } from "@bloqer/validators";
import { documentIntakeSourceSchema, DOCUMENT_INTAKE_MAX_BYTES, type DocumentIntakeSource, isContractDocumentLink, isInlineDocumentPreviewMime, resolveAllowedMimeType } from "@bloqer/validators";
import type { AllowedMimeType } from "@bloqer/validators";
import {
  assertTenantModuleEnabledWithGate,
  getTenantModuleGate,
  type TenantModuleGate,
} from "../tenant-modules/tenant-module.service";
import { canMutateJobsiteLogAsContributor } from "../jobsite-log/jobsite-log-access";
import { lockObservationForEvidence, requireOpenObservationAssignee } from "../jobsite-observations/observation-access";
import { canAttachRfi, lockRfiForAttachment } from "../rfis/rfi-access";
import { canUploadContractDocument, lockContractForAttachment } from "../contracts/contract-access";
import { assertProjectAllowsBudgetPlanning, lockProjectForBudgetPlanning, lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { requireProjectAccess } from "../security/access";
import { assertOptimisticRowUpdate } from "../finance/optimistic-lock";
import {
  documentReplayMatches,
  requireIdempotencyKey,
  sha256Hex,
  withIdempotentCreate,
} from "../idempotency/idempotency";
import { assertUploadContentMatchesDeclaredMime } from "./sniff-upload-content";
import { verifyDocumentBytes } from "./document-integrity";
import { archiveRevisionPredecessor, lockRevisionPredecessor } from "./document-revision";
import {
  canSoftDeleteDocumentByLink,
  LINKED_DOCUMENT_DELETE_BLOCKED_MESSAGE,
} from "./document-delete-policy";
import {
  backfillProjectDocumentFolders,
  getFolderInProjectOrThrow,
  resolveFolderIdForUpload,
} from "./document-folder.service";
import {
  assertDocumentCompanyInTenant,
  canMutateDocumentByLink,
  canViewDocumentByLink,
  documentMatchesScope,
  documentScopeInProject,
  filterProjectDocumentsByLink,
  isDocumentOperationalLink,
  requireDocumentLinkAccess,
  requireDocumentParent,
  type DocumentLinkScope,
} from "./document-link-scope";

export {
  canSoftDeleteDocumentByLink,
  isStandaloneProjectDocument,
  LINKED_DOCUMENT_DELETE_BLOCKED_MESSAGE,
} from "./document-delete-policy";

const MAX_SIZE_BYTES = 50 * 1024 * 1024;

function requireConfiguredFileStorage(configured: boolean): void {
  if (!configured) throw new ServiceError("CONFLICT",
    "No se pudo guardar el archivo: el almacenamiento no está disponible. Conservá el original e intentá de nuevo cuando se restablezca.");
}

async function withUploaderNames(docs: DocumentAttachmentView[], ctx: ServiceContext): Promise<DocumentAttachmentView[]> {
  const names = await resolveUserDisplayNames(docs.map((doc) => doc.uploadedBy), ctx);
  const candidates = docs.filter((doc) => doc.canDelete && doc.status !== "UPLOADING").map((doc) => doc.id);
  const successors = candidates.length ? await prisma.documentAttachment.findMany({ where: {
    tenantId: ctx.tenantId, replacesAttachmentId: { in: candidates }, status: { in: ["ACTIVE", "ARCHIVED"] },
  }, select: { replacesAttachmentId: true } }) : [];
  const preserved = new Set(successors.map((row) => row.replacesAttachmentId));
  return docs.map((doc) => ({ ...doc, canDelete: doc.canDelete && !preserved.has(doc.id), uploadedByName: names.get(doc.uploadedBy) }));
}

/**
 * Trust extension + allowlist, not a client-claimed MIME alone.
 * Critical for CAD/Office where byte sniff is skipped or weak.
 */
function canonicalizeDeclaredUploadMime(originalFileName: string, declaredMime: string): AllowedMimeType {
  const resolved = resolveAllowedMimeType(originalFileName, declaredMime);
  if (!resolved) {
    throw new ServiceError("VALIDATION", "Tipo de archivo no permitido");
  }
  if (resolved !== declaredMime) {
    throw new ServiceError(
      "VALIDATION",
      "El tipo de archivo no coincide con la extensión del nombre",
    );
  }
  const ext = originalFileName.split(".").pop()?.toLowerCase() ?? "";
  if (declaredMime === "image/vnd.dwg" && ext !== "dwg") {
    throw new ServiceError(
      "VALIDATION",
      "El tipo de archivo no coincide con la extensión del nombre",
    );
  }
  if (declaredMime === "image/vnd.dxf" && ext !== "dxf") {
    throw new ServiceError(
      "VALIDATION",
      "El tipo de archivo no coincide con la extensión del nombre",
    );
  }
  return resolved;
}

/** Default age after which an UPLOADING row is considered abandoned (1 hour) — admin batch cleanup. */
const DEFAULT_STALE_UPLOAD_THRESHOLD_MS = 60 * 60 * 1000;

/** Hide abandoned direct uploads from the entity panel (presigned PUT is 5 min). */
const ABANDONED_UPLOAD_THRESHOLD_MS = 15 * 60 * 1000;

/** Prefix bytes fetched on confirm for MIME sniff (stay under Vercel response limits). */
const CONFIRM_SNIFF_MAX_BYTES = 64 * 1024;

// ─── Types ────────────────────────────────────────────────────────────────────

export type DocumentAttachmentView = {
  id:               string;
  tenantId:         string;
  companyId:        string | null;
  projectId:        string | null;
  folderId:         string | null;
  originalFileName: string;
  fileName:         string;
  mimeType:         string;
  sizeBytes:        number;
  storageProvider:  string;
  category:         string;
  description:      string | null;
  status:           string;
  linkedEntityType: string | null;
  linkedEntityId:   string | null;
  /** Optional parent/receivable route for an authorized detail or confirmed upload. */
  relatedEntityId?: string;
  uploadedBy:       string;
  uploadedByName?:  string;
  createdAt:        string;
  updatedAt:        string;
  /** Generic document management actions. Observation uploads authorize their assigned contributor separately. */
  canMutate:        boolean;
  /**
   * Soft-delete (or cancel UPLOADING). Library docs (`PROJECT`) only;
   * attachments of invoices / quotes / jobsite logs stay as evidence.
   */
  canDelete:        boolean;
  /** When present, the tenant has this module disabled; reads/downloads remain allowed; `canMutate` is false. */
  disabledLinkedModule?: PermissionModule;
};

export type CleanupStaleUploadingOptions = {
  /** Rows with createdAt older than now minus this interval are soft-deleted. Default 1 hour. */
  olderThanMs?: number;
};

export type CleanupStaleUploadingResult = {
  cleanedCount: number;
  /** Ids that matched at query time (normally equals rows updated; see cleanedCount). */
  documentIds: string[];
};

// ─── Service ──────────────────────────────────────────────────────────────────

export async function createDocumentMetadata(
  input: CreateDocumentMetadataInput,
  ctx: ServiceContext,
): Promise<DocumentAttachmentView> {
  if (!can(ctx.roles, "EDIT", "PROJECTS")) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para subir documentos");
  }

  const project = await assertProjectAllowsBudgetPlanning(input.projectId, ctx);
  await assertDocumentCompanyInTenant(project.companyId ?? ctx.companyId, ctx.tenantId);

  const gate = await getTenantModuleGate(ctx);
  assertTenantModuleEnabledWithGate(gate, "PROJECTS");

  const id         = crypto.randomUUID();
  const fileName   = sanitize(input.originalFileName);
  const storageKey = buildStorageKey(ctx.tenantId, input.projectId, id, input.originalFileName);
  const folderId = await resolveFolderIdForUpload({
    projectId: input.projectId,
    linkedEntityType: "PROJECT",
    requestedFolderId: null,
    ctx,
  });

  const doc = await prisma.$transaction(async (tx) => {
    await lockDocumentUploadProject(tx, input.projectId, project.companyId ?? ctx.companyId, ctx);
    const row = await tx.documentAttachment.create({
      data: {
        id,
        tenantId:         ctx.tenantId,
        companyId:        project.companyId ?? ctx.companyId,
        projectId:        input.projectId,
        folderId,
        originalFileName: input.originalFileName,
        fileName,
        mimeType:         input.mimeType,
        sizeBytes:        input.sizeBytes,
        storageProvider:  "PLACEHOLDER",
        storageKey,
        category:         input.category ?? "OTHER",
        description:      input.description ?? null,
        status:           "ACTIVE",
        linkedEntityType: "PROJECT",
        linkedEntityId:   input.projectId,
        uploadedBy:       ctx.actorUserId,
      },
    });

    await log({
      tenantId:    ctx.tenantId,
      actorUserId: ctx.actorUserId,
      action:      "document.created",
      entityType:  "DocumentAttachment",
      entityId:    row.id,
      projectId:   row.projectId,
      companyId:   row.companyId,
      after:       { originalFileName: row.originalFileName, category: row.category, projectId: row.projectId },
    }, tx);
    return row;
  });

  return serialize(doc, ctx, gate);
}

type DocumentUploadPlan = {
  revision: DocumentAttachment | null;
  id: string;
  anchorProjectId: string | null;
  companyId: string | null;
  fileName: string;
  storageKey: string;
  linkedEntityType: LinkedEntityType;
  linkedEntityId: string;
  category: InitiateUploadInput["category"];
};

type UploadLink = Pick<DocumentAttachment, "linkedEntityType" | "linkedEntityId">;

function isImmutableOperationalAttachment(type: LinkedEntityType | null | undefined): boolean {
  return isContractDocumentLink(type) || type === "JOBSITE_OBSERVATION" || type === "RFI";
}

/** A confirmed upload can acknowledge its own retry after closure. Any new write still takes the parent lock. */
async function checkObservationUpload(
  id: string | null, scope: Pick<DocumentLinkScope, "projectId" | "companyId">, ctx: ServiceContext, replayKey?: string | null,
): Promise<void> {
  const { projectId, companyId } = scope;
  if (!id || !projectId || !companyId) throw new ServiceError("NOT_FOUND", "Observación no encontrada.");
  const observation = await prisma.jobsiteObservation.findFirst({
    where: { id, projectId, companyId, tenantId: ctx.tenantId },
    select: { assigneeUserId: true, closedAt: true, project: { select: { status: true } } },
  });
  if (!observation) throw new ServiceError("NOT_FOUND", "Observación no encontrada.");
  if (observation.project.status !== "ACTIVE") throw new ServiceError("CONFLICT", "La obra debe estar activa para aportar evidencia.");
  if (observation.closedAt && observation.assigneeUserId === ctx.actorUserId && replayKey) {
    const saved = await prisma.documentAttachment.findFirst({ where: {
      tenantId: ctx.tenantId, projectId, companyId, idempotencyKey: replayKey, uploadedBy: ctx.actorUserId,
      linkedEntityType: "JOBSITE_OBSERVATION", linkedEntityId: id, status: "ACTIVE", storageProvider: "R2",
    }, select: { id: true } });
    if (saved) return; // The caller still compares the saved upload intent.
  }
  requireOpenObservationAssignee(observation, ctx);
}

async function lockDocumentUploadProject(
  tx: Prisma.TransactionClient,
  projectId: string | null,
  companyId: string | null,
  ctx: ServiceContext,
  link?: UploadLink,
): Promise<void> {
  if (link && isImmutableOperationalAttachment(link.linkedEntityType)) {
    if (!projectId || !companyId || !link.linkedEntityId) throw new ServiceError("NOT_FOUND", "Registro de obra no encontrado.");
    const project = await lockProjectForOperationalMutation(tx, projectId, ctx);
    if (project.companyId && project.companyId !== companyId) throw new ServiceError("CONFLICT", "La obra cambió de empresa.");
    const scope = { id: link.linkedEntityId, companyId, projectId };
    if (isContractDocumentLink(link.linkedEntityType)) {
      assertTenantModuleEnabledWithGate(await getTenantModuleGate(ctx, tx), "DOCUMENTS");
      await lockContractForAttachment(tx, { ...scope, type: link.linkedEntityType }, ctx);
    } else if (link.linkedEntityType === "RFI") await lockRfiForAttachment(tx, scope, ctx);
    else await lockObservationForEvidence(tx, scope, ctx);
    return;
  }
  if (!projectId) return;
  const current = await lockProjectForBudgetPlanning(tx, projectId, ctx);
  // The polymorphic document link has no FK. Recheck under the same project
  // lock as draft deletion so a pending upload cannot create an orphan.
  if (link?.linkedEntityType === "CERTIFICATION" && (!link.linkedEntityId ||
    !await tx.certification.findFirst({
      where: { id: link.linkedEntityId, projectId, tenantId: ctx.tenantId,
        OR: [{ companyId }, { companyId: null }] },
      select: { id: true },
    }))) throw new ServiceError("NOT_FOUND", "La certificación ya no está disponible.");
  if (current.companyId !== null && current.companyId !== companyId) {
    throw new ServiceError("CONFLICT", "La empresa del proyecto cambió. Recargá e intentá de nuevo.");
  }
}

async function resolveDocumentUploadPlan(
  input: InitiateUploadInput,
  ctx: ServiceContext,
): Promise<DocumentUploadPlan> {
  const linkedEntityType = input.linkedEntityType ?? "PROJECT";
  const linkedEntityId = input.linkedEntityId ?? input.projectId;
  if (!linkedEntityId || (input.linkedEntityType && !input.linkedEntityId)) {
    throw new ServiceError("VALIDATION", "Proyecto o entidad del adjunto requerido");
  }

  let target: DocumentLinkScope;
  if (linkedEntityType === "PROJECT") {
    if (!input.projectId || linkedEntityId !== input.projectId) {
      throw new ServiceError("VALIDATION", "Proyecto requerido");
    }
    const project = await assertProjectAllowsBudgetPlanning(input.projectId, ctx);
    target = { ...project, projectId: project.id };
  } else {
    target = await requireDocumentParent(linkedEntityType, linkedEntityId, ctx);
    const invoice = linkedEntityType === "SUPPLIER_INVOICE" || linkedEntityType === "SALES_INVOICE";
    if ((!invoice || input.projectId != null) && input.projectId !== target.projectId) {
      throw new ServiceError("FORBIDDEN", "La entidad del adjunto no pertenece al proyecto indicado");
    }
    if (target.projectId) {
      const project = await assertProjectAllowsBudgetPlanning(target.projectId, ctx);
      const scoped = documentScopeInProject(target, project);
      if (!scoped) throw new ServiceError("CONFLICT", "La entidad del adjunto no corresponde a la empresa del proyecto");
      target = scoped;
    }
  }

  if (isContractDocumentLink(linkedEntityType)) {
    if (input.mimeType !== "application/pdf" || input.replacesAttachmentId) {
      throw new ServiceError("VALIDATION", "Adjuntá el original en formato PDF. Cada original se conserva por separado.");
    }
    if (!canUploadContractDocument(linkedEntityType, ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permiso para adjuntar el PDF contractual.");
    const replay = await prisma.documentAttachment.findFirst({
      where: { tenantId: ctx.tenantId, projectId: target.projectId, companyId: target.companyId, linkedEntityType,
        linkedEntityId, uploadedBy: ctx.actorUserId, idempotencyKey: input.idempotencyKey, status: "ACTIVE",
        storageProvider: "R2", mimeType: "application/pdf", contentSha256: { not: null } },
      select: { id: true },
    });
    if (!replay) {
      await prisma.$transaction(tx => lockDocumentUploadProject(tx, target.projectId, target.companyId, ctx, { linkedEntityType, linkedEntityId }));
    }
  } else if (linkedEntityType === "JOBSITE_OBSERVATION") {
    if (!canMutateJobsiteLogAsContributor(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permiso para aportar evidencia.");
    if (!isInlineDocumentPreviewMime(input.mimeType) || input.replacesAttachmentId) {
      throw new ServiceError("VALIDATION", "Adjuntá una foto o un PDF original desde la observación.");
    }
    await checkObservationUpload(linkedEntityId, target, ctx, input.idempotencyKey);
  } else if (linkedEntityType === "RFI") {
    if (input.replacesAttachmentId) throw new ServiceError("VALIDATION", "Conservá el original y adjuntá el nuevo archivo a la consulta.");
    if (!can(ctx.roles, "EDIT", "RFIS")) throw new ServiceError("FORBIDDEN", "Sin permiso para adjuntar a esta consulta.");
    const rfi = await prisma.rfi.findFirst({
      where: { id: linkedEntityId, tenantId: ctx.tenantId, projectId: target.projectId!, companyId: target.companyId! },
      select: { status: true, raisedByUserId: true, raisedToUserId: true },
    });
    if (!rfi) throw new ServiceError("NOT_FOUND", "Consulta técnica no encontrada.");
    if (!canAttachRfi(rfi, ctx)) {
      const confirmed = input.idempotencyKey && await prisma.documentAttachment.findFirst({
        where: { tenantId: ctx.tenantId, companyId: target.companyId, projectId: target.projectId, uploadedBy: ctx.actorUserId,
          idempotencyKey: input.idempotencyKey, linkedEntityType: "RFI", linkedEntityId, status: "ACTIVE", storageProvider: "R2" },
        select: { id: true },
      });
      if (!confirmed) throw new ServiceError("FORBIDDEN", "La consulta no admite adjuntos de este usuario en su estado actual.");
    }
  } else if (!canMutateDocumentByLink(linkedEntityType, ctx.roles, target.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para adjuntar archivos a esta entidad");
  }
  assertLinkedEntityTenantModuleEnabled(await getTenantModuleGate(ctx), linkedEntityType);
  await assertDocumentCompanyInTenant(target.companyId ?? ctx.companyId, ctx.tenantId);

  const revision = input.replacesAttachmentId
    ? await getOwned(input.replacesAttachmentId, ctx, await getTenantModuleGate(ctx)) : null;
  if (revision && (revision.status === "DELETED" || revision.status === "UPLOADING" ||
    revision.projectId !== target.projectId || (revision.companyId !== null && revision.companyId !== (target.companyId ?? ctx.companyId)) ||
    (revision.linkedEntityType ?? "PROJECT") !== linkedEntityType ||
    (revision.linkedEntityId ?? revision.projectId) !== linkedEntityId)) {
    throw new ServiceError("FORBIDDEN", "La nueva revisión debe conservar la empresa, obra y entidad de origen");
  }

  const id = crypto.randomUUID();
  return {
    revision,
    id,
    anchorProjectId: target.projectId,
    companyId: revision ? revision.companyId : target.companyId ?? ctx.companyId,
    fileName: sanitize(input.originalFileName),
    storageKey: buildStorageKey(ctx.tenantId, target.projectId, id, input.originalFileName),
    linkedEntityType,
    linkedEntityId,
    category: isContractDocumentLink(linkedEntityType) ? "CONTRACT" :
      linkedEntityType === "JOBSITE_OBSERVATION" ? "JOBSITE_EVIDENCE" : input.category ?? "OTHER",
  };
}

async function resolveCorporateDocumentActionUrl(
  linkedEntityType: LinkedEntityType | null,
  linkedEntityId: string | null,
  ctx: ServiceContext,
): Promise<string | null> {
  if (!linkedEntityType || !linkedEntityId) return null;
  if (linkedEntityType === "DOCUMENT_INTAKE_ITEM") return `/ingreso-documental/${linkedEntityId}`;
  if (linkedEntityType === "SUPPLIER_INVOICE") {
    return `/finanzas/facturas-proveedor/${linkedEntityId}`;
  }
  if (linkedEntityType === "SALES_INVOICE") {
    const receivable = await prisma.receivable.findUnique({
      where: { salesInvoiceId: linkedEntityId },
      select: { id: true, tenantId: true, projectId: true },
    });
    if (!receivable || receivable.tenantId !== ctx.tenantId || receivable.projectId != null) {
      return null;
    }
    return `/finanzas/cuentas-por-cobrar/${receivable.id}`;
  }
  return null;
}

async function notifyDocumentUploadConfirmed(
  doc: {
    id: string;
    originalFileName: string;
    uploadedBy: string | null;
    companyId: string | null;
    linkedEntityType: LinkedEntityType | null;
    linkedEntityId: string | null;
    projectId: string | null;
    category?: string | null;
  },
  ctx: ServiceContext,
): Promise<void> {
  let scopedRecipients: string[];
  if (isImmutableOperationalAttachment(doc.linkedEntityType)) return;
  let companyId = doc.companyId;
  try {
    companyId = await requireDocumentLinkAccess({ ...doc, tenantId: ctx.tenantId }, ctx, "notification");
    const recipients = await resolveNotificationAudience({
      tenantId: ctx.tenantId,
      primaryUserIds: doc.uploadedBy?.trim() ? [doc.uploadedBy.trim()] : [],
      excludeUserId: ctx.actorUserId,
    });
    if (recipients.length === 0) return;

    scopedRecipients = await filterNotificationAudienceForScope({
      tenantId: ctx.tenantId,
      companyId,
      projectId: doc.projectId,
      candidateUserIds: recipients,
      canView: (roles) => canViewDocumentByLink(doc.linkedEntityType, roles, doc.projectId),
    });
  } catch {
    return;
  }
  if (scopedRecipients.length === 0) return;

  const actionUrl = doc.projectId
    ? `/proyectos/${doc.projectId}/documentos/${doc.id}`
    : await resolveCorporateDocumentActionUrl(doc.linkedEntityType, doc.linkedEntityId, ctx);

  const entityLabel = await resolveDocumentNotificationEntityLabel({
    tenantId: ctx.tenantId,
    linkedEntityType: doc.linkedEntityType,
    linkedEntityId: doc.linkedEntityId,
    projectId: doc.projectId,
  });
  const { title, body } = documentUploadConfirmedCopy({
    fileName: doc.originalFileName,
    entityLabel,
    category: doc.category,
  });

  for (const recipientUserId of scopedRecipients) {
    try {
      await createSystemNotification({
        tenantId: ctx.tenantId,
        companyId,
        recipientUserId,
        type: "DOCUMENT_UPLOAD_CONFIRMED",
        title,
        body,
        severity: "SUCCESS",
        linkedEntityType: doc.linkedEntityType,
        linkedEntityId: doc.linkedEntityId,
        projectId: doc.projectId,
        actionUrl,
        metadata: { documentId: doc.id },
      });
    } catch {
      /* best-effort in-app notification (Phase 8A) — one failure must not block others */
    }
  }
}

export async function uploadDocument(
  input:   InitiateUploadInput,
  content: Buffer,
  ctx:     ServiceContext,
): Promise<{ documentId: string; storageConfigured: boolean }> {
  const configured = isStorageConfigured();
  const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);
  const mimeType = canonicalizeDeclaredUploadMime(input.originalFileName, input.mimeType);

  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes <= 0) {
    throw new ServiceError("VALIDATION", "El archivo está vacío");
  }
  if (input.sizeBytes > MAX_SIZE_BYTES) {
    throw new ServiceError("VALIDATION", "El archivo no puede superar 50 MB");
  }
  if (content.length === 0) {
    throw new ServiceError("VALIDATION", "El archivo está vacío");
  }
  if (content.length !== input.sizeBytes) {
    throw new ServiceError("VALIDATION", "El tamaño del archivo no coincide");
  }

  await assertUploadContentMatchesDeclaredMime(content, mimeType);

  const contentSha256 = sha256Hex(content);
  const plan = await resolveDocumentUploadPlan({ ...input, mimeType }, ctx);
  requireConfiguredFileStorage(configured);
  const folderId = await resolveFolderIdForUpload({
    projectId: plan.anchorProjectId,
    linkedEntityType: plan.linkedEntityType,
    requestedFolderId: plan.revision ? plan.revision.folderId : input.folderId,
    ctx,
  });
  const provider = configured ? "R2" : "PLACEHOLDER";

  const findExisting = () =>
    prisma.documentAttachment.findFirst({
      where: { tenantId: ctx.tenantId, idempotencyKey },
    });
  const payloadsMatch = (existing: DocumentAttachment) =>
    existing.storageProvider === "R2" && uploadIntentMatches(existing, input, plan, folderId, ctx) && documentReplayMatches(existing, {
      contentSha256,
      linkedEntityType: plan.linkedEntityType,
      linkedEntityId: plan.linkedEntityId,
    });

  const existing = await findExisting();
  if (existing) {
    if (!payloadsMatch(existing)) {
      throw new ServiceError(
        "CONFLICT",
        "Esta operación ya se registró con datos distintos. Recargá e intentá de nuevo.",
      );
    }
    await requireDocumentLinkAccess(existing, ctx);
    return { documentId: existing.id, storageConfigured: existing.storageProvider === "R2" };
  }

  if (configured) {
    try {
      await putObject(plan.storageKey, content, mimeType);
    } catch {
      throw new ServiceError("VALIDATION", "Error al guardar el archivo. Intentá de nuevo.");
    }
  }

  let createdNow = false;
  let doc;
  try {
    doc = await withIdempotentCreate({
      findExisting,
      payloadsMatch,
      create: async () => {
        const row = await prisma.$transaction(async (tx) => {
          await lockDocumentUploadProject(tx, plan.anchorProjectId, plan.companyId, ctx, plan);
          if (plan.linkedEntityType === "SUPPLIER_INVOICE" && plan.companyId && plan.linkedEntityId) {
            await tx.$queryRaw`SELECT id FROM companies WHERE id = ${plan.companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
            await assertWebInvoiceOriginal(tx, { tenantId: ctx.tenantId, companyId: plan.companyId,
              projectId: plan.anchorProjectId }, contentSha256, plan.linkedEntityId);
          }
          const previous = await lockRevisionPredecessor(tx, input.replacesAttachmentId, {
            id: plan.id, projectId: plan.anchorProjectId, companyId: plan.companyId,
            linkedEntityType: plan.linkedEntityType, linkedEntityId: plan.linkedEntityId,
          }, ctx);
          const row = await tx.documentAttachment.create({
            data: {
              id:               plan.id,
              tenantId:         ctx.tenantId,
              companyId:        plan.companyId,
              projectId:        plan.anchorProjectId,
              folderId,
              originalFileName: input.originalFileName,
              fileName:         plan.fileName,
              mimeType,
              sizeBytes:        input.sizeBytes,
              storageProvider:  provider,
              storageKey:       plan.storageKey,
              category:         plan.category,
              description:      input.description ?? null,
              status:           "ACTIVE",
              linkedEntityType: plan.linkedEntityType,
              linkedEntityId:   plan.linkedEntityId,
              contentSha256,
              idempotencyKey,
              replacesAttachmentId: input.replacesAttachmentId ?? null,
              uploadedBy:       ctx.actorUserId,
            },
          });
          await log({
            tenantId: ctx.tenantId,
            actorUserId: ctx.actorUserId,
            action: "document.uploaded",
            entityType: "DocumentAttachment",
            entityId: row.id,
            projectId: row.projectId,
            companyId: row.companyId,
            after: { originalFileName: row.originalFileName, storageProvider: row.storageProvider, status: row.status },
          }, tx);
          await archiveRevisionPredecessor(tx, previous, row.id, ctx);
          return row;
        });
        createdNow = true;
        return row;
      },
    });
  } catch (err) {
    if (configured) {
      // After a transport failure the insert may have committed. Delete only
      // when a fresh DB read proves this attempt has no attachment row.
      const persisted = await prisma.documentAttachment.findFirst({
        where: { id: plan.id, tenantId: ctx.tenantId }, select: { id: true },
      }).catch(() => undefined);
      if (persisted === null) await deleteObject(plan.storageKey).catch(() => undefined);
    }
    throw err;
  }

  if (configured && !createdNow) {
    await deleteObject(plan.storageKey).catch(() => undefined);
  }

  if (createdNow) await notifyDocumentUploadConfirmed(doc, ctx).catch(() => undefined);

  return { documentId: doc.id, storageConfigured: doc.storageProvider === "R2" };
}

function uploadIntentMatches(
  row: DocumentAttachment,
  input: InitiateUploadInput,
  plan: DocumentUploadPlan,
  folderId: string | null,
  ctx: ServiceContext,
): boolean {
  return row.uploadedBy === ctx.actorUserId && row.projectId === plan.anchorProjectId &&
    (row.replacesAttachmentId ?? null) === (input.replacesAttachmentId ?? null) &&
    // Older rows may have inherited their company only through the parent.
    (row.companyId === null || row.companyId === plan.companyId) &&
    row.folderId === folderId && row.originalFileName === input.originalFileName &&
    row.mimeType === input.mimeType && row.sizeBytes === input.sizeBytes &&
    row.category === plan.category && row.description === (input.description ?? null) &&
    row.linkedEntityType === plan.linkedEntityType && row.linkedEntityId === plan.linkedEntityId;
}

async function uploadResponse(doc: DocumentAttachment, configured: boolean, created: boolean, ctx: ServiceContext) {
  await requireDocumentLinkAccess(doc, ctx);
  let uploadUrl: string | null = null;
  if (configured && doc.status === "UPLOADING" && doc.storageProvider === "R2") {
    assertDocumentStorageObject(doc);
    const sign = () => getPresignedPutUrl(doc.storageKey, doc.mimeType, doc.sizeBytes, 300);
    uploadUrl = isImmutableOperationalAttachment(doc.linkedEntityType)
      ? await prisma.$transaction(async tx => {
        await lockDocumentUploadProject(tx, doc.projectId, doc.companyId, ctx, doc);
        return sign();
      })
      : await sign();
  }
  return {
    documentId: doc.id,
    uploadUrl,
    storageConfigured: doc.storageProvider === "R2",
    status: doc.status as "UPLOADING" | "ACTIVE",
    created,
  };
}

/**
 * Direct-to-R2 upload (browser PUT). Avoids Vercel’s 4.5 MB function body limit.
 * A file upload requires storage; metadata alone must never count as a saved file.
 */
export async function initiateDocumentUpload(
  input: InitiateUploadInput,
  ctx: ServiceContext,
  options?: { invoiceCapture?: boolean },
): Promise<{
  documentId: string;
  uploadUrl: string | null;
  storageConfigured: boolean;
  status: "UPLOADING" | "ACTIVE";
  created: boolean;
}> {
  const configured = isStorageConfigured();
  const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);
  const mimeType = canonicalizeDeclaredUploadMime(input.originalFileName, input.mimeType);

  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes <= 0) {
    throw new ServiceError("VALIDATION", "El archivo está vacío");
  }
  if (input.sizeBytes > MAX_SIZE_BYTES) {
    throw new ServiceError("VALIDATION", "El archivo no puede superar 50 MB");
  }

  const plan = await resolveDocumentUploadPlan({ ...input, mimeType }, ctx);
  requireConfiguredFileStorage(configured);
  const folderId = await resolveFolderIdForUpload({
    projectId: plan.anchorProjectId,
    linkedEntityType: plan.linkedEntityType,
    requestedFolderId: plan.revision ? plan.revision.folderId : input.folderId,
    ctx,
  });
  const provider = configured ? "R2" : "PLACEHOLDER";
  const status = configured ? "UPLOADING" : "ACTIVE";

  const findExisting = () =>
    prisma.documentAttachment.findFirst({
      where: { tenantId: ctx.tenantId, idempotencyKey },
    });

  const payloadsMatch = (existing: DocumentAttachment) =>
    existing.storageProvider === "R2" &&
    (existing.status === "UPLOADING" || existing.status === "ACTIVE") &&
    uploadIntentMatches(existing, { ...input, mimeType }, plan, folderId, ctx);

  const existing = await findExisting();
  if (existing) {
    if (!payloadsMatch(existing)) {
      throw new ServiceError(
        "CONFLICT",
        "Esta operación ya se registró con datos distintos. Recargá e intentá de nuevo.",
      );
    }
    return uploadResponse(existing, configured, false, ctx);
  }

  let createdNow = false;
  const doc = await withIdempotentCreate({
    findExisting,
    payloadsMatch,
    create: async () => {
      const row = await prisma.$transaction(async (tx) => {
        await lockDocumentUploadProject(tx, plan.anchorProjectId, plan.companyId, ctx, plan);
        // Only the capture flow binds the selected original. A later supporting
        // file can have different bytes. The expected hash comes from the invoice.
        const creations = options?.invoiceCapture && plan.linkedEntityType === "SUPPLIER_INVOICE" && plan.linkedEntityId
          ? await tx.auditLog.findMany({ where: { tenantId: ctx.tenantId, actorUserId: ctx.actorUserId,
            companyId: plan.companyId, projectId: plan.anchorProjectId, entityType: "SupplierInvoice",
            entityId: plan.linkedEntityId, action: { in: ["supplier_invoice.created", "supplier_invoice.registered_expense"] } },
            select: { after: true } })
          : [];
        const sourceSha256 = creations.map(item => (item.after as Prisma.JsonObject | null)?.sourceSha256)
          .find(value => typeof value === "string");
        await lockRevisionPredecessor(tx, input.replacesAttachmentId, {
          id: plan.id, projectId: plan.anchorProjectId, companyId: plan.companyId,
          linkedEntityType: plan.linkedEntityType, linkedEntityId: plan.linkedEntityId,
        }, ctx);
        const row = await tx.documentAttachment.create({
          data: {
            id: plan.id,
            tenantId: ctx.tenantId,
            companyId: plan.companyId,
            projectId: plan.anchorProjectId,
            folderId,
            originalFileName: input.originalFileName,
            fileName: plan.fileName,
            mimeType,
            sizeBytes: input.sizeBytes,
            storageProvider: provider,
            storageKey: plan.storageKey,
            category: plan.category,
            description: input.description ?? null,
            status,
            linkedEntityType: plan.linkedEntityType,
            linkedEntityId: plan.linkedEntityId,
            idempotencyKey,
            replacesAttachmentId: input.replacesAttachmentId ?? null,
            uploadedBy: ctx.actorUserId,
          },
        });
        await log({
          tenantId: ctx.tenantId,
          actorUserId: ctx.actorUserId,
          action: "document.upload_initiated",
          entityType: "DocumentAttachment",
          entityId: row.id,
          projectId: row.projectId,
          companyId: row.companyId,
          after: { originalFileName: row.originalFileName, storageProvider: row.storageProvider, status: row.status,
            ...(sourceSha256 ? { sourceSha256 } : {}) },
        }, tx);
        return row;
      });
      createdNow = true;
      return row;
    },
  });

  if (createdNow && !configured) await notifyDocumentUploadConfirmed(doc, ctx).catch(() => undefined);

  return uploadResponse(doc, configured, createdNow, ctx);
}

export async function confirmDocumentUpload(
  id: string,
  ctx: ServiceContext,
  chat?: IntakeChatContext,
): Promise<DocumentRouteTarget> {
  const doc = await prisma.documentAttachment.findUnique({ where: { id } });
  if (!doc || doc.tenantId !== ctx.tenantId) {
    throw new ServiceError("NOT_FOUND", "Documento no encontrado");
  }
  const gate = await getTenantModuleGate(ctx);
  assertLinkedEntityTenantModuleEnabled(gate, doc.linkedEntityType);
  if (isContractDocumentLink(doc.linkedEntityType)) {
    if (doc.uploadedBy !== ctx.actorUserId || !canUploadContractDocument(doc.linkedEntityType, ctx.roles)) {
      throw new ServiceError("FORBIDDEN", "Solo quien inició la carga puede confirmar el PDF contractual.");
    }
    if (doc.mimeType !== "application/pdf" || doc.replacesAttachmentId) throw new ServiceError("VALIDATION", "Se requiere el PDF original.");
  } else if (doc.linkedEntityType === "JOBSITE_OBSERVATION") {
    if (doc.uploadedBy !== ctx.actorUserId || !canMutateJobsiteLogAsContributor(ctx.roles)) {
      throw new ServiceError("FORBIDDEN", "Solo el responsable puede confirmar su evidencia.");
    }
    if (!isInlineDocumentPreviewMime(doc.mimeType) || doc.replacesAttachmentId) throw new ServiceError("VALIDATION", "La evidencia debe ser una foto o un PDF original.");
  } else if (doc.linkedEntityType === "RFI") {
    if (doc.uploadedBy !== ctx.actorUserId || !can(ctx.roles, "EDIT", "RFIS")) {
      throw new ServiceError("FORBIDDEN", "Solo quien inició la carga puede confirmar este adjunto.");
    }
  } else if (!canMutateDocumentByLink(doc.linkedEntityType, ctx.roles, doc.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para confirmar subida");
  }
  const companyId = await requireDocumentLinkAccess(doc, ctx);
  const intake = doc.linkedEntityType === "DOCUMENT_INTAKE_ITEM" ? await prisma.documentIntakeItem.findFirst({
    where: { id: doc.linkedEntityId!, tenantId: ctx.tenantId, sourceDocumentId: doc.id },
  }) : null;
  if (chat && (!intake || intake.createdBy !== ctx.actorUserId || intake.companyId !== doc.companyId || intake.projectId !== doc.projectId)) {
    throw new ServiceError("FORBIDDEN", "El original no corresponde a esta carga de factura.");
  }
  if (doc.linkedEntityType === "DOCUMENT_INTAKE_ITEM" && (!intake || intake.finalizedAt || intake.discardedAt)) {
    throw new ServiceError("CONFLICT", "El ingreso no admite esta subida. Recargá la bandeja.");
  }
  if (intake && (doc.sizeBytes > DOCUMENT_INTAKE_MAX_BYTES || !intake.declaredSourceSha256)) {
    throw new ServiceError("CONFLICT", "El original no corresponde a este ingreso");
  }
  if (doc.status === "ACTIVE" && doc.storageProvider === "R2") {
    if (isContractDocumentLink(doc.linkedEntityType) && !doc.contentSha256) throw new ServiceError("CONFLICT", "El original todavía no tiene una huella verificada.");
    if (intake && doc.contentSha256 !== intake.declaredSourceSha256) throw new ServiceError("CONFLICT", "El original todavía no está verificado");
    if (intake) await prisma.$transaction(tx => intakeMutationContext(tx, intake, ctx, chat));
    return resolveDocumentRouteTarget(doc);
  }
  if (doc.status !== "UPLOADING") {
    throw new ServiceError("CONFLICT", "El documento no está en estado UPLOADING");
  }
  if (doc.storageProvider !== "R2") {
    throw new ServiceError("CONFLICT", "Solo se confirman subidas al almacenamiento R2");
  }

  if (isContractDocumentLink(doc.linkedEntityType)) {
    await prisma.$transaction(tx => lockDocumentUploadProject(tx, doc.projectId, companyId, ctx, doc));
  } else if (doc.linkedEntityType === "JOBSITE_OBSERVATION") {
    await checkObservationUpload(doc.linkedEntityId, doc, ctx);
  }
  assertDocumentStorageObject(doc);

  let contentLength: number | undefined;
  let contentType: string | undefined;
  try {
    const head = await headObject(doc.storageKey);
    contentLength = head.contentLength;
    contentType = head.contentType;
  } catch {
    throw new ServiceError(
      "VALIDATION",
      "No encontramos el archivo en el almacenamiento. Subilo de nuevo.",
    );
  }

  if (contentLength == null || contentLength <= 0 || contentLength > MAX_SIZE_BYTES || contentLength !== doc.sizeBytes) {
    await replaceRejectedUploadObject(doc, ctx, intake, chat);
    throw new ServiceError(
      "VALIDATION",
      "El tamaño del archivo subido no coincide. Intentá de nuevo.",
    );
  }

  const sniffEnd = Math.min(contentLength, CONFIRM_SNIFF_MAX_BYTES) - 1;
  let prefix: Buffer;
  try {
    prefix = await getObjectByteRange(doc.storageKey, 0, sniffEnd);
  } catch {
    throw new ServiceError("VALIDATION", "No se pudo verificar el archivo en el almacenamiento. Intentá de nuevo.");
  }
  try {
    await assertUploadContentMatchesDeclaredMime(prefix, doc.mimeType);
  } catch (err) {
    if (err instanceof ServiceError) {
      await replaceRejectedUploadObject(doc, ctx, intake, chat);
      throw err;
    }
    throw new ServiceError("VALIDATION", "No se pudo verificar el archivo en el almacenamiento. Intentá de nuevo.");
  }

  let verifiedSha256: string | undefined;
  const contract = isContractDocumentLink(doc.linkedEntityType);
  if (contract || doc.linkedEntityType === "SUPPLIER_INVOICE") {
    if (contract && contentType?.trim().toLowerCase() !== "application/pdf") {
      await replaceRejectedUploadObject(doc, ctx, intake, chat);
      throw new ServiceError("VALIDATION", "El archivo almacenado debe ser PDF.");
    }
    try {
      verifiedSha256 = await hashStoredOriginal(doc, prefix);
    } catch (error) {
      if (error instanceof ServiceError) {
        await replaceRejectedUploadObject(doc, ctx, intake, chat);
        throw error;
      }
      throw new ServiceError("VALIDATION", "No se pudo verificar el original. Reintentá la confirmación.");
    }
  }
  if (doc.linkedEntityType === "SUPPLIER_INVOICE") {
    const upload = await prisma.auditLog.findFirst({ where: { tenantId: doc.tenantId, companyId: doc.companyId,
      projectId: doc.projectId, entityType: "DocumentAttachment", entityId: doc.id, action: "document.upload_initiated" },
      select: { after: true } });
    const expected = (upload?.after as Prisma.JsonObject | null)?.sourceSha256;
    if (typeof expected === "string" && expected !== verifiedSha256) {
      await replaceRejectedUploadObject(doc, ctx, null);
      throw new ServiceError("VALIDATION", "El archivo no coincide con la factura guardada. Volvé a subir el original.");
    }
  }
  if (intake) {
    const bytes = await getObjectByteRange(doc.storageKey, 0, DOCUMENT_INTAKE_MAX_BYTES);
    verifiedSha256 = sha256Hex(bytes);
    if (bytes.length !== doc.sizeBytes || verifiedSha256 !== intake.declaredSourceSha256) {
      await replaceRejectedUploadObject(doc, ctx, intake, chat);
      throw new ServiceError("VALIDATION", "El archivo no coincide con el original seleccionado. Volvé a subir ese mismo archivo.");
    }
  }

  // Atomic transition: only one concurrent confirm wins and notifies.
  const activated = await prisma.$transaction(async (tx) => {
    // A concurrent successful replay must not try to archive its predecessor twice.
    const current = await lockUploadForConfirmation(tx, doc, companyId, ctx, intake, chat);
    if (current?.status === "ACTIVE" && current.storageKey === doc.storageKey) return { count: 0 };
    if (doc.linkedEntityType === "SUPPLIER_INVOICE" && companyId && doc.linkedEntityId && verifiedSha256) {
      await assertWebInvoiceOriginal(tx, { tenantId: ctx.tenantId, companyId, projectId: doc.projectId },
        verifiedSha256, doc.linkedEntityId);
    }
    const previous = await lockRevisionPredecessor(tx, doc.replacesAttachmentId, { ...doc, companyId }, ctx);
    const result = await tx.documentAttachment.updateMany({
      where: {
        id,
        tenantId: ctx.tenantId,
        status: "UPLOADING",
        storageProvider: "R2",
        storageKey: doc.storageKey,
      },
      data: { status: "ACTIVE", ...(verifiedSha256 ? { contentSha256: verifiedSha256 } : {}) },
    });
    if (result.count === 1) {
      await archiveRevisionPredecessor(tx, previous, id, ctx);
      await log({
        tenantId: ctx.tenantId,
        actorUserId: ctx.actorUserId,
        action: "document.upload_confirmed",
        entityType: "DocumentAttachment",
        entityId: id,
        projectId: doc.projectId,
        companyId,
        before: { status: "UPLOADING" },
        after: { status: "ACTIVE" },
      }, tx);
    }
    return result;
  });
  if (activated.count === 0) {
    const again = await prisma.documentAttachment.findUnique({ where: { id } });
    if (again?.tenantId === ctx.tenantId && again.status === "ACTIVE" && again.storageKey === doc.storageKey) {
      return resolveDocumentRouteTarget(again);
    }
    throw new ServiceError("CONFLICT", "El documento no está en estado UPLOADING");
  }

  await notifyDocumentUploadConfirmed(doc, ctx).catch(() => undefined);
  return resolveDocumentRouteTarget(doc);
}

type DocumentRouteTarget = Pick<DocumentAttachmentView, "id" | "projectId" | "linkedEntityType" | "linkedEntityId" | "relatedEntityId">;

async function resolveDocumentRouteTarget(doc: DocumentAttachment): Promise<DocumentRouteTarget> {
  const { id, projectId, linkedEntityType, linkedEntityId } = doc;
  const target: DocumentRouteTarget = { id, projectId, linkedEntityType, linkedEntityId };
  if (!linkedEntityId) return target;
  if (linkedEntityType === "ADDENDUM" && projectId && doc.companyId) {
    const parent = await prisma.addendum.findFirst({
      where: { id: linkedEntityId, tenantId: doc.tenantId, projectId, companyId: doc.companyId },
      select: { contractId: true },
    });
    if (parent) target.relatedEntityId = parent.contractId;
  } else if (linkedEntityType === "SUBCONTRACT_CERTIFICATION" && projectId) {
    const parent = await prisma.subcontractCertification.findFirst({
      where: { id: linkedEntityId, tenantId: doc.tenantId, projectId }, select: { subcontractId: true },
    });
    if (parent) target.relatedEntityId = parent.subcontractId;
  } else if (linkedEntityType === "PROCUREMENT_QUOTE" && projectId) {
    const parent = await prisma.procurementQuote.findFirst({
      where: { id: linkedEntityId, tenantId: doc.tenantId, purchaseRequest: { tenantId: doc.tenantId, projectId } },
      select: { purchaseRequestId: true },
    });
    if (parent) target.relatedEntityId = parent.purchaseRequestId;
  } else if (linkedEntityType === "SALES_INVOICE" && projectId === null) {
    const receivable = await prisma.receivable.findFirst({
      where: { salesInvoiceId: linkedEntityId, tenantId: doc.tenantId, projectId: null, ...(doc.companyId ? { companyId: doc.companyId } : {}) },
      select: { id: true },
    });
    if (receivable) target.relatedEntityId = receivable.id;
  }
  return target;
}

/** Hash all stored bytes, including the tail beyond the MIME sniff prefix. */
async function hashStoredOriginal(doc: Pick<DocumentAttachment, "storageKey" | "sizeBytes">, prefix: Buffer): Promise<string> {
  const wrongSize = () => new ServiceError("VALIDATION", "El tamaño del archivo almacenado no coincide con el original.");
  if (prefix.length !== Math.min(CONFIRM_SNIFF_MAX_BYTES, doc.sizeBytes)) throw wrongSize();
  const hash = createHash("sha256").update(prefix);
  const chunkSize = 4 * 1024 * 1024;
  for (let start = prefix.length; start < doc.sizeBytes; start += chunkSize) {
    const end = Math.min(start + chunkSize, doc.sizeBytes);
    const bytes = await getObjectByteRange(doc.storageKey, start, end - 1);
    if (bytes.length !== end - start) throw wrongSize();
    hash.update(bytes);
  }
  return hash.digest("hex");
}

/** D-154: a verification can take time. Recheck access after all locks, before
 * activating the original or replacing the key of a rejected upload. */
async function lockUploadForConfirmation(
  tx: Prisma.TransactionClient, doc: DocumentAttachment, companyId: string | null,
  ctx: ServiceContext, intake: DocumentIntakeItem | null, chat?: IntakeChatContext,
) {
  await lockDocumentUploadProject(tx, doc.projectId, companyId, ctx, doc);
  if (doc.linkedEntityType === "SUPPLIER_INVOICE" && companyId) {
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
  }
  if (intake) {
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${intake.companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    await tx.$queryRaw`SELECT id FROM document_intake_items WHERE id = ${intake.id} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
  }
  await tx.$queryRaw`SELECT id FROM document_attachments WHERE id = ${doc.id} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
  const current = await tx.documentAttachment.findFirst({ where: { id: doc.id, tenantId: ctx.tenantId } });
  if (!intake) return current;
  if (current?.linkedEntityType !== "DOCUMENT_INTAKE_ITEM" || current.linkedEntityId !== intake.id ||
      current.companyId !== intake.companyId || current.projectId !== intake.projectId) {
    throw new ServiceError("CONFLICT", "El original cambió. Recargá la bandeja.");
  }
  const pending = await tx.documentIntakeItem.findFirst({ where: {
    id: intake.id, tenantId: ctx.tenantId, companyId: intake.companyId, projectId: intake.projectId,
    ...(chat ? { createdBy: ctx.actorUserId } : {}),
    sourceDocumentId: doc.id, finalizedAt: null, discardedAt: null, declaredSourceSha256: intake.declaredSourceSha256,
  }, include: { whatsAppReceipt: true } });
  if (!pending) throw new ServiceError("CONFLICT", "El ingreso cambió. Recargá la bandeja.");
  if (pending.whatsAppReceipt) await requireReceiptAccess(tx, pending.whatsAppReceipt, pending, ctx);
  await intakeMutationContext(tx, pending, ctx, chat);
  return current;
}

/** Advance the pending attempt before deleting its rejected object. A different
 * confirm can only activate the key it checked, and only one rejection wins. */
async function replaceRejectedUploadObject(
  doc: DocumentAttachment, ctx: ServiceContext, intake: DocumentIntakeItem | null, chat?: IntakeChatContext,
): Promise<void> {
  const rotate = (db: Prisma.TransactionClient) => db.documentAttachment.updateMany({
    where: { id: doc.id, tenantId: doc.tenantId, status: "UPLOADING", storageKey: doc.storageKey },
    data: { storageKey: buildStorageKey(doc.tenantId, doc.projectId, crypto.randomUUID(), doc.originalFileName) },
  });
  const replaced = intake || isContractDocumentLink(doc.linkedEntityType)
    ? await prisma.$transaction(async tx => {
      await lockUploadForConfirmation(tx, doc, doc.companyId, ctx, intake, chat);
      return rotate(tx);
    })
    : await rotate(prisma);
  if (replaced.count === 1) await deleteObject(doc.storageKey).catch(() => undefined);
}

function assertDocumentStorageObject(doc: Pick<DocumentAttachment, "tenantId" | "projectId" | "storageKey">): void {
  const [tenant, project, object, file, ...rest] = doc.storageKey.split("/");
  if (tenant !== doc.tenantId || project !== (doc.projectId ?? "global") || !object || !file || rest.length > 0) {
    throw new ServiceError("NOT_FOUND", "Documento no encontrado");
  }
}

export async function getDocumentDownloadUrl(
  id: string,
  ctx: ServiceContext,
  options: { disposition?: ContentDispositionKind } = {},
): Promise<string> {
  const doc = await prisma.documentAttachment.findUnique({ where: { id } });
  if (!doc || doc.tenantId !== ctx.tenantId) throw new ServiceError("NOT_FOUND", "Documento no encontrado");
  if (!canViewDocumentByLink(doc.linkedEntityType, ctx.roles, doc.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para descargar documentos");
  }
  await requireDocumentLinkAccess(doc, ctx);
  if (doc.status === "DELETED") throw new ServiceError("FORBIDDEN", "El documento ha sido eliminado");
  if (doc.status === "UPLOADING") throw new ServiceError("CONFLICT", "El documento todavía se está subiendo");
  if (doc.storageProvider !== "R2") {
    throw new ServiceError(
      "CONFLICT",
      "No hay archivo almacenado para descargar. Solo se guardó la metadata del documento (el almacenamiento de archivos no estaba configurado).",
    );
  }

  // Never force-inline CAD/Office/etc. even if the client asks for disposition=inline.
  let disposition: ContentDispositionKind = options.disposition ?? "attachment";
  if (disposition === "inline" && !isInlineDocumentPreviewMime(doc.mimeType)) {
    disposition = "attachment";
  }

  assertDocumentStorageObject(doc);
  return getPresignedGetUrl(doc.storageKey, {
    expiresInSeconds: 300,
    responseContentDisposition: buildContentDispositionHeader(disposition, doc.originalFileName),
    responseContentType: doc.mimeType || undefined,
  });
}

export type DocumentFileBytes = {
  body: Buffer;
  mimeType: string;
  originalFileName: string;
  sizeBytes: number;
};

/** Server-side R2 read for PDF embedding (same auth as download). */
export async function getDocumentFileBytes(
  id: string,
  ctx: ServiceContext,
): Promise<DocumentFileBytes> {
  const file = await readVerifiedDocument(id, ctx);
  return { body: file.body, mimeType: file.mimeType, originalFileName: file.originalFileName, sizeBytes: file.sizeBytes };
}

/** Explicit read-only recovery check; does not restore status or replace missing bytes. */
export async function verifyStoredDocument(id: string, ctx: ServiceContext) {
  const { sizeBytes, checksumVerified } = await readVerifiedDocument(id, ctx);
  return { sizeBytes, checksumVerified, checkedAt: new Date().toISOString() };
}

async function readVerifiedDocument(id: string, ctx: ServiceContext): Promise<DocumentFileBytes & { checksumVerified: boolean }> {
  const doc = await readableStoredDocument(id, ctx);
  const { body } = await getObjectBytes(doc.storageKey);
  const checksumVerified = verifyDocumentBytes(body, doc.sizeBytes, doc.contentSha256);
  return { body, checksumVerified, mimeType: doc.mimeType, originalFileName: doc.originalFileName, sizeBytes: doc.sizeBytes };
}

async function readableStoredDocument(id: string, ctx: ServiceContext) {
  const doc = await prisma.documentAttachment.findUnique({ where: { id } });
  if (!doc || doc.tenantId !== ctx.tenantId) throw new ServiceError("NOT_FOUND", "Documento no encontrado");
  if (!canViewDocumentByLink(doc.linkedEntityType, ctx.roles, doc.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para descargar documentos");
  }
  await requireDocumentLinkAccess(doc, ctx);
  if (doc.status === "DELETED") throw new ServiceError("FORBIDDEN", "El documento ha sido eliminado");
  if (doc.status === "UPLOADING") throw new ServiceError("CONFLICT", "El documento todavía se está subiendo");
  if (doc.storageProvider !== "R2") {
    throw new ServiceError(
      "CONFLICT",
      "No hay archivo almacenado para descargar. Solo se guardó la metadata del documento (el almacenamiento de archivos no estaba configurado).",
    );
  }

  assertDocumentStorageObject(doc);

  if (!Number.isSafeInteger(doc.sizeBytes) || doc.sizeBytes <= 0 || doc.sizeBytes > MAX_SIZE_BYTES) {
    throw new ServiceError("CONFLICT", "El tamaño registrado del archivo no es válido");
  }
  return doc;
}

export async function openDocumentPdfStream(id: string, ctx: ServiceContext, rangeHeader: string | null) {
  const doc = await readableStoredDocument(id, ctx);
  if (doc.mimeType !== "application/pdf") throw new ServiceError("NOT_FOUND", "PDF no encontrado");
  let range: { start: number; end: number } | undefined;
  if (rangeHeader !== null) {
    const parts = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    const first = parts?.[1], last = parts?.[2];
    const start = first ? Number(first) : Math.max(0, doc.sizeBytes - Number(last));
    const end = first && last ? Math.min(Number(last), doc.sizeBytes - 1) : doc.sizeBytes - 1;
    if ((!first && !last) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) {
      return { status: 416 as const, size: doc.sizeBytes };
    }
    range = { start, end };
  }
  const object = await getObjectStream(doc.storageKey, range);
  const size = doc.sizeBytes;
  const expectedLength = range ? range.end - range.start + 1 : size;
  const contentRange = range ? "bytes " + range.start + "-" + range.end + "/" + size : undefined;
  if (object.length !== expectedLength || (range && object.contentRange !== contentRange)) {
    await object.body.cancel();
    throw new ServiceError("CONFLICT", "El tamaño del original no coincide con el registrado.");
  }
  return { status: range ? 206 as const : 200 as const, body: object.body, size, contentRange, length: expectedLength,
    disposition: buildContentDispositionHeader("inline", doc.originalFileName) };
}

async function changeDocumentStatus(
  doc: DocumentAttachment,
  status: "ACTIVE" | "ARCHIVED" | "DELETED",
  action: "document.reactivated" | "document.archived" | "document.deleted",
  ctx: ServiceContext,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (status === "DELETED") {
      await tx.$queryRaw`SELECT "id" FROM "document_attachments" WHERE "id" = ${doc.id} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
      const current = await tx.documentAttachment.findFirst({ where: { id: doc.id, tenantId: ctx.tenantId } });
      if (current && current.status !== "UPLOADING" && (current.replacesAttachmentId || await tx.documentAttachment.count({
        where: { tenantId: ctx.tenantId, replacesAttachmentId: doc.id, status: { in: ["ACTIVE", "ARCHIVED"] } },
      }))) throw new ServiceError("FORBIDDEN", "Las revisiones se conservan para trazabilidad. Podés archivar el documento.");
    }
    const flipped = await tx.documentAttachment.updateMany({
      where: { id: doc.id, tenantId: ctx.tenantId, status: doc.status },
      data: { status },
    });
    assertOptimisticRowUpdate(flipped.count, "El documento ya fue modificado. Recargá e intentá de nuevo.");
    if (status === "DELETED") await tx.documentSearchPage.deleteMany({ where: { tenantId: ctx.tenantId, documentId: doc.id } });
    await log({
      tenantId: ctx.tenantId,
      actorUserId: ctx.actorUserId,
      action,
      entityType: "DocumentAttachment",
      entityId: doc.id,
      projectId: doc.projectId,
      companyId: doc.companyId,
      before: { status: doc.status },
      after: { status },
    }, tx);
  });
}

export async function archiveDocument(id: string, ctx: ServiceContext): Promise<void> {
  const doc = await getOwned(id, ctx, await getTenantModuleGate(ctx));
  if (doc.status !== "ACTIVE") throw new ServiceError("CONFLICT", "Solo se pueden archivar documentos activos");
  await changeDocumentStatus(doc, "ARCHIVED", "document.archived", ctx);
}

export async function restoreDocument(id: string, ctx: ServiceContext): Promise<void> {
  const doc = await getOwned(id, ctx, await getTenantModuleGate(ctx));
  if (doc.status !== "ARCHIVED") throw new ServiceError("CONFLICT", "Solo se pueden restaurar documentos archivados");
  await changeDocumentStatus(doc, "ACTIVE", "document.reactivated", ctx);
}

export async function softDeleteDocument(id: string, ctx: ServiceContext): Promise<void> {
  const doc = await getOwned(id, ctx, await getTenantModuleGate(ctx));
  if (doc.status === "DELETED") throw new ServiceError("CONFLICT", "El documento ya está eliminado");
  if (!canSoftDeleteDocumentByLink({ status: doc.status, linkedEntityType: doc.linkedEntityType })) {
    throw new ServiceError("FORBIDDEN", LINKED_DOCUMENT_DELETE_BLOCKED_MESSAGE);
  }
  await changeDocumentStatus(doc, "DELETED", "document.deleted", ctx);
}

export async function getDocumentById(id: string, ctx: ServiceContext): Promise<DocumentAttachmentView> {
  const doc = await prisma.documentAttachment.findFirst({ where: { id, tenantId: ctx.tenantId } });
  if (!doc || doc.status === "DELETED") throw new ServiceError("NOT_FOUND", "Documento no encontrado");
  if (!canViewDocumentByLink(doc.linkedEntityType, ctx.roles, doc.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver documentos");
  }
  await requireDocumentLinkAccess(doc, ctx);
  const route = await resolveDocumentRouteTarget(doc);
  const [view] = await withUploaderNames([serialize(doc, ctx, await getTenantModuleGate(ctx))], ctx);
  return { ...view!, relatedEntityId: route.relatedEntityId };
}

export async function listProjectDocuments(
  projectId: string,
  filters: ListProjectDocumentsInput,
  ctx: ServiceContext,
): Promise<DocumentAttachmentView[]> {
  if (!can(ctx.roles, "VIEW", "PROJECTS")) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver documentos");
  }
  const project = await requireProjectAccess(projectId, ctx);
  await backfillProjectDocumentFolders(projectId, ctx);

  if (filters.folderId) {
    await getFolderInProjectOrThrow(filters.folderId, projectId, ctx);
  }

  const docs = await prisma.documentAttachment.findMany({
    where: {
      tenantId: ctx.tenantId,
      projectId,
      status: filters.status ?? "ACTIVE",
      AND: [
        companyScopeFilter(ctx),
        { OR: [{ folderId: null }, { folder: { tenantId: ctx.tenantId, projectId } }] },
        ...(filters.search ? [{
          OR: [
            { originalFileName: { contains: filters.search, mode: "insensitive" as const } },
            { fileName: { contains: filters.search, mode: "insensitive" as const } },
            { description: { contains: filters.search, mode: "insensitive" as const } },
          ],
        }] : []),
      ],
      ...(filters.folderId ? { folderId: filters.folderId } : {}),
      ...(filters.category ? { category: filters.category } : {}),
    },
    orderBy: { createdAt: "desc" },
  });

  const visible = await filterProjectDocumentsByLink(docs, project, ctx);
  const gate = await getTenantModuleGate(ctx);
  return withUploaderNames(visible.map((doc) => serialize(doc, ctx, gate)), ctx);
}

export async function listEntityDocuments(
  entityType: string,
  entityId: string,
  ctx: ServiceContext,
  options?: { projectId?: string },
): Promise<DocumentAttachmentView[]> {
  if (!isDocumentOperationalLink(entityType)) {
    throw new ServiceError("VALIDATION", "Tipo de entidad no soportado para adjuntos");
  }

  let parent = await requireDocumentParent(entityType, entityId, ctx);
  if (parent.projectId !== (options?.projectId ?? null)) {
    throw new ServiceError("FORBIDDEN", "La entidad del adjunto no pertenece al proyecto indicado");
  }
  if (!canViewDocumentByLink(entityType, ctx.roles, parent.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver adjuntos de esta entidad");
  }
  if (parent.projectId) {
    const project = await requireProjectAccess(parent.projectId, ctx);
    const scoped = documentScopeInProject(parent, project);
    if (!scoped) throw new ServiceError("NOT_FOUND", "Entidad del adjunto no encontrada");
    parent = scoped;
  }
  await assertDocumentCompanyInTenant(parent.companyId, ctx.tenantId);

  const docs = await prisma.documentAttachment.findMany({
    where: {
      tenantId: ctx.tenantId,
      linkedEntityType: entityType,
      linkedEntityId: entityId,
      projectId: parent.projectId,
      AND: [
        companyScopeFilter(ctx),
        parent.projectId
          ? { OR: [{ folderId: null }, { folder: { tenantId: ctx.tenantId, projectId: parent.projectId } }] }
          : { folderId: null },
        {
          OR: [
            { status: { in: ["ACTIVE", "ARCHIVED"] } },
            { status: "UPLOADING", createdAt: { gte: new Date(Date.now() - ABANDONED_UPLOAD_THRESHOLD_MS) } },
          ],
        },
      ],
    },
    orderBy: { createdAt: "desc" },
  });

  const companyIds = parent.companyId === null
    ? [...new Set(docs.flatMap((doc) => doc.companyId ? [doc.companyId] : []))]
    : [];
  const companyRows = companyIds.length === 0 ? [] : await prisma.company.findMany({
    where: { tenantId: ctx.tenantId, id: { in: companyIds } }, select: { id: true },
  });
  const validCompanies = new Set(companyRows.map(({ id }) => id));
  const gate = await getTenantModuleGate(ctx);
  return withUploaderNames(docs.filter((doc) => documentMatchesScope(doc, parent, ctx) &&
    (parent.companyId !== null || doc.companyId === null || validCompanies.has(doc.companyId)))
    .map((doc) => serialize(doc, ctx, gate)), ctx);
}

/**
 * Soft-deletes abandoned uploads: UPLOADING rows older than the threshold for this tenant.
 * Does not delete R2 objects (P-DOC-01B / future job may add orphan object cleanup).
 * Requires OWNER or ADMIN. Intended for future cron or internal admin tooling — no HTTP route yet.
 */
export async function cleanupStaleUploadingDocuments(
  ctx: ServiceContext,
  options?: CleanupStaleUploadingOptions,
): Promise<CleanupStaleUploadingResult> {
  if (!ctx.roles.some((r) => r === "OWNER" || r === "ADMIN")) {
    throw new ServiceError("FORBIDDEN", "Solo administradores pueden ejecutar la limpieza de subidas abandonadas");
  }

  const olderThanMs = options?.olderThanMs ?? DEFAULT_STALE_UPLOAD_THRESHOLD_MS;
  if (!Number.isFinite(olderThanMs) || olderThanMs < ABANDONED_UPLOAD_THRESHOLD_MS) {
    throw new ServiceError("VALIDATION", "La antigüedad de limpieza debe superar la ventana de subida");
  }
  const cutoff = new Date(Date.now() - olderThanMs);
  const pendingWhere = {
    tenantId: ctx.tenantId, status: "UPLOADING" as const, createdAt: { lt: cutoff }, ...companyScopeFilter(ctx),
  };
  const candidates = await prisma.documentAttachment.findMany({ where: pendingWhere });
  const documentIds: string[] = [];
  for (const doc of candidates) {
    try {
      await requireDocumentLinkAccess(doc, ctx);
      documentIds.push(doc.id);
    } catch (err) {
      if (!(err instanceof ServiceError && (err.code === "FORBIDDEN" || err.code === "NOT_FOUND"))) throw err;
    }
  }
  if (documentIds.length === 0) return { cleanedCount: 0, documentIds };

  const cleanedCount = await prisma.$transaction(async (tx) => {
    const updated = await tx.documentAttachment.updateMany({
      where: { ...pendingWhere, id: { in: documentIds } },
      data: { status: "DELETED" },
    });
    if (updated.count > 0) {
      await log({
        tenantId: ctx.tenantId,
        actorUserId: ctx.actorUserId,
        action: "document.stale_upload_batch_cleaned",
        entityType: "Tenant",
        entityId: ctx.tenantId,
        companyId: ctx.companyId,
        after: { cleanedCount: updated.count, documentIds, olderThanMs, cutoffIso: cutoff.toISOString() },
      }, tx);
    }
    return updated.count;
  });
  return { cleanedCount, documentIds };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function sanitize(filename: string): string {
  const safe = filename
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_{2,}/g, "_")
    .toLowerCase();
  return !safe || safe === "." || safe === ".." ? "file" : safe;
}

async function getOwned(id: string, ctx: ServiceContext, gate: TenantModuleGate) {
  const doc = await prisma.documentAttachment.findUnique({ where: { id } });
  if (!doc || doc.tenantId !== ctx.tenantId) throw new ServiceError("NOT_FOUND", "Documento no encontrado");
  assertLinkedEntityTenantModuleEnabled(gate, doc.linkedEntityType);
  if (!canMutateDocumentByLink(doc.linkedEntityType, ctx.roles, doc.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para modificar documentos");
  }
  const companyId = await requireDocumentLinkAccess(doc, ctx);
  return { ...doc, companyId };
}

function linkedEntityTypeToPermissionModule(linkedEntityType: string | null): PermissionModule {
  const t = linkedEntityType ?? "PROJECT";
  if (t === "PROJECT") return "PROJECTS";
  if (t === "JOBSITE_LOG" || t === "JOBSITE_OBSERVATION") return "JOBSITE_LOG";
  if (t === "RFI") return "RFIS";
  if (isContractDocumentLink(t)) return "CONTRACTS";
  if (t === "CERTIFICATION") return "CERTIFICATIONS";
  if (t === "SUPPLIER_INVOICE" || t === "DOCUMENT_INTAKE_ITEM") return "AP";
  if (t === "SALES_INVOICE") return "AR";
  if (t === "PURCHASE_ORDER" || t === "PURCHASE_RECEIPT" || t === "PROCUREMENT_QUOTE") {
    return "PROCUREMENT";
  }
  if (t === "PURCHASE_REQUEST") return "PURCHASE_REQUESTS";
  if (t === "SUBCONTRACT" || t === "SUBCONTRACT_CERTIFICATION") return "SUBCONTRACTS";
  if (t === "BUDGET") return "BUDGETS";
  return "PROJECTS";
}

function assertLinkedEntityTenantModuleEnabled(gate: TenantModuleGate, linkedEntityType: string | null): void {
  assertTenantModuleEnabledWithGate(gate, linkedEntityTypeToPermissionModule(linkedEntityType));
}

function serialize(
  doc: {
    id: string; tenantId: string; companyId: string | null; projectId: string | null;
    folderId?: string | null;
    replacesAttachmentId?: string | null;
    originalFileName: string; fileName: string; mimeType: string; sizeBytes: number;
    storageProvider: string; category: string; description: string | null;
    status: string; linkedEntityType: LinkedEntityType | null; linkedEntityId: string | null;
    uploadedBy: string; createdAt: Date; updatedAt: Date;
  },
  ctx: ServiceContext,
  gate: TenantModuleGate,
): DocumentAttachmentView {
  const mod = linkedEntityTypeToPermissionModule(doc.linkedEntityType);
  const moduleDisabled = !gate.isEnabled(mod);
  const canMutate = canMutateDocumentByLink(doc.linkedEntityType, ctx.roles, doc.projectId) && !moduleDisabled;
  return {
    id:               doc.id,
    tenantId:         doc.tenantId,
    companyId:        doc.companyId,
    projectId:        doc.projectId,
    folderId:         doc.folderId ?? null,
    originalFileName: doc.originalFileName,
    fileName:         doc.fileName,
    mimeType:         doc.mimeType,
    sizeBytes:        doc.sizeBytes,
    storageProvider:  doc.storageProvider as string,
    category:         doc.category as string,
    description:      doc.description,
    status:           doc.status as string,
    linkedEntityType: doc.linkedEntityType as string | null,
    linkedEntityId:   doc.linkedEntityId,
    uploadedBy:       doc.uploadedBy,
    createdAt:        doc.createdAt.toISOString(),
    updatedAt:        doc.updatedAt.toISOString(),
    canMutate,
    canDelete:
      canMutate &&
      (doc.status === "UPLOADING" || !doc.replacesAttachmentId) &&
      canSoftDeleteDocumentByLink({
        status: doc.status,
        linkedEntityType: doc.linkedEntityType,
      }),
    ...(moduleDisabled ? { disabledLinkedModule: mod } : {}),
  };
}

/** Internal D-154 composition. Caller holds project/company/intake locks; no network I/O here. */
export async function createDocumentIntakeSourceMetadata(
  tx: Prisma.TransactionClient,
  item: { id: string; tenantId: string; companyId: string; projectId: string | null },
  source: DocumentIntakeSource, folderId: string | null, ctx: ServiceContext,
): Promise<DocumentAttachment> {
  source = documentIntakeSourceSchema.parse(source);
  requireConfiguredFileStorage(isStorageConfigured());
  const mimeType = canonicalizeDeclaredUploadMime(source.originalFileName, source.mimeType);
  if (item.tenantId !== ctx.tenantId || (ctx.companyId && item.companyId !== ctx.companyId) ||
      !canMutateDocumentByLink("DOCUMENT_INTAKE_ITEM", ctx.roles, item.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para adjuntar a este ingreso");
  }
  const parent = await tx.documentIntakeItem.findFirst({ where: { id: item.id, tenantId: ctx.tenantId,
    companyId: item.companyId, projectId: item.projectId, finalizedAt: null, discardedAt: null, sourceDocumentId: null } });
  if (!parent) throw new ServiceError("CONFLICT", "El ingreso ya tiene un original");
  if (item.projectId && (!folderId || !await tx.documentFolder.findFirst({ where: { id: folderId,
    tenantId: ctx.tenantId, projectId: item.projectId, kind: "SYSTEM", systemKey: "SUPPLIER_INVOICE" } }))) {
    throw new ServiceError("CONFLICT", "Carpeta de facturas no disponible");
  }
  const id = crypto.randomUUID();
  const doc = await tx.documentAttachment.create({ data: { id, tenantId: ctx.tenantId, companyId: item.companyId,
    projectId: item.projectId, folderId, originalFileName: source.originalFileName,
    fileName: source.originalFileName.replace(/[^a-zA-Z0-9._-]/g, "_"), mimeType, sizeBytes: source.sizeBytes,
    storageProvider: "R2", storageKey: buildStorageKey(ctx.tenantId, item.projectId, id, source.originalFileName),
    status: "UPLOADING", category: "INVOICE", linkedEntityType: "DOCUMENT_INTAKE_ITEM", linkedEntityId: item.id,
    idempotencyKey: crypto.randomUUID(), uploadedBy: ctx.actorUserId,
  } });
  await log({ ...ctx, action: "document.upload_initiated", entityType: "DocumentAttachment", entityId: id,
    projectId: item.projectId, companyId: item.companyId, after: { intakeItemId: item.id, status: "UPLOADING" } }, tx);
  return doc;
}
