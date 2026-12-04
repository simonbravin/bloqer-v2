import { z } from "zod";
import { moneyAmountString } from "./money";
import { americasCurrencyCodeSchema } from "./tenant-settings";

const contractMoney = moneyAmountString.refine(value => value.replace("-", "").split(".")[0]!.length <= 14, "El importe excede la capacidad del contrato.");
const version = z.string().regex(/^[0-9a-f]{64}$/, "Actualizá la ficha antes de continuar.");
const optionalDate = z.iso.date().nullish().transform(value => value ?? null);
const auditReason = z.string().trim().min(1, "Escribí el motivo.").max(400, "El motivo admite hasta 400 caracteres.");

export const createProjectContractSchema = z.object({
  id: z.string().uuid(), projectId: z.string().guid(), currency: americasCurrencyCodeSchema,
  baseAmount: contractMoney.refine(value => !value.startsWith("-"), "El monto original no puede ser negativo."),
  startDate: z.iso.date(), endDate: z.iso.date(),
}).refine(value => value.endDate >= value.startDate, "La fecha de fin debe ser igual o posterior al inicio.");

export const contractActivationSchema = z.object({ expectedVersion: version, documentId: z.string().guid() });

const addendumDraft = z.object({
  reason: z.string().trim().min(1, "Escribí el motivo del cambio."),
  amountDelta: contractMoney, newEndDate: optionalDate, effectiveDate: z.iso.date(),
}).refine(value => value.amountDelta !== "0.00" || value.newEndDate !== null, "Indicá un cambio en el monto o en la fecha de fin.")
  .refine(value => !value.newEndDate || value.newEndDate >= value.effectiveDate, "El nuevo fin no puede ser anterior a la vigencia.");

export const createContractAddendumSchema = addendumDraft.and(z.object({ id: z.string().uuid(), sourceChangeOrderId: z.string().guid().nullish() }));
export const updateContractAddendumSchema = addendumDraft.and(z.object({ expectedVersion: version }));
export const transitionContractAddendumSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("submit"), expectedVersion: version }),
  z.object({ action: z.literal("approve"), expectedVersion: version }),
  z.object({ action: z.literal("sign"), expectedVersion: version, documentId: z.string().guid("Elegí el PDF firmado.") }),
  z.object({ action: z.literal("return"), expectedVersion: version, reason: auditReason }),
  z.object({ action: z.literal("cancel"), expectedVersion: version, reason: auditReason }),
]);
export type CreateProjectContractInput = z.input<typeof createProjectContractSchema>;
export type ContractActivationInput = z.input<typeof contractActivationSchema>;
export type CreateContractAddendumInput = z.input<typeof createContractAddendumSchema>;
export type UpdateContractAddendumInput = z.input<typeof updateContractAddendumSchema>;
export type TransitionContractAddendumInput = z.input<typeof transitionContractAddendumSchema>;
