import { Prisma, prisma } from "@bloqer/database";
import {
  saveContractMeasurementSchema,
  type SaveContractMeasurementInput,
} from "@bloqer/validators";
import { log } from "../audit/audit.service";
import { canViewContract, requireContractPermission } from "../contracts/contract-access";
import { legalDate } from "../contracts/contract-terms";
import {
  serializeMoneyDecimal as money,
  serializeRatePctDecimal as rate,
  serializeQtyDecimal as qty,
  toMoneyDecimal,
} from "../finance/money-decimal";
import { canViewJobsiteLogArea } from "../jobsite-log/jobsite-log-access";
import { assertProjectAllowsOperationalMutation } from "../project/project-operational-guard";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import {
  _lockEditableCertification,
  _recalcCertificationTotals,
} from "./certification-calc.service";
import {
  aggregateJobsiteProgress,
  certificationQtyPct,
  suggestPendingPhysicalPct,
} from "./certification-measurement-pure";
import {
  authorizeCertification,
  requireCertificationAccess,
  loadCertificationRecord,
  type CertificationRecord,
} from "./certification-scope";
import { assertCertificationBasis, contractHistory } from "./contract-basis";
import { contractLineValues, emptyContractTotals } from "./contract-sheet-calc";

function requireSheet(cert: CertificationRecord) {
  if (!cert.contractSheet)
    throw new ServiceError(
      "CONFLICT",
      "Este certificado se mide con las partidas del presupuesto operativo.",
    );
  return cert.contractSheet;
}

export async function getContractMeasurementSheet(certificationId: string, ctx: ServiceContext) {
  await authorizeCertification(ctx, "VIEW");
  const cert = await requireCertificationAccess(certificationId, ctx);
  const sheet = requireSheet(cert);
  if (cert.status !== "DRAFT")
    throw new ServiceError(
      "CONFLICT",
      "Solo se puede medir un borrador. Consultá las líneas guardadas del certificado.",
    );
  await requireContractPermission(prisma, sheet, ctx, canViewContract);
  const { tenantId, companyId, projectId, budgetId } = sheet;
  const [items, history, gate] = await Promise.all([
    prisma.contractSheetItem.findMany({
      where: { tenantId, sheetId: sheet.id },
      orderBy: { sortOrder: "asc" },
      include: {
        links: {
          include: {
            wbsNode: {
              select: {
                budgetId: true,
                type: true,
                costItem: { select: { unit: true, quantity: true, budgetId: true } },
              },
            },
          },
        },
      },
    }),
    contractHistory(prisma, sheet, cert.id),
    getTenantModuleGate(ctx),
  ]);
  const linked = new Map<string, number>();
  for (const item of items)
    for (const link of item.links) {
      if (
        link.tenantId !== tenantId ||
        link.wbsNode.budgetId !== budgetId ||
        link.wbsNode.type !== "ITEM" ||
        link.wbsNode.costItem?.budgetId !== budgetId
      )
        throw new ServiceError("CONFLICT", "El vínculo no pertenece a la obra o al presupuesto.");
      linked.set(link.wbsNodeId, (linked.get(link.wbsNodeId) ?? 0) + 1);
    }
  const progressAvailable = gate.isEnabled("JOBSITE_LOG") && canViewJobsiteLogArea(ctx.roles);
  const logs =
    progressAvailable && linked.size
      ? await prisma.jobsiteLogProgress.findMany({
          where: {
            wbsNodeId: { in: [...linked.keys()] },
            wbsNode: { budgetId },
            jobsiteLog: {
              tenantId,
              projectId,
              companyId,
              status: "APPROVED",
              logDate: { lte: cert.periodEnd },
            },
          },
          select: {
            wbsNodeId: true,
            quantityCompleted: true,
            physicalPct: true,
            jobsiteLog: { select: { logDate: true } },
          },
        })
      : [];
  const progress = aggregateJobsiteProgress(
    logs.map((l) => ({
      wbsNodeId: l.wbsNodeId,
      logDate: legalDate(l.jobsiteLog.logDate),
      quantityCompleted: qty(l.quantityCompleted),
      physicalPct: l.physicalPct === null ? null : rate(l.physicalPct),
    })),
    legalDate(cert.periodStart),
    legalDate(cert.periodEnd),
  );
  const current = new Map(cert.lines.map((l) => [l.contractItemId, l]));
  const difference = sheet.amount.minus(
    items.reduce((s, i) => s.plus(i.amount), new Prisma.Decimal(0)),
  );
  const warnings: string[] = [];
  if (!difference.isZero())
    warnings.push(
      "Diferencia entre contrato y suma de partidas: " + money(difference) + ". Sin distribuir.",
    );
  if (history.latestPeriodEnd && history.latestPeriodEnd > cert.periodEnd)
    warnings.push(
      "Hay certificados posteriores. El saldo disponible contempla todos los emitidos y aprobados.",
    );
  return {
    certificationId,
    status: cert.status,
    contractSheetId: sheet.id,
    revision: cert.updatedAt.toISOString(),
    periodStart: legalDate(cert.periodStart),
    periodEnd: legalDate(cert.periodEnd),
    currency: sheet.contract.currency,
    amount: money(sheet.amount),
    totalAmount: money(cert.totalAmount),
    difference: money(difference),
    progressAvailable,
    warnings,
    rows: items.map((item) => {
      const line = current.get(item.id);
      const prior = history.byCode.get(item.code) ?? emptyContractTotals();
      const link = item.links.length === 1 ? item.links[0] : undefined;
      const cost = link?.wbsNode.costItem;
      const comparable =
        link &&
        linked.get(link.wbsNodeId) === 1 &&
        cost &&
        cost.unit === item.unit &&
        cost.quantity.eq(item.quantity);
      const log = comparable ? progress.get(link.wbsNodeId) : null;
      const pct = log?.hasProgress
        ? log.hasPhysicalPct
          ? log.pctAcum
          : certificationQtyPct(log.qtyAcum, qty(item.quantity))
        : null;
      const previousPct = rate(prior.pct);
      const previousPhysicalPct = rate(prior.physical);
      return {
        contractItemId: item.id,
        code: item.code,
        name: item.name,
        groupCode: item.groupCode,
        groupName: item.groupName,
        sourceRow: item.sourceRow,
        amount: money(item.amount),
        incidencePct: rate(item.incidencePct),
        unit: item.unit,
        quantity: qty(item.quantity),
        previousPct,
        previousPhysicalPct,
        previousAmount: money(prior.amount),
        previousQty: qty(prior.qty),
        periodPct: line?.contractPeriodPct ? rate(line.contractPeriodPct) : null,
        physicalPct: line ? rate(line.physicalPct) : null,
        periodAmount: line ? money(line.periodAmount) : null,
        remainingAmount: money(item.amount.minus(prior.amount).minus(line?.periodAmount ?? 0)),
        remainingPct: rate(
          new Prisma.Decimal(100).minus(prior.pct).minus(line?.contractPeriodPct ?? 0),
        ),
        wbsNodeIds: item.links.map((l) => l.wbsNodeId),
        suggestedPhysicalPct: suggestPendingPhysicalPct(pct, previousPhysicalPct),
        suggestedPeriodPct: suggestPendingPhysicalPct(pct, previousPct),
      };
    }),
  };
}

type Db = Prisma.TransactionClient;

/** Recheck the whole draft, including unselected rows and later amendments, under the same project lock. */
export async function validateContractIssue(
  tx: Db,
  cert: CertificationRecord,
  existingHistory?: Awaited<ReturnType<typeof contractHistory>>,
) {
  const sheet = requireSheet(cert);
  const history = existingHistory ?? (await contractHistory(tx, sheet, cert.id));
  let total = new Prisma.Decimal(0);
  const amounts = new Map<string, Prisma.Decimal>();
  for (const line of cert.lines) {
    const item = line.contractItem!;
    const prior = history.byCode.get(item.code) ?? emptyContractTotals();
    const values = contractLineValues(item, prior, line.contractPeriodPct!, line.physicalPct);
    // At save time previousPct is checked for every submitted row. On issue,
    // also cover historical changes hidden by quantity rounding. Use the line
    // revision so that editing another line or the notes cannot clear the check.
    const reviewChange = history.reviewChanges.get(item.code);
    if (
      (!existingHistory && reviewChange && reviewChange >= line.updatedAt) ||
      !line.previousQty.eq(values.previousQty) ||
      !line.cumulativeQty.eq(values.cumulativeQty) ||
      !line.currentQty.eq(values.currentQty) ||
      !line.periodAmount.eq(values.periodAmount) ||
      !line.budgetQty.eq(item.quantity)
    )
      throw new ServiceError(
        "CONFLICT",
        "Cambió la medición de " + item.code + ". Revisá el anterior y volvé a guardar.",
      );
    amounts.set(item.code, prior.amount.plus(values.periodAmount));
    total = total.plus(values.periodAmount);
  }
  if (!cert.totalAmount.eq(total) || history.amount.plus(total).gt(sheet.amount))
    throw new ServiceError("CONFLICT", "El certificado no concilia con el saldo contractual.");
  if (!amounts.size) return;
  const later = await tx.addendum.findMany({
    where: {
      tenantId: sheet.tenantId,
      companyId: sheet.companyId,
      projectId: sheet.projectId,
      contractId: sheet.contractId,
      status: "SIGNED",
      effectiveDate: { gt: cert.periodEnd },
      amountDelta: { not: 0 },
    },
    select: {
      afterAmount: true,
      contractSheet: {
        select: {
          items: {
            where: { code: { in: [...amounts.keys()] } },
            select: { amount: true, quantity: true, unit: true, code: true },
          },
        },
      },
    },
  });
  const current = new Map(cert.lines.map((l) => [l.contractItem!.code, l.contractItem!]));
  for (const version of later) {
    const items = version.contractSheet?.items;
    if (
      !version.afterAmount ||
      history.amount.plus(total).gt(version.afterAmount) ||
      (items &&
        (items.length !== amounts.size ||
          items.some(
            (i) =>
              i.amount.lt(amounts.get(i.code)!) ||
              !i.quantity.eq(current.get(i.code)!.quantity) ||
              i.unit !== current.get(i.code)!.unit,
          )))
    )
      throw new ServiceError("CONFLICT", "La medición es incompatible con una adenda posterior.");
  }
}

export async function saveContractMeasurement(
  input: SaveContractMeasurementInput,
  ctx: ServiceContext,
) {
  await authorizeCertification(ctx, "EDIT");
  const parsed = saveContractMeasurementSchema.safeParse(input);
  if (!parsed.success)
    throw new ServiceError("VALIDATION", parsed.error.issues[0]?.message ?? "Medición inválida.");
  const { certificationId, expectedRevision, rows } = parsed.data;
  const before = await requireCertificationAccess(certificationId, ctx);
  requireSheet(before);
  await assertProjectAllowsOperationalMutation(before.projectId, ctx);
  const ids = rows.map((r) => r.contractItemId);
  if (new Set(ids).size !== ids.length)
    throw new ServiceError("VALIDATION", "Hay partidas repetidas en la medición.");
  return prisma.$transaction(
    async (tx) => {
      const cert = await _lockEditableCertification(tx, certificationId, ctx, expectedRevision);
      const sheet = requireSheet(cert);
      await assertCertificationBasis(tx, cert, ctx);
      const history = await contractHistory(tx, sheet, cert.id);
      const items = await tx.contractSheetItem.findMany({
        where: { tenantId: ctx.tenantId, sheetId: sheet.id, id: { in: ids } },
      });
      if (items.length !== ids.length)
        throw new ServiceError("CONFLICT", "Hay partidas ajenas a la planilla.");
      const byId = new Map(items.map((i) => [i.id, i]));
      const existing = new Map(cert.lines.map((l) => [l.contractItemId, l]));
      const previous = cert.totalAmount;
      const warnings: string[] = [];
      const additions: Prisma.CertificationLineCreateManyInput[] = [];
      const removed: string[] = [];
      for (const row of rows) {
        const old = existing.get(row.contractItemId);
        if (!row.included) {
          if (old) removed.push(old.id);
          continue;
        }
        const item = byId.get(row.contractItemId)!;
        const prior = history.byCode.get(item.code) ?? emptyContractTotals();
        if (!prior.pct.eq(row.previousPct))
          throw new ServiceError(
            "CONFLICT",
            "El anterior de " +
              item.code +
              " no coincide con lo certificado. Revisá los antecedentes.",
          );
        const values = contractLineValues(
          item,
          prior,
          new Prisma.Decimal(row.periodPct),
          new Prisma.Decimal(row.physicalPct),
        );
        const difference = values.periodAmount.minus(
          toMoneyDecimal(values.currentQty.times(values.unitSalePriceSnapshot)),
        );
        if (!difference.isZero())
          warnings.push(
            item.code +
              ": diferencia frente a cantidad por precio unitario de " +
              money(difference) +
              ".",
          );
        if (old) await tx.certificationLine.update({ where: { id: old.id }, data: values });
        else
          additions.push({
            ...values,
            sortOrder: item.sortOrder,
            certificationId,
            contractItemId: item.id,
          });
      }
      if (removed.length)
        await tx.certificationLine.deleteMany({ where: { certificationId, id: { in: removed } } });
      if (additions.length) await tx.certificationLine.createMany({ data: additions });
      await _recalcCertificationTotals(tx, certificationId, ctx.actorUserId);
      const updated = await loadCertificationRecord(certificationId, ctx, tx);
      try {
        await validateContractIssue(tx, updated, history);
      } catch (error) {
        // Two outdated lines otherwise prevent removing either one. Only a
        // pure removal may leave a remaining line pending review. Every write
        // of values and every issue still validates the entire certificate.
        const onlyRemoved = removed.length > 0 && rows.every((row) => !row.included);
        if (!onlyRemoved || !(error instanceof ServiceError) || error.code !== "CONFLICT") {
          throw error;
        }
        warnings.push(error.message);
      }
      const totalAmount = money(updated.totalAmount);
      await log(
        {
          tenantId: ctx.tenantId,
          companyId: cert.companyId,
          projectId: cert.projectId,
          actorUserId: ctx.actorUserId,
          action: "certification.measurement_saved",
          entityType: "Certification",
          entityId: certificationId,
          before: { totalAmount: money(previous) },
          after: {
            contractSheetId: sheet.id,
            totalAmount,
            rows: rows.length,
            removed: removed.length,
          },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return { totalAmount, warnings, revision: updated.updatedAt.toISOString() };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}
