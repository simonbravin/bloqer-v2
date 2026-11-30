import type { PurchaseReceiptDocumentPreview } from "@bloqer/ai";
import { compareDecimal } from "@bloqer/utils";

export type ReceiptOrderLine = { id: string; description: string; unit: string; remainingQuantity: string };
export type ReceiptDocumentPrefill = { receiptDate: string | null; quantities: Record<string, string> };

/** Explicit human mappings only. D-130 normalization changes spelling, never units or quantities. */
export function mapReceiptDocumentLines(preview: PurchaseReceiptDocumentPreview, orderLines: ReceiptOrderLine[], choices: string[]): { value?: ReceiptDocumentPrefill; error?: string } {
  if (preview.documentKind !== "DELIVERY_NOTE" || !preview.lines.length) return { error: "No se identificó un remito con renglones. Usá carga manual." };
  if (preview.blockingReasons.length) return { error: preview.blockingReasons.join(" ") };
  const quantities: Record<string, string> = Object.fromEntries(orderLines.map(line => [line.id, "0"]));
  const selected = new Set<string>();
  for (const [index, source] of preview.lines.entries()) {
    const choice = choices[index];
    if (!choice) return { error: "Vinculá o excluí explícitamente cada renglón del remito." };
    if (choice === "exclude") continue;
    const line = orderLines.find(row => row.id === choice);
    if (!line || selected.has(choice)) return { error: "Cada ítem de la OC puede recibir un único renglón. Si el remito repite un ítem, revisalo por carga manual." };
    if (!source.quantity || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,4})?$/.test(source.quantity) || compareDecimal(source.quantity, "0") <= 0) return { error: "Cantidad desconocida o no positiva: excluí el renglón o continuá por carga manual." };
    if (!source.unit || source.unit.trim().toLowerCase() !== line.unit.trim().toLowerCase()) return { error: "Unidad distinta o desconocida: revisá el original por carga manual. No se convierten unidades ni bultos." };
    selected.add(choice);
    quantities[choice] = source.quantity;
  }
  if (!selected.size) return { error: "Vinculá al menos un renglón con la OC." };
  return { value: { receiptDate: preview.receiptDate, quantities } };
}
