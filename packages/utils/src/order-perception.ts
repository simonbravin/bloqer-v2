const ZERO = BigInt(0);
const ONE_CENT = BigInt(1);
const CENTS_PER_PESO = BigInt(100);

type OrderAllocation = { orderId: string; perception: string };

// Stored document amounts are Decimal(18,4); operator allocations are exact cents.
export function parseMoneyCents(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^\d{1,14}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole = "", fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(2, "0"));
}

export function formatMoneyCents(value: bigint): string {
  const magnitude = value < ZERO ? -value : value;
  return `${value < ZERO ? "-" : ""}${magnitude / CENTS_PER_PESO}.${(magnitude % CENTS_PER_PESO).toString().padStart(2, "0")}`;
}

/** Optional suggestion. Equal remainders use the stable order ID, independent of display order. */
export function suggestPerceptionByNet(
  headerPerception: string,
  orders: ReadonlyArray<{ orderId: string; subtotal: string }>,
): OrderAllocation[] | null {
  const total = parseMoneyCents(headerPerception);
  if (total == null) throw new RangeError("La percepción debe ser un importe no negativo expresado en centavos.");
  const seen = new Set<string>();
  const shares = orders.map(({ orderId, subtotal }) => {
    if (!orderId.trim() || seen.has(orderId)) throw new RangeError("Cada orden debe tener una identificación única.");
    seen.add(orderId);
    const weight = parseMoneyCents(subtotal);
    if (weight == null) throw new RangeError("El neto de la orden debe ser un importe no negativo expresado en centavos.");
    return { orderId, weight, cents: ZERO, remainder: ZERO };
  });
  const net = shares.reduce((sum, share) => sum + share.weight, ZERO);
  if (total > ZERO && net === ZERO) return null;
  if (total > ZERO) {
    let residual = total;
    for (const share of shares) {
      const numerator = total * share.weight;
      share.cents = numerator / net;
      share.remainder = numerator % net;
      residual -= share.cents;
    }
    const priority = [...shares].sort((a, b) => {
      if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
      return a.orderId < b.orderId ? -1 : a.orderId > b.orderId ? 1 : 0;
    });
    for (const share of priority) {
      if (residual === ZERO) break;
      share.cents += ONE_CENT;
      residual -= ONE_CENT;
    }
  }
  return shares.map(({ orderId, cents }) => ({ orderId, perception: formatMoneyCents(cents) }));
}
