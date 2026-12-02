import { randomUUID } from "crypto";
import { Prisma, prisma } from "@bloqer/database";
import { can, hasCompanyFinanceRole } from "@bloqer/domain";
import type { z } from "zod";
import {
  addBankStatementLineSchema,
  createBankReconciliationSchema,
  createMovementFromStatementLineSchema,
  importBankStatementCsvSchema,
  importBankStatementOfxSchema,
  matchBankReconciliationSchema,
  reopenBankReconciliationSchema,
} from "@bloqer/validators";
import type {
  AddBankStatementLineInput,
  CreateBankReconciliationInput,
  CreateMovementFromStatementLineInput,
  ImportBankStatementCsvInput,
  ImportBankStatementOfxInput,
  MatchBankReconciliationInput,
  ReopenBankReconciliationInput,
} from "@bloqer/validators";
import { auditTreasury } from "./treasury-audit";
import { parseBankStatementCsv, type ParsedBankStatementCsvLine } from "./bank-statement-csv-parser";
import { parseBankStatementOfx } from "./bank-statement-ofx-parser";
import { getAccountBalance, getAccountBalanceAsOf } from "./balance.service";
import { canViewCompanyTreasury } from "../finance/finance-access";
import { serializeMoneyDecimal, toMoneyDecimal } from "../finance/money-decimal";
import { resolvePagination } from "../finance/pagination";
import { ensureDraftJournalFromTreasuryMovement } from "../accounting/accounting-auto-draft.service";
import {
  assertJournalAllowsOperationalCancel,
  cancelDraftJournalOnOperationalCancel,
} from "../accounting/accounting-cancel-sync.service";
import { assertTenantModuleEnabled } from "../tenant-modules/tenant-module.service";
import { assertTreasuryTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { ServiceContext, ServiceError } from "../types";
import { assertOptimisticRowUpdate } from "../finance/optimistic-lock";
import {
  assertTreasuryAccountCanReverse,
  assertTreasuryPeriodsOpenUnderCompanyLocks,
  lockTreasuryAccountRow,
} from "./treasury-write-locks";
import { computeTreasuryFxSnapshot } from "./treasury-fx";
import { bankReconciliationDateWhere } from "./reconciliation-movement-date";
import {
  humanizeCashMovementDescription,
  loadCashSourceMeta,
} from "../treasury-reports/cash-source-meta";

type TxClient = Omit<
  typeof prisma,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;

function parseReconciliationInput<S extends z.ZodTypeAny>(schema: S, raw: unknown): z.infer<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ServiceError("VALIDATION", parsed.error.issues[0]?.message ?? "Conciliación inválida");
  }
  return parsed.data;
}

function reconciliationScope(tenantId: string): Prisma.BankReconciliationWhereInput {
  return { tenantId, account: { tenantId }, OR: [{ companyId: null }, { company: { tenantId } }] };
}

function assertCanEditBankReconciliation(roles: ServiceContext["roles"]): void {
  if (!hasCompanyFinanceRole(roles) || !can(roles, "EDIT", "BANK_RECONCILIATION")) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para editar conciliaciones bancarias");
  }
}

function assertCanViewBankReconciliation(roles: ServiceContext["roles"]): void {
  if (!canViewCompanyTreasury(roles) || !can(roles, "VIEW", "BANK_RECONCILIATION")) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para ver conciliaciones bancarias");
  }
}

async function assertBankReconciliationModules(ctx: ServiceContext): Promise<void> {
  await assertTreasuryTenantModule(ctx);
  await assertTenantModuleEnabled(ctx, "BANK_RECONCILIATION");
}

function movementMatchesDirection(
  movementType: string,
  direction: "CREDIT" | "DEBIT",
): boolean {
  const isInflow = movementType === "INFLOW" || movementType === "TRANSFER_IN";
  return direction === "CREDIT" ? isInflow : !isInflow;
}

async function loadSessionOrThrow(id: string, ctx: ServiceContext, tx: TxClient = prisma) {
  const session = await tx.bankReconciliation.findFirst({
    where: { id, ...reconciliationScope(ctx.tenantId) },
    include: {
      account: { select: { id: true, name: true, currency: true, companyId: true } },
      lines: {
        orderBy: [{ lineDate: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
        include: {
          match: {
            include: {
              accountMovement: {
                select: {
                  id: true,
                  tenantId: true,
                  accountId: true,
                  companyId: true,
                  currency: true,
                  movementDate: true,
                  valueDate: true,
                  type: true,
                  amount: true,
                  description: true,
                  status: true,
                  sourceType: true,
                  sourceId: true,
                },
              },
            },
          },
        },
      },
    },
  });
  if (!session) throw new ServiceError("NOT_FOUND", "Conciliación no encontrada");
  if (
    session.currency !== session.account.currency ||
    (session.companyId != null && session.companyId !== session.account.companyId) ||
    session.lines.some(line => line.tenantId !== ctx.tenantId || (
      line.match && (
        line.match.tenantId !== ctx.tenantId ||
        line.match.reconciliationId !== session.id ||
        line.match.accountMovement.tenantId !== ctx.tenantId ||
        line.match.accountMovement.accountId !== session.accountId ||
        line.match.accountMovement.currency !== session.currency ||
        line.match.accountMovement.status !== "RECONCILED"
      )
    ))
  ) {
    throw new ServiceError("CONFLICT", "Hay datos inconsistentes en la conciliación.");
  }
  return session;
}

type SourceMovement = { sourceType: string; sourceId: string | null; companyId: string | null };
type ReconciliationSourceMeta = Awaited<ReturnType<typeof loadCashSourceMeta>>;
type LoadedSession = Awaited<ReturnType<typeof loadSessionOrThrow>>;

function settlementReferenceFor(movement: SourceMovement, meta: ReconciliationSourceMeta) {
  if (!movement.sourceId) return null;
  const { byPaymentId, byCollectionId } = meta.settlementRefs;
  const source = movement.sourceType === "PAYMENT" ? byPaymentId.get(movement.sourceId)
    : movement.sourceType === "COLLECTION" ? byCollectionId.get(movement.sourceId) : undefined;
  if (!source || (movement.companyId !== null && source.companyId !== movement.companyId)) return null;
  return source.reference?.trim() || null;
}

function serializeSession(
  session: Awaited<ReturnType<typeof loadSessionOrThrow>>,
  meta: ReconciliationSourceMeta,
) {
  const lineViews = session.lines.map((line) => ({
    id: line.id,
    lineDate: line.lineDate,
    description: line.description,
    amount: serializeMoneyDecimal(line.amount),
    direction: line.direction,
    reference: line.reference,
    sortOrder: line.sortOrder,
    match: line.match
      ? {
          id: line.match.id,
          accountMovementId: line.match.accountMovementId,
          matchedAt: line.match.matchedAt,
          movement: {
            id: line.match.accountMovement.id,
            movementDate: line.match.accountMovement.movementDate,
            valueDate: line.match.accountMovement.valueDate,
            type: line.match.accountMovement.type,
            amount: serializeMoneyDecimal(line.match.accountMovement.amount),
            description: humanizeCashMovementDescription(
              line.match.accountMovement.description,
              line.match.accountMovement.sourceType,
              line.match.accountMovement.sourceId,
              meta.documentRefs,
            ),
            settlementReference: settlementReferenceFor(line.match.accountMovement, meta),
            status: line.match.accountMovement.status,
          },
        }
      : null,
  }));

  const credits = session.lines
    .filter((l) => l.direction === "CREDIT")
    .reduce((s, l) => s.plus(l.amount), new Prisma.Decimal(0));
  const debits = session.lines
    .filter((l) => l.direction === "DEBIT")
    .reduce((s, l) => s.plus(l.amount), new Prisma.Decimal(0));
  const impliedClosing = session.openingBalance.plus(credits).minus(debits);
  const unmatchedLines = lineViews.filter((l) => !l.match).length;

  return {
    id: session.id,
    accountId: session.accountId,
    accountName: session.account.name,
    companyId: session.companyId,
    periodStart: session.periodStart,
    periodEnd: session.periodEnd,
    currency: session.currency,
    openingBalance: serializeMoneyDecimal(session.openingBalance),
    closingBalance: serializeMoneyDecimal(session.closingBalance),
    impliedClosingBalance: serializeMoneyDecimal(impliedClosing),
    statementBalances: serializeMoneyDecimal(impliedClosing) === serializeMoneyDecimal(session.closingBalance),
    unmatchedLines,
    status: session.status,
    notes: session.notes,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    lines: lineViews,
  };
}

function loadReconciliationSourceMeta(
  tenantId: string,
  account: LoadedSession["account"],
  movements: (SourceMovement | undefined)[],
) {
  const paymentIds: string[] = [];
  const collectionIds: string[] = [];
  for (const m of movements) {
    if (!m?.sourceId) continue;
    if (m.sourceType === "PAYMENT") paymentIds.push(m.sourceId);
    if (m.sourceType === "COLLECTION") collectionIds.push(m.sourceId);
  }
  return loadCashSourceMeta(tenantId, paymentIds, collectionIds, account);
}

function sourceMetaForSession(session: LoadedSession) {
  return loadReconciliationSourceMeta(session.tenantId, session.account, session.lines.map(line => line.match?.accountMovement));
}

export type BankReconciliationView = ReturnType<typeof serializeSession> & {
  systemClosingBalance: string;
  bankClosingDifference: string;
};

export async function getBankReconciliationById(
  id: string,
  ctx: ServiceContext,
): Promise<BankReconciliationView> {
  await assertBankReconciliationModules(ctx);
  assertCanViewBankReconciliation(ctx.roles);
  const session = await loadSessionOrThrow(id, ctx);
  const endExclusive = new Date(session.periodEnd);
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
  const [meta, systemClosingBalance] = await Promise.all([
    sourceMetaForSession(session),
    getAccountBalanceAsOf(session.accountId, { beforeDate: endExclusive, dateBasis: "value" }),
  ]);
  return {
    ...serializeSession(session, meta),
    systemClosingBalance: serializeMoneyDecimal(systemClosingBalance),
    bankClosingDifference: serializeMoneyDecimal(session.closingBalance.minus(systemClosingBalance)),
  };
}

export type BankReconciliationListItem = ReturnType<typeof serializeSession> & {
  /** CONFIRMED movements in the period still not RECONCILED; null when session is CANCELLED. */
  unreconciledMovementCount: number | null;
};

export async function listBankReconciliations(
  ctx: ServiceContext,
  filters?: {
    accountId?: string;
    status?: "DRAFT" | "IN_PROGRESS" | "CLOSED" | "CANCELLED";
    page?: number;
    pageSize?: number;
  },
): Promise<{ data: BankReconciliationListItem[]; total: number }> {
  await assertBankReconciliationModules(ctx);
  assertCanViewBankReconciliation(ctx.roles);
  const { skip, pageSize } = resolvePagination(filters);

  const where: Prisma.BankReconciliationWhereInput = {
    ...reconciliationScope(ctx.tenantId),
    ...(filters?.accountId ? { accountId: filters.accountId } : {}),
    ...(filters?.status ? { status: filters.status } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.bankReconciliation.findMany({
      where,
      orderBy: [{ periodEnd: "desc" }, { createdAt: "desc" }],
      skip,
      take: pageSize,
      select: { id: true },
    }),
    prisma.bankReconciliation.count({ where }),
  ]);

  const data: BankReconciliationListItem[] = [];
  for (const row of rows) {
    const session = await loadSessionOrThrow(row.id, ctx);
    const view = serializeSession(session, await sourceMetaForSession(session));
    let unreconciledMovementCount: number | null = null;
    if (view.status !== "CANCELLED") {
      unreconciledMovementCount = await prisma.accountMovement.count({
        where: {
          tenantId: ctx.tenantId,
          accountId: view.accountId,
          status: "CONFIRMED",
          ...bankReconciliationDateWhere(view.periodStart, view.periodEnd),
        },
      });
    }
    data.push({ ...view, unreconciledMovementCount });
  }
  return { data, total };
}

export async function listCandidateMovementsForReconciliation(
  reconciliationId: string,
  ctx: ServiceContext,
): Promise<
  Array<{
    id: string;
    movementDate: Date;
    valueDate: Date | null;
    type: string;
    amount: string;
    description: string;
    settlementReference: string | null;
    status: string;
  }>
> {
  await assertBankReconciliationModules(ctx);
  assertCanViewBankReconciliation(ctx.roles);
  const session = await loadSessionOrThrow(reconciliationId, ctx);

  const movements = await prisma.accountMovement.findMany({
    where: {
      tenantId: ctx.tenantId,
      accountId: session.accountId,
      currency: session.currency,
      status: "CONFIRMED",
      ...bankReconciliationDateWhere(session.periodStart, session.periodEnd),
    },
    orderBy: [{ movementDate: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      companyId: true,
      movementDate: true,
      valueDate: true,
      type: true,
      amount: true,
      description: true,
      status: true,
      sourceType: true,
      sourceId: true,
    },
  });

  const meta = await loadReconciliationSourceMeta(ctx.tenantId, session.account, movements);

  movements.sort((a, b) =>
    (a.valueDate ?? a.movementDate).getTime() - (b.valueDate ?? b.movementDate).getTime(),
  );
  return movements.map((m) => ({
    id: m.id,
    movementDate: m.movementDate,
    valueDate: m.valueDate,
    type: m.type,
    amount: serializeMoneyDecimal(m.amount),
    description: humanizeCashMovementDescription(
      m.description,
      m.sourceType,
      m.sourceId,
      meta.documentRefs,
    ),
    settlementReference: settlementReferenceFor(m, meta),
    status: m.status,
  }));
}

export async function createBankReconciliation(
  rawInput: CreateBankReconciliationInput,
  ctx: ServiceContext,
): Promise<BankReconciliationView> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);
  const input = parseReconciliationInput(createBankReconciliationSchema, rawInput);

  const periodStart = new Date(input.periodStart);
  const periodEnd = new Date(input.periodEnd);

  let created: string;
  try {
    created = await prisma.$transaction(async (tx) => {
      await lockTreasuryAccountRow(tx, input.accountId, ctx.tenantId);
      const account = await tx.treasuryAccount.findFirst({
        where: {
          id: input.accountId,
          tenantId: ctx.tenantId,
          OR: [{ companyId: null }, { company: { tenantId: ctx.tenantId } }],
        },
      });
      if (!account) throw new ServiceError("NOT_FOUND", "Cuenta de tesorería no encontrada");
      if (account.status !== "ACTIVE") {
        throw new ServiceError("CONFLICT", "La cuenta de tesorería no está activa");
      }
      // Re-check inside the txn; DB partial unique enforces one open session per account.
      const openSession = await tx.bankReconciliation.findFirst({
        where: {
          tenantId: ctx.tenantId,
          accountId: input.accountId,
          status: { in: ["DRAFT", "IN_PROGRESS"] },
        },
        select: { id: true },
      });
      if (openSession) {
        throw new ServiceError(
          "CONFLICT",
          "Ya hay una conciliación abierta para esta cuenta. Cerrala o cancelala antes de crear otra.",
        );
      }

      const overlapping = await tx.bankReconciliation.findFirst({
        where: {
          tenantId: ctx.tenantId,
          accountId: input.accountId,
          status: { not: "CANCELLED" },
          periodStart: { lte: periodEnd },
          periodEnd: { gte: periodStart },
        },
        select: { id: true, status: true },
      });
      if (overlapping) {
        throw new ServiceError(
          "CONFLICT",
          "Ya existe una conciliación (incluida cerrada) que solapa este período para la cuenta",
        );
      }

      const session = await tx.bankReconciliation.create({
        data: {
          tenantId: ctx.tenantId,
          companyId: account.companyId,
          accountId: account.id,
          periodStart,
          periodEnd,
          currency: account.currency,
          openingBalance: toMoneyDecimal(input.openingBalance),
          closingBalance: toMoneyDecimal(input.closingBalance),
          notes: input.notes ?? null,
          status: "DRAFT",
          createdBy: ctx.actorUserId,
          updatedBy: ctx.actorUserId,
        },
      });

      await auditTreasury(
        ctx,
        "bank_reconciliation.created",
        "BankReconciliation",
        session.id,
        { companyId: account.companyId },
        {
          after: {
            accountId: account.id,
            periodStart: input.periodStart,
            periodEnd: input.periodEnd,
            status: "DRAFT",
          },
          tx,
        },
      );

      return session.id;
    }, { timeout: 30_000 });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new ServiceError(
        "CONFLICT",
        "Ya hay una conciliación abierta para esta cuenta. Cerrala o cancelala antes de crear otra.",
      );
    }
    throw err;
  }

  return getBankReconciliationById(created, ctx);
}

export async function startBankReconciliation(
  id: string,
  ctx: ServiceContext,
): Promise<BankReconciliationView> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);

  await prisma.$transaction(async (tx) => {
    const session = await tx.bankReconciliation.findFirst({
      where: { id, ...reconciliationScope(ctx.tenantId) },
    });
    if (!session) throw new ServiceError("NOT_FOUND", "Conciliación no encontrada");
    if (session.tenantId !== ctx.tenantId) {
      throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
    }
    if (session.status !== "DRAFT") {
      throw new ServiceError("CONFLICT", "Solo se puede iniciar una conciliación en borrador");
    }
    const flipped = await tx.bankReconciliation.updateMany({
      where: { id, tenantId: ctx.tenantId, status: "DRAFT" },
      data: { status: "IN_PROGRESS", updatedBy: ctx.actorUserId },
    });
    assertOptimisticRowUpdate(
      flipped.count,
      "La conciliación ya no está en borrador. Recargá e intentá de nuevo.",
    );
    await auditTreasury(
      ctx,
      "bank_reconciliation.started",
      "BankReconciliation",
      id,
      { companyId: session.companyId },
      { after: { status: "IN_PROGRESS" }, tx },
    );
  });

  return getBankReconciliationById(id, ctx);
}

export async function addBankStatementLine(
  rawInput: AddBankStatementLineInput,
  ctx: ServiceContext,
): Promise<BankReconciliationView> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);
  const input = parseReconciliationInput(addBankStatementLineSchema, rawInput);

  await prisma.$transaction(async (tx) => {
    const session = await ensureInProgress(tx, input.reconciliationId, ctx);
    const lineDate = new Date(input.lineDate);
    if (lineDate < session.periodStart || lineDate > session.periodEnd) {
      throw new ServiceError(
        "VALIDATION",
        "La fecha de la línea debe estar dentro del período de la conciliación",
      );
    }

    const maxSort = await tx.bankStatementLine.aggregate({
      where: { reconciliationId: session.id, tenantId: ctx.tenantId },
      _max: { sortOrder: true },
    });

    await tx.bankStatementLine.create({
      data: {
        tenantId: ctx.tenantId,
        reconciliationId: session.id,
        lineDate,
        description: input.description,
        amount: toMoneyDecimal(input.amount),
        direction: input.direction,
        reference: input.reference ?? null,
        sortOrder: (maxSort._max.sortOrder ?? -1) + 1,
      },
    });

    await tx.bankReconciliation.update({
      where: { id: session.id },
      data: { updatedBy: ctx.actorUserId },
    });
  });

  return getBankReconciliationById(input.reconciliationId, ctx);
}

/** Bulk-add extract lines from Bloqer CSV ([D-076]). Skips rows outside the session period. */
export async function importBankStatementLinesFromCsv(
  rawInput: ImportBankStatementCsvInput,
  ctx: ServiceContext,
): Promise<
  BankReconciliationView & {
    importedCount: number;
    skippedOutOfPeriod: number;
    skippedDuplicates: number;
  }
> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);
  const input = parseReconciliationInput(importBankStatementCsvSchema, rawInput);
  const parsed = parseBankStatementCsv(input.csvText);
  if (!parsed.ok) {
    throw new ServiceError("VALIDATION", parsed.error);
  }
  return importParsedBankStatementLines({
    reconciliationId: input.reconciliationId,
    lines: parsed.lines,
    auditAction: "bank_reconciliation.csv_imported",
    formatLabel: "D-076",
    ctx,
  });
}

/** Bulk-add extract lines from OFX/QFX ([D-079]). Skips rows outside the session period. */
export async function importBankStatementLinesFromOfx(
  rawInput: ImportBankStatementOfxInput,
  ctx: ServiceContext,
): Promise<
  BankReconciliationView & {
    importedCount: number;
    skippedOutOfPeriod: number;
    skippedDuplicates: number;
  }
> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);
  const input = parseReconciliationInput(importBankStatementOfxSchema, rawInput);
  const parsed = parseBankStatementOfx(input.ofxText);
  if (!parsed.ok) {
    throw new ServiceError("VALIDATION", parsed.error);
  }
  return importParsedBankStatementLines({
    reconciliationId: input.reconciliationId,
    lines: parsed.lines,
    declaredCurrencies: parsed.declaredCurrencies,
    auditAction: "bank_reconciliation.ofx_imported",
    formatLabel: "D-079",
    ctx,
  });
}

async function importParsedBankStatementLines(params: {
  reconciliationId: string;
  lines: ParsedBankStatementCsvLine[];
  declaredCurrencies?: readonly string[];
  auditAction: string;
  formatLabel: string;
  ctx: ServiceContext;
}): Promise<
  BankReconciliationView & {
    importedCount: number;
    skippedOutOfPeriod: number;
    skippedDuplicates: number;
  }
> {
  const { reconciliationId, lines, declaredCurrencies, auditAction, formatLabel, ctx } = params;

  let importedCount = 0;
  let skippedOutOfPeriod = 0;
  let skippedDuplicates = 0;

  await prisma.$transaction(async (tx) => {
    const session = await ensureInProgress(tx, reconciliationId, ctx);
    const incompatibleCurrency = declaredCurrencies?.find((currency) => currency !== session.currency.trim().toUpperCase());
    if (incompatibleCurrency) {
      throw new ServiceError(
        "VALIDATION",
        `El extracto OFX/QFX declara ${incompatibleCurrency} y la cuenta está en ${session.currency}. Elegí un extracto de la misma moneda.`,
      );
    }

    const maxSort = await tx.bankStatementLine.aggregate({
      where: { reconciliationId: session.id, tenantId: ctx.tenantId },
      _max: { sortOrder: true },
    });
    let sortOrder = (maxSort._max.sortOrder ?? -1) + 1;

    const inPeriod = lines.filter((line) => {
      const d = new Date(`${line.lineDate}T00:00:00.000Z`);
      return d >= session.periodStart && d <= session.periodEnd;
    });
    skippedOutOfPeriod = lines.length - inPeriod.length;

    if (inPeriod.length === 0) {
      throw new ServiceError(
        "VALIDATION",
        skippedOutOfPeriod > 0
          ? "Todas las filas están fuera del período de la conciliación"
          : "No hay filas para importar",
      );
    }

    // Dedupe by FITID/reference when present (re-import same file).
    const refs = [
      ...new Set(
        inPeriod
          .map((l) => l.reference?.trim())
          .filter((r): r is string => !!r && r.length > 0),
      ),
    ];
    const existingRefs = new Set<string>();
    if (refs.length > 0) {
      const existing = await tx.bankStatementLine.findMany({
        where: { reconciliationId: session.id, tenantId: ctx.tenantId, reference: { in: refs } },
        select: { reference: true },
      });
      for (const row of existing) {
        if (row.reference) existingRefs.add(row.reference);
      }
    }

    const seenInBatch = new Set<string>();
    const toInsert = inPeriod.filter((line) => {
      const ref = line.reference?.trim();
      if (!ref) return true;
      if (existingRefs.has(ref) || seenInBatch.has(ref)) {
        skippedDuplicates += 1;
        return false;
      }
      seenInBatch.add(ref);
      return true;
    });

    if (toInsert.length === 0) {
      throw new ServiceError(
        "VALIDATION",
        skippedDuplicates > 0
          ? "Todas las filas ya estaban importadas (referencia duplicada)"
          : "No hay filas para importar",
      );
    }

    await tx.bankStatementLine.createMany({
      data: toInsert.map((line) => ({
        tenantId: ctx.tenantId,
        reconciliationId: session.id,
        lineDate: new Date(`${line.lineDate}T00:00:00.000Z`),
        description: line.description,
        amount: toMoneyDecimal(line.amount),
        direction: line.direction,
        reference: line.reference,
        sortOrder: sortOrder++,
      })),
    });
    importedCount = toInsert.length;

    await tx.bankReconciliation.update({
      where: { id: session.id },
      data: { updatedBy: ctx.actorUserId },
    });

    await auditTreasury(
      ctx,
      auditAction,
      "BankReconciliation",
      session.id,
      { companyId: session.companyId },
      {
        after: { importedCount, skippedOutOfPeriod, skippedDuplicates, format: formatLabel },
        tx,
      },
    );
  });

  const view = await getBankReconciliationById(reconciliationId, ctx);
  return { ...view, importedCount, skippedOutOfPeriod, skippedDuplicates };
}

/**
 * Creates a CONFIRMED treasury movement from an unmatched statement line and matches it
 * (bank debit/credit not yet in Bloqer — [BANK_RECONCILIATION.md] §8 / §13).
 */
export async function createMovementFromStatementLine(
  rawInput: CreateMovementFromStatementLineInput,
  ctx: ServiceContext,
): Promise<BankReconciliationView> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);
  const input = parseReconciliationInput(createMovementFromStatementLineSchema, rawInput);

  const movementId = randomUUID();

  await prisma.$transaction(async (tx) => {
    const session = await ensureInProgress(tx, input.reconciliationId, ctx);

    const line = await tx.bankStatementLine.findFirst({
      where: { id: input.statementLineId, tenantId: ctx.tenantId, reconciliationId: session.id },
      include: { match: true },
    });
    if (!line) {
      throw new ServiceError("NOT_FOUND", "Línea de extracto no encontrada en esta sesión");
    }
    if (line.match) {
      throw new ServiceError("CONFLICT", "La línea ya está emparejada");
    }
    if (line.lineDate < session.periodStart || line.lineDate > session.periodEnd) {
      throw new ServiceError("VALIDATION", "La línea está fuera del período de la conciliación");
    }

    const companyId = session.companyId ?? session.account.companyId ?? ctx.companyId;
    if (!companyId) {
      throw new ServiceError(
        "VALIDATION",
        "El movimiento requiere una empresa en la cuenta o en el contexto activo (el período cerrado no se puede omitir)",
      );
    }
    await assertTreasuryPeriodsOpenUnderCompanyLocks(tx, ctx.tenantId, [
      { companyId, date: line.lineDate },
    ]);
    await lockTreasuryAccountRow(tx, session.accountId, ctx.tenantId);
    const account = await tx.treasuryAccount.findFirst({
      where: { id: session.accountId, tenantId: ctx.tenantId },
    });
    if (!account) throw new ServiceError("NOT_FOUND", "Cuenta de tesorería no encontrada");
    if (account.status !== "ACTIVE") {
      throw new ServiceError("CONFLICT", "La cuenta de tesorería no está activa");
    }
    if (account.currency !== session.currency || account.companyId !== session.account.companyId) {
      throw new ServiceError("CONFLICT", "La cuenta cambió desde que se abrió la conciliación.");
    }
    const existing = await tx.accountMovement.findFirst({
      where: {
        tenantId: ctx.tenantId,
        accountId: account.id,
        sourceType: "MANUAL_ADJUSTMENT",
        sourceId: line.id,
        status: { in: ["CONFIRMED", "RECONCILED"] },
      },
      select: { id: true },
    });
    if (existing) {
      throw new ServiceError("CONFLICT", "Esta línea ya tiene un movimiento registrado. Emparejala con el movimiento existente.");
    }

    const amount = toMoneyDecimal(line.amount);
    if (amount.lessThanOrEqualTo(0)) {
      throw new ServiceError("VALIDATION", "El monto de la línea debe ser mayor a 0");
    }
    const movementType = line.direction === "CREDIT" ? "INFLOW" : "OUTFLOW";
    const fx = computeTreasuryFxSnapshot(account.currency, amount, input.fxRate);

    if (movementType === "OUTFLOW") {
      const balance = await getAccountBalance(account.id, tx);
      if (amount.greaterThan(balance)) {
        throw new ServiceError(
          "CONFLICT",
          `Saldo insuficiente en la cuenta. Disponible: ${serializeMoneyDecimal(balance)} ${account.currency}.`,
        );
      }
    }

    const description = line.description.startsWith("Conciliación:")
      ? line.description
      : `Conciliación: ${line.description}`;

    await tx.accountMovement.create({
      data: {
        id: movementId,
        tenantId: ctx.tenantId,
        companyId,
        accountId: account.id,
        movementDate: line.lineDate,
        type: movementType,
        sourceType: "MANUAL_ADJUSTMENT",
        sourceId: line.id,
        currency: account.currency,
        amount,
        ...fx,
        description,
        externalInvoiceRef: line.reference,
        status: "CONFIRMED",
        createdBy: ctx.actorUserId,
      },
    });

    await auditTreasury(
      ctx,
      "account_movement.confirmed",
      "AccountMovement",
      movementId,
      { companyId },
      {
        after: {
          type: movementType,
          sourceType: "MANUAL_ADJUSTMENT",
          amount: serializeMoneyDecimal(amount),
          fxRate: fx.fxRate.toFixed(6),
          amountArs: serializeMoneyDecimal(fx.amountArs),
          reconciliationId: session.id,
          statementLineId: line.id,
        },
        tx,
      },
    );

    // Match in the same transaction so we never leave an unmatched CONFIRMED adjustment.
    await tx.bankReconciliationMatch.create({
      data: {
        tenantId: ctx.tenantId,
        reconciliationId: session.id,
        statementLineId: line.id,
        accountMovementId: movementId,
        matchedBy: ctx.actorUserId,
      },
    });
    await markMovementReconciled(tx, movementId, ctx.tenantId);
    await tx.bankReconciliation.update({
      where: { id: session.id },
      data: { updatedBy: ctx.actorUserId },
    });
    await auditTreasury(
      ctx,
      "account_movement.reconciled",
      "AccountMovement",
      movementId,
      { companyId: session.companyId },
      {
        after: {
          status: "RECONCILED",
          reconciliationId: session.id,
          statementLineId: line.id,
        },
        tx,
      },
    );
  }, { timeout: 30_000 });

  await ensureDraftJournalFromTreasuryMovement(movementId, ctx);

  return getBankReconciliationById(input.reconciliationId, ctx);
}

export async function removeBankStatementLine(
  lineId: string,
  ctx: ServiceContext,
): Promise<BankReconciliationView> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);

  const preview = await prisma.bankStatementLine.findFirst({
    where: { id: lineId, tenantId: ctx.tenantId, reconciliation: reconciliationScope(ctx.tenantId) },
    select: { reconciliationId: true },
  });
  if (!preview) throw new ServiceError("NOT_FOUND", "Línea de extracto no encontrada");

  await prisma.$transaction(async (tx) => {
    const session = await ensureInProgress(tx, preview.reconciliationId, ctx);
    const line = await tx.bankStatementLine.findFirst({
      where: { id: lineId, tenantId: ctx.tenantId, reconciliationId: session.id },
      include: { match: { include: matchInclude } },
    });
    if (!line) throw new ServiceError("NOT_FOUND", "Línea de extracto no encontrada");
    if (line.match) assertReconciliationMatch(session, line.match);

    // Resolve the adjustment only after the session lock. A simultaneous create can
    // have matched this line between the request and the lock.
    const adjustments = await tx.accountMovement.findMany({
      where: {
        tenantId: ctx.tenantId,
        sourceType: "MANUAL_ADJUSTMENT",
        sourceId: lineId,
        status: { in: ["CONFIRMED", "RECONCILED"] },
      },
    });
    if (adjustments.some(m => m.accountId !== session.accountId || m.currency !== session.currency ||
        (m.status === "RECONCILED" && m.id !== line.match?.accountMovementId))) {
      throw new ServiceError(
        "CONFLICT",
        "Hay un movimiento conciliado o inconsistente ligado a esta línea. Revisá el emparejamiento antes de borrarla.",
      );
    }

    const matchedMovement = line.match?.accountMovement;
    await assertTreasuryPeriodsOpenUnderCompanyLocks(tx, ctx.tenantId, [
      ...adjustments.map(m => ({ companyId: m.companyId, date: m.movementDate })),
      ...(matchedMovement ? [{ companyId: matchedMovement.companyId, date: matchedMovement.movementDate }] : []),
    ]);
    const journalSources = adjustments.flatMap(m => {
      const companyId = m.companyId ?? session.account.companyId;
      if (!companyId || (m.type !== "INFLOW" && m.type !== "OUTFLOW")) return [];
      return [{
        companyId,
        sourceType: m.type === "INFLOW" ? "TREASURY_INFLOW" as const : "TREASURY_OUTFLOW" as const,
        sourceId: m.id,
        sourceLabel: "el movimiento de conciliación",
        enforceCompanyScope: false,
      }];
    });
    for (const source of journalSources) await assertJournalAllowsOperationalCancel(ctx, source, tx);
    if (adjustments.length > 0) await assertTreasuryAccountCanReverse(tx, session.accountId, ctx.tenantId);

    if (line.match) await applyUnmatch(tx, session, line.match, ctx);
    for (const movement of adjustments) {
      const cancelled = await tx.accountMovement.updateMany({
        where: { id: movement.id, tenantId: ctx.tenantId, status: "CONFIRMED" },
        data: { status: "CANCELLED" },
      });
      assertOptimisticRowUpdate(cancelled.count, "El movimiento de conciliación cambió de estado. Recargá e intentá de nuevo.");
      await auditTreasury(
        ctx, "account_movement.cancelled", "AccountMovement", movement.id, { companyId: movement.companyId },
        { after: { status: "CANCELLED", reconciliationId: session.id, statementLineId: lineId }, tx },
      );
    }
    for (const source of journalSources) await cancelDraftJournalOnOperationalCancel(ctx, source, tx);
    await tx.bankStatementLine.delete({ where: { id: lineId } });
    await tx.bankReconciliation.update({
      where: { id: session.id },
      data: { updatedBy: ctx.actorUserId },
    });
  }, { timeout: 30_000 });

  return getBankReconciliationById(preview.reconciliationId, ctx);
}


async function lockBankReconciliationSession(
  tx: TxClient,
  sessionId: string,
  tenantId: string,
): Promise<void> {
  // Tenant-scoped lock: avoid locking another tenant's row if the id is known.
  await tx.$queryRaw`
    SELECT id FROM bank_reconciliations
    WHERE id = ${sessionId} AND "tenantId" = ${tenantId}
    FOR UPDATE
  `;
}

async function ensureInProgress(tx: TxClient, sessionId: string, ctx: ServiceContext) {
  // Row lock serializes match/close/cancel/unmatch/remove against the same session.
  await lockBankReconciliationSession(tx, sessionId, ctx.tenantId);

  const session = await tx.bankReconciliation.findFirst({
    where: { id: sessionId, ...reconciliationScope(ctx.tenantId) },
    include: { account: { select: { companyId: true, currency: true } } },
  });
  if (!session) throw new ServiceError("NOT_FOUND", "Conciliación no encontrada");
  if (session.currency !== session.account.currency || (session.companyId != null && session.companyId !== session.account.companyId)) {
    throw new ServiceError("CONFLICT", "Hay datos inconsistentes en la cuenta de esta conciliación.");
  }
  if (session.status === "DRAFT") {
    const flipped = await tx.bankReconciliation.updateMany({
      where: { id: sessionId, tenantId: ctx.tenantId, status: "DRAFT" },
      data: { status: "IN_PROGRESS", updatedBy: ctx.actorUserId },
    });
    assertOptimisticRowUpdate(
      flipped.count,
      "La conciliación ya no está en borrador. Recargá e intentá de nuevo.",
    );
    await auditTreasury(
      ctx,
      "bank_reconciliation.started",
      "BankReconciliation",
      sessionId,
      { companyId: session.companyId },
      { after: { status: "IN_PROGRESS" }, tx },
    );
    return { ...session, status: "IN_PROGRESS" as const };
  }
  if (session.status !== "IN_PROGRESS") {
    throw new ServiceError("CONFLICT", "La conciliación no admite emparejamientos en este estado");
  }
  return session;
}

async function markMovementReconciled(
  tx: TxClient,
  movementId: string,
  tenantId: string,
  conflictMessage = "El movimiento ya no está confirmado. Recargá e intentá de nuevo.",
): Promise<void> {
  const flipped = await tx.accountMovement.updateMany({
    where: { id: movementId, tenantId, status: "CONFIRMED" },
    data: { status: "RECONCILED" },
  });
  assertOptimisticRowUpdate(flipped.count, conflictMessage);
}

const matchInclude = {
  statementLine: { select: { reconciliationId: true, tenantId: true } },
  accountMovement: {
    select: { accountId: true, tenantId: true, companyId: true, movementDate: true, currency: true },
  },
} as const;
type ReconciliationMatch = Prisma.BankReconciliationMatchGetPayload<{ include: typeof matchInclude }>;
type MatchSession = Pick<Awaited<ReturnType<typeof ensureInProgress>>, "id" | "tenantId" | "accountId" | "currency">;

function assertReconciliationMatch(session: MatchSession, match: ReconciliationMatch): void {
  if (
    match.tenantId !== session.tenantId || match.reconciliationId !== session.id ||
    match.statementLine.tenantId !== session.tenantId || match.statementLine.reconciliationId !== session.id ||
    match.accountMovement.tenantId !== session.tenantId ||
    match.accountMovement.accountId !== session.accountId || match.accountMovement.currency !== session.currency
  ) {
    throw new ServiceError("CONFLICT", "El emparejamiento no pertenece a la cuenta y sesión de la conciliación.");
  }
}

async function applyUnmatch(
  tx: TxClient,
  session: MatchSession,
  match: ReconciliationMatch,
  ctx: ServiceContext,
  reason?: "session_cancelled",
): Promise<void> {
  assertReconciliationMatch(session, match);
  const unreconciled = await tx.accountMovement.updateMany({
    where: { id: match.accountMovementId, tenantId: ctx.tenantId, status: "RECONCILED" },
    data: { status: "CONFIRMED" },
  });
  assertOptimisticRowUpdate(
    unreconciled.count,
    "El movimiento ya no está conciliado. Recargá e intentá de nuevo.",
  );
  await tx.bankReconciliationMatch.delete({ where: { id: match.id } });
  await auditTreasury(
    ctx,
    "account_movement.unreconciled",
    "AccountMovement",
    match.accountMovementId,
    { companyId: match.accountMovement.companyId },
    { after: { status: "CONFIRMED", reconciliationId: session.id, ...(reason ? { reason } : {}) }, tx },
  );
}

export async function matchBankReconciliationLine(
  rawInput: MatchBankReconciliationInput,
  ctx: ServiceContext,
): Promise<BankReconciliationView> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);
  const input = parseReconciliationInput(matchBankReconciliationSchema, rawInput);

  try {
    await prisma.$transaction(async (tx) => {
      const session = await ensureInProgress(tx, input.reconciliationId, ctx);

      const line = await tx.bankStatementLine.findFirst({
        where: { id: input.statementLineId, tenantId: ctx.tenantId, reconciliationId: session.id },
        include: { match: true },
      });
      if (!line) {
        throw new ServiceError("NOT_FOUND", "Línea de extracto no encontrada en esta sesión");
      }
      if (line.match) {
        throw new ServiceError("CONFLICT", "La línea ya está emparejada");
      }

      const movement = await tx.accountMovement.findUnique({
        where: { id: input.accountMovementId },
      });
      if (!movement) throw new ServiceError("NOT_FOUND", "Movimiento no encontrado");
      if (movement.tenantId !== ctx.tenantId) {
        throw new ServiceError("FORBIDDEN", "Cross-tenant access denied");
      }
      if (movement.accountId !== session.accountId || movement.currency !== session.currency) {
        throw new ServiceError("CONFLICT", "El movimiento no pertenece a la cuenta de la conciliación");
      }
      if (movement.status !== "CONFIRMED") {
        throw new ServiceError(
          "CONFLICT",
          "Solo se pueden conciliar movimientos confirmados (no conciliados ni cancelados)",
        );
      }
      const bankDate = movement.valueDate ?? movement.movementDate;
      if (bankDate < session.periodStart || bankDate > session.periodEnd) {
        throw new ServiceError(
          "VALIDATION",
          "El movimiento está fuera del período de la conciliación",
        );
      }
      if (!movementMatchesDirection(movement.type, line.direction)) {
        throw new ServiceError(
          "VALIDATION",
          "La dirección del extracto no coincide con el tipo de movimiento",
        );
      }
      if (serializeMoneyDecimal(movement.amount) !== serializeMoneyDecimal(line.amount)) {
        throw new ServiceError("VALIDATION", "El monto del extracto no coincide con el movimiento");
      }

      await tx.bankReconciliationMatch.create({
        data: {
          tenantId: ctx.tenantId,
          reconciliationId: session.id,
          statementLineId: line.id,
          accountMovementId: movement.id,
          matchedBy: ctx.actorUserId,
        },
      });
      await markMovementReconciled(tx, movement.id, ctx.tenantId);
      await tx.bankReconciliation.update({
        where: { id: session.id },
        data: { updatedBy: ctx.actorUserId },
      });
      await auditTreasury(
        ctx,
        "account_movement.reconciled",
        "AccountMovement",
        movement.id,
        { companyId: session.companyId },
        {
          after: {
            status: "RECONCILED",
            reconciliationId: session.id,
            statementLineId: line.id,
          },
          tx,
        },
      );
    }, { timeout: 30_000 });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new ServiceError(
        "CONFLICT",
        "Ese movimiento o línea ya fue emparejado. Recargá e intentá de nuevo.",
      );
    }
    throw err;
  }

  return getBankReconciliationById(input.reconciliationId, ctx);
}

export async function unmatchBankReconciliationLine(
  matchId: string,
  ctx: ServiceContext,
): Promise<BankReconciliationView> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);

  let reconciliationId = "";
  await prisma.$transaction(async (tx) => {
    const match = await tx.bankReconciliationMatch.findFirst({
      where: { id: matchId, tenantId: ctx.tenantId },
      select: { reconciliationId: true },
    });
    if (!match) throw new ServiceError("NOT_FOUND", "Emparejamiento no encontrado");
    reconciliationId = match.reconciliationId;
    // Same session lock as close/match — prevents CLOSED with unmatched lines.
    const session = await ensureInProgress(tx, reconciliationId, ctx);
    const freshMatch = await tx.bankReconciliationMatch.findFirst({
      where: { id: matchId, tenantId: ctx.tenantId, reconciliationId },
      include: matchInclude,
    });
    if (!freshMatch) throw new ServiceError("NOT_FOUND", "Emparejamiento no encontrado");
    assertReconciliationMatch(session, freshMatch);
    await assertTreasuryPeriodsOpenUnderCompanyLocks(tx, ctx.tenantId, [
      { companyId: freshMatch.accountMovement.companyId, date: freshMatch.accountMovement.movementDate },
    ]);
    await applyUnmatch(tx, session, freshMatch, ctx);
    await tx.bankReconciliation.update({
      where: { id: reconciliationId },
      data: { updatedBy: ctx.actorUserId },
    });
  }, { timeout: 30_000 });

  return getBankReconciliationById(reconciliationId, ctx);
}

export async function closeBankReconciliation(
  id: string,
  ctx: ServiceContext,
): Promise<BankReconciliationView> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);

  await prisma.$transaction(async (tx) => {
    await lockBankReconciliationSession(tx, id, ctx.tenantId);
    const session = await loadSessionOrThrow(id, ctx, tx);
    if (session.status !== "IN_PROGRESS") {
      throw new ServiceError("CONFLICT", "Solo se puede cerrar una conciliación en progreso");
    }
    await lockTreasuryAccountRow(tx, session.accountId, ctx.tenantId);

    const credits = session.lines
      .filter((l) => l.direction === "CREDIT")
      .reduce((s, l) => s.plus(l.amount), new Prisma.Decimal(0));
    const debits = session.lines
      .filter((l) => l.direction === "DEBIT")
      .reduce((s, l) => s.plus(l.amount), new Prisma.Decimal(0));
    const implied = session.openingBalance.plus(credits).minus(debits);
    if (serializeMoneyDecimal(implied) !== serializeMoneyDecimal(session.closingBalance)) {
      throw new ServiceError(
        "VALIDATION",
        "El extracto no cuadra: saldo inicial + créditos − débitos debe igualar el saldo final declarado",
      );
    }

    const unmatched = session.lines.filter((l) => !l.match);
    if (unmatched.length > 0) {
      throw new ServiceError(
        "VALIDATION",
        `Hay ${unmatched.length} línea(s) de extracto sin emparejar`,
      );
    }

    const openBookMovements = await tx.accountMovement.count({
      where: {
        tenantId: ctx.tenantId,
        accountId: session.accountId,
        status: "CONFIRMED",
        ...bankReconciliationDateWhere(session.periodStart, session.periodEnd),
      },
    });
    if (openBookMovements > 0) {
      throw new ServiceError(
        "VALIDATION",
        `Hay ${openBookMovements} movimiento(s) confirmado(s) sin conciliar en el período. Emparejalos o cancelalos antes de cerrar.`,
      );
    }

    const flipped = await tx.bankReconciliation.updateMany({
      where: { id, tenantId: ctx.tenantId, status: "IN_PROGRESS" },
      data: { status: "CLOSED", updatedBy: ctx.actorUserId },
    });
    assertOptimisticRowUpdate(
      flipped.count,
      "La conciliación ya no está en progreso. Recargá e intentá de nuevo.",
    );
    await auditTreasury(
      ctx,
      "bank_reconciliation.closed",
      "BankReconciliation",
      id,
      { companyId: session.companyId },
      { after: { status: "CLOSED" }, tx },
    );
  }, { timeout: 30_000 });

  return getBankReconciliationById(id, ctx);
}

/**
 * Formal reopen: CLOSED → IN_PROGRESS with mandatory reason ([D-032]/[D-080]).
 * Keeps existing matches / RECONCILED movements; editing unlocked again.
 */
export async function reopenBankReconciliation(
  rawInput: ReopenBankReconciliationInput,
  ctx: ServiceContext,
): Promise<BankReconciliationView> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);

  const input = parseReconciliationInput(reopenBankReconciliationSchema, rawInput);
  const reason = input.reason;

  try {
    await prisma.$transaction(async (tx) => {
      await lockBankReconciliationSession(tx, input.reconciliationId, ctx.tenantId);
      const session = await tx.bankReconciliation.findFirst({
        where: { id: input.reconciliationId, ...reconciliationScope(ctx.tenantId) },
      });
      if (!session) throw new ServiceError("NOT_FOUND", "Conciliación no encontrada");
      if (session.status !== "CLOSED") {
        throw new ServiceError("CONFLICT", "Solo se puede reabrir una conciliación cerrada");
      }

      const otherOpen = await tx.bankReconciliation.findFirst({
        where: {
          tenantId: ctx.tenantId,
          accountId: session.accountId,
          status: { in: ["DRAFT", "IN_PROGRESS"] },
          id: { not: session.id },
        },
        select: { id: true },
      });
      if (otherOpen) {
        throw new ServiceError(
          "CONFLICT",
          "Ya hay otra conciliación abierta para esta cuenta. Cerrala o cancelala antes de reabrir.",
        );
      }

      const flipped = await tx.bankReconciliation.updateMany({
        where: { id: session.id, tenantId: ctx.tenantId, status: "CLOSED" },
        data: { status: "IN_PROGRESS", updatedBy: ctx.actorUserId },
      });
      assertOptimisticRowUpdate(
        flipped.count,
        "La conciliación ya no está cerrada. Recargá e intentá de nuevo.",
      );

      await auditTreasury(
        ctx,
        "bank_reconciliation.reopened",
        "BankReconciliation",
        session.id,
        { companyId: session.companyId },
        {
          before: { status: "CLOSED" },
          after: { status: "IN_PROGRESS", reason },
          tx,
        },
      );
    }, { timeout: 30_000 });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new ServiceError(
        "CONFLICT",
        "Ya hay otra conciliación abierta para esta cuenta. Cerrala o cancelala antes de reabrir.",
      );
    }
    throw err;
  }

  return getBankReconciliationById(input.reconciliationId, ctx);
}

export async function cancelBankReconciliation(
  id: string,
  ctx: ServiceContext,
  opts?: { reason?: string | null },
): Promise<BankReconciliationView> {
  await assertBankReconciliationModules(ctx);
  assertCanEditBankReconciliation(ctx.roles);

  const reason = opts?.reason?.trim() || null;
  if (reason && reason.length > 1024) {
    throw new ServiceError("VALIDATION", "El motivo no puede superar los 1024 caracteres");
  }

  await prisma.$transaction(async (tx) => {
    await lockBankReconciliationSession(tx, id, ctx.tenantId);
    const session = await tx.bankReconciliation.findFirst({
      where: { id, ...reconciliationScope(ctx.tenantId) },
    });
    if (!session) throw new ServiceError("NOT_FOUND", "Conciliación no encontrada");
    if (session.status === "CANCELLED") {
      throw new ServiceError("CONFLICT", "La conciliación ya está cancelada");
    }
    if (session.status === "CLOSED" && (!reason || reason.length < 3)) {
      throw new ServiceError(
        "VALIDATION",
        "Cancelar una conciliación cerrada requiere un motivo (mín. 3 caracteres)",
      );
    }

    // Read after the session lock. All matched movements must be eligible for
    // unmatch before any status changes are committed.
    const matches = await tx.bankReconciliationMatch.findMany({
      where: { reconciliationId: id },
      include: matchInclude,
      orderBy: { accountMovementId: "asc" },
    });
    for (const match of matches) assertReconciliationMatch(session, match);
    await assertTreasuryPeriodsOpenUnderCompanyLocks(tx, ctx.tenantId, matches.map(({ accountMovement }) => ({
      companyId: accountMovement.companyId,
      date: accountMovement.movementDate,
    })));

    const flipped = await tx.bankReconciliation.updateMany({
      where: { id, tenantId: ctx.tenantId, status: session.status },
      data: { status: "CANCELLED", updatedBy: ctx.actorUserId },
    });
    assertOptimisticRowUpdate(
      flipped.count,
      "La conciliación cambió de estado. Recargá e intentá de nuevo.",
    );

    for (const match of matches) {
      await applyUnmatch(tx, session, match, ctx, "session_cancelled");
    }

    await auditTreasury(
      ctx,
      "bank_reconciliation.cancelled",
      "BankReconciliation",
      id,
      { companyId: session.companyId },
      { after: { status: "CANCELLED", reason, previousStatus: session.status }, tx },
    );
  }, { timeout: 30_000 });

  return getBankReconciliationById(id, ctx);
}
