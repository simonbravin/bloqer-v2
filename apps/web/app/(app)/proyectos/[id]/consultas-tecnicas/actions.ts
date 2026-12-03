"use server";

import {
  createProjectRfi, ServiceError, setProjectRfiResponseDays, transitionProjectRfi, updateProjectRfiDraft,
} from "@bloqer/services";
import { revalidatePath } from "next/cache";
import { rfiContext } from "@/features/rfis/lib/rfi-view";

function handle(error: unknown) {
  if (error instanceof ServiceError) return { error: error.message, conflict: error.code === "CONFLICT" };
  throw error;
}

function refresh(projectId: string, id?: string) {
  const list = `/proyectos/${projectId}/consultas-tecnicas`;
  revalidatePath(list);
  if (id) revalidatePath(`${list}/${id}`);
}

function draftFields(form: FormData) {
  const raw = form.get("recipient");
  const [kind, id] = typeof raw === "string" ? raw.split(":") : [];
  return {
    subject: String(form.get("subject") ?? "").trim(),
    description: String(form.get("description") ?? "").trim(),
    priority: String(form.get("priority") ?? "").trim() || null,
    raisedToUserId: kind === "USER" ? id : null,
    raisedToContactId: kind === "CONTACT" ? id : null,
  };
}

export async function createRfiAction(projectId: string, form: FormData) {
  const ctx = await rfiContext();
  try {
    const result = await createProjectRfi({ projectId, id: String(form.get("id") ?? ""), ...draftFields(form) }, ctx);
    refresh(projectId, result.id);
    return result;
  } catch (error) { return handle(error); }
}

export async function updateRfiAction(projectId: string, id: string, form: FormData) {
  const ctx = await rfiContext();
  try {
    const result = await updateProjectRfiDraft(projectId, id, draftFields(form), String(form.get("version") ?? ""), ctx);
    refresh(projectId, id);
    return result;
  } catch (error) { return handle(error); }
}

export async function saveRfiDaysAction(projectId: string, days: number, expectedDays: number | null) {
  const ctx = await rfiContext();
  try {
    await setProjectRfiResponseDays(projectId, days, ctx, expectedDays);
    refresh(projectId);
    return { ok: true as const };
  } catch (error) { return handle(error); }
}

export async function changeRfiStateAction(projectId: string, id: string, input: {
  action: "submit" | "answer" | "close" | "cancel"; expectedVersion: string; response?: string; reason?: string;
}) {
  const ctx = await rfiContext();
  try {
    const result = await transitionProjectRfi(projectId, id, input, ctx);
    refresh(projectId, id);
    return result;
  } catch (error) { return handle(error); }
}
