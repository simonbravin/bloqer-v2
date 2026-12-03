import { assertRemainingSharedCoverage } from "./invoice-order-allocations";
import { Prisma, prisma } from "@bloqer/database";
import { DEFAULT_IIBB_PERCEPTION_RATE_PCT } from "@bloqer/domain";
import { registerApExpenseSchema, type RegisterApExpenseInput } from "@bloqer/validators";
import { parseApInput } from "./ap-input";
import { apInvoiceParents, apPaymentParents, assertApReadRoot, assertApPaymentReadParents, assertApPayableMatchesInvoice, assertApInvoiceParents, assertApPayeeInTransaction, assertApTransactionModules } from "./ap-integrity";
import { auditAp } from "./ap-audit";
import { applyPaymentToPayable, validateAdvanceCoveredPayment } from "./apply-payment-to-payable";
import { applySupplierAdvancesAtIssue } from "./supplier-advance-application";
import { outstandingPayableBalance } from "../finance/obligation-balance";
import { ensureDraftJournalsFromInvoiceAdvances } from "../accounting/supplier-advance-journal.service";
import { computeDocumentFxAmounts } from "../finance/fx-amount.service";
import { buildFinancialHref } from "../finance/financial-trace.service";
import type { FinancialTraceLink, RegisterTransactionResult } from "../finance/register-transaction.types";
import { assertInvoiceLetterOnIssue } from "../finance/invoice-letter-guards";
import { assertInvoiceLetterTaxConsistencyOnIssue } from "../finance/invoice-letter-tax-guards";
import { assertNonnegativeInvoiceTaxes } from "../finance/invoice-tax-guards";
import { resolveInvoiceLineMoney, parseDiscountPct } from "../finance/invoice-line-money";
import { assertApTenantModule, assertTreasuryTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { assertProjectAllowsOperationalMutation, lockProjectForOperationalMutation } from "../project/project-operational-guard";
import { isCrossCompany } from "../company-scope";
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
  assertPurchaseOrderLinkableForAp,
  assertInvoicePurchaseOrderScope,
  assertSupplierInvoiceLinesPoLink,
  assertSupplierInvoiceLinesWbs,
  assertSupplierInvoiceLinesApu,
  resolveCompanyIdForAp,
  resolveInvoiceLineCostTypes,
} from "./supplier-invoice.service";
import { getCompanyProcurementSettingsForProject } from "../procurement/company-procurement-settings.service";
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

async function loadApExpenseReplay(
  ctx: ServiceContext,
  idempotencyKey: string,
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
): Promise<ApExpenseReplay | null> {
  const tenantId = ctx.tenantId;
  const invoice = await prisma.supplierInvoice.findFirst({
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
  if (isCrossCompany(invoice.companyId, ctx)) throw new ServiceError("CONFLICT", "Esta operación ya se registró en otra empresa");
  assertApReadRoot(invoice, ctx);
  if (invoice.payable) assertApPayableMatchesInvoice(invoice.payable, invoice, false);
  invoice.apPayments.forEach(payment => assertApPaymentReadParents(payment, ctx));

  let paymentId: string | undefined;
  let movementId: string | undefined;
  let payAccountId: string | undefined;
  const payment = pickCompositePayment(
    invoice.createdAt,
    invoice.payable?.id ?? null,
    invoice.apPayments,
    payNow,
  );
  if (payment) {
    paymentId = payment.id;
    payAccountId = payment.accountId;
    const movement = await prisma.accountMovement.findFirst({
      where: {
        tenantId,
        sourceType: "PAYMENT",
        sourceId: payment.id,
        status: { in: ["CONFIRMED", "RECONCILED"] },
      },
      select: { id: true },
    });
    movementId = movement?.id;
  }

  const registration = invoice.payable?.advanceAppliedAmount?.gt(0) && !payment
    ? await prisma.auditLog.findFirst({
      where: { tenantId, companyId: invoice.companyId, projectId: invoice.projectId,
        action: "supplier_invoice.registered_expense", entityType: "SupplierInvoice", entityId: invoice.id },
      select: { after: true },
    }) : null;
  const after = registration?.after;
  const coveredPaymentFingerprint = after && typeof after === "object" && !Array.isArray(after) && typeof after.coveredPaymentFingerprint === "string"
    ? after.coveredPaymentFingerprint : undefined;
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
    purchaseOrderId: invoice.purchaseOrderId,
    createdAt: invoice.createdAt,
    payableId: invoice.payable?.id ?? null,
    lines: invoice.lines,
    payments: invoice.apPayments,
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
): Promise<RegisterTransactionResult> {
  await assertApTenantModule(ctx);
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

  if (projectId) {
    await assertProjectAllowsOperationalMutation(projectId, ctx);
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { tenantId: true, companyId: true },
    });
    if (!project) throw new ServiceError("NOT_FOUND", "Proyecto no encontrado");
    if (project.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    if (isCrossCompany(project.companyId, ctx)) {
      throw new ServiceError("FORBIDDEN", "El proyecto no pertenece a la empresa activa");
    }
  }

  if (input.purchaseOrderId && !projectId) {
    throw new ServiceError("VALIDATION", "Una OC solo puede vincularse a una factura de proyecto");
  }
  input = parseApInput(registerApExpenseSchema, input);

  if (input.purchaseOrderId && projectId) {
    const po = await prisma.purchaseOrder.findUnique({ where: { id: input.purchaseOrderId } });
    if (!po) throw new ServiceError("NOT_FOUND", "Orden de compra no encontrada");
    if (po.tenantId !== ctx.tenantId) throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    assertPurchaseOrderLinkableForAp(po.status);
    if (po.projectId !== projectId) {
      throw new ServiceError("CONFLICT", "La orden de compra no pertenece al mismo proyecto");
    }
    if (po.supplierContactId !== input.supplierContactId) {
      throw new ServiceError("CONFLICT", "La orden de compra corresponde a un proveedor diferente");
    }
    if (po.currency !== (input.currency ?? "ARS")) {
      throw new ServiceError("CONFLICT", "La moneda de la factura no coincide con la de la orden de compra");
    }
  }

  await assertApInvoicePayee(input.supplierContactId, ctx.tenantId, {
    linkedToPurchaseOrder: Boolean(input.purchaseOrderId),
  });

  const supplier = await prisma.contact.findUnique({
    where: { id: input.supplierContactId },
    select: { country: true },
  });

  const forceZeroTaxEarly = input.invoiceLetter === "C" || input.invoiceLetter === "E";
  const pricesIncludeTaxEarly = forceZeroTaxEarly ? false : Boolean(input.pricesIncludeTax);
  let invoiceTotal = new Prisma.Decimal(0);
  for (const line of input.lines) {
    const qty = new Prisma.Decimal(line.quantity);
    const price = new Prisma.Decimal(line.unitPrice);
    const rate = new Prisma.Decimal(forceZeroTaxEarly ? "0" : (line.taxRate ?? "0"));
    invoiceTotal = invoiceTotal.plus(
      resolveInvoiceLineMoney({
        quantity: qty,
        unitPrice: price,
        taxRate: rate,
        discountPct: parseDiscountPct(line.discountPct),
        pricesIncludeTax: pricesIncludeTaxEarly,
      }).lineTotal,
    );
  }
  const estimatedFx = computeDocumentFxAmounts(
    input.currency ?? "ARS",
    invoiceTotal,
    input.fxRate ? new Prisma.Decimal(input.fxRate) : null,
  );
  if (projectId && !input.purchaseOrderId) {
    const settings = await getCompanyProcurementSettingsForProject(projectId, ctx);
    assertProjectApDirectSpendAllowed(settings, estimatedFx.amountArs, ctx);
  }

  await assertSupplierInvoiceLinesWbs(projectId, input.lines, ctx.tenantId);
  await assertSupplierInvoiceLinesPoLink(
    projectId,
    input.purchaseOrderId,
    input.lines,
    ctx.tenantId,
  );
  await assertSupplierInvoiceLinesApu(projectId, input.lines, ctx.tenantId);
  const lineCostTypes = await resolveInvoiceLineCostTypes(input.lines, ctx.tenantId);

  const companyId = await resolveCompanyIdForAp(projectId, ctx);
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

  const replay = await withIdempotentCreate({
    findExisting: async () => {
      const existing = await loadApExpenseReplay(ctx, idempotencyKey, input.payNow);
      if (existing && existing.outcome.companyId !== companyId) {
        throw new ServiceError("CONFLICT", "Esta operación ya se registró en otra empresa");
      }
      return existing;
    },
    payloadsMatch: (existing) => registerApExpenseReplayMatches(existing, input),
    create: async () => {
      let createdOutcome!: ApExpenseOutcome;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          createdOutcome = await prisma.$transaction(async (tx) => {
            if (projectId) await lockProjectForOperationalMutation(tx, projectId, ctx);
            await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
            await assertApTransactionModules(tx, ctx, Boolean(input.payNow));
            const scope = { tenantId: ctx.tenantId, companyId, projectId, supplierContactId: input.supplierContactId,
              purchaseOrderId: input.purchaseOrderId, currency: input.currency ?? "ARS" };
            await assertApInvoiceParents(scope, tx);
            await assertApPayeeInTransaction(tx, input.supplierContactId, ctx.tenantId, Boolean(input.purchaseOrderId));
            await assertInvoicePurchaseOrderScope(scope, tx);
            await assertSupplierInvoiceLinesWbs(projectId, input.lines, ctx.tenantId, tx);
            await assertSupplierInvoiceLinesApu(projectId, input.lines, ctx.tenantId, tx);
            await assertSupplierInvoiceLinesPoLink(projectId, input.purchaseOrderId, input.lines, ctx.tenantId, tx);
            await assertRemainingSharedCoverage(tx, scope, input.lines);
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
                fxRate: input.fxRate ? new Prisma.Decimal(input.fxRate) : new Prisma.Decimal(1),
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
              const settings = await getCompanyProcurementSettingsForProject(projectId, ctx);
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
              { after: { number, issued: true, paid: Boolean(paymentId),
                ...(input.payNow && !paymentId ? { coveredPaymentKey: requireIdempotencyKey(input.payNow.idempotencyKey), coveredPaymentFingerprint: advanceCoveredPaymentFingerprint(input.payNow) } : {}) }, tx },
            );

            if (paymentId) {
              await auditAp(
                ctx,
                "payment.confirmed",
                "Payment",
                paymentId,
                { companyId, projectId },
                { after: { number, payableId: payable.id }, tx },
              );
            }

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

      const row = await loadApExpenseReplay(ctx, idempotencyKey, input.payNow);
      if (!row) {
        throw new ServiceError("CONFLICT", "No se pudo recargar la factura registrada");
      }
      if (createdOutcome.paymentId && !row.outcome.paymentId) {
        row.outcome.paymentId = createdOutcome.paymentId;
        row.outcome.movementId = createdOutcome.movementId;
        row.outcome.payAccountId = createdOutcome.payAccountId;
      }
      return row;
    },
  });

  const outcome = replay.outcome;

  await ensureDraftJournalFromSupplierInvoice(outcome.invoiceId, ctx);
  await ensureDraftJournalsFromInvoiceAdvances(outcome.invoiceId, ctx);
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
