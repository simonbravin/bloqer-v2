import { Prisma } from "@bloqer/database";
import { divideDecimal, multiplyDecimal, serializeMoney } from "@bloqer/utils";
import { z } from "zod";
import { ServiceError } from "../types";

const money = z.string().regex(/^\d+\.\d{2}$/);
const lineAmounts = z.object({ subtotal: money, taxAmount: money, totalAmount: money }).strict();
const headerAmounts = lineAmounts.extend({ iibbPerceptionAmount: money, totalAmountArs: money }).strict();
export const closureLineSnapshotSchema = z.object({ version: z.literal(1), original: lineAmounts, retained: lineAmounts, released: lineAmounts }).strict();
export const closureSnapshotSchema = z.object({ version: z.literal(1), original: headerAmounts, retained: headerAmounts, released: headerAmounts }).strict();
export type ClosureSnapshot = z.infer<typeof closureSnapshotSchema>;
export type ClosureLineSnapshot = z.infer<typeof closureLineSnapshotSchema>;
type DecimalInput = string | Prisma.Decimal;
const d = (value: DecimalInput) => new Prisma.Decimal(value);
const m = (value: DecimalInput) => serializeMoney(value.toString());
const sum = (values: string[]) => values.reduce((total, value) => total.add(value), d("0"));
function invalid(): never { throw new ServiceError("CONFLICT", "La OC tiene cantidades o importes inconsistentes. Revisá el original y las recepciones antes de cerrar."); }
function stored(value: DecimalInput): string {
  const result = m(value);
  if (d(value).lt(0) || !d(value).equals(result)) invalid();
  return result;
}
function assertEqual(left: DecimalInput, right: DecimalInput) { if (!d(left).equals(right)) invalid(); }
const retained = (amount: string, quantity: DecimalInput, original: DecimalInput) => m(divideDecimal(multiplyDecimal(amount, quantity.toString()), original.toString(), 2));
const difference = <T extends Record<string, string>>(original: T, kept: T): T => Object.fromEntries(Object.keys(original).map(key => [key, m(d(original[key]!).sub(kept[key]!))])) as T;

/** D-155: partition stored components, never reprice the confirmed order or round a ratio first. */
export function calculatePurchaseOrderClosure(order: {
  subtotal: DecimalInput; taxAmount: DecimalInput; iibbPerceptionAmount: DecimalInput; totalAmount: DecimalInput; totalAmountArs: DecimalInput; fxRate: DecimalInput;
  lines: Array<{ id: string; quantity: DecimalInput; receivedQuantity: DecimalInput; lineSubtotal: DecimalInput; lineTax: DecimalInput; lineTotal: DecimalInput }>;
}) {
  if (!order.lines.length || !d(order.fxRate).gt(0)) invalid();
  const lines = order.lines.map(line => {
    const q = d(line.quantity), r = d(line.receivedQuantity);
    if (!q.gt(0) || r.lt(0) || q.decimalPlaces() > 4 || r.decimalPlaces() > 4) invalid();
    const k = Prisma.Decimal.min(q, r);
    const original = { subtotal: stored(line.lineSubtotal), taxAmount: stored(line.lineTax), totalAmount: stored(line.lineTotal) };
    assertEqual(d(original.subtotal).add(original.taxAmount), original.totalAmount);
    const net = retained(original.subtotal, k, q), tax = retained(original.taxAmount, k, q);
    const kept = { subtotal: net, taxAmount: tax, totalAmount: m(d(net).add(tax)) };
    return { purchaseOrderLineId: line.id, originalQuantity: q.toFixed(4), receivedQuantity: r.toFixed(4), retainedQuantity: k.toFixed(4), closedQuantity: q.sub(k).toFixed(4), amountsSnapshot: closureLineSnapshotSchema.parse({ version: 1, original, retained: kept, released: difference(original, kept) }) };
  });
  const original = { subtotal: stored(order.subtotal), taxAmount: stored(order.taxAmount), iibbPerceptionAmount: stored(order.iibbPerceptionAmount), totalAmount: stored(order.totalAmount), totalAmountArs: stored(order.totalAmountArs) };
  assertEqual(sum(lines.map(l => l.amountsSnapshot.original.subtotal)), original.subtotal);
  assertEqual(sum(lines.map(l => l.amountsSnapshot.original.taxAmount)), original.taxAmount);
  assertEqual(d(original.subtotal).add(original.taxAmount).add(original.iibbPerceptionAmount), original.totalAmount);
  assertEqual(m(multiplyDecimal(original.totalAmount, order.fxRate.toString())), original.totalAmountArs);
  const net = m(sum(lines.map(l => l.amountsSnapshot.retained.subtotal)));
  const tax = m(sum(lines.map(l => l.amountsSnapshot.retained.taxAmount)));
  if (d(original.subtotal).isZero() && !d(original.iibbPerceptionAmount).isZero()) invalid();
  const iibb = d(original.subtotal).isZero() ? "0.00" : retained(original.iibbPerceptionAmount, net, original.subtotal);
  const total = m(d(net).add(tax).add(iibb));
  const kept = { subtotal: net, taxAmount: tax, iibbPerceptionAmount: iibb, totalAmount: total, totalAmountArs: m(multiplyDecimal(total, order.fxRate.toString())) };
  return { lines, amountsSnapshot: closureSnapshotSchema.parse({ version: 1, original, retained: kept, released: difference(original, kept) }) };
}
