import { prisma, type Prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";

import { canViewContract, requireContractPermission } from "../contracts/contract-access";
import { legalDate } from "../contracts/contract-terms";
import { ServiceError, type ServiceContext } from "../types";

type ContractVersion = {
  sheetId: string | null;
  effectiveDate: string;
  amount: Prisma.Decimal;
};

export type ReportContractBasis = {
  companyId: string;
  /** Newest first. A signed change may still be awaiting publication of its sheet. */
  versions: ContractVersion[] | null;
};

function inconsistent(): never {
  throw new ServiceError("CONFLICT", "Revisá la pertenencia de las partidas, el presupuesto y la planilla del contrato.");
}

/** One exclusive source per scope. Never distribute contract amounts over the optional EDT links. */
export async function readReportContractBases(
  projectId: string,
  budgets: { id: string; companyId: string | null; currency: string }[],
  ctx: ServiceContext,
): Promise<Map<string, ReportContractBasis>> {
  const byBudget = new Map(budgets.map((budget) => [budget.id, budget]));
  const scope = {
    tenantId: ctx.tenantId,
    projectId,
    // ContractSheet and Addendum have non-nullable company ownership.
    ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
  };
  const where = { ...scope, budgetId: { in: [...byBudget.keys()] }, addendumId: null };
  // Establish exclusivity before requesting any contract amounts or amendment details.
  const sources = await prisma.contractSheet.findMany({
    where,
    select: { tenantId: true, projectId: true, companyId: true, budgetId: true, id: true },
  });
  const bases = new Map<string, ReportContractBasis>();
  const permissions = new Map<string, boolean>();
  const authorizedIds: string[] = [];
  for (const source of sources) {
    const { companyId, budgetId } = source;
    const budget = byBudget.get(budgetId);
    if (!budget || bases.has(budgetId) || source.tenantId !== ctx.tenantId || source.projectId !== projectId ||
        (ctx.companyId && ctx.companyId !== companyId) || (budget.companyId && budget.companyId !== companyId)) {
      inconsistent();
    }
    if (!permissions.has(companyId)) {
      try {
        await requireContractPermission(prisma, source, ctx,
          (roles) => canViewContract(roles) && can(roles, "VIEW", "CERTIFICATIONS"));
        permissions.set(companyId, true);
      } catch (error) {
        if (!(error instanceof ServiceError && error.code === "FORBIDDEN")) throw error;
        permissions.set(companyId, false);
      }
    }
    bases.set(budgetId, { companyId, versions: null });
    if (permissions.get(companyId)) authorizedIds.push(source.id);
  }
  if (!authorizedIds.length) return bases;
  const origins = await prisma.contractSheet.findMany({
    where: { ...where, id: { in: authorizedIds } },
    select: {
      id: true, companyId: true, budgetId: true,
      effectiveDate: true, amount: true,
      project: { select: { clientContactId: true } },
      contract: {
        select: {
          type: true, clientContactId: true, currency: true, startDate: true, baseAmount: true,
          addenda: {
            where: { ...scope, status: "SIGNED", amountDelta: { not: 0 } },
            orderBy: [{ effectiveDate: "desc" }, { signedSequence: "desc" }],
            select: {
              effectiveDate: true, afterAmount: true,
              contractSheet: {
                select: { id: true, budgetId: true, effectiveDate: true, amount: true },
              },
            },
          },
        },
      },
    },
  });
  if (origins.length !== authorizedIds.length) inconsistent();
  for (const origin of origins) {
    const { companyId, budgetId, contract } = origin;
    const budget = byBudget.get(budgetId);
    if (!budget || bases.get(budgetId)?.companyId !== companyId || !permissions.get(companyId) ||
        contract.type !== "CLIENT" || contract.clientContactId !== origin.project.clientContactId ||
        contract.currency !== budget.currency || !contract.baseAmount.eq(origin.amount) ||
        legalDate(contract.startDate) !== legalDate(origin.effectiveDate)) inconsistent();
    const versions: ContractVersion[] = contract.addenda.map(({ contractSheet, effectiveDate, afterAmount }) => {
      if (!afterAmount || (contractSheet && (contractSheet.budgetId !== budgetId ||
          legalDate(contractSheet.effectiveDate) !== legalDate(effectiveDate) ||
          !contractSheet.amount.eq(afterAmount)))) inconsistent();
      return { sheetId: contractSheet?.id ?? null, effectiveDate: legalDate(effectiveDate), amount: afterAmount };
    });
    versions.push({ sheetId: origin.id, effectiveDate: legalDate(origin.effectiveDate), amount: origin.amount });
    bases.set(budgetId, { companyId, versions });
  }
  return bases;
}

export function contractVersionAt(basis: ReportContractBasis, cut: string) {
  return basis.versions?.find((version) => version.effectiveDate <= cut);
}

/** An issued amount stays on its original version even if a later amendment is retroactive. */
export function assertReportCertificationSource(
  cert: {
    companyId: string | null;
    contractSheetId: string | null;
    lines: {
      wbsNodeId: string | null;
      contractItem: { tenantId: string; sheetId: string } | null;
    }[];
  },
  basis: ReportContractBasis | undefined,
  tenantId: string,
) {
  if (basis) {
    if (!cert.contractSheetId || cert.companyId !== basis.companyId ||
        (basis.versions && !basis.versions.some((v) => v.sheetId === cert.contractSheetId))) inconsistent();
  } else if (cert.contractSheetId) inconsistent();
  for (const { wbsNodeId, contractItem } of cert.lines) {
    if (basis) {
      if (wbsNodeId || contractItem?.tenantId !== tenantId || contractItem.sheetId !== cert.contractSheetId) inconsistent();
    } else if (!wbsNodeId || contractItem) inconsistent();
  }
}
