import { compareDecimal, resolveFxAmounts } from "@bloqer/utils";
import { canStartDirectOrder, directOrderPolicy } from "@bloqer/services/direct-po-policy-pure";
import type { PurchaseOrderLine, WbsOption } from "../components/purchase-order-lines-editor";
import {
  preparePurchaseRequestLinesForSubmit,
  validatePurchaseRequestLines,
  type PurchaseRequestSubmitLine,
} from "./purchase-request-form-lines";

export function orderEntryPolicy(input: {
  allowDirectPo: boolean;
  allowEmergencyDirectPo: boolean;
  purchaseRequestRequiredAboveArs: string | null;
  currency: string;
  fxRate: string;
  total: string;
  incomplete: boolean;
  iibbPerceptionRate: string;
}) {
  const negativeRate = compareDecimal(input.iibbPerceptionRate || "0", "0") < 0;
  let totalArs: string | null = null;
  if (!input.incomplete && !negativeRate) {
    try {
      totalArs = resolveFxAmounts({ currency: input.currency, fxRate: input.fxRate, amount: input.total }).amountArs;
    } catch {
      // Missing or invalid manual FX must not be interpreted as zero or a 1:1 rate.
    }
  }
  return {
    ...directOrderPolicy(input, totalArs),
    canStart: canStartDirectOrder(input),
    negativeRate,
    totalArs,
  };
}

/** Keep the reviewed procurement rows in memory. Never send prices or the supplier to an SC. */
export function orderToRequestLines(
  lines: PurchaseOrderLine[],
  options: WbsOption[],
): { ok: true; lines: PurchaseRequestSubmitLine[] } | { ok: false; error: string } {
  const rows = lines.map((line, index) => ({ ...line, rowKey: String(index) }));
  const error = validatePurchaseRequestLines(rows);
  if (error) return { ok: false, error };
  const prepared: PurchaseRequestSubmitLine[] = [];
  for (const [index, row] of rows.entries()) {
    const wbs = options.find((option) => option.id === row.wbsNodeId);
    if (!wbs || (row.costAnalysisLineId && !wbs.apuLines?.some((item) => item.id === row.costAnalysisLineId))) {
      return { ok: false, error: `Revisá la partida y el insumo de la línea ${index + 1}.` };
    }
    // The OC editor has already resolved the cost type, including explicit overrides.
    const result = preparePurchaseRequestLinesForSubmit([row], wbs.id, wbs.budgetUnit ?? "un");
    if (!result.ok) return result;
    prepared.push({ ...result.lines[0]!, sortOrder: index });
  }
  return { ok: true, lines: prepared };
}
