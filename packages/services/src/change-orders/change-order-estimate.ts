import type { Prisma } from "@bloqer/database";
import { addDecimal, compareDecimal, multiplyDecimal, roundMoney, roundQty, serializeUnitPrice } from "@bloqer/utils";
import { pickPrincipalContractualBudget } from "../budget/pick-principal-budget";
import { hashRequest } from "../contracts/contract-terms";
import { ServiceError } from "../types";
import type { ChangeLine, ChangeRecord, ChangeScope } from "./change-order-access";

type Db = Prisma.TransactionClient;
type ProposedLine = { costItemId: string; quantityDelta: string; estimatedUnitCost: string };

export async function availableCostItems(db: Db, scope: ChangeScope, ids?: string[]) {
  const budgetScope: Prisma.BudgetWhereInput = {
    tenantId: scope.tenantId,
    projectId: scope.projectId,
    OR: [{ companyId: null }, { companyId: scope.companyId }],
    status: { in: ["APPROVED", "CLOSED"] },
  };
  const [budgets, schedule] = await Promise.all([
    db.budget.findMany({
      where: budgetScope,
      select: { id: true, status: true, versionNumber: true, parentBudgetId: true, name: true, currency: true },
    }),
    db.schedule.findFirst({
      where: { projectId: scope.projectId, tenantId: scope.tenantId },
      select: { baselineBudgetId: true },
    }),
  ]);
  const budget =
    budgets.find((item) => item.id === schedule?.baselineBudgetId) ?? pickPrincipalContractualBudget(budgets);
  if (!budget) return [];
  const rows = await db.costItem.findMany({
    where: { budgetId: budget.id, ...(ids ? { id: { in: ids } } : {}), wbsNode: { type: "ITEM", budgetId: budget.id } },
    orderBy: [{ wbsNode: { code: "asc" } }, { id: "asc" }],
    select: {
      id: true,
      unit: true,
      quantity: true,
      unitCostDirect: true,
      wbsNode: { select: { code: true, name: true } },
    },
  });
  return rows.map((item) => ({
    id: item.id,
    budgetId: budget.id,
    wbsCode: item.wbsNode.code,
    wbsName: item.wbsNode.name,
    unit: item.unit,
    baseQuantity: roundQty(item.quantity.toFixed()),
    unitCost: serializeUnitPrice(item.unitCostDirect.toFixed()),
    currency: budget.currency,
    budgetName: budget.name,
  }));
}
export async function estimateChangeLines(db: Db, scope: ChangeScope, lines: ProposedLine[], currency: string) {
  const items = await availableCostItems(
    db,
    scope,
    lines.map((line) => line.costItemId),
  );
  const byId = new Map(items.map((item) => [item.id, item]));
  let total = "0.00";
  const rows = lines.map((line, position) => {
    const item = byId.get(line.costItemId);
    if (!item || item.currency !== currency)
      throw new ServiceError(
        "VALIDATION",
        "Cada partida debe pertenecer al presupuesto vigente de la obra y a la moneda elegida.",
      );
    const estimatedCostDelta = roundMoney(multiplyDecimal(line.quantityDelta, line.estimatedUnitCost));
    checkMoneyCapacity(estimatedCostDelta);
    total = addDecimal(total, estimatedCostDelta);
    return {
      ...line,
      budgetId: item.budgetId,
      wbsCode: item.wbsCode,
      wbsName: item.wbsName,
      unit: item.unit,
      baseQuantity: item.baseQuantity,
      position,
      estimatedCostDelta,
    };
  });
  checkMoneyCapacity(total);
  return { rows, total: roundMoney(total) };
}
function checkMoneyCapacity(total: string) {
  if (compareDecimal(total.replace("-", ""), "100000000000000") >= 0)
    throw new ServiceError("VALIDATION", "El costo estimado excede la capacidad admitida.");
}
export function displayChangeLine(row: ChangeLine) {
  const baseQuantity = roundQty(row.baseQuantity.toFixed()),
    quantityDelta = roundQty(row.quantityDelta.toFixed());
  return {
    costItemId: row.costItemId,
    wbsCode: row.wbsCode,
    wbsName: row.wbsName,
    unit: row.unit,
    baseQuantity,
    quantityDelta,
    afterQuantity: roundQty(addDecimal(baseQuantity, quantityDelta)),
    estimatedUnitCost: serializeUnitPrice(row.estimatedUnitCost.toFixed()),
    estimatedCostDelta: roundMoney(row.estimatedCostDelta.toFixed()),
  };
}
export function orderVersion(row: ChangeRecord, lines: readonly ChangeLine[]) {
  return hashRequest([
    row.id,
    row.status,
    row.updatedAt.toISOString(),
    row.description,
    row.currency,
    row.requiresAddendum,
    row.sourceRfiId,
    row.contractId,
    row.estimatedCostDelta.toFixed(),
    lines.map(displayChangeLine),
  ]);
}
