import { Prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { canViewContract, requireContractPermission } from "../contracts/contract-access";
import {
  getTenantModuleGate,
  assertTenantModuleEnabledWithGate,
} from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { emptyContractTotals } from "./contract-sheet-calc";

type Db = Prisma.TransactionClient;
type Scope = {
  tenantId: string;
  projectId: string;
  budgetId: string;
  companyId: string;
  contractId: string;
};

export function assertOperationalSource(cert: { contractSheetId: string | null }) {
  if (cert.contractSheetId)
    throw new ServiceError("CONFLICT", "Esta certificación se mide con la planilla del contrato.");
}

/** Called under the project lock at creation, header changes, save and issue. */
export async function assertCertificationBasis(
  tx: Db,
  input: {
    projectId: string;
    companyId: string | null;
    budgetId: string;
    contractSheetId?: string | null;
    periodEnd: Date;
  },
  ctx: ServiceContext,
) {
  const origin = await tx.contractSheet.findFirst({
    where: {
      tenantId: ctx.tenantId,
      budgetId: input.budgetId,
      projectId: input.projectId,
      addendumId: null,
    },
    include: {
      contract: true,
      project: { select: { clientContactId: true } },
      budget: { select: { currency: true } },
    },
  });
  if (!origin && !input.contractSheetId) return;
  if (!origin || !input.contractSheetId || origin.companyId !== input.companyId)
    throw new ServiceError(
      "CONFLICT",
      "El presupuesto y la fuente de certificación no coinciden. Revisá la planilla contractual.",
    );
  await requireContractPermission(
    tx,
    origin,
    ctx,
    (roles) => canViewContract(roles) && can(roles, "EDIT", "CERTIFICATIONS"),
  );
  assertTenantModuleEnabledWithGate(await getTenantModuleGate(ctx, tx), "CERTIFICATIONS");
  if (
    origin.contract.status !== "ACTIVE" ||
    origin.contract.type !== "CLIENT" ||
    origin.contract.clientContactId !== origin.project.clientContactId ||
    origin.contract.currency !== origin.budget.currency ||
    origin.effectiveDate > input.periodEnd ||
    !origin.amount.eq(origin.contract.baseAmount)
  )
    throw new ServiceError("CONFLICT", "Revisá la vigencia, cliente, moneda y monto del contrato.");
  const signed = await tx.addendum.findMany({
    where: {
      tenantId: origin.tenantId,
      companyId: origin.companyId,
      projectId: origin.projectId,
      contractId: origin.contractId,
      status: "SIGNED",
      effectiveDate: { lte: input.periodEnd },
    },
    orderBy: [{ effectiveDate: "desc" }, { signedSequence: "desc" }],
    select: {
      amountDelta: true,
      afterEndDate: true,
      afterAmount: true,
      effectiveDate: true,
      contractSheet: true,
    },
  });
  // Extensions without a price change affect the end date but keep the same measurement sheet.
  const endDate = signed.length ? signed[0]!.afterEndDate : origin.contract.endDate;
  if (!endDate || input.periodEnd > endDate)
    throw new ServiceError(
      "CONFLICT",
      "El cierre del período supera la vigencia del contrato. Revisá las prórrogas firmadas.",
    );
  const amendment = signed.find((a) => !a.amountDelta.isZero());
  const current = amendment ? amendment.contractSheet : origin;
  if (
    !current ||
    current.id !== input.contractSheetId ||
    current.budgetId !== input.budgetId ||
    (amendment &&
      (!amendment.afterAmount?.eq(current.amount) ||
        current.effectiveDate.getTime() !== amendment.effectiveDate.getTime()))
  )
    throw new ServiceError(
      "CONFLICT",
      "Hace falta la planilla vigente para el cierre del período. Revisá las adendas firmadas.",
    );
}

export async function contractHistory(tx: Db, scope: Scope, exceptId?: string) {
  const rows = await tx.certificationLine.findMany({
    where: {
      certification: {
        tenantId: scope.tenantId,
        companyId: scope.companyId,
        projectId: scope.projectId,
        budgetId: scope.budgetId,
        contractSheet: { contractId: scope.contractId },
        ...(exceptId ? { id: { not: exceptId } } : {}),
        OR: [
          { status: { in: ["ISSUED", "APPROVED"] } },
          { status: { in: ["REJECTED", "CANCELLED"] }, issueDate: { not: null } },
        ],
      },
    },
    select: {
      certification: { select: { contractSheetId: true, status: true, periodEnd: true, updatedAt: true } },
      contractPeriodPct: true,
      currentQty: true,
      physicalPct: true,
      periodAmount: true,
      contractItem: {
        select: { tenantId: true, sheetId: true, code: true, unit: true, quantity: true },
      },
    },
  });
  const byCode = new Map<
    string,
    ReturnType<typeof emptyContractTotals> & { unit: string; quantity: Prisma.Decimal }
  >();
  // A percentage can round to zero units. A replacement after a reversal can
  // also preserve a nonzero rounded quantity while changing the economic basis.
  const reviewChanges = new Map<string, Date>();
  let latestPeriodEnd: Date | null = null;
  let amount = new Prisma.Decimal(0);
  for (const row of rows) {
    const item = row.contractItem;
    if (
      !item ||
      item.tenantId !== scope.tenantId ||
      item.sheetId !== row.certification.contractSheetId ||
      !row.contractPeriodPct
    )
      throw new ServiceError(
        "CONFLICT",
        "La partida histórica no pertenece a la planilla del certificado.",
      );
    const active = row.certification.status === "ISSUED" || row.certification.status === "APPROVED";
    if (!active || (row.currentQty.isZero() && row.contractPeriodPct.gt(0))) {
      const latest = reviewChanges.get(item.code);
      if (!latest || latest < row.certification.updatedAt)
        reviewChanges.set(item.code, row.certification.updatedAt);
    }
    if (!active) continue;
    if (!latestPeriodEnd || latestPeriodEnd < row.certification.periodEnd)
      latestPeriodEnd = row.certification.periodEnd;
    const prev = byCode.get(item.code) ?? {
      ...emptyContractTotals(),
      unit: item.unit,
      quantity: item.quantity,
    };
    if (prev.unit !== item.unit || !prev.quantity.eq(item.quantity))
      throw new ServiceError("CONFLICT", "Hay mediciones con unidades o cantidades incompatibles.");
    prev.qty = prev.qty.add(row.currentQty);
    prev.pct = prev.pct.add(row.contractPeriodPct);
    prev.physical = prev.physical.add(row.physicalPct);
    prev.amount = prev.amount.add(row.periodAmount);
    amount = amount.add(row.periodAmount);
    byCode.set(item.code, prev);
  }
  return {
    byCode,
    reviewChanges,
    amount,
    latestPeriodEnd,
  };
}
