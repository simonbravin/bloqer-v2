import type { useInvoiceDeviceCopies } from "@/features/ap/lib/use-invoice-device";

type Copies = Pick<ReturnType<typeof useInvoiceDeviceCopies>, "busy" | "active" | "transition">;

/** Claim the encrypted original before the first write. A retry of the same signed
 * operation keeps its claim. Only its owner can release a known rejection. */
export async function reserveChatOriginal(copies: Copies, reservation: { current: string | null },
  key: string, resume: boolean) {
  if (copies.active?.delivery.attempt) {
    throw new Error("Comprobá el guardado en Nueva factura antes de continuar.");
  }
  if (reservation.current === key) return;
  if (copies.busy) throw new Error("Esperá a que se proteja el archivo.");
  if (!copies.active) return;
  if (copies.active.delivery.kind === "uncertain" && resume) return;
  if (copies.active.delivery.kind !== "pending") {
    throw new Error("Revisá el guardado anterior antes de iniciar otro ingreso.");
  }
  await copies.transition({ kind: "uncertain" });
  reservation.current = key;
  return async () => {
    if (reservation.current !== key) return;
    await copies.transition({ kind: "pending" });
    reservation.current = null;
  };
}

/** A missing reply leaves the device copy reserved. Never release it on a timeout
 * or after a retry that may already have reached the server. */
export async function startReservedUpload<T extends { data?: unknown; uncertain?: boolean; denied?: boolean }>(
  reserve: () => Promise<undefined | (() => Promise<void>)>, start: () => Promise<T>, live: () => boolean,
) {
  const release = await reserve();
  if (!live()) { await release?.(); return; }
  const response = await start();
  if (!response.data && !response.uncertain) {
    try { await release?.(); } catch (error) {
      // A stale local copy must never prevent the UI from closing on loss of access.
      if (!response.denied) throw error;
    }
  }
  return response;
}
