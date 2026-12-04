import { z } from "zod";
import { roundQty } from "@bloqer/utils";

const expectedVersion = z.string().regex(/^[0-9a-f]{64}$/, "Actualizá la orden antes de continuar.");
const scopedId = z
  .string()
  .guid()
  .nullish()
  .transform((value) => value ?? null);
const signedQty = z
  .string()
  .trim()
  .regex(/^-?\d+(?:\.\d+)?$/, "Ingresá un decimal válido.")
  .transform((value) => roundQty(value))
  .refine(
    (value) => value.replace("-", "").split(".")[0]!.length <= 14,
    "La cantidad o el costo excede la capacidad admitida.",
  );
const reason = z.string().trim().min(1, "Escribí el motivo.").max(400, "El motivo admite hasta 400 caracteres.");
const line = z.object({
  costItemId: z.string().guid(),
  quantityDelta: signedQty,
  estimatedUnitCost: signedQty.refine(
    (value) => !value.startsWith("-"),
    "El costo unitario estimado no puede ser negativo.",
  ),
});
const proposal = z
  .object({
    description: z.string().trim().min(1, "Describí el cambio y su motivo."),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Moneda de presupuesto inválida."),
    requiresAddendum: z.boolean(),
    sourceRfiId: scopedId,
    contractId: scopedId,
    lines: z.array(line).min(1, "Elegí al menos una partida afectada."),
  })
  .refine((value) => !value.requiresAddendum || value.contractId, "Elegí el contrato afectado.")
  .refine(
    (value) => new Set(value.lines.map((item) => item.costItemId)).size === value.lines.length,
    "Cada partida puede aparecer una vez por orden.",
  );
export const createProjectChangeOrderSchema = proposal.and(
  z.object({ id: z.string().uuid(), projectId: z.string().guid() }),
);
export const updateProjectChangeOrderSchema = proposal.and(z.object({ expectedVersion }));
export const transitionProjectChangeOrderSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("submit"), expectedVersion }),
  z.object({ action: z.literal("approve"), expectedVersion, reason: reason.optional() }),
  z.object({ action: z.literal("reject"), expectedVersion, reason }),
  z.object({ action: z.literal("revise"), expectedVersion, reason: reason.optional() }),
  z.object({ action: z.literal("apply"), expectedVersion, reason: reason.optional() }),
  z.object({ action: z.literal("cancel"), expectedVersion, reason }),
]);
export type CreateProjectChangeOrderInput = z.input<typeof createProjectChangeOrderSchema>;
export type UpdateProjectChangeOrderInput = z.input<typeof updateProjectChangeOrderSchema>;
export type TransitionProjectChangeOrderInput = z.input<typeof transitionProjectChangeOrderSchema>;
