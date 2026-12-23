import type { PurchaseOrderLineView, PurchaseReceiptLineView } from "@bloqer/services";
import { addDecimal, compareDecimal, formatGroupedDecimal } from "@bloqer/utils";

export type ReceiptOrderItem = Pick<
  PurchaseOrderLineView,
  "id" | "description" | "unit" | "quantity" | "receivedQuantity" | "remainingQuantity" | "productId"
>;
export type ReceiptDraftItem = Pick<
  PurchaseReceiptLineView,
  "id" | "purchaseOrderLineId" | "quantityReceived" | "notes"
>;
export interface ReceiptLine {
  key: string;
  purchaseOrderLineId: string;
  description: string;
  unit: string;
  ordered: string;
  previouslyReceived: string;
  remaining: string;
  quantityReceived: string;
  notes: string | null;
  stock: boolean;
  split: boolean;
}

/** Only the fields needed at the receiving dock should cross the server/client boundary. */
export function receiptOrderItems(lines: ReceiptOrderItem[]): ReceiptOrderItem[] {
  return lines.map(({ id, description, unit, quantity, receivedQuantity, remainingQuantity, productId }) => ({
    id,
    description,
    unit,
    quantity,
    receivedQuantity,
    remainingQuantity,
    productId,
  }));
}

export function receiptQuantity(quantity: string, unit: string) {
  const formatted = formatGroupedDecimal(quantity, 4).replace(/,?0+$/, "");
  return unit ? `${formatted} ${unit}` : formatted;
}

export function receiptQuantitySummary(
  lines: Pick<PurchaseReceiptLineView, "quantityReceived" | "unit" | "lineDescription">[],
) {
  return lines
    .map((line) => `${line.lineDescription} · ${receiptQuantity(line.quantityReceived, line.unit)}`)
    .join(" · ");
}

/** A draft may have several deliveries of the same OC item. Keep them separate, including notes. */
export function buildReceiptLines(
  items: ReceiptOrderItem[],
  draft?: ReceiptDraftItem[],
  document?: Record<string, string>,
): ReceiptLine[] {
  const byItem = new Map<string, ReceiptDraftItem[]>();
  for (const row of draft ?? []) {
    const group = byItem.get(row.purchaseOrderLineId) ?? [];
    group.push(row);
    byItem.set(row.purchaseOrderLineId, group);
  }
  return items.flatMap((item) => {
    const rows = byItem.get(item.id) ?? [];
    if (!rows.length && compareDecimal(item.remainingQuantity, "0") <= 0) return [];
    const base = {
      purchaseOrderLineId: item.id,
      description: item.description,
      unit: item.unit,
      ordered: item.quantity,
      previouslyReceived: item.receivedQuantity,
      remaining: item.remainingQuantity,
      stock: Boolean(item.productId),
      split: rows.length > 1,
    };
    if (rows.length)
      return rows.map((row) => ({ ...base, key: row.id, quantityReceived: row.quantityReceived, notes: row.notes }));
    return [
      {
        ...base,
        key: item.id,
        quantityReceived: document?.[item.id] ?? (draft || document ? "0" : item.remainingQuantity),
        notes: null,
      },
    ];
  });
}

/** Quantities are only comparable within one order line. The service owns over-receipt tolerance. */
export function receiptProgress(lines: ReceiptLine[]) {
  const totals = new Map<string, string>();
  for (const line of lines) {
    if (!line.quantityReceived || compareDecimal(line.quantityReceived, "0") <= 0) continue;
    const id = line.purchaseOrderLineId;
    totals.set(id, addDecimal(totals.get(id) ?? "0", line.quantityReceived));
  }
  const items = new Map(lines.map((line) => [line.purchaseOrderLineId, line]));
  const pending = new Map<string, string>();
  let requiresWarehouse = false;
  let exceeds = false;
  let pendingCount = 0;
  for (const [id, item] of items) {
    const received = totals.get(id);
    if (received && item.stock) requiresWarehouse = true;
    const balance = received ? addDecimal(item.remaining, `-${received}`) : item.remaining;
    pending.set(id, balance);
    const direction = compareDecimal(balance, "0");
    if (direction < 0) exceeds = true;
    if (direction > 0) pendingCount++;
  }
  return { pending, pendingCount, totals, selected: totals.size, count: items.size, requiresWarehouse, exceeds };
}
