/**
 * Supplier credit / debit notes ([D-115]).
 * CREDIT_NOTE: non-cash application onto parent Payable.
 * DEBIT_NOTE: new Payable 1:1 (increases AP).
 */
import { Prisma, prisma, type CostCategory, type SupplierInvoice } from "@bloqer/database";
import { productCalendarDateUtc } from "@bloqer/utils";
import { consolidatedCreditLineSchema, consolidatedPriceDebitSchema, createSupplierFiscalNoteSchema,
  type ConsolidatedCreditLineInput, type ConsolidatedPriceDebitInput } from "@bloqer/validators";
import { prepareConsolidatedCredit, validateStoredConsolidatedCredit } from "./consolidated-credit-line";
import { assertConsolidatedNoteParent, matchesStoredNoteLine, consolidatedParentInclude, consolidatedSourceLine,
  prepareConsolidatedPriceDebit, validateStoredPriceDebit } from "./consolidated-note-line";
import { parseApInput, requireApCancellationReason } from "./ap-input";
import { assertReviewedIssueVersion } from "./invoice-order-allocations";
import { apInvoiceParents, apInvoiceLineParents, assertApInvoiceLineParents, assertApReadRoot, assertApInvoiceParents, assertApPayableMatchesInvoice, assertApDocumentAuthority, stripApParents } from "./ap-integrity";
import { assertManualDraftReplay, lockInvoiceAttempt, manualDraftIntent } from "../idempotency/manual-draft";
import { resolveInvoiceLineMoney } from "../finance/invoice-line-money";
import {
  computeObligationBalanceDue,
  effectiveObligationCreditedAfterCredit,
  normalizeObligationBalanceDue,
} from "../finance/obligation-balance";
import { resolveObligationStoredStatus } from "../finance/obligation-stored-status";
import { assertOptimisticRowUpdate } from "../finance/optimistic-lock";
import { assertInvoiceLetterOnIssue } from "../finance/invoice-letter-guards";
import { assertInvoiceLetterTaxConsistencyOnIssue } from "../finance/invoice-letter-tax-guards";
import { assertNonnegativeInvoiceTaxes } from "../finance/invoice-tax-guards";
import {
  serializeMoneyDecimal,
  serializeQtyDecimal,
  serializeRatePctDecimal,
  serializeUnitPriceDecimal,
  serializeFxRateDecimal,
} from "../finance/money-decimal";
import { classFieldsForSupplierInvoice } from "../finance/document-class.service";
import { isCrossCompany } from "../company-scope";
import { assertApTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { ServiceContext, ServiceError } from "../types";
import { canMutateApForScope, canViewApProjectArea, canViewCompanyAp } from "./ap-access";
import { auditAp } from "./ap-audit";
import {
  assertSupplierInvoiceEditable,
  assertSupplierInvoiceLinesWbs,
  assertSupplierInvoiceLinesApu,
  type SupplierInvoiceView,
} from "./supplier-invoice.service";
import { recalcSupplierInvoiceTotals } from "./supplier-invoice-calc.service";
import { assertProjectAllowsOperationalMutation, lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { requireProjectAccessIfPresent } from "../security/access";
import {
  assertJournalAllowsOperationalCancel,
  cancelDraftJournalOnOperationalCancel,
} from "../accounting/accounting-cancel-sync.service";
import { ensureDraftJournalFromSupplierInvoice } from "../accounting/accounting-auto-draft.service";

async function assertProjectGuardIfPresent(
  projectId: string | null | undefined,
  ctx: ServiceContext,
): Promise<void> {
  if (projectId) {
    await requireProjectAccessIfPresent(projectId, ctx);
    await assertProjectAllowsOperationalMutation(projectId, ctx);
  }
}

async function requireNoteMutationProject(
  id: string,
  ctx: ServiceContext,
  projectScopeId: string | null | undefined,
  permissionMessage: string,
): Promise<{ projectId: string | null; companyId: string }> {
  const preview = await prisma.supplierInvoice.findUnique({
    where: { id },
    select: { tenantId: true, companyId: true, projectId: true },
  });
  if (!preview) throw new ServiceError("NOT_FOUND", "Nota de crédito/débito no encontrada");
  if (preview.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  if (projectScopeId !== undefined && preview.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "La nota no pertenece a este proyecto");
  }
  if (isCrossCompany(preview.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La nota no pertenece a la empresa activa");
  }
  if (!canMutateApForScope(ctx.roles, preview.projectId)) throw new ServiceError("FORBIDDEN", permissionMessage);
  await assertProjectGuardIfPresent(preview.projectId, ctx);
  return { projectId: preview.projectId, companyId: preview.companyId };
}

function sameProjectScope(
  a: string | null,
  b: string | null,
): boolean {
  return a === b;
}

async function nextSupplierDocumentNumber(
  tx: Prisma.TransactionClient,
  args: { tenantId: string; companyId: string; documentKind: "CREDIT_NOTE" | "DEBIT_NOTE" },
): Promise<number> {
  const maxNum = await tx.supplierInvoice.aggregate({
    where: {
      tenantId: args.tenantId,
      companyId: args.companyId,
      documentKind: args.documentKind,
    },
    _max: { number: true },
  });
  return (maxNum._max.number ?? 0) + 1;
}

async function loadIssuedParentInvoice(parentId: string, ctx: ServiceContext, db: Prisma.TransactionClient = prisma) {
  const parent = await db.supplierInvoice.findUnique({
    where: { id: parentId },
    include: {
      payable: true,
      _count: { select: { orderAllocations: true } },
      lines: { orderBy: { sortOrder: "asc" } },
      supplierContact: { select: { legalName: true, fantasyName: true, country: true } },
      company: { select: { country: true } },
    },
  });
  if (!parent) throw new ServiceError("NOT_FOUND", "Factura de referencia no encontrada");
  if (parent.tenantId !== ctx.tenantId) {
    throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
  }
  if (isCrossCompany(parent.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a la empresa activa");
  }
  if (parent.documentKind !== "INVOICE") {
    throw new ServiceError(
      "VALIDATION",
      "La nota debe referenciar una factura (no otra NC/ND).",
    );
  }
  if (parent.status !== "ISSUED") {
    throw new ServiceError(
      "CONFLICT",
      "La factura de referencia debe estar emitida.",
    );
  }
  if (parent._count?.orderAllocations) throw new ServiceError("CONFLICT", "Creá la nota desde el renglón de la factura consolidada en el piloto.");
  return parent;
}

type CreateNoteFromInvoiceInput = {
  parentSupplierInvoiceId: string;
  idempotencyKey?: string;
  issueDate?: string;
  dueDate?: string;
  notes?: string | null;
  /** Optional override; default = full open balance (NC) or empty lines copy (ND). */
  lines?: Array<{
    description: string;
    quantity: string;
    unitPrice: string;
    taxRate?: string;
    discountPct?: string;
    sortOrder?: number;
    wbsNodeId?: string | null;
    costAnalysisLineId?: string | null;
    costType?: CostCategory | null;
  }>;
};

export async function createNoteDraft(
  kind: "CREDIT_NOTE" | "DEBIT_NOTE",
  input: CreateNoteFromInvoiceInput,
  ctx: ServiceContext,
  reviewed?: { tx: Prisma.TransactionClient; fxRate: string; iibbPerceptionRate: string; pricesIncludeTax: boolean },
): Promise<SupplierInvoiceView> {
  await assertApTenantModule(ctx);
  const parent = await loadIssuedParentInvoice(input.parentSupplierInvoiceId, ctx, reviewed?.tx);
  if (!canMutateApForScope(ctx.roles, parent.projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para crear notas de crédito/débito");
  }
  await assertProjectGuardIfPresent(parent.projectId, ctx);
  input = parseApInput(createSupplierFiscalNoteSchema, input);
  // A reviewed intake owns its own attempt. Ordinary form submissions use
  // the same ID + immutable creation fingerprint as manual AP invoices.
  const { idempotencyKey, ...request } = input;
  const intent = !reviewed && idempotencyKey ? manualDraftIntent(idempotencyKey, {
    tenantId: parent.tenantId, companyId: parent.companyId, projectId: parent.projectId,
    actorUserId: ctx.actorUserId, kind, request,
  }) : null;
  const action = kind === "CREDIT_NOTE" ? "supplier_credit_note.created" : "supplier_debit_note.created";

  if (!intent && kind === "CREDIT_NOTE") {
    if (!parent.payable || parent.payable.status === "CANCELLED") {
      throw new ServiceError("CONFLICT", "La factura no tiene cuenta por pagar activa.");
    }
    const balance = normalizeObligationBalanceDue(
      computeObligationBalanceDue(
        parent.payable.originalAmount,
        parent.payable.paidAmount,
        parent.payable.creditedAmount,
        parent.payable.advanceAppliedAmount,
      ),
    );
    if (!balance.greaterThan(0)) {
      throw new ServiceError("CONFLICT", "La factura ya no tiene saldo pendiente para una NC.");
    }
  }

  const issueDate = input.issueDate
    ? new Date(input.issueDate)
    : productCalendarDateUtc();
  const dueDate = input.dueDate
    ? new Date(input.dueDate)
    : parent.dueDate;

  const parentId = parent.id;
  const parentProjectId = parent.projectId;
  const parentCompanyId = parent.companyId;
  const writeDraft = async (tx: Prisma.TransactionClient) => {
    if (parentProjectId) await lockProjectForOperationalMutation(tx, parentProjectId, ctx);
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${parentCompanyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    if (intent) await lockInvoiceAttempt(tx, ctx.tenantId, intent.id);
    await assertApDocumentAuthority(tx, ctx, { tenantId: ctx.tenantId, companyId: parentCompanyId, projectId: parentProjectId });
    const parent = await tx.supplierInvoice.findUnique({ where: { id: parentId }, include: { payable: true, lines: { orderBy: { sortOrder: "asc" } } } });
    if (!parent || parent.tenantId !== ctx.tenantId || parent.companyId !== parentCompanyId || parent.projectId !== parentProjectId ||
        parent.documentKind !== "INVOICE" || parent.status !== "ISSUED") {
      throw new ServiceError("CONFLICT", "La factura de referencia cambió o ya no está emitida");
    }
    await assertApInvoiceParents(parent, tx);
    if (intent) {
      const otherFlow = await tx.supplierInvoice.findFirst({
        where: { tenantId: ctx.tenantId, idempotencyKey: intent.id }, select: { id: true },
      });
      if (otherFlow) throw new ServiceError("CONFLICT", "Este intento ya corresponde a otra operación. Revisá el listado.");
      const prior = await tx.supplierInvoice.findFirst({
        where: { id: intent.id, tenantId: ctx.tenantId, companyId: parentCompanyId, projectId: parentProjectId,
          documentKind: kind, referencedSupplierInvoiceId: parent.id, createdBy: ctx.actorUserId },
        include: { ...apInvoiceParents, lines: { orderBy: { sortOrder: "asc" }, include: apInvoiceLineParents } },
      });
      if (prior) {
        await assertManualDraftReplay(tx, ctx, { ...intent, companyId: parentCompanyId, projectId: parentProjectId,
          entityType: "SupplierInvoice", action });
        assertApReadRoot(prior, ctx);
        assertApInvoiceLineParents(prior, prior.lines);
        await assertApDocumentAuthority(tx, ctx, prior);
        return prior;
      }
    }
    if (kind === "CREDIT_NOTE") {
      if (!parent.payable || parent.payable.status === "CANCELLED") throw new ServiceError("CONFLICT", "La factura no tiene cuenta por pagar activa");
      assertApPayableMatchesInvoice(parent.payable, parent);
      const balance = normalizeObligationBalanceDue(computeObligationBalanceDue(
        parent.payable.originalAmount, parent.payable.paidAmount, parent.payable.creditedAmount, parent.payable.advanceAppliedAmount,
      ));
      if (!balance.greaterThan(0)) {
        throw new ServiceError("CONFLICT", "La factura ya no tiene saldo pendiente para una NC.");
      }
    }
    const number = await nextSupplierDocumentNumber(tx, {
      tenantId: ctx.tenantId,
      companyId: parent.companyId,
      documentKind: kind,
    });

    const note = await tx.supplierInvoice.create({
      data: {
        ...(intent ? { id: intent.id } : {}),
        tenantId: ctx.tenantId,
        companyId: parent.companyId,
        projectId: parent.projectId,
        supplierContactId: parent.supplierContactId,
        purchaseOrderId: null,
        subcontractCertificationId: null,
        number,
        documentKind: kind,
        referencedSupplierInvoiceId: parent.id,
        issueDate,
        dueDate,
        currency: parent.currency,
        fxRate: reviewed ? new Prisma.Decimal(reviewed.fxRate) : parent.fxRate,
        invoiceLetter: parent.invoiceLetter,
        // NC amount is the credit to apply (gross). Do not inherit parent IIBB or the
        // partial/dialog amount is silently inflated by recalcSupplierInvoiceTotals.
        iibbPerceptionRate:
          reviewed ? new Prisma.Decimal(reviewed.iibbPerceptionRate) : kind === "CREDIT_NOTE" ? new Prisma.Decimal(0) : parent.iibbPerceptionRate,
        notes: input.notes ?? null,
        createdBy: ctx.actorUserId,
        updatedBy: ctx.actorUserId,
      },
    });

    let sourceLines: Array<{
      description: string;
      quantity: Prisma.Decimal;
      unitPrice: Prisma.Decimal;
      taxRate: Prisma.Decimal;
      discountPct: Prisma.Decimal;
      sortOrder: number;
      wbsNodeId: string | null;
      costAnalysisLineId?: string | null;
      costType: CostCategory | null;
    }>;

    if (input.lines && input.lines.length > 0) {
      sourceLines = input.lines.map((l, i) => ({
        description: l.description,
        quantity: new Prisma.Decimal(l.quantity),
        unitPrice: new Prisma.Decimal(l.unitPrice),
        taxRate: new Prisma.Decimal(l.taxRate ?? "0"),
        discountPct: new Prisma.Decimal(l.discountPct ?? "0"),
        sortOrder: l.sortOrder ?? i,
        wbsNodeId: l.wbsNodeId ?? (reviewed ? null : parent.lines[0]?.wbsNodeId ?? null),
        costType: l.costType ?? (reviewed ? null : parent.lines[0]?.costType ?? null),
        costAnalysisLineId: l.costAnalysisLineId ?? null,
      }));
    } else if (kind === "CREDIT_NOTE" && parent.payable) {
      const balance = normalizeObligationBalanceDue(
        computeObligationBalanceDue(
          parent.payable.originalAmount,
          parent.payable.paidAmount,
          parent.payable.creditedAmount,
          parent.payable.advanceAppliedAmount,
        ),
      );
      const firstLine = parent.lines[0];
      sourceLines = [
        {
          description: `Nota de crédito s/ factura ${parent.number}`,
          quantity: new Prisma.Decimal(1),
          unitPrice: balance,
          taxRate: new Prisma.Decimal(0),
          discountPct: new Prisma.Decimal(0),
          sortOrder: 0,
          wbsNodeId: firstLine?.wbsNodeId ?? null,
          costType: firstLine?.costType ?? null,
        },
      ];
    } else {
      sourceLines = parent.lines.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        taxRate: l.taxRate,
        discountPct: l.discountPct,
        sortOrder: l.sortOrder,
        wbsNodeId: l.wbsNodeId,
        costType: l.costType,
      }));
    }

    await assertSupplierInvoiceLinesWbs(parent.projectId, sourceLines, { ...ctx, companyId: parent.companyId }, tx);
    await assertSupplierInvoiceLinesApu(parent.projectId, sourceLines, ctx.tenantId, tx);
    assertNonnegativeInvoiceTaxes({ taxAmount: new Prisma.Decimal(0), iibbPerceptionRate: note.iibbPerceptionRate,
      iibbPerceptionAmount: new Prisma.Decimal(0), lines: sourceLines });
    for (const [index, line] of sourceLines.entries()) {
      const { unitPriceNet, lineSubtotal, lineTax, lineTotal } = resolveInvoiceLineMoney({ quantity: line.quantity,
        pricesIncludeTax: reviewed?.pricesIncludeTax,
        unitPrice: line.unitPrice, taxRate: line.taxRate, discountPct: line.discountPct,
        previous: !input.lines && kind === "DEBIT_NOTE" ? parent.lines[index] : undefined });
      await tx.supplierInvoiceLine.create({
        data: {
          invoiceId: note.id,
          description: line.description,
          quantity: line.quantity,
          unitPrice: unitPriceNet,
          taxRate: line.taxRate,
          discountPct: line.discountPct,
          lineSubtotal,
          lineTax,
          lineTotal,
          sortOrder: line.sortOrder,
          wbsNodeId: line.wbsNodeId,
          costType: line.costType,
          purchaseOrderLineId: null,
          costAnalysisLineId: line.costAnalysisLineId ?? null,
        },
      });
    }

    await recalcSupplierInvoiceTotals(tx, note.id);

    if (kind === "CREDIT_NOTE" && parent.payable) {
      const balance = normalizeObligationBalanceDue(
        computeObligationBalanceDue(
          parent.payable.originalAmount,
          parent.payable.paidAmount,
          parent.payable.creditedAmount,
          parent.payable.advanceAppliedAmount,
        ),
      );
      const refreshed = await tx.supplierInvoice.findUniqueOrThrow({ where: { id: note.id } });
      if (refreshed.totalAmount.greaterThan(balance)) {
        throw new ServiceError(
          "CONFLICT",
          `La NC (${serializeMoneyDecimal(refreshed.totalAmount)}) supera el saldo pendiente (${serializeMoneyDecimal(balance)}).`,
        );
      }
    }

    const full = await tx.supplierInvoice.findUniqueOrThrow({
      where: { id: note.id },
      include: {
        lines: { orderBy: { sortOrder: "asc" } },
        supplierContact: { select: { legalName: true, fantasyName: true } },
      },
    });

    await auditAp(
      ctx,
      action,
      "SupplierInvoice",
      note.id,
      { projectId: note.projectId, companyId: note.companyId },
      {
        after: {
          documentKind: kind,
          referencedSupplierInvoiceId: parent.id,
          number: note.number,
          ...(intent ? { requestHash: intent.requestHash } : {}),
        },
        tx,
      },
    );

    await assertApDocumentAuthority(tx, ctx, full);
    return full;
  };
  const created = reviewed ? await writeDraft(reviewed.tx) : await prisma.$transaction(writeDraft, { maxWait: 10_000, timeout: 30_000 })
    .catch(error => {
      if (intent && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ServiceError("CONFLICT", "El intento no coincide con esta nota. Revisá el listado antes de continuar.");
      }
      throw error;
    });

  return mapNoteView(created);
}

function mapNoteView(
  inv: SupplierInvoice & {
    lines: Array<{
      id: string;
      invoiceId: string;
      wbsNodeId: string | null;
      purchaseOrderLineId: string | null;
      costAnalysisLineId: string | null;
      costType: CostCategory | null;
      description: string;
      quantity: Prisma.Decimal;
      unitPrice: Prisma.Decimal;
      taxRate: Prisma.Decimal;
      discountPct: Prisma.Decimal;
      lineSubtotal: Prisma.Decimal;
      lineTax: Prisma.Decimal;
      lineTotal: Prisma.Decimal;
      sortOrder: number;
    }>;
    supplierContact: { legalName: string; fantasyName: string | null };
  },
): SupplierInvoiceView {
  const prefix =
    inv.documentKind === "CREDIT_NOTE"
      ? "NC"
      : inv.documentKind === "DEBIT_NOTE"
        ? "ND"
        : "FP";
  const hasPoLineLink = inv.lines.some((l) => l.purchaseOrderLineId);
  return {
    ...stripApParents(inv),
    fxRate: serializeFxRateDecimal(inv.fxRate),
    amountArs: serializeMoneyDecimal(inv.amountArs),
    code: `${prefix}-${String(inv.number).padStart(5, "0")}`,
    supplierName: inv.supplierContact.fantasyName ?? inv.supplierContact.legalName,
    subcontractCertificationCode: null,
    subcontractId: null,
    subtotal: serializeMoneyDecimal(inv.subtotal),
    taxAmount: serializeMoneyDecimal(inv.taxAmount),
    iibbPerceptionRate: serializeRatePctDecimal(inv.iibbPerceptionRate),
    iibbPerceptionAmount: serializeMoneyDecimal(inv.iibbPerceptionAmount),
    totalAmount: serializeMoneyDecimal(inv.totalAmount),
    lines: inv.lines.map((l) => ({
      id: l.id,
      invoiceId: l.invoiceId,
      wbsNodeId: l.wbsNodeId,
      purchaseOrderLineId: l.purchaseOrderLineId,
      costAnalysisLineId: l.costAnalysisLineId ?? null,
      costType: l.costType ?? null,
      description: l.description,
      quantity: serializeQtyDecimal(l.quantity),
      unitPrice: serializeUnitPriceDecimal(l.unitPrice),
      taxRate: serializeRatePctDecimal(l.taxRate),
      discountPct: serializeRatePctDecimal(l.discountPct),
      lineSubtotal: serializeMoneyDecimal(l.lineSubtotal),
      lineTax: serializeMoneyDecimal(l.lineTax),
      lineTotal: serializeMoneyDecimal(l.lineTotal),
      sortOrder: l.sortOrder,
    })),
    ...classFieldsForSupplierInvoice({
      projectId: inv.projectId,
      purchaseOrderId: inv.purchaseOrderId,
      hasPoLineLink,
      subcontractCertificationId: inv.subcontractCertificationId,
    }),
  };
}

type ConsolidatedCorrection =
  | ({ kind: "CREDIT_NOTE" } & ConsolidatedCreditLineInput)
  | ({ kind: "DEBIT_NOTE" } & ConsolidatedPriceDebitInput);

export async function saveConsolidatedSupplierCredit(parentId: string, projectId: string, raw: ConsolidatedCreditLineInput, ctx: ServiceContext) {
  return saveConsolidatedCorrection(parentId, projectId,
    { kind: "CREDIT_NOTE", ...parseApInput(consolidatedCreditLineSchema, raw) }, ctx);
}

export async function saveConsolidatedSupplierPriceDebit(parentId: string, projectId: string, raw: ConsolidatedPriceDebitInput, ctx: ServiceContext) {
  return saveConsolidatedCorrection(parentId, projectId,
    { kind: "DEBIT_NOTE", ...parseApInput(consolidatedPriceDebitSchema, raw) }, ctx);
}

type ReviewedNoteHeader = { tx: Prisma.TransactionClient; issueDate: string; dueDate: string; fxRate: string; notes: string };

export async function createReviewedConsolidatedNote(parentId: string, projectId: string, input: ConsolidatedCorrection,
  ctx: ServiceContext, header: ReviewedNoteHeader) {
  const validated = input.kind === "CREDIT_NOTE"
    ? { kind: input.kind, ...parseApInput(consolidatedCreditLineSchema, { sourceInvoiceLineId: input.sourceInvoiceLineId,
      quantity: input.quantity, perception: input.perception, idempotencyKey: input.idempotencyKey, expectedVersion: null }) }
    : { kind: input.kind, ...parseApInput(consolidatedPriceDebitSchema, { sourceInvoiceLineId: input.sourceInvoiceLineId,
      unitPriceDifference: input.unitPriceDifference, idempotencyKey: input.idempotencyKey, expectedVersion: null }) };
  const id = await saveConsolidatedCorrection(parentId, projectId, validated, ctx, header);
  const note = await header.tx.supplierInvoice.findUniqueOrThrow({ where: { id },
    include: { lines: { orderBy: { sortOrder: "asc" } }, supplierContact: { select: { legalName: true, fantasyName: true } } } });
  return mapNoteView(note);
}

async function saveConsolidatedCorrection(parentId: string, projectId: string, input: ConsolidatedCorrection, ctx: ServiceContext, reviewed?: ReviewedNoteHeader) {
  await assertApTenantModule(ctx);
  if (!canMutateApForScope(ctx.roles, projectId)) throw new ServiceError("FORBIDDEN", "Sin permisos para registrar notas de proveedor.");
  await assertProjectAllowsOperationalMutation(projectId, ctx);
  const writeCorrection = async (tx: Prisma.TransactionClient) => {
    await lockProjectForOperationalMutation(tx, projectId, ctx);
    const parent = await tx.supplierInvoice.findFirst({ where: { id: parentId, tenantId: ctx.tenantId, projectId,
      ...(ctx.companyId ? { companyId: ctx.companyId } : {}) }, include: consolidatedParentInclude });
    if (!parent) throw new ServiceError("NOT_FOUND", "Factura de origen no encontrada.");
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${parent.companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    await assertApDocumentAuthority(tx, ctx, parent);
    assertConsolidatedNoteParent(parent, ctx);
    const existing = await tx.supplierInvoice.findFirst({ where: { tenantId: ctx.tenantId, idempotencyKey: input.idempotencyKey }, include: { lines: true } });
    if (reviewed && existing) throw new ServiceError("CONFLICT", "La referencia de este ingreso ya pertenece a otro comprobante.");
    if (existing && (existing.documentKind !== input.kind || existing.referencedSupplierInvoiceId !== parent.id ||
        existing.companyId !== parent.companyId || existing.projectId !== projectId || existing.supplierContactId !== parent.supplierContactId ||
        existing.currency !== parent.currency || existing.lines.length !== 1)) {
      throw new ServiceError("CONFLICT", "La clave de esta operación ya corresponde a otro comprobante.");
    }
    const source = consolidatedSourceLine(parent, input.sourceInvoiceLineId);
    const previousLine = existing?.lines[0];
    const same = existing && previousLine && existing.purchaseOrderId === source.purchaseOrderLine!.purchaseOrderId &&
      previousLine.purchaseOrderLineId === source.purchaseOrderLineId && (input.kind === "CREDIT_NOTE"
        ? previousLine.quantity.eq(input.quantity) && existing.iibbPerceptionAmount.eq(input.perception)
        : previousLine.unitPrice.eq(input.unitPriceDifference));
    if (existing?.status === "ISSUED" && same) return existing.id;
    if ((existing && existing.status !== "DRAFT") || (!same && (existing?.updatedAt.toISOString() ?? null) !== input.expectedVersion)) {
      throw new ServiceError("CONFLICT", "La nota cambió. Volvé a abrirla antes de guardar.");
    }
    const prepared = input.kind === "DEBIT_NOTE"
      ? prepareConsolidatedPriceDebit(parent, source.id, new Prisma.Decimal(input.unitPriceDifference))
      : await prepareConsolidatedCredit(tx, parent, source.id, new Prisma.Decimal(input.quantity), new Prisma.Decimal(input.perception), existing?.id);
    if (input.kind === "CREDIT_NOTE") {
      const debt = parent.payable!;
      const available = normalizeObligationBalanceDue(computeObligationBalanceDue(debt.originalAmount, debt.paidAmount, debt.creditedAmount, debt.advanceAppliedAmount));
      if (prepared.total.gt(available)) throw new ServiceError("CONFLICT", "La nota supera el saldo pendiente de la cuenta por pagar.");
    }
    if (existing && same) {
      if (!existing.iibbPerceptionRate.isZero() || !existing.iibbPerceptionAmount.eq(prepared.perception)) {
        throw new ServiceError("CONFLICT", "La percepción del borrador no coincide con la revisión.");
      }
      if (matchesStoredNoteLine(existing, prepared)) return existing.id;
      // Another credit may have released a rounding remainder. Only the current draft can be repriced.
      if (input.kind !== "CREDIT_NOTE" || existing.updatedAt.toISOString() !== input.expectedVersion) {
        throw new ServiceError("CONFLICT", "La nota cambió. Volvé a abrirla antes de guardar.");
      }
    }
    const fields = { purchaseOrderId: prepared.orderId, iibbPerceptionAmount: prepared.perception, updatedBy: ctx.actorUserId };
    let id: string;
    if (existing) {
      await tx.supplierInvoice.update({ where: { id: existing.id }, data: fields });
      await tx.supplierInvoiceLine.update({ where: { id: existing.lines[0]!.id }, data: prepared.line });
      id = existing.id;
    } else {
      const number = await nextSupplierDocumentNumber(tx, { tenantId: ctx.tenantId, companyId: parent.companyId, documentKind: input.kind });
      const created = await tx.supplierInvoice.create({ data: { ...fields, tenantId: ctx.tenantId, companyId: parent.companyId,
        projectId, supplierContactId: parent.supplierContactId, number, documentKind: input.kind,
        referencedSupplierInvoiceId: parent.id, invoiceLetter: parent.invoiceLetter,
        issueDate: reviewed ? new Date(reviewed.issueDate) : productCalendarDateUtc(),
        dueDate: reviewed ? new Date(reviewed.dueDate) : parent.dueDate, currency: parent.currency,
        fxRate: reviewed ? new Prisma.Decimal(reviewed.fxRate) : parent.fxRate, iibbPerceptionRate: 0, notes: reviewed?.notes,
        idempotencyKey: input.idempotencyKey, createdBy: ctx.actorUserId, lines: { create: prepared.line } } });
      id = created.id;
    }
    await recalcSupplierInvoiceTotals(tx, id, prepared.perception);
    const createdEvent = input.kind === "CREDIT_NOTE" ? "supplier_credit_note.created" : "supplier_debit_note.created";
    await auditAp(ctx, existing ? "supplier_invoice.updated" : createdEvent, "SupplierInvoice", id,
      { projectId, companyId: parent.companyId }, { after: { referencedSupplierInvoiceId: parent.id, sourceInvoiceLineId: input.sourceInvoiceLineId,
        purchaseOrderId: prepared.orderId, quantity: prepared.line.quantity.toString(), unitPrice: prepared.line.unitPrice.toString(),
        perception: serializeMoneyDecimal(prepared.perception), total: serializeMoneyDecimal(prepared.total) }, tx });
    await assertApDocumentAuthority(tx, ctx, parent);
    return id;
  };
  return reviewed ? writeCorrection(reviewed.tx) : prisma.$transaction(writeCorrection, { maxWait: 10000, timeout: 30000 });
}

export async function createSupplierCreditNoteFromInvoice(
  input: CreateNoteFromInvoiceInput,
  ctx: ServiceContext,
): Promise<SupplierInvoiceView> {
  return createNoteDraft("CREDIT_NOTE", input, ctx);
}

export async function createSupplierDebitNoteFromInvoice(
  input: CreateNoteFromInvoiceInput,
  ctx: ServiceContext,
): Promise<SupplierInvoiceView> {
  return createNoteDraft("DEBIT_NOTE", input, ctx);
}

export async function issueSupplierCreditNote(
  id: string,
  ctx: ServiceContext,
  /** null = corporate; string = that project; omitted = entity scope with normal access checks. */
  projectScopeId?: string | null,
  expectedVersion?: string,
): Promise<SupplierInvoiceView> {
  await assertApTenantModule(ctx);
  const { projectId, companyId } = await requireNoteMutationProject(id, ctx, projectScopeId, "Sin permisos para emitir notas de crédito");

  const result = await prisma.$transaction(async (tx) => {
    if (projectId) await lockProjectForOperationalMutation(tx, projectId, ctx);
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    await assertApDocumentAuthority(tx, ctx, { tenantId: ctx.tenantId, companyId, projectId });
    const inv = await tx.supplierInvoice.findUnique({
      where: { id, tenantId: ctx.tenantId, projectId, companyId },
      include: {
        lines: true,
        supplierContact: { select: { legalName: true, fantasyName: true, country: true } },
        company: { select: { country: true } },
      },
    });
    if (!inv) throw new ServiceError("NOT_FOUND", "Nota de crédito no encontrada");
    if (inv.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    if (projectScopeId !== undefined && inv.projectId !== projectScopeId) {
      throw new ServiceError("FORBIDDEN", "La nota no pertenece a este proyecto");
    }
    if (isCrossCompany(inv.companyId, ctx)) {
      throw new ServiceError("FORBIDDEN", "La nota no pertenece a la empresa activa");
    }
    if (!canMutateApForScope(ctx.roles, inv.projectId)) {
      throw new ServiceError("FORBIDDEN", "Sin permisos para emitir notas de crédito");
    }
    await assertProjectGuardIfPresent(inv.projectId, ctx);
    assertSupplierInvoiceEditable(inv);
    if (inv.documentKind !== "CREDIT_NOTE") {
      throw new ServiceError("VALIDATION", "El comprobante no es una nota de crédito.");
    }
    if (!inv.referencedSupplierInvoiceId) {
      throw new ServiceError("VALIDATION", "La NC requiere factura de referencia.");
    }
    if (inv.lines.length === 0) {
      throw new ServiceError("CONFLICT", "No se puede emitir una NC sin líneas");
    }
    await assertApInvoiceParents(inv, tx);
    await assertSupplierInvoiceLinesWbs(inv.projectId, inv.lines, { ...ctx, companyId: inv.companyId }, tx);
    await assertSupplierInvoiceLinesApu(inv.projectId, inv.lines, ctx.tenantId, tx);

    assertInvoiceLetterOnIssue({
      invoiceLetter: inv.invoiceLetter,
      companyCountry: inv.company.country,
      counterpartyCountry: inv.supplierContact.country,
      documentLabel: "nota de crédito",
    });
    // D-133 requires explicit draft correction; recalculation must not erase a stored negative component.
    assertNonnegativeInvoiceTaxes(inv);
    const parent = await tx.supplierInvoice.findUnique({
      where: { id: inv.referencedSupplierInvoiceId },
      include: { payable: true, _count: { select: { orderAllocations: true } } },
    });
    if (!parent || parent.tenantId !== ctx.tenantId) {
      throw new ServiceError("NOT_FOUND", "Factura de referencia no encontrada");
    }
    if (parent.documentKind !== "INVOICE" || parent.status !== "ISSUED") {
      throw new ServiceError("CONFLICT", "La factura de referencia no está emitida.");
    }
    if (parent.supplierContactId !== inv.supplierContactId || parent.currency !== inv.currency) {
      throw new ServiceError("VALIDATION", "La NC debe coincidir en proveedor y moneda con la factura.");
    }
    if (!sameProjectScope(parent.projectId, inv.projectId) || parent.companyId !== inv.companyId) {
      throw new ServiceError("VALIDATION", "La NC debe coincidir en empresa y obra con la factura.");
    }
    if (!parent.payable || parent.payable.status === "CANCELLED") {
      throw new ServiceError("CONFLICT", "La factura no tiene cuenta por pagar activa.");
    }
    assertApPayableMatchesInvoice(parent.payable, parent);

    const consolidated = Boolean(parent._count?.orderAllocations);
    assertReviewedIssueVersion(inv.updatedAt, expectedVersion, consolidated);
    if (consolidated) {
      const origin = await tx.supplierInvoice.findUniqueOrThrow({ where: { id: parent.id }, include: consolidatedParentInclude });
      assertConsolidatedNoteParent(origin, ctx);
      await validateStoredConsolidatedCredit(tx, origin, inv);
    }
    await recalcSupplierInvoiceTotals(tx, id, consolidated ? inv.iibbPerceptionAmount : undefined);
    const refreshed = await tx.supplierInvoice.findUniqueOrThrow({ where: { id } });
    assertNonnegativeInvoiceTaxes({ ...refreshed, lines: inv.lines });
    if (refreshed.totalAmount.lessThanOrEqualTo(0)) {
      throw new ServiceError("CONFLICT", "El total de la NC debe ser mayor a 0");
    }
    assertInvoiceLetterTaxConsistencyOnIssue({
      invoiceLetter: inv.invoiceLetter,
      taxAmount: refreshed.taxAmount,
    });

    const balanceDue = normalizeObligationBalanceDue(
      computeObligationBalanceDue(
        parent.payable.originalAmount,
        parent.payable.paidAmount,
        parent.payable.creditedAmount,
        parent.payable.advanceAppliedAmount,
      ),
    );
    if (refreshed.totalAmount.greaterThan(balanceDue)) {
      throw new ServiceError(
        "CONFLICT",
        `La NC (${serializeMoneyDecimal(refreshed.totalAmount)}) supera el saldo pendiente (${serializeMoneyDecimal(balanceDue)}).`,
      );
    }

    const { computeDocumentFxAmounts } = await import("../finance/fx-amount.service");
    const fx = computeDocumentFxAmounts(refreshed.currency, refreshed.totalAmount, refreshed.fxRate);

    const flipped = await tx.supplierInvoice.updateMany({
      where: { id, tenantId: ctx.tenantId, status: "DRAFT", documentKind: "CREDIT_NOTE" },
      data: {
        status: "ISSUED",
        fxRate: fx.fxRate,
        amountArs: fx.amountArs,
        updatedBy: ctx.actorUserId,
      },
    });
    assertOptimisticRowUpdate(
      flipped.count,
      "La nota de crédito ya no está en borrador. Recargá e intentá de nuevo.",
    );

    const newCredited = effectiveObligationCreditedAfterCredit(
      parent.payable.originalAmount,
      parent.payable.paidAmount,
      parent.payable.creditedAmount.plus(refreshed.totalAmount),
      parent.payable.advanceAppliedAmount,
    );
    const newStatus = resolveObligationStoredStatus(
      parent.payable.paidAmount,
      parent.payable.originalAmount,
      newCredited,
      parent.payable.advanceAppliedAmount,
    );

    await tx.payableCreditApplication.create({
      data: {
        tenantId: ctx.tenantId,
        companyId: inv.companyId,
        payableId: parent.payable.id,
        creditNoteSupplierInvoiceId: inv.id,
        amount: refreshed.totalAmount,
        status: "CONFIRMED",
        createdBy: ctx.actorUserId,
        updatedBy: ctx.actorUserId,
      },
    });

    const creditedUpdate = await tx.payable.updateMany({
      where: {
        id: parent.payable.id,
        tenantId: ctx.tenantId,
        paidAmount: parent.payable.paidAmount,
        creditedAmount: parent.payable.creditedAmount,
        advanceAppliedAmount: parent.payable.advanceAppliedAmount,
        status: { not: "CANCELLED" },
      },
      data: {
        creditedAmount: newCredited,
        status: newStatus,
        updatedBy: ctx.actorUserId,
      },
    });
    assertOptimisticRowUpdate(
      creditedUpdate.count,
      "El saldo de la cuenta por pagar cambió. Recargá e intentá de nuevo.",
    );

    const issued = await tx.supplierInvoice.findUniqueOrThrow({
      where: { id },
      include: {
        lines: { orderBy: { sortOrder: "asc" } },
        supplierContact: { select: { legalName: true, fantasyName: true } },
      },
    });

    await auditAp(
      ctx,
      "supplier_credit_note.issued",
      "SupplierInvoice",
      id,
      { projectId: issued.projectId, companyId: issued.companyId },
      {
        before: { status: "DRAFT" },
        after: {
          status: "ISSUED",
          creditedAmount: serializeMoneyDecimal(newCredited),
          payableId: parent.payable.id,
        },
        tx,
      },
    );

    await assertApDocumentAuthority(tx, ctx, issued);
    return issued;
  }, { maxWait: 10_000, timeout: 30_000 });

  await ensureDraftJournalFromSupplierInvoice(result.id, ctx);
  return mapNoteView(result);
}

export async function issueSupplierDebitNote(
  id: string,
  ctx: ServiceContext,
  /** null = corporate; string = that project; omitted = entity scope with normal access checks. */
  projectScopeId?: string | null,
  expectedVersion?: string,
): Promise<SupplierInvoiceView> {
  await assertApTenantModule(ctx);
  const { projectId, companyId } = await requireNoteMutationProject(id, ctx, projectScopeId, "Sin permisos para emitir notas de débito");

  const result = await prisma.$transaction(async (tx) => {
    if (projectId) await lockProjectForOperationalMutation(tx, projectId, ctx);
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    await assertApDocumentAuthority(tx, ctx, { tenantId: ctx.tenantId, companyId, projectId });
    const inv = await tx.supplierInvoice.findUnique({
      where: { id, tenantId: ctx.tenantId, projectId, companyId },
      include: {
        lines: true,
        supplierContact: { select: { legalName: true, fantasyName: true, country: true } },
        company: { select: { country: true } },
      },
    });
    if (!inv) throw new ServiceError("NOT_FOUND", "Nota de débito no encontrada");
    if (inv.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    if (projectScopeId !== undefined && inv.projectId !== projectScopeId) {
      throw new ServiceError("FORBIDDEN", "La nota no pertenece a este proyecto");
    }
    if (isCrossCompany(inv.companyId, ctx)) {
      throw new ServiceError("FORBIDDEN", "La nota no pertenece a la empresa activa");
    }
    if (!canMutateApForScope(ctx.roles, inv.projectId)) {
      throw new ServiceError("FORBIDDEN", "Sin permisos para emitir notas de débito");
    }
    await assertProjectGuardIfPresent(inv.projectId, ctx);
    assertSupplierInvoiceEditable(inv);
    if (inv.documentKind !== "DEBIT_NOTE") {
      throw new ServiceError("VALIDATION", "El comprobante no es una nota de débito.");
    }
    if (!inv.referencedSupplierInvoiceId) {
      throw new ServiceError("VALIDATION", "La ND requiere factura de referencia.");
    }
    if (inv.lines.length === 0) {
      throw new ServiceError("CONFLICT", "No se puede emitir una ND sin líneas");
    }
    await assertApInvoiceParents(inv, tx);
    await assertSupplierInvoiceLinesWbs(inv.projectId, inv.lines, { ...ctx, companyId: inv.companyId }, tx);
    await assertSupplierInvoiceLinesApu(inv.projectId, inv.lines, ctx.tenantId, tx);

    assertInvoiceLetterOnIssue({
      invoiceLetter: inv.invoiceLetter,
      companyCountry: inv.company.country,
      counterpartyCountry: inv.supplierContact.country,
      documentLabel: "nota de débito",
    });
    // D-133 requires explicit draft correction; recalculation must not erase a stored negative component.
    assertNonnegativeInvoiceTaxes(inv);
    const parent = await tx.supplierInvoice.findUnique({
      where: { id: inv.referencedSupplierInvoiceId },
      include: { _count: { select: { orderAllocations: true } } },
    });
    if (!parent || parent.tenantId !== ctx.tenantId) {
      throw new ServiceError("NOT_FOUND", "Factura de referencia no encontrada");
    }
    if (parent.documentKind !== "INVOICE" || parent.status !== "ISSUED") {
      throw new ServiceError("CONFLICT", "La factura de referencia no está emitida.");
    }
    if (parent.supplierContactId !== inv.supplierContactId || parent.currency !== inv.currency) {
      throw new ServiceError("VALIDATION", "La ND debe coincidir en proveedor y moneda con la factura.");
    }
    if (!sameProjectScope(parent.projectId, inv.projectId) || parent.companyId !== inv.companyId) {
      throw new ServiceError("VALIDATION", "La ND debe coincidir en empresa y obra con la factura.");
    }

    const consolidated = Boolean(parent._count?.orderAllocations);
    assertReviewedIssueVersion(inv.updatedAt, expectedVersion, consolidated);
    if (consolidated) {
      const origin = await tx.supplierInvoice.findUniqueOrThrow({ where: { id: parent.id }, include: consolidatedParentInclude });
      assertConsolidatedNoteParent(origin, ctx);
      validateStoredPriceDebit(origin, inv);
    }
    await recalcSupplierInvoiceTotals(tx, id);
    const refreshed = await tx.supplierInvoice.findUniqueOrThrow({ where: { id } });
    assertNonnegativeInvoiceTaxes({ ...refreshed, lines: inv.lines });
    if (refreshed.totalAmount.lessThanOrEqualTo(0)) {
      throw new ServiceError("CONFLICT", "El total de la ND debe ser mayor a 0");
    }
    assertInvoiceLetterTaxConsistencyOnIssue({
      invoiceLetter: inv.invoiceLetter,
      taxAmount: refreshed.taxAmount,
    });

    const { computeDocumentFxAmounts } = await import("../finance/fx-amount.service");
    const fx = computeDocumentFxAmounts(refreshed.currency, refreshed.totalAmount, refreshed.fxRate);

    const flipped = await tx.supplierInvoice.updateMany({
      where: { id, tenantId: ctx.tenantId, status: "DRAFT", documentKind: "DEBIT_NOTE" },
      data: {
        status: "ISSUED",
        fxRate: fx.fxRate,
        amountArs: fx.amountArs,
        updatedBy: ctx.actorUserId,
      },
    });
    assertOptimisticRowUpdate(
      flipped.count,
      "La nota de débito ya no está en borrador. Recargá e intentá de nuevo.",
    );

    await tx.payable.create({
      data: {
        tenantId: inv.tenantId,
        companyId: inv.companyId,
        projectId: inv.projectId,
        supplierContactId: inv.supplierContactId,
        supplierInvoiceId: inv.id,
        issueDate: inv.issueDate,
        dueDate: inv.dueDate,
        currency: inv.currency,
        originalAmount: refreshed.totalAmount,
        createdBy: ctx.actorUserId,
        updatedBy: ctx.actorUserId,
      },
    });

    const issued = await tx.supplierInvoice.findUniqueOrThrow({
      where: { id },
      include: {
        lines: { orderBy: { sortOrder: "asc" } },
        supplierContact: { select: { legalName: true, fantasyName: true } },
      },
    });

    await auditAp(
      ctx,
      "supplier_debit_note.issued",
      "SupplierInvoice",
      id,
      { projectId: issued.projectId, companyId: issued.companyId },
      { before: { status: "DRAFT" }, after: { status: "ISSUED", number: issued.number }, tx },
    );

    await assertApDocumentAuthority(tx, ctx, issued);
    return issued;
  }, { maxWait: 10_000, timeout: 30_000 });

  await ensureDraftJournalFromSupplierInvoice(result.id, ctx);
  return mapNoteView(result);
}

export async function cancelSupplierCreditNote(
  id: string,
  ctx: ServiceContext,
  /** null = corporate; string = that project; omitted = entity scope with normal access checks. */
  projectScopeId?: string | null,
  reason?: string,
): Promise<SupplierInvoiceView> {
  await assertApTenantModule(ctx);
  const { projectId, companyId } = await requireNoteMutationProject(id, ctx, projectScopeId, "Sin permisos para anular notas de crédito");

  const result = await prisma.$transaction(async (tx) => {
    if (projectId) await lockProjectForOperationalMutation(tx, projectId, ctx);
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    await assertApDocumentAuthority(tx, ctx, { tenantId: ctx.tenantId, companyId, projectId });
    const inv = await tx.supplierInvoice.findUnique({
      where: { id, tenantId: ctx.tenantId, projectId, companyId },
      include: {
        lines: { orderBy: { sortOrder: "asc" } },
        supplierContact: { select: { legalName: true, fantasyName: true } },
        creditApplicationAsNote: true,
      },
    });
    if (!inv) throw new ServiceError("NOT_FOUND", "Nota de crédito no encontrada");
    if (inv.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    if (projectScopeId !== undefined && inv.projectId !== projectScopeId) {
      throw new ServiceError("FORBIDDEN", "La nota no pertenece a este proyecto");
    }
    if (isCrossCompany(inv.companyId, ctx)) {
      throw new ServiceError("FORBIDDEN", "La nota no pertenece a la empresa activa");
    }
    if (!canMutateApForScope(ctx.roles, inv.projectId)) {
      throw new ServiceError("FORBIDDEN", "Sin permisos para anular notas de crédito");
    }
    await assertProjectGuardIfPresent(inv.projectId, ctx);
    if (inv.documentKind !== "CREDIT_NOTE") {
      throw new ServiceError("VALIDATION", "El comprobante no es una nota de crédito.");
    }
    if (inv.status === "CANCELLED") {
      return inv;
    }
    const cancellationReason = requireApCancellationReason(inv.status, reason);
    if (inv.status === "DRAFT") {
      const flipped = await tx.supplierInvoice.updateMany({
        where: { id, tenantId: ctx.tenantId, status: "DRAFT" },
        data: { status: "CANCELLED", updatedBy: ctx.actorUserId },
      });
      assertOptimisticRowUpdate(flipped.count, "La nota de crédito cambió. Recargá e intentá de nuevo.");
      const cancelled = await tx.supplierInvoice.findUniqueOrThrow({
        where: { id },
        include: {
          lines: { orderBy: { sortOrder: "asc" } },
          supplierContact: { select: { legalName: true, fantasyName: true } },
        },
      });
      await auditAp(
        ctx,
        "supplier_credit_note.cancelled",
        "SupplierInvoice",
        id,
        { projectId: cancelled.projectId, companyId: cancelled.companyId },
        { before: { status: "DRAFT" }, after: { status: "CANCELLED", cancellationReason }, tx },
      );
      await cancelDraftJournalOnOperationalCancel(ctx, { companyId: inv.companyId,
        sourceType: "SUPPLIER_CREDIT_NOTE", sourceId: id, sourceLabel: "la nota de crédito" }, tx);
      await assertApDocumentAuthority(tx, ctx, cancelled);
      return cancelled;
    }

    await assertJournalAllowsOperationalCancel(ctx, {
      companyId: inv.companyId,
      sourceType: "SUPPLIER_CREDIT_NOTE",
      sourceId: id,
      sourceLabel: "la nota de crédito",
    });

    const app = inv.creditApplicationAsNote;
    if (!app || app.status !== "CONFIRMED") {
      throw new ServiceError(
        "CONFLICT",
        "La NC emitida no tiene aplicación de crédito activa.",
      );
    }
    if (app.tenantId !== inv.tenantId || app.companyId !== inv.companyId || app.creditNoteSupplierInvoiceId !== inv.id ||
        !app.amount.equals(inv.totalAmount)) {
      throw new ServiceError("CONFLICT", "La nota y su aplicación de crédito tienen relaciones o importes inconsistentes");
    }

    const payable = await tx.payable.findUnique({ where: { id: app.payableId } });
    if (!payable || payable.tenantId !== ctx.tenantId) {
      throw new ServiceError("NOT_FOUND", "Cuenta por pagar no encontrada");
    }
    const parent = inv.referencedSupplierInvoiceId ? await tx.supplierInvoice.findUnique({ where: { id: inv.referencedSupplierInvoiceId } }) : null;
    assertApPayableMatchesInvoice(payable, parent);
    if (payable.companyId !== inv.companyId || payable.projectId !== inv.projectId || payable.currency !== inv.currency ||
        payable.supplierContactId !== inv.supplierContactId) {
      throw new ServiceError("CONFLICT", "La nota y la cuenta por pagar no corresponden al mismo documento");
    }
    await assertApInvoiceParents(inv, tx);

    const newCredited = payable.creditedAmount.minus(app.amount);
    if (newCredited.lessThan(0)) {
      throw new ServiceError("CONFLICT", "Inconsistencia de creditedAmount al anular NC.");
    }
    const newStatus = resolveObligationStoredStatus(
      payable.paidAmount,
      payable.originalAmount,
      newCredited,
      payable.advanceAppliedAmount,
    );

    const appFlip = await tx.payableCreditApplication.updateMany({
      where: { id: app.id, tenantId: ctx.tenantId, status: "CONFIRMED" },
      data: { status: "CANCELLED", updatedBy: ctx.actorUserId },
    });
    assertOptimisticRowUpdate(appFlip.count, "La aplicación de crédito ya fue anulada.");

    const payFlip = await tx.payable.updateMany({
      where: {
        id: payable.id,
        tenantId: ctx.tenantId,
        paidAmount: payable.paidAmount,
        creditedAmount: payable.creditedAmount,
        advanceAppliedAmount: payable.advanceAppliedAmount,
        status: { not: "CANCELLED" },
      },
      data: {
        creditedAmount: newCredited,
        status: newStatus,
        updatedBy: ctx.actorUserId,
      },
    });
    assertOptimisticRowUpdate(payFlip.count, "El saldo de la CxP cambió. Recargá e intentá de nuevo.");

    const cancelled = await tx.supplierInvoice.update({
      where: { id },
      data: { status: "CANCELLED", updatedBy: ctx.actorUserId },
      include: {
        lines: { orderBy: { sortOrder: "asc" } },
        supplierContact: { select: { legalName: true, fantasyName: true } },
      },
    });

    await auditAp(
      ctx,
      "supplier_credit_note.cancelled",
      "SupplierInvoice",
      id,
      { projectId: cancelled.projectId, companyId: cancelled.companyId },
      {
        before: { status: "ISSUED" },
        after: { status: "CANCELLED", creditedAmount: serializeMoneyDecimal(newCredited), cancellationReason },
        tx,
      },
    );

    await cancelDraftJournalOnOperationalCancel(ctx, { companyId: inv.companyId,
      sourceType: "SUPPLIER_CREDIT_NOTE", sourceId: id, sourceLabel: "la nota de crédito" }, tx);
    await assertApDocumentAuthority(tx, ctx, cancelled);
    return cancelled;
  }, { maxWait: 10_000, timeout: 30_000 });

  await cancelDraftJournalOnOperationalCancel(ctx, {
    companyId: result.companyId,
    sourceType: "SUPPLIER_CREDIT_NOTE",
    sourceId: id,
    sourceLabel: "la nota de crédito",
  });

  return mapNoteView(result);
}

/** Count ISSUED NC/ND that reference this invoice ([BR-NC-005]). */
export async function countActiveCreditDebitNotesForSupplierInvoice(
  supplierInvoiceId: string,
  tenantId: string,
  tx: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<number> {
  return tx.supplierInvoice.count({
    where: {
      tenantId,
      referencedSupplierInvoiceId: supplierInvoiceId,
      documentKind: { in: ["CREDIT_NOTE", "DEBIT_NOTE"] },
      status: "ISSUED",
    },
  });
}

export type RelatedSupplierFiscalNoteRow = {
  id: string;
  code: string;
  documentKind: "CREDIT_NOTE" | "DEBIT_NOTE";
  status: string;
  totalAmount: string;
  currency: string;
  issueDate: Date;
};

/** NC/ND (any status) that reference this supplier invoice — for detail UI. */
export async function listCreditDebitNotesForSupplierInvoice(
  supplierInvoiceId: string,
  ctx: ServiceContext,
  /** null = corporate; string = that project; omitted = entity scope with normal access checks. */
  projectScopeId?: string | null,
): Promise<RelatedSupplierFiscalNoteRow[]> {
  await assertApTenantModule(ctx);
  const parent = await prisma.supplierInvoice.findUnique({
    where: { id: supplierInvoiceId },
    include: apInvoiceParents,
  });
  if (!parent || parent.tenantId !== ctx.tenantId) {
    throw new ServiceError("NOT_FOUND", "Factura de proveedor no encontrada");
  }
  if (isCrossCompany(parent.companyId, ctx)) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a la empresa activa");
  }
  if (projectScopeId !== undefined && parent.projectId !== projectScopeId) {
    throw new ServiceError("FORBIDDEN", "La factura no pertenece a este proyecto");
  }
  if (parent.projectId === null) {
    if (!canViewCompanyAp(ctx.roles)) {
      throw new ServiceError("FORBIDDEN", "Sin permisos para ver facturas de proveedor a nivel empresa");
    }
  } else if (!canViewApProjectArea(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver facturas de proveedor");
  }
  await requireProjectAccessIfPresent(parent.projectId, ctx);
  assertApReadRoot(parent, ctx);

  const notes = await prisma.supplierInvoice.findMany({
    where: {
      tenantId: ctx.tenantId,
      referencedSupplierInvoiceId: supplierInvoiceId,
      documentKind: { in: ["CREDIT_NOTE", "DEBIT_NOTE"] },
    },
    orderBy: [{ issueDate: "desc" }, { number: "desc" }],
    include: apInvoiceParents,
  });

  return notes.map((n) => {
    assertApReadRoot(n, ctx);
    const prefix = n.documentKind === "CREDIT_NOTE" ? "NC" : "ND";
    return {
      id: n.id,
      code: `${prefix}-${String(n.number).padStart(5, "0")}`,
      documentKind: n.documentKind as "CREDIT_NOTE" | "DEBIT_NOTE",
      status: n.status,
      totalAmount: serializeMoneyDecimal(n.totalAmount),
      currency: n.currency,
      issueDate: n.issueDate,
    };
  });
}
