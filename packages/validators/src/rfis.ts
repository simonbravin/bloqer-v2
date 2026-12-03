import { z } from "zod";

export const rfiDraftSchema = z.object({
  subject: z.string().trim().min(1, "Escribí el asunto."),
  description: z.string().trim().min(1, "Escribí la consulta."),
  priority: z.string().trim().nullish().transform(value => value || null),
  raisedToUserId: z.string().guid().nullish().transform(value => value ?? null),
  raisedToContactId: z.string().guid().nullish().transform(value => value ?? null),
}).refine(value => Boolean(value.raisedToUserId) !== Boolean(value.raisedToContactId), {
  message: "Elegí un único destinatario para la consulta.",
});

export const createProjectRfiSchema = z.object({ id: z.string().uuid(), projectId: z.string().guid() }).and(rfiDraftSchema);
export const rfiTransitionSchema = z.object({
  action: z.enum(["submit", "answer", "close", "cancel"]),
  expectedVersion: z.string().regex(/^[0-9a-f]{64}$/, "Actualizá la ficha antes de continuar."),
  response: z.string().trim().nullish().transform(value => value || null),
  reason: z.string().trim().nullish().transform(value => value || null),
});
export type RfiDraftInput = z.input<typeof rfiDraftSchema>;
export type CreateProjectRfiInput = z.input<typeof createProjectRfiSchema>;
export type RfiTransitionInput = z.input<typeof rfiTransitionSchema>;
