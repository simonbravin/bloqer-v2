/** Stable references shared by the disposable seed and the authenticated pilot. */
export const multiOrderPilotCases = ["demo", "desktop", "tablet", "phone", "anulacion", "anulacion-ci", "alta-obra", "ingreso-documental", "pago-inmediato", "anticipo-oc", "anticipo-ui"] as const;
export type MultiOrderPilotCase = typeof multiOrderPilotCases[number];

export function multiOrderPilotFixture(key: string) {
  const index = multiOrderPilotCases.findIndex(item => item === key);
  if (index < 0) throw new Error("Caso de factura de prueba desconocido.");
  const id = (offset: number) => `a0000b62-0000-4000-8000-${String(10 * index + offset).padStart(12, "0")}`;
  return { orderIds: [id(1), id(2)], lineIds: [id(3), id(4)], receiptIds: [id(5), id(6)],
    accountId: id(7), paymentKey: id(8), creditKey: id(9), debitKey: id(10), firstNumber: 1061 + index * 2 + (index >= 9 ? 2 : 0) };
}

export function isPilotDatabase(env: Readonly<Record<string, string | undefined>>): boolean {
  return [env.DATABASE_URL, env.DIRECT_URL].every(value => {
    if (!value) return false;
    try {
      const url = new URL(value);
      return ["postgresql:", "postgres:"].includes(url.protocol) && url.hostname === "127.0.0.1" && url.port === "5432" &&
        url.username === "bloqer_ci" && url.pathname === "/bloqer_ci_pilot" && !url.search && !url.hash;
    } catch { return false; }
  });
}
