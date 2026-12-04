import type { PurchaseRequestLineView } from "@bloqer/services";

export function purchaseRequestWbsLabel(line: Pick<PurchaseRequestLineView, "wbsNodeCode" | "wbsNodeName"> | undefined) {
  return [line?.wbsNodeCode, line?.wbsNodeName].filter(Boolean).join(" — ") || null;
}
