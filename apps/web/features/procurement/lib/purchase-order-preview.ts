import { isGlobalUnit } from "@bloqer/domain";
import { pickPurchaseMaterial } from "@bloqer/services/purchase-variance-pure";
import {
  QTY_DECIMALS,
  addDecimal,
  calcDocumentHeaderTaxTotals,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  normalizeDiscountPct,
  resolveDocumentLineAmounts,
  roundMoney,
} from "@bloqer/utils";
import type { PurchaseOrderLine, WbsOption } from "../components/purchase-order-lines-editor";

function lineAmounts(line: PurchaseOrderLine, quantity = line.quantity, unitPrice = line.unitPrice) {
  return resolveDocumentLineAmounts({
    previous: line.originalMoney,
    quantity,
    unitPrice,
    taxRatePercent: line.taxRate.trim() || "0",
    discountPct: line.discountPct,
  });
}

function previewLine(line: PurchaseOrderLine) {
  try {
    normalizeDiscountPct(line.discountPct);
  } catch {
    return { amounts: null, invalidDiscount: true };
  }
  try {
    const valid = compareDecimal(line.quantity, "0") > 0 && compareDecimal(line.unitPrice, "0") >= 0;
    return { amounts: valid ? lineAmounts(line) : null, invalidDiscount: false };
  } catch {
    return { amounts: null, invalidDiscount: false };
  }
}

/** A partial total must never be used to evaluate direct purchase policy. */
export function purchaseOrderPreview(lines: PurchaseOrderLine[], iibbPerceptionRate = "0") {
  const rows = lines.map(previewLine);
  const invalidDiscountIndex = rows.findIndex((row) => row.invalidDiscount);
  const byWbs = new Map<string, { net: string; missing: number; lastRow: number }>();
  let subtotal = "0.00";
  let tax = "0.00";
  let incomplete = !lines.length;
  for (const [i, { amounts }] of rows.entries()) {
    if (!amounts) incomplete = true;
    else {
      subtotal = addDecimal(subtotal, amounts.lineSubtotal);
      tax = addDecimal(tax, amounts.lineTax);
    }
    const wbsId = lines[i]!.wbsNodeId;
    if (!wbsId) continue;
    const group = byWbs.get(wbsId) ?? { net: "0.00", missing: 0, lastRow: i };
    group.lastRow = i;
    if (amounts) group.net = addDecimal(group.net, amounts.lineSubtotal);
    else group.missing++;
    byWbs.set(wbsId, group);
  }
  let total = "0.00";
  try {
    if (compareDecimal(iibbPerceptionRate || "0", "0") < 0) incomplete = true;
    if (!incomplete) {
      total = calcDocumentHeaderTaxTotals({
        subtotal, taxAmount: tax, iibbPerceptionRatePercent: iibbPerceptionRate || "0",
      }).totalAmount;
    }
  } catch {
    incomplete = true;
  }

  // [BR-PUR-011] Report the net commitment once per partida, after its final row.
  function projectedBalance(index: number, saldo: string) {
    const wbsId = lines[index]?.wbsNodeId;
    const group = wbsId ? byWbs.get(wbsId) : undefined;
    if (!group || group.lastRow !== index || group.missing) return null;
    const amount = roundMoney(addDecimal(saldo, multiplyDecimal(group.net, "-1")));
    return { amount, exceeds: compareDecimal(amount, "0") < 0 };
  }

  // The shortcut replaces this row. Only the other rows on its partida consume the ceiling.
  function availableForRow(index: number, saldo: string) {
    const wbsId = lines[index]?.wbsNodeId;
    const group = wbsId ? byWbs.get(wbsId) : undefined;
    const own = rows[index]?.amounts;
    if (!group || group.missing > (own ? 0 : 1)) return null;
    const remaining = addDecimal(saldo, multiplyDecimal(group.net, "-1"));
    return roundMoney(addDecimal(remaining, own?.lineSubtotal ?? "0"));
  }

  return { subtotal, tax, total, incomplete, invalidDiscountIndex, rows, availableForRow, projectedBalance };
}

/** [BR-PUR-009/011] An aggregate partida price must never substitute for a resource PU. */
export function lineBudgetReference(line: PurchaseOrderLine, wbs: WbsOption | undefined, currency: string) {
  const selectedApu = wbs?.apuLines?.find((apu) => apu.id === line.costAnalysisLineId);
  const materials: NonNullable<WbsOption["materialReferences"]> = wbs?.materialReferences ?? wbs?.apuLines
    ?.filter((apu) => apu.category === "MATERIAL")
    .map((apu) => ({ ...apu, purchasable: !isGlobalUnit(apu.unit) })) ?? [];
  const resource = line.costAnalysisLineId
    ? selectedApu
    : pickPurchaseMaterial(materials.filter((item) => item.purchasable), line) ?? pickPurchaseMaterial(materials, line);
  const missingApu = Boolean(line.costAnalysisLineId && !selectedApu);
  const budgetUnit = missingApu ? null : resource?.unit ?? wbs?.budgetUnit ?? null;
  const partidaRefIsGlobal = isGlobalUnit(budgetUnit) && !isGlobalUnit(line.unit);
  // An unmatched global partida has no fallback unit cost, even for another global line.
  const direct = wbs?.directUnitCost === undefined && materials.length === 0 ? wbs?.budgetUnitCost : wbs?.directUnitCost;
  const fallback = isGlobalUnit(budgetUnit) ? null : direct;
  const budgetUnitCost = missingApu || partidaRefIsGlobal ? null : resource?.unitCost ?? fallback ?? null;
  const currencyComparable = Boolean(wbs?.budgetCurrency && wbs.budgetCurrency === currency);
  const unitComparable = Boolean(line.unit.trim() && budgetUnit?.trim().toLowerCase() === line.unit.trim().toLowerCase());
  const copyPrice = currencyComparable && unitComparable ? budgetUnitCost : null;
  return { budgetUnit, budgetUnitCost, selectedApu, currencyComparable, unitComparable, copyPrice, partidaRefIsGlobal };
}

/**
 * Start at the 4 dp quantity for the exact discounted price. Then check the same
 * rounded net as the service ([D-053], [D-093]). When rounding overshoots,
 * bisect on the quantity grid to find a safe value without cent-by-cent loops.
 */
export function quantityForBalance(line: PurchaseOrderLine, unitPrice: string, balance: string): string | null {
  const discount = normalizeDiscountPct(line.discountPct);
  const netFactor = addDecimal("100", multiplyDecimal(discount, "-1"));
  if (compareDecimal(netFactor, "0") <= 0 || compareDecimal(unitPrice, "0") <= 0 || compareDecimal(balance, "0") <= 0) return null;
  let upper = divideDecimal(multiplyDecimal(balance, "100"), multiplyDecimal(unitPrice, netFactor), QTY_DECIMALS);
  const net = (qty: string) => lineAmounts(line, qty, unitPrice).lineSubtotal;
  if (compareDecimal(net(upper), balance) > 0) {
    let lower = "0";
    while (compareDecimal(lower, upper) < 0) {
      const mid = divideDecimal(addDecimal(lower, upper), "2", QTY_DECIMALS);
      if (mid === upper) break;
      if (compareDecimal(net(mid), balance) > 0) upper = mid;
      else lower = mid;
    }
    upper = lower;
  }
  return compareDecimal(net(upper), "0") > 0 ? upper : null;
}
