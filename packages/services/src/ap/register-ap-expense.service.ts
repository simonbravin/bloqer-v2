import { Prisma, prisma } from "@bloqer/database";
import { DEFAULT_IIBB_PERCEPTION_RATE_PCT } from "@bloqer/domain";
import { registerApExpenseSchema, type RegisterApExpenseInput } from "@bloqer/validators";
import { parseApInput } from "./ap-input";
import {
  apInvoiceParents,
  apPaymentParents,
  assertApCashAuthority,
  assertApDocumentAuthority,
  assertApInvoiceParents,
  assertApPayableMatchesInvoice,
  assertApPayeeInTransaction,
  assertApPaymentReadParents,
  assertApReadRoot,
  assertApTransactionModules,
} from "./ap-integrity";
import { auditAp } from "./ap-audit";
import { assertWebInvoiceOriginal, invoiceOriginalSha256 } from "./invoice-original";
import { applyPaymentToPayable, validateAdvanceCoveredPayment } from "./apply-payment-to-payable";
import { applySupplierAdvancesAtIssue } from "./supplier-advance-application";
import { outstandingPayableBalance } from "../finance/obligation-balance";
import { ensureAdvanceDraftsAfterCommit } from "../accounting/supplier-advance-journal.service";
import { computeDocumentFxAmounts } from "../finance/fx-amount.service";
import { buildFinancialHref } from "../finance/financial-trace.service";
import type { FinancialTraceLink, RegisterTransactionResult } from "../finance/register-transaction.types";
import { assertInvoiceLetterOnIssue } from "../finance/invoice-letter-guards";
import { assertInvoiceLetterTaxConsistencyOnIssue } from "../finance/invoice-letter-tax-guards";
import { assertNonnegativeInvoiceTaxes } from "../finance/invoice-tax-guards";
import { resolveInvoiceLineMoney, parseDiscountPct } from "../finance/invoice-line-money";
import { assertApTenantModule, assertTreasuryTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { isCrossCompany } from "../company-scope";
import { lockInvoiceAttempt } from "../idempotency/manual-draft";
import { ServiceContext, ServiceError } from "../types";
import {
  advanceCoveredPaymentFingerprint,
  isIdempotencyUniqueConflict,
  pickCompositePayment,
  registerApExpenseReplayMatches,
  requireIdempotencyKey,
  withIdempotentCreate,
} from "../idempotency/idempotency";
import { canMutateApForScope, canRegisterApPayment } from "./ap-access";
import { notifyPayableReadyToPay, notifySavedApPayment } from "./ap-notifications.service";
import { recalcSupplierInvoiceTotals } from "./supplier-invoice-calc.service";
import { serializeMoneyDecimal, toMoneyDecimal } from "../finance/money-decimal";
import { assertApInvoicePayee } from "../contact/assert-contact-role";
import {
  assertInvoicePurchaseOrderScope,
  assertSupplierInvoiceLinesPoLink,
  assertSupplierInvoiceLinesWbs,
  assertSupplierInvoiceLinesApu,
  resolveCompanyIdForAp,
  lockNewInvoiceCompany,
  resolveInvoiceLineCostTypes,
} from "./supplier-invoice.service";
import { getCompanyProcurementSettings } from "../procurement/company-procurement-settings.service";
import { assertInvoiceOrderSelection, assertInvoiceOrderSelectionRole, assertRemainingSharedCoverage } from "./invoice-order-allocations";
import { assertProjectApDirectSpendAllowed } from "../procurement/procurement-policy.service";
import {
  ensureDraftJournalFromPayment,
  ensureDraftJournalFromSupplierInvoice,
} from "../accounting/accounting-auto-draft.service";

function isUniqueConstraintError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002"
  );
}

function invoiceCode(number: number): string {
  return `FP-${String(number).padStart(5, "0")}`;
}

type ApExpenseOutcome = {
  invoiceId: string;
  payableId: string;
  number: number;
  companyId: string;
  projectId: string | null;
  paymentId?: string;
  movementId?: string;
  payAccountId?: string;
};

function buildApExpenseTraceChain(outcome: ApExpenseOutcome): FinancialTraceLink[] {
  const chain: FinancialTraceLink[] = [
    {
      entityType: "SupplierInvoice",
      entityId: outcome.invoiceId,
      code: invoiceCode(outcome.number),
      href: buildFinancialHref("SupplierInvoice", outcome.invoiceId, {
        projectId: outcome.projectId,
      }),
    },
    {
      entityType: "Payable",
      entityId: outcome.payableId,
      href: buildFinancialHref("Payable", outcome.payableId, {
        projectId: outcome.projectId,
      }),
    },
  ];
  if (outcome.paymentId && outcome.movementId && outcome.payAccountId) {
    chain.push(
      {
        entityType: "Payment",
        entityId: outcome.paymentId,
        href: buildFinancialHref("Payment", outcome.paymentId, {
          projectId: outcome.projectId,
        }),
      },
      {
        entityType: "AccountMovement",
        entityId: outcome.movementId,
        href: buildFinancialHref("AccountMovement", outcome.movementId, {
          accountId: outcome.payAccountId,
        }),
      },
    );
  }
  return chain;
}

type ApExpenseReplay = {
  outcome: ApExpenseOutcome;
  coveredPaymentFingerprint?: string;
  status: string;
  supplierContactId: string;
  projectId: string | null;
  issueDate: Date;
  dueDate: Date;
  currency: string;
  fxRate: Prisma.Decimal;
  iibbPerceptionRate: Prisma.Decimal;
  subtotal: Prisma.Decimal;
  iibbPerceptionAmount: Prisma.Decimal;
  invoiceLetter: string | null;
  notes: string | null;
  internalNotes: string | null;
  purchaseOrderId: string | null;
  createdAt: Date;
  payableId: string | null;
  lines: Array<{
    description: string;
    quantity: Prisma.Decimal;
    unitPrice: Prisma.Decimal;
    taxRate: Prisma.Decimal;
    discountPct: Prisma.Decimal;
    sortOrder: number;
    wbsNodeId: string | null;
    purchaseOrderLineId: string | null;
    costAnalysisLineId?: string | null;
    costType?: string | null;
  }>;
  payments: Array<{
    id: string;
    payableId: string;
    accountId: string;
    paymentDate: Date;
    amount: Prisma.Decimal;
    fxRate: Prisma.Decimal;
    idempotencyKey: string | null;
    currency: string;
    paymentMethod: string | null;
    reference: string | null;
    notes: string | null;
    status: string;
    createdAt: Date;
  }>;
};

/** Check only the modules used by this registration, including a pay-now
 * request fully covered by advances, which doesn't generate a payment. */
async function assertExpenseAuthority(
  db: Prisma.TransactionClient, ctx: ServiceContext,
  scope: { tenantId: string; companyId: string; projectId: string | null; purchaseOrderId?: string | null },
  payNow: boolean,
) {
  const procurement = Boolean(scope.purchaseOrderId);
  if (procurement) assertInvoiceOrderSelectionRole(ctx);
  if (payNow) await assertApCashAuthority(db, ctx, scope, { procurement });
  else await assertApDocumentAuthority(db, ctx, scope, { procurement });
}

async function loadApExpenseReplay(
  ctx: ServiceContext,
  idempotencyKey: string,
  projectId: string | null,
  sourceSha256: string | null,
  payNow?: {
    accountId: string;
    paymentDate: string;
    payFullBalance?: boolean;
    amount?: string | null;
    fxRate?: string;
    idempotencyKey?: string;
    paymentMethod?: string | null;
    reference?: string | null;
    notes?: string | null;
  },
  db: Prisma.TransactionClient = prisma,
): Promise<ApExpenseReplay | null> {
  const tenantId = ctx.tenantId;
  const invoice = await db.supplierInvoice.findFirst({
    where: { tenantId, idempotencyKey },
    include: {
      ...apInvoiceParents,
      lines: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
      payable: true,
      apPayments: {
        where: { status: "CONFIRMED" },
        orderBy: { createdAt: "asc" },
        include: apPaymentParents,
      },
    },
  });
  if (!invoice) return null;
  const conflict = () => new ServiceError("CONFLICT", "El envío original corresponde a otra operación. Revisá la factura y sus pagos antes de continuar.");
  if (isCrossCompany(invoice.companyId, ctx) || invoice.projectId !== projectId || invoice.createdBy !== ctx.actorUserId) throw conflict();
  await assertExpenseAuthority(db, ctx, invoice, Boolean(payNow));
  assertApReadRoot(invoice, ctx);
  if (invoice.payable) assertApPayableMatchesInvoice(invoice.payable, invoice, false);
  invoice.apPayments.forEach(payment => assertApPaymentReadParents(payment, ctx));

  const scope = { tenantId, companyId: invoice.companyId, projectId, actorUserId: ctx.actorUserId };
  const registration = await db.auditLog.findFirst({
    where: { ...scope, action: "supplier_invoice.registered_expense", entityType: "SupplierInvoice", entityId: invoice.id },
    select: { after: true },
  });
  const after = registration?.after;
  if (!after || typeof after !== "object" || Array.isArray(after) || typeof after.paid !== "boolean" ||
      (after.sourceSha256 ?? null) !== sourceSha256) throw conflict();
  const coveredPaymentFingerprint = typeof after.coveredPaymentFingerprint === "string" ? after.coveredPaymentFingerprint : undefined;
  if (Boolean(payNow) !== (after.paid || !!coveredPaymentFingerprint)) throw conflict();
  // An independent payment made just after issuing the invoice is never part of the original submission.
  const payments = after.paid ? invoice.apPayments : [];
  let paymentId: string | undefined;
  let movementId: string | undefined;
  let payAccountId: string | undefined;
  const payment = pickCompositePayment(
    invoice.createdAt,
    invoice.payable?.id ?? null,
    payments,
    payNow,
  );
  if (after.paid && !payment) throw conflict();
  if (payment) {
    if (payment.createdBy !== ctx.actorUserId || !invoice.payable) throw conflict();
    const confirmation = await db.auditLog.findFirst({
      where: { ...scope, action: "payment.confirmed", entityType: "Payment", entityId: payment.id },
      select: { after: true },
    });
    const details = confirmation?.after;
    if (!details || typeof details !== "object" || Array.isArray(details) || details.payableId !== invoice.payable.id) throw conflict();
    if (after.paymentId == null && details.payFullBalance == null) {
      // Legacy composite events identify the invoice and debt but omit the
      // mode. Prisma can timestamp the two inserts differently within one transaction.
      // Direct payments always record an amount and must not be adopted here.
      if (after.issued !== true || after.number !== invoice.number || details.number !== after.number || details.amount != null ||
        (payNow?.payFullBalance && !payment.amount.eq(invoice.payable.originalAmount.minus(invoice.payable.advanceAppliedAmount)))) throw conflict();
    } else if (after.paymentId !== payment.id || details.payFullBalance !== Boolean(payNow?.payFullBalance)) throw conflict();
    paymentId = payment.id;
    payAccountId = payment.accountId;
    const movement = await db.accountMovement.findFirst({
      where: {
        tenantId, companyId: invoice.companyId, projectId, accountId: payment.accountId, type: "OUTFLOW", amount: payment.amount,
        sourceType: "PAYMENT",
        sourceId: payment.id,
        status: { in: ["CONFIRMED", "RECONCILED"] },
      },
      select: { id: true },
    });
    if (!movement) throw conflict();
    movementId = movement.id;
  }

  return {
    coveredPaymentFingerprint,
    outcome: {
      invoiceId: invoice.id,
      payableId: invoice.payable?.id ?? "",
      number: invoice.number,
      companyId: invoice.companyId,
      projectId: invoice.projectId,
      paymentId,
      movementId,
      payAccountId,
    },
    status: invoice.status,
    supplierContactId: invoice.supplierContactId,
    projectId: invoice.projectId,
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    currency: invoice.currency,
    fxRate: invoice.fxRate,
    iibbPerceptionRate: invoice.iibbPerceptionRate,
    subtotal: invoice.subtotal,
    iibbPerceptionAmount: invoice.iibbPerceptionAmount,
    invoiceLetter: invoice.invoiceLetter,
    notes: invoice.notes,
    internalNotes: invoice.internalNotes,
    purchaseOrderId: invoice.purchaseOrderId,
    createdAt: invoice.createdAt,
    payableId: invoice.payable?.id ?? null,
    lines: invoice.lines,
    payments,
  };
}

async function notifyApExpenseCreated(outcome: ApExpenseOutcome, ctx: ServiceContext): Promise<void> {
  if (outcome.projectId && !outcome.paymentId) {
    const inv = await prisma.supplierInvoice.findUnique({
      where: { id: outcome.invoiceId },
      select: {
        number: true,
        payable: { select: { status: true, originalAmount: true, paidAmount: true, creditedAmount: true, advanceAppliedAmount: true } },
        currency: true,
        purchaseOrderId: true,
      },
    });
    if (inv?.payable && outstandingPayableBalance(inv.payable).gt(0)) {
      let purchaseOrderCode: string | null = null;
      if (inv.purchaseOrderId) {
        const po = await prisma.purchaseOrder.findUnique({
          where: { id: inv.purchaseOrderId },
          select: { number: true },
        });
        if (po) purchaseOrderCode = `OC-${String(po.number).padStart(3, "0")}`;
      }
      await notifyPayableReadyToPay({
        ctx,
        supplierInvoiceId: outcome.invoiceId,
        payableId: outcome.payableId,
        projectId: outcome.projectId,
        companyId: outcome.companyId,
        invoiceNumber: inv.number,
        purchaseOrderId: inv.purchaseOrderId,
        purchaseOrderCode,
        amountLabel: `${serializeMoneyDecimal(outstandingPayableBalance(inv.payable))} ${inv.currency}`,
      });
    }
  }

  if (outcome.paymentId) await notifySavedApPayment(outcome.paymentId, ctx);
}

/**
 * Composite AP expense: ISSUED SupplierInvoice + Payable (+ optional Payment).
 * `projectId` null = company-level; set = project workspace ([D-052]).
 */
export async function registerApExpense(
  input: RegisterApExpenseInput,
  ctx: ServiceContext,
  originalDigest?: string | null,
): Promise<RegisterTransactionResult> {
  await assertApTenantModule(ctx);
  const sourceSha256 = invoiceOriginalSha256(originalDigest);
  const projectId = input.projectId ?? null;
  if (!canMutateApForScope(ctx.roles, projectId)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para registrar gastos");
  }
  if (input.payNow) {
    await assertTreasuryTenantModule(ctx);
    if (!canRegisterApPayment(ctx.roles)) {
      throw new ServiceError(
        "FORBIDDEN",
        "Sin permisos para pagar (requiere finanzas de empresa o tesorería)",
      );
    }
  }

  const companyId = await resolveCompanyIdForAp(projectId, ctx);
  const invoiceCtx = { ...ctx, companyId };
  if (input.purchaseOrderId && !projectId) {
    throw new ServiceError("VALIDATION", "Una OC solo puede vincularse a una factura de proyecto");
  }
  input = parseApInput(registerApExpenseSchema, input);

  const scope = { tenantId: ctx.tenantId, companyId, projectId, supplierContactId: input.supplierContactId,
    purchaseOrderId: input.purchaseOrderId, currency: input.currency ?? "ARS" };
  if (scope.purchaseOrderId) await assertInvoiceOrderSelection(prisma, ctx);
  await assertInvoicePurchaseOrderScope(scope);

  await assertApInvoicePayee(input.supplierContactId, ctx.tenantId, {
    linkedToPurchaseOrder: Boolean(input.purchaseOrderId),
  });

  const supplier = await prisma.contact.findUnique({
    where: { id: input.supplierContactId },
    select: { country: true },
  });

  const forceZeroTaxEarly = input.invoiceLetter === "C" || input.invoiceLetter === "E";
  const pricesIncludeTaxEarly = forceZeroTaxEarly ? false : Boolean(input.pricesIncludeTax);
  // Validate the rate upfront. The spend policy uses the recalculated gross amount under the company lock.
  const { fxRate } = computeDocumentFxAmounts(input.currency ?? "ARS", new Prisma.Decimal(0),
    input.fxRate ? new Prisma.Decimal(input.fxRate) : null);

  await assertSupplierInvoiceLinesWbs(projectId, input.lines, invoiceCtx);
  await assertSupplierInvoiceLinesPoLink(
    projectId,
    input.purchaseOrderId,
    input.lines,
    ctx.tenantId,
  );
  await assertSupplierInvoiceLinesApu(projectId, input.lines, ctx.tenantId);
  const lineCostTypes = await resolveInvoiceLineCostTypes(input.lines, ctx.tenantId);

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { country: true },
  });
  assertInvoiceLetterOnIssue({
    invoiceLetter: input.invoiceLetter,
    companyCountry: company?.country,
    counterpartyCountry: supplier?.country,
    documentLabel: "factura de proveedor",
  });
  const forceZeroTax = forceZeroTaxEarly;
  const pricesIncludeTax = pricesIncludeTaxEarly;
  assertInvoiceLetterTaxConsistencyOnIssue({
    invoiceLetter: input.invoiceLetter,
    taxAmount: (() => {
      let tax = new Prisma.Decimal(0);
      for (const line of input.lines) {
        const qty = new Prisma.Decimal(line.quantity);
        const price = new Prisma.Decimal(line.unitPrice);
        const rate = new Prisma.Decimal(forceZeroTax ? "0" : (line.taxRate ?? "0"));
        tax = tax.plus(
          resolveInvoiceLineMoney({
            quantity: qty,
            unitPrice: price,
            taxRate: rate,
            discountPct: parseDiscountPct(line.discountPct),
            pricesIncludeTax,
          }).lineTax,
        );
      }
      return tax;
    })(),
  });

  const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);

  const replay = await withIdempotentCreate<ApExpenseReplay | { outcome: ApExpenseOutcome }>({
    findExisting: async () => {
      return loadApExpenseReplay(invoiceCtx, idempotencyKey, projectId, sourceSha256, input.payNow);
    },
    payloadsMatch: (existing) => "lines" in existing && registerApExpenseReplayMatches(existing, input),
    create: async () => {
      let createdOutcome!: ApExpenseOutcome;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const result = await prisma.$transaction(async (tx) => {
            await lockNewInvoiceCompany(tx, projectId, companyId, ctx);
            await lockInvoiceAttempt(tx, ctx.tenantId, idempotencyKey);
            await assertApTransactionModules(tx, ctx, { treasury: Boolean(input.payNow) });
            // A concurrent submission may have consumed the last received
            // units. Replay it before checking remaining order coverage.
            const saved = await loadApExpenseReplay(invoiceCtx, idempotencyKey, projectId, sourceSha256, input.payNow, tx);
            if (saved) {
              if (!registerApExpenseReplayMatches(saved, input)) {
                throw new ServiceError("CONFLICT", "El intento ya se guardó con otros datos. Revisá la factura y sus pagos.");
              }
              return saved;
            }
            if (await tx.supplierInvoice.findFirst({ where: { tenantId: ctx.tenantId, id: idempotencyKey }, select: { id: true } })) {
              throw new ServiceError("CONFLICT", "Este intento corresponde a otro guardado. Revisá las facturas y sus pagos.");
            }
            await assertApInvoiceParents(scope, tx);
            await assertApPayeeInTransaction(tx, input.supplierContactId, ctx.tenantId, Boolean(input.purchaseOrderId));
            if (scope.purchaseOrderId) await assertInvoiceOrderSelection(tx, ctx);
            await assertInvoicePurchaseOrderScope(scope, tx);
            await assertSupplierInvoiceLinesWbs(projectId, input.lines, invoiceCtx, tx);
            await assertSupplierInvoiceLinesApu(projectId, input.lines, ctx.tenantId, tx);
            await assertSupplierInvoiceLinesPoLink(projectId, input.purchaseOrderId, input.lines, ctx.tenantId, tx);
            await assertRemainingSharedCoverage(tx, scope, input.lines);
            if (sourceSha256) await assertWebInvoiceOriginal(tx, scope, sourceSha256);
            // Share the company INVOICE sequence with manual and subcontract drafts.
            const maxNum = await tx.supplierInvoice.aggregate({
              where: { tenantId: ctx.tenantId, companyId, documentKind: "INVOICE" },
              _max: { number: true },
            });
            const number = (maxNum._max.number ?? 0) + 1;

            const created = await tx.supplierInvoice.create({
              data: {
                tenantId: ctx.tenantId,
                companyId,
                projectId,
                supplierContactId: input.supplierContactId,
                number,
                issueDate: new Date(input.issueDate),
                dueDate: new Date(input.dueDate),
                currency: input.currency ?? "ARS",
                fxRate,
                invoiceLetter: input.invoiceLetter ?? null,
                iibbPerceptionRate: new Prisma.Decimal(input.iibbPerceptionRate ?? DEFAULT_IIBB_PERCEPTION_RATE_PCT),
                notes: input.notes ?? null,
                internalNotes: input.internalNotes ?? null,
                purchaseOrderId: input.purchaseOrderId ?? null,
                idempotencyKey,
                createdBy: ctx.actorUserId,
                updatedBy: ctx.actorUserId,
              },
            });

            for (let i = 0; i < input.lines.length; i++) {
              const line = input.lines[i]!;
              const qty = new Prisma.Decimal(line.quantity);
              const price = new Prisma.Decimal(line.unitPrice);
              const rate = new Prisma.Decimal(forceZeroTax ? "0" : (line.taxRate ?? "0"));
              const { unitPriceNet, lineSubtotal, lineTax, lineTotal } = resolveInvoiceLineMoney({
                quantity: qty,
                unitPrice: price,
                taxRate: rate,
                pricesIncludeTax,
                discountPct: parseDiscountPct(line.discountPct),
              });
              await tx.supplierInvoiceLine.create({
                data: {
                  invoiceId: created.id,
                  wbsNodeId: line.wbsNodeId ?? null,
                  purchaseOrderLineId: line.purchaseOrderLineId ?? null,
                  costAnalysisLineId: line.costAnalysisLineId ?? null,
                  costType: lineCostTypes[i] ?? "MATERIAL",
                  description: line.description,
                  quantity: qty,
                  unitPrice: unitPriceNet,
                  taxRate: rate,
                  discountPct: parseDiscountPct(line.discountPct),
                  lineSubtotal,
                  lineTax,
                  lineTotal,
                  sortOrder: line.sortOrder ?? 0,
                },
              });
            }

            await recalcSupplierInvoiceTotals(tx, created.id);
            const refreshed = await tx.supplierInvoice.findUniqueOrThrow({ where: { id: created.id } });
            assertNonnegativeInvoiceTaxes({ ...refreshed, lines: input.lines.map(line => ({ taxRate: new Prisma.Decimal(line.taxRate) })) });
            if (refreshed.totalAmount.lessThanOrEqualTo(0)) {
              throw new ServiceError("CONFLICT", "El total de la factura debe ser mayor a 0");
            }

            const fx = computeDocumentFxAmounts(refreshed.currency, refreshed.totalAmount, refreshed.fxRate);
            if (projectId && !refreshed.purchaseOrderId) {
              const settings = await getCompanyProcurementSettings(companyId, ctx, tx);
              assertProjectApDirectSpendAllowed(settings, fx.amountArs, ctx);
            }
            await tx.supplierInvoice.update({
              where: { id: created.id },
              data: {
                status: "ISSUED",
                fxRate: fx.fxRate,
                amountArs: fx.amountArs,
                updatedBy: ctx.actorUserId,
              },
            });

            const freshPayable = await tx.payable.create({
              data: {
                tenantId: refreshed.tenantId,
                companyId: refreshed.companyId,
                projectId,
                supplierContactId: refreshed.supplierContactId,
                supplierInvoiceId: refreshed.id,
                issueDate: refreshed.issueDate,
                dueDate: refreshed.dueDate,
                currency: refreshed.currency,
                originalAmount: refreshed.totalAmount,
                paidAmount: new Prisma.Decimal(0),
                status: "OPEN",
                createdBy: ctx.actorUserId,
                updatedBy: ctx.actorUserId,
              },
            });

            let paymentId: string | undefined;
            let movementId: string | undefined;
            let payAccountId: string | undefined;
            const payable = await applySupplierAdvancesAtIssue(tx, freshPayable, refreshed.purchaseOrderId, [], ctx);
            const remaining = outstandingPayableBalance(payable);
            const payAmount = input.payNow && !input.payNow.payFullBalance && input.payNow.amount != null
              ? toMoneyDecimal(input.payNow.amount) : remaining;

            if (input.payNow && (remaining.gt(0) || payAmount.gt(0))) {
              const applied = await applyPaymentToPayable(
                tx,
                {
                  payable,
                  accountId: input.payNow.accountId,
                  amount: payAmount,
                  paymentDate: input.payNow.paymentDate,
                  fxRate: input.payNow.fxRate,
                  notes: input.payNow.notes ?? null,
                  paymentMethod: input.payNow.paymentMethod ?? null,
                  reference: input.payNow.reference ?? null,
                  idempotencyKey: input.payNow.idempotencyKey,
                  supplierInvoiceNumber: refreshed.number,
                },
                ctx,
              );
              paymentId = applied.paymentId;
              movementId = applied.movementId;
              payAccountId = applied.accountId;
            } else if (input.payNow) {
              await validateAdvanceCoveredPayment(tx, payable, input.payNow, ctx);
            }

            await auditAp(
              ctx,
              "supplier_invoice.registered_expense",
              "SupplierInvoice",
              refreshed.id,
              { companyId, projectId },
              { after: { number, issued: true, paid: Boolean(paymentId), ...(paymentId ? { paymentId } : {}),
                ...(sourceSha256 ? { sourceSha256 } : {}),
                ...(input.payNow && !paymentId ? { coveredPaymentKey: requireIdempotencyKey(input.payNow.idempotencyKey), coveredPaymentFingerprint: advanceCoveredPaymentFingerprint(input.payNow) } : {}) }, tx },
            );

            if (paymentId) {
              await auditAp(
                ctx,
                "payment.confirmed",
                "Payment",
                paymentId,
                { companyId, projectId },
                { after: { number, payableId: payable.id, payFullBalance: Boolean(input.payNow?.payFullBalance) }, tx },
              );
            }

            await assertExpenseAuthority(tx, ctx, scope, Boolean(input.payNow));
            return {
              invoiceId: refreshed.id,
              payableId: payable.id,
              number,
              companyId,
              projectId,
              paymentId,
              movementId,
              payAccountId,
            };
          }, { maxWait: 10_000, timeout: 30_000 });
          if ("outcome" in result) return result;
          createdOutcome = result;
          break;
        } catch (err) {
          if (isIdempotencyUniqueConflict(err)) throw err;
          if (attempt === 0 && isUniqueConstraintError(err)) continue;
          throw err;
        }
      }
      if (!createdOutcome) {
        throw new ServiceError("CONFLICT", "No se pudo asignar número de factura. Intentá de nuevo.");
      }

      await notifyApExpenseCreated(createdOutcome, ctx).catch(() => {
        console.warn("[AP] Registered expense notification failed", { invoiceId: createdOutcome.invoiceId });
      });

      // The transaction already returned every ID needed for the financial trace.
      // Only a retry needs a fresh read and a full comparison of the saved inputs.
      return { outcome: createdOutcome };
    },
  });

  const outcome = replay.outcome;

  await ensureDraftJournalFromSupplierInvoice(outcome.invoiceId, ctx);
  await ensureAdvanceDraftsAfterCommit(outcome.invoiceId, ctx);
  if (outcome.paymentId) {
    await ensureDraftJournalFromPayment(outcome.paymentId, ctx);
  }

  const traceChain = buildApExpenseTraceChain(outcome);

  if (outcome.paymentId) {
    const href = buildFinancialHref("Payment", outcome.paymentId, {
      projectId: outcome.projectId,
    });
    return {
      kind: "AP_EXPENSE",
      primaryEntityId: outcome.paymentId,
      primaryEntityType: "Payment",
      href,
      traceChain,
    };
  }

  const href = buildFinancialHref("SupplierInvoice", outcome.invoiceId, {
    projectId: outcome.projectId,
  });
  return {
    kind: "AP_EXPENSE",
    primaryEntityId: outcome.invoiceId,
    primaryEntityType: "SupplierInvoice",
    href,
    traceChain,
  };
}
