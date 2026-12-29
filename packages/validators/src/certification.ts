import { z } from "zod";

export const certificationModeSchema = z.enum(["BLOQER", "OFFICIAL"]);
export const setCertificationModeSchema = z.object({
  projectId: z.string().guid(),
  mode: certificationModeSchema,
  expectedMode: certificationModeSchema.nullable(),
}).strict();
export type SetCertificationModeInput = z.infer<typeof setCertificationModeSchema>;

export const deleteCertificationDraftSchema = z.object({
  projectId: z.string().guid(),
  certificationId: z.string().guid(),
  expectedRevision: z.string().datetime(),
  acknowledgeNotes: z.boolean(),
}).strict();
export type DeleteCertificationDraftInput = z.infer<typeof deleteCertificationDraftSchema>;

export const certificationStatusSchema = z.enum([
  "DRAFT",
  "ISSUED",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
]);

function certificationDate(message: string) {
  return z.string().date(message).refine((date) => !date.startsWith("0000-"), message);
}

/** Omission keeps existing callers on today's tenant date. A cleared or malformed date is invalid. */
export const certificationIssueDateSchema = certificationDate("Fecha de emisión inválida").optional();
const periodStart = certificationDate("Fecha de inicio inválida");
const periodEnd = certificationDate("Fecha de fin inválida");
const headerNote = z.string().max(2000, "Ingresá hasta 2000 caracteres.");

export const createCertificationSchema = z
  .object({
    projectId: z.string().guid("Proyecto inválido"),
    budgetId: z.string().guid("Presupuesto inválido"),
    contractSheetId: z.string().guid("Planilla contractual inválida").optional(),
    periodStart,
    periodEnd,
    notes: headerNote.optional(),
    internalNotes: headerNote.optional(),
  })
  .refine((v) => v.periodEnd >= v.periodStart, {
    message: "La fecha de fin del período no puede ser anterior al inicio",
    path: ["periodEnd"],
  });

export const updateCertificationSchema = z
  .object({
    periodStart: periodStart.optional(),
    periodEnd: periodEnd.optional(),
    notes: headerNote.nullable().optional(),
    internalNotes: headerNote.nullable().optional(),
  })
  .refine((v) => v.periodStart == null || v.periodEnd == null || v.periodEnd >= v.periodStart, {
    message: "La fecha de fin del período no puede ser anterior al inicio",
    path: ["periodEnd"],
  });

export const addCertificationLineSchema = z.object({
  certificationId: z.string().guid(),
  wbsNodeId: z.string().guid("Nodo EDT inválido"),
  physicalPct: z.number().finite().min(0).max(100),
  currentQty: z.number().finite().min(0),
  notes: z.string().max(2000).optional(),
  sortOrder: z.number().int().min(0).optional(),
});

export const updateCertificationLineSchema = z.object({
  physicalPct: z.number().finite().min(0).max(100).optional(),
  currentQty: z.number().finite().min(0).optional(),
  notes: z.string().max(2000).nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
});

export const saveCertificationMeasurementSchema = z.object({
  certificationId: z.string().guid(),
  expectedRevision: z.string().datetime().optional(),
  rows: z
    .array(
      z.object({
        wbsNodeId: z.string().guid(),
        included: z.boolean(),
        /** Canonical decimal string. The service rounds to 4 dp; a JS number is not accepted. */
        currentQty: z.string().trim().max(40).optional(),
        physicalPct: z.string().trim().max(40).optional(),
      }),
    )
    .max(2000),
});

export type CreateCertificationInput = z.infer<typeof createCertificationSchema>;
export type UpdateCertificationInput = z.infer<typeof updateCertificationSchema>;
export type AddCertificationLineInput = z.infer<typeof addCertificationLineSchema>;
export type UpdateCertificationLineInput = z.infer<typeof updateCertificationLineSchema>;
export type SaveCertificationMeasurementInput = z.infer<typeof saveCertificationMeasurementSchema>;
