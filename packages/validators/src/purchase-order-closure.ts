import { z } from "zod";

export const purchaseOrderClosureInputSchema = z.object({
  purchaseOrderId: z.string().uuid(),
  requestKey: z.string().uuid(),
  reviewFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  reason: z.string().trim().min(3, "Ingresá un motivo de al menos 3 caracteres").max(2000),
  acknowledgesObligations: z.literal(true),
}).strict();
export type PurchaseOrderClosureInput = z.infer<typeof purchaseOrderClosureInputSchema>;
