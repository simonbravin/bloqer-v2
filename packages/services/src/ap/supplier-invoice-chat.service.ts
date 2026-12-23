import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { getAuthEnv } from "@bloqer/config";
import { Prisma, prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { documentIntakeReviewSchema, documentIntakeSourceSchema, type DocumentIntakeReview } from "@bloqer/validators";
import { getCompanyById } from "../company/company.service";
import { headerTotalsWithIibbPerception } from "../finance/document-header-tax";
import { resolveInvoiceLineMoney } from "../finance/invoice-line-money";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { getSessionTenantContext } from "../membership/membership.service";
import { canViewProcurementProjectArea } from "../procurement/procurement-access";
import { projectRowIdWhereForScope, resolveAccessibleProjectScope } from "../security/access";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { cuit, invoiceBuyerCheck } from "./invoice-buyer-check";
import { canMutateApForScope } from "./ap-access";
import { confirmDocumentIntakeSource, finalizeDocumentIntake, getDocumentIntake, prepareDocumentIntake,
  previewDocumentIntakeMatches, resumeDocumentIntakeUpload, saveDocumentIntakeReview } from "./document-intake.service";
import { supplierInvoiceCaptureContext, type SupplierInvoiceCaptureScope } from "./supplier-invoice-capture";
import type { InvoiceReadPreview } from "./supplier-invoice-document-preview.service";

type Scope = SupplierInvoiceCaptureScope;
export type InvoiceChatIdentity = Pick<Scope, "actorUserId" | "tenantId" | "activeCompanyId">;
export type InvoiceChatDestination = { companyName: string; projectName: string; scope: Scope };
const changed = "Cambió el acceso o la revisión. Volvé a abrir la carga en el contexto correcto.";
const denied = () => new ServiceError("FORBIDDEN", "No tenés acceso para cargar facturas en este espacio.");

async function access(identity: InvoiceChatIdentity, ctx: ServiceContext) {
  if (!identity || identity.tenantId !== ctx.tenantId || identity.actorUserId !== ctx.actorUserId ||
    identity.activeCompanyId !== ctx.companyId) throw denied();
  // Also called after a slow extraction. A cached web session must not retain a revoked role.
  const [user, member] = await Promise.all([
    prisma.user.findFirst({ where: { id: ctx.actorUserId, status: "ACTIVE" }, select: { id: true } }),
    getSessionTenantContext(ctx.actorUserId, { preferredTenantId: ctx.tenantId }),
  ]);
  if (!user || !member || member.tenantId !== ctx.tenantId || member.companyId !== ctx.companyId) throw denied();
  const current = { ...ctx, roles: member.roles };
  const gate = await getTenantModuleGate(current);
  if (!gate.isEnabled("AP") || !gate.isEnabled("DIRECTORY") || !can(current.roles, "EDIT", "AP") ||
      !can(current.roles, "VIEW", "DIRECTORY")) throw denied();
  const projects = gate.isEnabled("PROJECTS") && can(current.roles, "VIEW", "PROJECTS") &&
    gate.isEnabled("PROCUREMENT") && canViewProcurementProjectArea(current.roles);
  return { current, projects, budgets: gate.isEnabled("BUDGETS") };
}

export async function invoiceChatDestinations(identity: InvoiceChatIdentity, ctx: ServiceContext) {
  const { current, projects, budgets } = await access(identity, ctx);
  const [companies, rows] = await Promise.all([
    prisma.company.findMany({ where: { tenantId: current.tenantId, status: "ACTIVE", ...(current.companyId ? { id: current.companyId } : {}) },
      select: { id: true, name: true, legalName: true } }),
    projects && budgets ? prisma.project.findMany({ where: { tenantId: current.tenantId, status: "ACTIVE",
      ...projectRowIdWhereForScope(await resolveAccessibleProjectScope(current)) },
      select: { id: true, name: true, code: true, companyId: true }, orderBy: [{ name: "asc" }, { code: "asc" }] }) : [],
  ]);
  const choices: InvoiceChatDestination[] = [];
  function add(companyId: string | null, projectId: string | null, projectName: string) {
    const company = companies.find(c => c.id === companyId);
    if (!company || !canMutateApForScope(current.roles, projectId)) return;
    choices.push({ companyName: company.legalName?.trim() || company.name, projectName,
      scope: { actorUserId: current.actorUserId, tenantId: current.tenantId, activeCompanyId: current.companyId, companyId: company.id, projectId } });
  }
  for (const row of rows) add(row.companyId ?? current.companyId, row.id, row.name + " · " + row.code);
  add(current.companyId, null, "Sin obra");
  return choices;
}

export async function invoiceChatContext(scope: Scope, ctx: ServiceContext) {
  return authorizedInvoiceChatScope(scope, ctx, "entry");
}

async function authorizedInvoiceChatScope(scope: Scope, ctx: ServiceContext, operation: "entry" | "recover") {
  const { current, projects, budgets } = await access(scope, ctx);
  // A new worksite review needs the same WBS picker as Nueva factura. Recovery
  // only locates the user's own intake and must never return picker options.
  if (scope.projectId !== null && (!projects || (operation === "entry" && !budgets) ||
      !z.string().guid().safeParse(scope.projectId).success)) throw denied();
  try {
    return await supplierInvoiceCaptureContext(current, scope, scope.projectId);
  } catch (error) {
    // An invalidated workspace is not an ordinary review version conflict.
    if (error instanceof ServiceError) throw denied();
    throw error;
  }
}

export { invoiceBuyerCheck } from "./invoice-buyer-check";

const readSchema = z.object({ key: z.string().guid(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  expires: z.number().int(), buyer: z.enum(["match", "review"]), direct: z.boolean(), signature: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export type InvoiceChatReading = z.infer<typeof readSchema>;
export type InvoiceChatConfirmation = { id: string; version: number; signature: string };

// The scope is always re-derived. The MAC binds the ephemeral read to a single immutable upload
// and the explicit confirmation to exactly one durable review version, never to chat history.
function sign(scope: Scope, fiscalId: string | null, read: Omit<InvoiceChatReading, "signature">, confirm?: { id: string; version: number }) {
  return createHmac("sha256", getAuthEnv().AUTH_SECRET).update(JSON.stringify([
    "bloqer/invoice-chat/v1", scope.actorUserId, scope.tenantId, scope.activeCompanyId, scope.companyId, scope.projectId,
    cuit(fiscalId), read.key, read.sha256, read.expires, read.buyer, read.direct,
    confirm ? ["confirm", confirm.id, confirm.version] : ["read"],
  ])).digest("hex");
}

/** An exact file match is a recovery hint. Never merge independent submissions or expose a colleague's history. */
export async function findInvoiceChatAttempt(scope: Scope, lookup: { sha256: string } | { key: string }, session: ServiceContext) {
  const ctx = await authorizedInvoiceChatScope(scope, session, "recover");
  const query = z.union([z.object({ sha256: readSchema.shape.sha256 }).strict(), z.object({ key: z.string().guid() }).strict()]).safeParse(lookup);
  if (!query.success) throw new ServiceError("VALIDATION", "No se pudo identificar el ingreso.");
  const byKey = "key" in query.data;
  const rows = await prisma.documentIntakeItem.findMany({
    where: { whatsAppReceipt: null, tenantId: ctx.tenantId, companyId: scope.companyId, projectId: scope.projectId, createdBy: ctx.actorUserId,
      sourceDocumentId: { not: null }, discardedAt: null, ...("key" in query.data ? { idempotencyKey: { equals: query.data.key, mode: "insensitive" as const } }
        : { declaredSourceSha256: query.data.sha256 }) },
    select: { id: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: byKey ? 2 : 1,
  });
  if (rows.length > 1) throw new ServiceError("CONFLICT", "Revisá los ingresos guardados en la bandeja.");
  const item = rows[0];
  if (!item) return null;
  const { fiscalId } = await getCompanyById(scope.companyId, ctx);
  const view = await getDocumentIntake(item.id, ctx, { activeCompanyId: scope.activeCompanyId, fiscalId });
  if (view.projectId !== scope.projectId || view.discardedAt || !view.source) return null;
  return { id: item.id, invoiceId: view.resultInvoiceId, name: view.source.originalFileName, verified: view.source.verified,
    createdAt: view.createdAt, version: view.reviewVersion };
}

function requiresDocumentEditor(review: Extract<DocumentIntakeReview, { version: 3 }>) {
  return Boolean(review.invoice.purchaseOrderId || review.orderAllocations || review.parentInvoiceId ||
    review.consolidatedNote || review.invoice.lines.some(line =>
      line.purchaseOrderId || line.purchaseOrderLineId || line.costAnalysisLineId));
}

/** A fresh, explicit read may resume an existing upload by the same actor. Only a persisted
 * direct review can return to the compact editor. Other reviews stay in the shared inbox. */
async function resumeInvoiceChat(id: string, sha256: string, scope: Scope, ctx: ServiceContext, fiscalId: string | null) {
  if (!z.string().guid().safeParse(id).success) throw denied();
  const source = await prisma.documentIntakeItem.findFirst({ where: { whatsAppReceipt: null,
    id, tenantId: ctx.tenantId, companyId: scope.companyId, projectId: scope.projectId, createdBy: ctx.actorUserId,
    declaredSourceSha256: sha256, sourceDocumentId: { not: null }, discardedAt: null, finalizedAt: null,
  }, select: { idempotencyKey: true } });
  if (!source) throw denied();
  const item = await getDocumentIntake(id, ctx, { activeCompanyId: scope.activeCompanyId, fiscalId });
  if (!item.canEdit || item.discardedAt || item.resultInvoiceId || !item.source || item.projectId !== scope.projectId) throw denied();
  const saved = item.review;
  if (saved && (saved.version !== 3 || saved.documentKind !== "INVOICE" || saved.currency !== "ARS" ||
    saved.fxRate !== "1" || requiresDocumentEditor(saved))) {
    throw new ServiceError("VALIDATION", "Continuá con la revisión guardada desde Ingreso documental.");
  }
  return { key: source.idempotencyKey, resume: { id, version: item.reviewVersion, review: saved } };
}

export async function sealInvoiceChatReading(scope: Scope, preview: InvoiceReadPreview, bytes: Uint8Array, ctx: ServiceContext,
  resumeId?: string | null) {
  const authorized = await invoiceChatContext(scope, ctx);
  const company = await getCompanyById(scope.companyId, authorized);
  const { buyerTaxId, ...fields } = preview;
  const buyer = invoiceBuyerCheck(buyerTaxId, company.fiscalId);
  if (buyer === "mismatch") {
    throw new ServiceError("VALIDATION", "El CUIT del comprador no coincide con la empresa elegida. Revisá el original y el destino.");
  }
  if (!fields.canApply || fields.blockingReasons.length) return { preview: fields, reading: null };
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const prior = resumeId == null ? null : await resumeInvoiceChat(resumeId, sha256, scope, authorized, company.fiscalId);
  const data: Omit<InvoiceChatReading, "signature"> = { key: prior?.key ?? randomUUID(), sha256,
    expires: Date.now() + 30 * 60_000, buyer, direct: fields.documentKind === "INVOICE" && fields.currency === "ARS" };
  return { preview: fields, resume: prior?.resume, reading: { ...data, signature: sign(scope, company.fiscalId, data) } };
}

function verify(signature: string, expected: string) {
  if (typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) throw new ServiceError("CONFLICT", changed);
}

async function verifyReading(scope: Scope, input: InvoiceChatReading, session: ServiceContext) {
  const ctx = await invoiceChatContext(scope, session);
  const parsed = readSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("CONFLICT", changed);
  const read = parsed.data;
  const { fiscalId } = await getCompanyById(scope.companyId, ctx);
  verify(read.signature, sign(scope, fiscalId, read));
  if (read.expires <= Date.now()) throw new ServiceError("CONFLICT", "La lectura venció. Retomá el ingreso guardado o volvé a leer el original.");
  return { ctx, read, fiscalId };
}

export async function startInvoiceChatUpload(scope: Scope, read: InvoiceChatReading, input: unknown, session: ServiceContext,
  buyerReviewed = false) {
  const { ctx, fiscalId } = await verifyReading(scope, read, session);
  if (read.buyer === "review" && buyerReviewed !== true) throw new ServiceError("VALIDATION", "Verificá la empresa compradora en el original.");
  const guard = { activeCompanyId: scope.activeCompanyId, fiscalId };
  const source = documentIntakeSourceSchema.safeParse(input);
  if (!source.success || source.data.sha256 !== read.sha256) throw new ServiceError("CONFLICT", "El archivo cambió. Volvé a leer el original.");
  const item = await prepareDocumentIntake({ projectId: scope.projectId, idempotencyKey: read.key, source: source.data }, ctx, guard);
  if (item.resultInvoiceId || item.discardedAt) throw new ServiceError("CONFLICT", "Este ingreso ya se procesó. Revisá Ingreso documental.");
  return { id: item.id, upload: item.source?.verified ? null : await resumeDocumentIntakeUpload(item.id, ctx, guard) };
}

async function assertChatItem(id: string, scope: Scope, read: InvoiceChatReading) {
  if (!z.string().guid().safeParse(id).success) throw new ServiceError("CONFLICT", changed);
  const item = await prisma.documentIntakeItem.findFirst({ where: { whatsAppReceipt: null, id, tenantId: scope.tenantId, companyId: scope.companyId,
    projectId: scope.projectId, createdBy: scope.actorUserId,
    idempotencyKey: { equals: read.key, mode: "insensitive" }, declaredSourceSha256: read.sha256 },
    select: { sourceDocumentId: true, discardedAt: true } });
  if (!item?.sourceDocumentId || item.discardedAt) throw new ServiceError("CONFLICT", changed);
}

function summaryTotals({ invoice }: DocumentIntakeReview) {
  try {
    const lines = invoice.lines.map(line => resolveInvoiceLineMoney({
      quantity: new Prisma.Decimal(line.quantity), unitPrice: new Prisma.Decimal(line.unitPrice),
      taxRate: new Prisma.Decimal(line.taxRate), discountPct: new Prisma.Decimal(line.discountPct),
      pricesIncludeTax: invoice.pricesIncludeTax,
    }));
    const totals = headerTotalsWithIibbPerception({ lineSubtotals: lines.map(l => l.lineSubtotal), lineTaxes: lines.map(l => l.lineTax),
      iibbPerceptionRate: new Prisma.Decimal(invoice.iibbPerceptionRate) });
    return { subtotal: serializeMoneyDecimal(totals.subtotal), tax: serializeMoneyDecimal(totals.taxAmount),
      iibb: serializeMoneyDecimal(totals.iibbPerceptionAmount), total: serializeMoneyDecimal(totals.totalAmount) };
  } catch {
    throw new ServiceError("VALIDATION", "Revisá las cantidades, precios, IVA, descuentos y percepción del comprobante.");
  }
}

export type InvoiceChatReviewInput = { id: string; expectedVersion: number; review: DocumentIntakeReview; fullReview: boolean; buyerReviewed?: boolean };
export async function reviewChatInvoice(scope: Scope, read: InvoiceChatReading, input: InvoiceChatReviewInput, session: ServiceContext) {
  const { ctx, fiscalId } = await verifyReading(scope, read, session);
  await assertChatItem(input.id, scope, read);
  if (read.buyer === "review" && input.buyerReviewed !== true) {
    throw new ServiceError("VALIDATION", "Verificá la empresa compradora en el original.");
  }
  const parsed = documentIntakeReviewSchema.safeParse(input.review);
  if (!parsed.success || parsed.data.version !== 3 || requiresDocumentEditor(parsed.data)) {
    throw new ServiceError("VALIDATION", "Revisá el comprobante en Ingreso documental.");
  }
  const review = parsed.data;
  if (input.fullReview ? !scope.activeCompanyId : !read.direct || review.currency !== "ARS" || review.fxRate !== "1" || review.documentKind !== "INVOICE") {
    throw new ServiceError("CONFLICT", "Abrí la revisión completa desde la empresa correspondiente.");
  }
  const totals = input.fullReview ? null : summaryTotals(review);
  const guard = { activeCompanyId: scope.activeCompanyId, fiscalId };
  let item = await getDocumentIntake(input.id, ctx, guard);
  if (!item.source?.verified) item = await confirmDocumentIntakeSource(item.id, ctx, guard);
  if (!item.source?.verified || !item.canEdit) throw new ServiceError("CONFLICT", changed);
  // A lost response may be retried only on this exact upload, without overwriting another edit.
  if (item.reviewVersion !== input.expectedVersion + 1 || JSON.stringify(item.review) !== JSON.stringify(review)) {
    item = await saveDocumentIntakeReview({ id: item.id, expectedVersion: input.expectedVersion, review }, ctx, guard);
  }
  if (!totals) return { id: item.id, version: item.reviewVersion, confirmation: null };
  const warnings = await previewDocumentIntakeMatches(item.id, review, ctx);
  await invoiceChatContext(scope, session);
  const target = { id: item.id, version: item.reviewVersion };
  return { ...target, totals, warnings,
    supplierName: item.reviewLabels.supplierName,
    confirmation: { ...target, signature: sign(scope, fiscalId, read, target) } };
}

export async function confirmChatInvoice(scope: Scope, read: InvoiceChatReading, input: InvoiceChatConfirmation, session: ServiceContext) {
  const { ctx, fiscalId } = await verifyReading(scope, read, session);
  if (!read.direct || !input || !Number.isInteger(input.version) || input.version < 1) throw new ServiceError("CONFLICT", changed);
  verify(input.signature, sign(scope, fiscalId, read, input));
  await assertChatItem(input.id, scope, read);
  const result = await finalizeDocumentIntake({ id: input.id, expectedVersion: input.version }, ctx, { activeCompanyId: scope.activeCompanyId, fiscalId });
  return { invoiceId: result.invoiceId, projectId: result.projectId, replayed: result.replayed, warnings: result.warnings };
}
