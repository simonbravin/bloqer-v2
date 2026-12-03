import { z } from "zod";

export const createJobsiteObservationSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().guid(),
  description: z.string().trim().min(1, "Describí la observación."),
  assigneeUserId: z.string().guid("Elegí un responsable."),
});

export type CreateJobsiteObservationInput = z.infer<typeof createJobsiteObservationSchema>;
