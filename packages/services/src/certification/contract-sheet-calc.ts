import { Prisma } from "@bloqer/database";
import { contractMeasurementAmount } from "@bloqer/utils";
import type { PublishContractSheetInput } from "@bloqer/validators";
import { serializeMoneyDecimal } from "../finance/money-decimal";
import { ServiceError } from "../types";
import {
  assertCertificationLineWithinBudget,
  assertCertificationMeasurementValues,
} from "./certification-guards";

type Decimal = Prisma.Decimal;
type Item = { code: string; unit: string; quantity: Decimal; amount: Decimal };
export const emptyContractTotals = () => ({
  qty: new Prisma.Decimal(0),
  pct: new Prisma.Decimal(0),
  physical: new Prisma.Decimal(0),
  amount: new Prisma.Decimal(0),
});
export type ContractTotals = ReturnType<typeof emptyContractTotals>;

export function checkSheetDistribution(items: PublishContractSheetInput["items"], amount: Decimal) {
  const codes = new Set<string>();
  const groups = new Map<string, string>();
  let value = new Prisma.Decimal(0);
  let weight = new Prisma.Decimal(0);
  let matchesWeights = true;
  for (const item of items) {
    if (codes.has(item.code))
      throw new ServiceError("VALIDATION", "Se repite la partida " + item.code);
    codes.add(item.code);
    if (
      Boolean(item.groupCode) !== Boolean(item.groupName) ||
      (item.groupCode &&
        groups.has(item.groupCode) &&
        groups.get(item.groupCode) !== item.groupName)
    )
      throw new ServiceError(
        "VALIDATION",
        "Revisá el código y el nombre del rubro de " + item.code,
      );
    if (item.groupCode && item.groupName) groups.set(item.groupCode, item.groupName);
    if (new Set(item.wbsNodeIds).size !== (item.wbsNodeIds?.length ?? 0))
      throw new ServiceError("VALIDATION", "Hay un vínculo repetido en " + item.code);
    if (
      new Prisma.Decimal(item.amount).div(item.quantity).toDecimalPlaces(4).gte("100000000000000")
    )
      throw new ServiceError("VALIDATION", "El precio de la partida excede el límite admitido");
    value = value.plus(item.amount);
    weight = weight.plus(item.incidencePct);
    if (!contractPeriodAmount(amount, new Prisma.Decimal(item.incidencePct)).eq(item.amount))
      matchesWeights = false;
  }
  if (!weight.eq(100))
    throw new ServiceError("VALIDATION", "Las incidencias de las partidas deben sumar 100 %");
  if (!amount.isPositive() || amount.isZero() || (!value.eq(amount) && !matchesWeights))
    throw new ServiceError(
      "CONFLICT",
      "Los importes de las partidas no concilian con el monto del contrato.",
    );
  return {
    distributedAmount: serializeMoneyDecimal(value),
    difference: serializeMoneyDecimal(amount.minus(value)),
    warnings: value.eq(amount)
      ? []
      : [
          "La suma de las partidas redondeadas difiere del contrato. Revisá la diferencia. No se distribuyó el residuo.",
        ],
  };
}

/** D-168. The adjudicated total is authoritative, including when the displayed PU loses precision. */
export function contractPeriodAmount(amount: Decimal, pct: Decimal): Decimal {
  return new Prisma.Decimal(contractMeasurementAmount(amount.toFixed(), pct.toFixed()));
}

export function contractLineValues(
  item: Item,
  prior: ContractTotals,
  pct: Decimal,
  physical: Decimal,
) {
  assertCertificationMeasurementValues(pct, physical);
  if (pct.lte(0) || pct.decimalPlaces() > 4 || physical.decimalPlaces() > 4)
    throw new ServiceError("VALIDATION", "Revisá los porcentajes de " + item.code);
  const currentQty = item.quantity
    .times(pct)
    .div(100)
    .toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
  const cumulativeQty = prior.qty.plus(currentQty);
  const periodAmount = contractPeriodAmount(item.amount, pct);
  const unitSalePriceSnapshot = item.amount
    .div(item.quantity)
    .toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
  assertCertificationLineWithinBudget({
    itemCode: item.code,
    cumulative: cumulativeQty,
    budgetQty: item.quantity,
    cumulativePhysicalPct: prior.physical.plus(physical),
  });
  if (prior.pct.plus(pct).gt(100) || prior.amount.plus(periodAmount).gt(item.amount))
    throw new ServiceError(
      "CONFLICT",
      "El acumulado supera el saldo contractual de " +
        item.code +
        ". Revisá el porcentaje y los redondeos.",
    );
  return {
    currentQty,
    cumulativeQty,
    periodAmount,
    unitSalePriceSnapshot,
    previousQty: prior.qty,
    budgetQty: item.quantity,
    contractPeriodPct: pct,
    physicalPct: physical,
  };
}
