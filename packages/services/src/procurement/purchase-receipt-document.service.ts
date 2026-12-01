import { admitAiRequest } from "../ai/ai-quota.service";
import { z } from "zod";
import { Prisma } from "@bloqer/database";
import {
  createAiProviderFromEnv, extractPurchaseReceiptDocument, getBloqerAiEnv, isPurchaseReceiptPreviewEnabled,
  purchaseReceiptExtractionSchema, SUPPLIER_INVOICE_PREVIEW_MAX_BYTES, SUPPLIER_INVOICE_PREVIEW_MIME_TYPES,
  type PurchaseReceiptDocumentExtraction, type PurchaseReceiptDocumentPreview, type SupplierInvoicePreviewMime,
} from "@bloqer/ai";
import { ServiceError, type ServiceContext } from "../types";
import { assertProjectAllowsOperationalMutation } from "../project/project-operational-guard";
import { assertProcurementTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { assertUploadContentMatchesDeclaredMime } from "../documents/sniff-upload-content";
import { findActiveCompanyInTenant } from "../company/company.service";
import { canEditPurchaseReceipts } from "./procurement-access";
import { getPurchaseOrderById } from "./purchase-order.service";

const defaults = {
  admit: admitAiRequest,
  enabled: isPurchaseReceiptPreviewEnabled, module: assertProcurementTenantModule,
  order: getPurchaseOrderById, company: findActiveCompanyInTenant, project: assertProjectAllowsOperationalMutation,
  sniff: assertUploadContentMatchesDeclaredMime, provider: createAiProviderFromEnv, config: getBloqerAiEnv,
};

export function purchaseReceiptDocumentAvailable(): boolean {
  if (!isPurchaseReceiptPreviewEnabled()) return false;
  try { const provider = createAiProviderFromEnv(); return provider.capabilities.supportsVision && provider.capabilities.supportsStructuredOutput; }
  catch { return false; }
}

/** Validate the evidence again in services. No rounding, writes or quantity conversion. */
export function buildPurchaseReceiptDocumentPreview(input: PurchaseReceiptDocumentExtraction): PurchaseReceiptDocumentPreview {
  const parsed = purchaseReceiptExtractionSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("VALIDATION", "El remito contiene datos inválidos. Continuá por carga manual.");
  const fields = parsed.data;
  const blockingReasons: string[] = [];
  const warnings = [
    "Revisá el original y vinculá o excluí cada renglón manualmente. La lectura puede contener errores.",
    "Aplicar la propuesta sólo completa el formulario. Guardar crea un borrador; confirmar la recepción sigue siendo un paso separado.",
  ];
  if (fields.documentKind !== "DELIVERY_NOTE" || !fields.lines.length) blockingReasons.push("No se identificó un remito con renglones. Usá carga manual y conservá el original como adjunto.");
  if (fields.receiptDate === null) warnings.push("No se identificó una fecha de recepción. El campo quedará vacío para que lo completes.");
  for (const [index, line] of fields.lines.entries()) {
    if (line.quantity !== null) {
      const quantity = new Prisma.Decimal(line.quantity);
      if (!quantity.isFinite() || quantity.isNegative() || quantity.decimalPlaces() > 4) throw new ServiceError("VALIDATION", "El remito contiene una cantidad inválida. Continuá por carga manual.");
      if (quantity.isZero()) warnings.push(`El renglón ${index + 1} tiene cantidad cero: excluilo o revisalo por carga manual.`);
    } else warnings.push(`No se identificó la cantidad del renglón ${index + 1}. No se completará con el saldo pendiente de la OC.`);
    if (line.unit === null) warnings.push(`No se identificó la unidad del renglón ${index + 1}. No se convierte ni se supone la unidad de la OC.`);
  }
  return { ...fields, warnings, blockingReasons };
}

export async function previewPurchaseReceiptDocument(input: {
  projectId: string; purchaseOrderId: string; bytes: Uint8Array; mimeType: string; signal?: AbortSignal;
}, ctx: ServiceContext, deps: typeof defaults = defaults): Promise<PurchaseReceiptDocumentPreview> {
  if (!ctx.tenantId || !ctx.actorUserId) throw new ServiceError("UNAUTHORIZED", "Sesión requerida.");
  if (!deps.enabled()) throw new ServiceError("FORBIDDEN", "La lectura de remitos no está habilitada.");
  if (!z.string().uuid().safeParse(input.projectId).success || !z.string().uuid().safeParse(input.purchaseOrderId).success) throw new ServiceError("VALIDATION", "Orden de compra inválida.");
  await deps.module(ctx);
  if (!canEditPurchaseReceipts(ctx.roles)) throw new ServiceError("FORBIDDEN", "Sin permiso para registrar recepciones.");
  const order = await deps.order(input.purchaseOrderId, ctx);
  if (order.projectId !== input.projectId || order.tenantId !== ctx.tenantId || (ctx.companyId && order.companyId !== ctx.companyId)) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada en esta obra y empresa.");
  if (!await deps.company(order.companyId, ctx.tenantId)) throw new ServiceError("NOT_FOUND", "Empresa activa no encontrada.");
  if (order.balanceClosure) throw new ServiceError("CONFLICT", "El saldo de esta OC está cerrado. Reabrilo antes de aplicar un remito.");
  if (order.status !== "CONFIRMED" && order.status !== "PARTIALLY_RECEIVED") throw new ServiceError("CONFLICT", "La orden no admite una nueva recepción.");
  await deps.project(order.projectId, { ...ctx, companyId: order.companyId });
  if (!input.bytes.length || input.bytes.length > SUPPLIER_INVOICE_PREVIEW_MAX_BYTES || !(SUPPLIER_INVOICE_PREVIEW_MIME_TYPES as readonly string[]).includes(input.mimeType)) throw new ServiceError("VALIDATION", "Elegí un PDF o imagen de hasta 3 MiB.");
  await deps.sniff(Buffer.from(input.bytes), input.mimeType);
  const config = deps.config();
  const timeout = AbortSignal.timeout(Math.min(config.timeoutMs, 55_000));
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  signal.throwIfAborted();
  await deps.admit(ctx);
  signal.throwIfAborted();
  return buildPurchaseReceiptDocumentPreview(await extractPurchaseReceiptDocument({ provider: deps.provider(), model: config.model, mimeType: input.mimeType as SupplierInvoicePreviewMime, bytes: input.bytes, signal }));
}
