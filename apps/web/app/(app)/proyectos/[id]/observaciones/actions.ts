"use server";

import { closeJobsiteObservation, createJobsiteObservation, saveJobsiteObservationNote, ServiceError } from "@bloqer/services";
import { createJobsiteObservationSchema } from "@bloqer/validators";
import { revalidatePath } from "next/cache";
import { observationContext } from "@/features/jobsite-observations/lib/observation-page-access";

function mutationError(error: unknown) {
  if (error instanceof ServiceError) return { error: error.message };
  throw error;
}

function refreshObservation(projectId: string, id: string) {
  const list = `/proyectos/${projectId}/observaciones`;
  revalidatePath(list);
  revalidatePath(`${list}/${id}`);
}

export async function registerObservationAction(projectId: string, form: FormData) {
  const ctx = await observationContext();
  const input = createJobsiteObservationSchema.safeParse({
    projectId,
    id: form.get("id"),
    description: form.get("description"),
    assigneeUserId: form.get("assigneeUserId"),
  });
  if (!input.success) return { error: input.error.issues[0]?.message ?? "Revisá los campos de la observación." };
  try {
    const result = await createJobsiteObservation(input.data, ctx);
    refreshObservation(projectId, result.id);
    return result;
  } catch (error) {
    return mutationError(error);
  }
}

export async function saveObservationNoteAction(projectId: string, id: string, note: string, reviewToken: string) {
  const ctx = await observationContext();
  try {
    const result = await saveJobsiteObservationNote(projectId, id, note, reviewToken, ctx);
    refreshObservation(projectId, id);
    return result;
  } catch (error) {
    return mutationError(error);
  }
}

export async function closeObservationAction(projectId: string, id: string, reviewToken: string) {
  const ctx = await observationContext();
  try {
    const result = await closeJobsiteObservation(projectId, id, reviewToken, ctx);
    refreshObservation(projectId, id);
    return result;
  } catch (error) {
    return mutationError(error);
  }
}
