import { admitAiRequest } from "../ai/ai-quota.service";
import {
  createAiProviderFromEnv,
  extractSupplierInvoiceDocument,
  getBloqerAiEnv,
  isSupplierInvoicePreviewEnabled,
  SUPPLIER_INVOICE_PREVIEW_MAX_BYTES,
  SUPPLIER_INVOICE_PREVIEW_MIME_TYPES,
  type AiProvider,
  type SupplierInvoiceDocumentExtraction,
  type SupplierInvoiceDocumentPreview,
  type SupplierInvoicePreviewMime,
} from "@bloqer/ai";
import { Prisma, prisma } from "@bloqer/database";
import { can, matchInvoiceSupplier, type InvoiceSupplierMatch } from "@bloqer/domain";
import { americasCurrencyCodeSchema } from "@bloqer/validators";
import { z } from "zod";
import { ServiceError, type ServiceContext } from "../types";
import { canViewProcurementProjectArea } from "../procurement/procurement-access";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { assertApTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { assertProjectAllowsOperationalMutation } from "../project/project-operational-guard";
import { assertUploadContentMatchesDeclaredMime } from "../documents/sniff-upload-content";
import { resolveInvoiceLineMoney } from "../finance/invoice-line-money";
import { headerTotalsWithIibbPerception } from "../finance/document-header-tax";
import { canMutateApForScope } from "./ap-access";
import { intakeContext } from "./document-intake-access";
import { resolveCompanyIdForAp } from "./supplier-invoice.service";
import { invoiceBuyerCheck } from "./invoice-buyer-check";
import { assertDocumentIntakeReadingSource } from "./document-intake.service";

/** No entity ids or commands from the model can enter this input. Context comes from session. */
export type SupplierInvoiceDocumentPreviewInput = {
  projectId: string | null;
  mimeType: string;
  bytes: Uint8Array;
  signal?: AbortSignal;
  intakeId?: string;
  /** The web chat reviews the original before explicitly saving it to the intake inbox. */
  forChat?: boolean;
};

/** Directory matches are added only by Bloqer after parsing. The model never receives the directory. */
export type InvoiceReadPreview = SupplierInvoiceDocumentPreview & { supplierMatch?: InvoiceSupplierMatch; buyerTaxId?: string | null };

// Read the current membership, company, project ACL and module settings together.
// Never keep a transaction open while waiting on a provider or the directory.
async function assertCurrentReader(ctx: ServiceContext, projectId: string | null, review: boolean) {
  const { tenantId, companyId } = ctx;
  const denied = () => new ServiceError("FORBIDDEN", "Cambió el acceso a la lectura. Volvé a abrir la carga.");
  if (!companyId) throw denied();
  const actor = await prisma.$transaction(tx => intakeContext(tx, { tenantId, companyId, projectId }, ctx,
    review ? "EDIT_REVIEW" : "EDIT"));
  if (!ctx.roles.every(role => actor.roles.includes(role))) throw denied();
}

async function canMatchIssuer(ctx: ServiceContext, projectId: string | null) {
  if (!can(ctx.roles, "VIEW", "DIRECTORY") || (projectId && !canViewProcurementProjectArea(ctx.roles))) return false;
  const gate = await getTenantModuleGate(ctx);
  return gate.isEnabled("DIRECTORY") && (!projectId ||
    (gate.isEnabled("PROCUREMENT") && gate.isEnabled("PROJECTS") && gate.isEnabled("BUDGETS")));
}

/** Internal to AP. Only call after the file and AP workspace have been authorized. */
export async function matchAuthorizedIssuer(
  preview: Pick<SupplierInvoiceDocumentPreview, "supplierTaxId" | "supplierName">, projectId: string | null, ctx: ServiceContext,
): Promise<InvoiceSupplierMatch | undefined> {
  if (!await canMatchIssuer(ctx, projectId)) return;
  // The Directory is tenant-wide (D-016). Company and project authorize this specific AP reading.
  const suppliers = await prisma.contact.findMany({
    where: { tenantId: ctx.tenantId, status: "ACTIVE",
      roles: { some: { tenantId: ctx.tenantId, role: "SUPPLIER", status: "ACTIVE" } } },
    select: { id: true, legalName: true, fantasyName: true, country: true, taxId: true, taxIdType: true },
    orderBy: [{ legalName: "asc" }, { id: "asc" }],
  });
  return matchInvoiceSupplier(preview, suppliers);
}

type PreviewDependencies = {
  matchIssuer?: typeof matchAuthorizedIssuer;
  canMatchIssuer?: typeof canMatchIssuer;
  assertReader?: typeof assertCurrentReader;
  admit: (ctx: ServiceContext) => Promise<void>;
  enabled: () => boolean;
  assertModule: typeof assertApTenantModule;
  assertProject: typeof assertProjectAllowsOperationalMutation;
  resolveCompany: typeof resolveCompanyIdForAp;
  provider: () => AiProvider;
  config: typeof getBloqerAiEnv;
};

const defaults: PreviewDependencies = {
  matchIssuer: matchAuthorizedIssuer,
  admit: admitAiRequest,
  enabled: isSupplierInvoicePreviewEnabled,
  assertModule: assertApTenantModule,
  assertProject: assertProjectAllowsOperationalMutation,
  resolveCompany: resolveCompanyIdForAp,
  provider: createAiProviderFromEnv,
  config: getBloqerAiEnv,
};

/** Advisory UI capability only; POST repeats every flag and authorization check. No network call. */
export function supplierInvoiceDocumentPreviewAvailable(): boolean {
  if (!isSupplierInvoicePreviewEnabled()) return false;
  try {
    const provider = createAiProviderFromEnv();
    return provider.capabilities.supportsVision && provider.capabilities.supportsStructuredOutput;
  } catch {
    return false;
  }
}

/** Calculate only a review verdict using the same line/header kernel as normal AP drafts. */
export function buildSupplierInvoiceDocumentPreview(
  extraction: SupplierInvoiceDocumentExtraction,
  intake = false,
): SupplierInvoiceDocumentPreview {
  const { hasUnsupportedTaxes, ...fields } = extraction;
  const blockingReasons: string[] = [];
  const reviewReasons: string[] = [];
  const warnings = [
    "Verificá el proveedor y los importes contra el original antes de guardar.",
    intake ? "Comprobá la referencia fiscal contra el original antes de confirmarla." : "La referencia fiscal es informativa: no se guarda como número fiscal ni verifica duplicados. Revisá el listado antes de crear el borrador.",
  ];
  if (intake) {
    if (!fields.documentKind || fields.documentKind === "OTHER") blockingReasons.push("El tipo de comprobante no se pudo identificar. Revisá el original y completá la carga manual.");
    if (fields.pricesIncludeTax === null) blockingReasons.push("La lectura no distingue precio neto de precio con IVA. Completá los precios manualmente desde el original.");
    if (!americasCurrencyCodeSchema.safeParse(fields.currency).success) blockingReasons.push("La moneda es desconocida o no está habilitada. Revisá el original.");
    else if (fields.currency !== "ARS") reviewReasons.push("Ingresá el tipo de cambio manual del comprobante.");
    if (fields.documentKind === "CREDIT_NOTE" || fields.documentKind === "DEBIT_NOTE") reviewReasons.push("Elegí la factura emitida que origina la nota.");
  } else if (fields.documentKind !== "INVOICE") {
    blockingReasons.push("Este piloto admite solo facturas normales; notas de crédito, débito y otros documentos requieren carga manual.");
  }
  if (!intake && fields.currency !== "ARS") blockingReasons.push("La moneda debe estar identificada como ARS; moneda extranjera o desconocida requiere carga manual.");
  if (!fields.invoiceLetter) reviewReasons.push("Seleccioná la letra de la factura.");
  if (!fields.issueDate) reviewReasons.push("Completá la fecha de emisión.");
  if (!fields.dueDate) reviewReasons.push("Completá la fecha de vencimiento.");
  if (fields.pricesIncludeTax === null) reviewReasons.push("Indicá si los precios unitarios incluyen IVA.");
  if (hasUnsupportedTaxes === true) blockingReasons.push("Hay impuestos, cargos o descuentos globales no soportados. Usá carga manual y revisá cómo registrarlos.");
  if (hasUnsupportedTaxes === null) reviewReasons.push("Verificá en el original si hay otros impuestos, cargos o descuentos globales. Si los hay, continuá por carga manual.");
  const requiredAmounts = [
    ["iibbPerceptionRate", "alícuota IIBB"], ["iibbPerceptionAmount", "importe IIBB"],
    ["subtotal", "subtotal"], ["taxTotal", "IVA total"], ["total", "total final"],
  ] as const;
  for (const [key, label] of requiredAmounts) {
    if (fields[key] === null) reviewReasons.push(`Revisá ${label} en el original: no se pudo leer. Un dato ausente no equivale a cero.`);
  }
  if (!fields.lines.length) blockingReasons.push("No se identificaron renglones dentro del alcance del piloto (máximo 80).");
  fields.lines.forEach((line, i) => {
    const missing = [
      ["description", "descripción"], ["quantity", "cantidad"], ["unitPrice", "precio unitario"],
      ["taxRate", "alícuota IVA"], ["discountPercent", "descuento"],
    ] as const;
    const missingLabels = missing.filter(([key]) => line[key] === null).map(([, label]) => label);
    if (missingLabels.length) reviewReasons.push(`Línea ${i + 1}: completá ${missingLabels.join(", ")}.`);
    if (line.quantity !== null && new Prisma.Decimal(line.quantity).lessThanOrEqualTo(0)) {
      blockingReasons.push(`Línea ${i + 1}: la cantidad debe ser mayor a cero.`);
    }
    if (line.discountPercent !== null && new Prisma.Decimal(line.discountPercent).greaterThan(100)) {
      blockingReasons.push(`Línea ${i + 1}: el descuento excede el rango permitido.`);
    }
    if ((fields.invoiceLetter === "C" || fields.invoiceLetter === "E") &&
      (fields.pricesIncludeTax === true || (line.taxRate !== null && !new Prisma.Decimal(line.taxRate).isZero()))) {
      blockingReasons.push(`Línea ${i + 1}: la letra C/E no admite IVA; revisá la lectura manualmente.`);
    }
  });

  // Printed header arithmetic is independently verifiable even if a line was unreadable.
  // Reuse the same one-cent comparison; missing taxes are never substituted with zero.
  if (blockingReasons.length === 0 && fields.subtotal !== null && fields.taxTotal !== null &&
    fields.iibbPerceptionAmount !== null && fields.total !== null) {
    const printedSum = new Prisma.Decimal(fields.subtotal).plus(fields.taxTotal).plus(fields.iibbPerceptionAmount);
    if (printedSum.minus(fields.total).abs().greaterThan("0.01")) {
      blockingReasons.push("El subtotal, IVA e IIBB leídos no suman el total del comprobante; revisá el original por carga manual.");
    }
  }

  // Compare every verifiable amount even when a nonfinancial header/printed total is missing.
  // Unknown inputs never enter the kernel as guessed zeros.
  const canCalculateLines = fields.pricesIncludeTax !== null && fields.lines.length > 0 &&
    fields.lines.every((line) => line.quantity !== null && line.unitPrice !== null && line.taxRate !== null && line.discountPercent !== null);
  if (blockingReasons.length === 0 && canCalculateLines) {
    const calculated = fields.lines.map((line) => resolveInvoiceLineMoney({
      quantity: new Prisma.Decimal(line.quantity!),
      unitPrice: new Prisma.Decimal(line.unitPrice!),
      taxRate: new Prisma.Decimal(line.taxRate!),
      discountPct: new Prisma.Decimal(line.discountPercent!),
      pricesIncludeTax: fields.pricesIncludeTax!,
    }));
    const subtotal = calculated.reduce((sum, line) => sum.plus(line.lineSubtotal), new Prisma.Decimal(0));
    const taxAmount = calculated.reduce((sum, line) => sum.plus(line.lineTax), new Prisma.Decimal(0));
    const totals = fields.iibbPerceptionRate === null ? null : headerTotalsWithIibbPerception({
      lineSubtotals: calculated.map((line) => line.lineSubtotal),
      lineTaxes: calculated.map((line) => line.lineTax),
      iibbPerceptionRate: new Prisma.Decimal(fields.iibbPerceptionRate!),
    });
    for (const [label, computed, printed] of [
      ["subtotal", subtotal, fields.subtotal],
      ["IVA", taxAmount, fields.taxTotal],
      ["IIBB", totals?.iibbPerceptionAmount, fields.iibbPerceptionAmount],
      ["total", totals?.totalAmount, fields.total],
    ] as const) {
      if (computed == null || printed === null) continue;
      const difference = computed.minus(printed).abs();
      if (difference.greaterThan("0.01")) {
        blockingReasons.push(`El ${label} calculado (${computed.toFixed(2)}) difiere del leído (${printed}); no se aplican ajustes automáticos.`);
      } else if (!difference.isZero()) {
        warnings.push(`El ${label} calculado (${computed.toFixed(2)}) difiere en un centavo del leído (${printed}). El borrador usará el cálculo habitual de Bloqer.`);
      }
    }
  }
  if (!canCalculateLines || fields.iibbPerceptionRate === null || fields.total === null) {
    reviewReasons.push("Todavía no se puede cotejar el total: completá los importes y compará el cálculo del formulario con el original antes de guardar.");
  }
  return { ...fields, warnings, reviewReasons, canApply: blockingReasons.length === 0, blockingReasons };
}

/**
 * ADR-019: authorized, ephemeral extraction. This service has no creation/issue/payment
 * path. Injectable boundaries support fake tests without DB or external documents.
 */
export async function previewSupplierInvoiceDocument(
  input: SupplierInvoiceDocumentPreviewInput,
  ctx: ServiceContext,
  dependencies: PreviewDependencies = defaults,
): Promise<InvoiceReadPreview> {
  if (!dependencies.enabled()) throw new ServiceError("FORBIDDEN", "La lectura de comprobantes con IA no está habilitada.");
  if (!ctx.actorUserId || !ctx.tenantId) throw new ServiceError("UNAUTHORIZED", "Sesión requerida.");
  const projectResult = z.string().guid().nullable().safeParse(input.projectId);
  if (!projectResult.success) throw new ServiceError("VALIDATION", "Proyecto inválido.");
  const projectId = projectResult.data;
  await dependencies.assertModule(ctx);
  if (!canMutateApForScope(ctx.roles, projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para preparar facturas de proveedor.");
  }
  if (projectId) await dependencies.assertProject(projectId, ctx);
  const companyId = await dependencies.resolveCompany(projectId, ctx);
  if (ctx.companyId && companyId !== ctx.companyId) {
    throw new ServiceError("CONFLICT", "Cambió la empresa de la lectura. Volvé a abrir la carga.");
  }
  const reader = ctx.companyId ? ctx : { ...ctx, companyId };
  const assertReader = dependencies.assertReader ?? assertCurrentReader;
  const review = input.intakeId !== undefined || input.forChat === true;

  if (input.bytes.byteLength === 0 || input.bytes.byteLength > SUPPLIER_INVOICE_PREVIEW_MAX_BYTES) {
    throw new ServiceError("VALIDATION", "Elegí un comprobante de hasta 3 MiB.");
  }
  if (!(SUPPLIER_INVOICE_PREVIEW_MIME_TYPES as readonly string[]).includes(input.mimeType)) {
    throw new ServiceError("VALIDATION", "Este piloto admite PDF, JPEG, PNG o WebP.");
  }
  const personal = input.intakeId !== undefined && await assertDocumentIntakeReadingSource(input.intakeId, projectId, input.mimeType, input.bytes, reader);
  try {
    await assertUploadContentMatchesDeclaredMime(Buffer.from(input.bytes), input.mimeType);
  } catch {
    throw new ServiceError("VALIDATION", "El contenido del archivo no coincide con un PDF, JPEG, PNG o WebP válido.");
  }
  const config = dependencies.config();
  // AP access can stay valid while the specific intake is discarded, finalized
  // or loses its WhatsApp link. Recheck both after asynchronous boundaries.
  const recheck = async () => {
    await assertReader(reader, projectId, review);
    if (input.intakeId !== undefined) {
      await assertDocumentIntakeReadingSource(input.intakeId, projectId, input.mimeType, input.bytes, reader);
    }
  };
  // AbortSignal timeout bounds the single provider call; cancellation never creates a draft.
  const timeout = AbortSignal.timeout(Math.min(config.timeoutMs, 60_000));
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  signal.throwIfAborted();
  await assertReader(reader, projectId, review);
  await dependencies.admit(ctx);
  // Quota admission may wait on another request. Check again before sending bytes.
  await recheck();
  signal.throwIfAborted();
  const extraction = await extractSupplierInvoiceDocument({
    provider: dependencies.provider(), model: config.model,
    mimeType: input.mimeType as SupplierInvoicePreviewMime,
    bytes: input.bytes, signal,
  });
  await recheck();
  const preview: InvoiceReadPreview = buildSupplierInvoiceDocumentPreview(extraction, review);
  if (personal && input.intakeId) {
    const company = await prisma.company.findFirst({ where: { id: companyId, tenantId: ctx.tenantId, status: "ACTIVE" },
      select: { fiscalId: true } });
    if (!company) throw new ServiceError("FORBIDDEN", "Revisá la empresa del ingreso.");
    const buyer = invoiceBuyerCheck(preview.buyerTaxId, company.fiscalId);
    if (buyer === "mismatch") {
      preview.canApply = false;
      preview.reviewReasons.push("El CUIT del receptor no coincide con esta empresa. Revisá el original.");
    } else if (buyer === "review") {
      preview.reviewReasons.push("Verificá que el comprobante esté emitido a esta empresa.");
    }
  }
  // Only the chat verification service consumes the transient buyer identifier.
  if (!input.forChat) delete preview.buyerTaxId;
  if (preview.canApply && preview.documentKind === "INVOICE" && dependencies.matchIssuer && (preview.supplierName || preview.supplierTaxId)) {
    try {
      const match = await dependencies.matchIssuer(preview, projectId, reader);
      if (match) preview.supplierMatch = match;
    } catch (error) {
      if (error instanceof ServiceError) throw error;
      // A directory lookup failure must not lose the paid extraction or select an unverified payee.
      preview.reviewReasons.push("No pudimos consultar el Directorio. Elegí el proveedor manualmente.");
    }
    // A direct AP reading remains available without a directory match. Returning
    // directory data requires the current source permissions, even after a slow lookup.
    await recheck();
    if (!review && preview.supplierMatch && !await (dependencies.canMatchIssuer ?? canMatchIssuer)(reader, projectId)) {
      delete preview.supplierMatch;
    }
  } else if (personal) await recheck();
  return preview;
}
