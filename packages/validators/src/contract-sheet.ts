import { z } from "zod";

const pct = z
  .string()
  .trim()
  .regex(
    /^(?:\d{1,2}(?:\.\d{1,4})?|100(?:\.0{1,4})?)$/,
    "El porcentaje debe estar entre 0 y 100 con hasta cuatro decimales",
  );
const code = z.string().trim().min(1).max(100);
const name = z.string().trim().min(1).max(1000);

export const contractSheetItemSchema = z.strictObject({
  code,
  name,
  groupCode: code.optional(),
  groupName: name.optional(),
  unit: z.string().trim().min(1).max(50),
  quantity: z
    .string()
    .trim()
    .regex(/^\d{1,14}(?:\.\d{1,4})?$/, "Cantidad inválida")
    .refine((v) => /[1-9]/.test(v), "La cantidad debe ser positiva"),
  incidencePct: pct,
  amount: z
    .string()
    .trim()
    .regex(/^\d{1,14}(?:\.\d{1,2})?$/, "Importe de partida inválido"),
  sourceRow: z.number().int().min(1).max(1048576).optional(),
  wbsNodeIds: z.array(z.string().guid()).max(2000).optional(),
});

export const publishContractSheetSchema = z.strictObject({
  projectId: z.string().guid(),
  budgetId: z.string().guid(),
  contractId: z.string().guid(),
  addendumId: z.string().guid().optional(),
  sourceName: z.string().trim().min(1).max(255).optional(),
  items: z.array(contractSheetItemSchema).min(1).max(2000),
});

export const saveContractMeasurementSchema = z.strictObject({
  certificationId: z.string().guid(),
  expectedRevision: z.string().datetime(),
  rows: z
    .array(
      z.discriminatedUnion("included", [
        z.strictObject({ contractItemId: z.string().guid(), included: z.literal(false) }),
        z.strictObject({
          contractItemId: z.string().guid(),
          included: z.literal(true),
          previousPct: pct,
          periodPct: pct,
          physicalPct: pct,
        }),
      ]),
    )
    .min(1)
    .max(2000),
});
export type PublishContractSheetInput = z.infer<typeof publishContractSheetSchema>;
export type SaveContractMeasurementInput = z.infer<typeof saveContractMeasurementSchema>;

export const reviewContractMeasurementSchema = z.strictObject({
  sheetName: z.string().trim().min(1).max(31).optional(),
  blockStartColumn: z
    .string()
    .trim()
    .regex(/^[a-zA-Z]{1,3}$/),
  expectedRevision: z.string().datetime().optional(),
  reviewed: z
    .array(
      z.strictObject({
        contractItemId: z.string().guid(),
        periodPct: pct,
        physicalPct: pct,
      }),
    )
    .max(2000)
    .optional(),
});
