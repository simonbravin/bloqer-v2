"use server";

import { revalidatePath } from "next/cache";
import { ServiceError, createProjectChangeOrder, transitionProjectChangeOrder, updateProjectChangeOrder } from "@bloqer/services";
import { createProjectChangeOrderSchema, transitionProjectChangeOrderSchema, updateProjectChangeOrderSchema } from "@bloqer/validators";
import { isUuid } from "@bloqer/utils";
import { projectOperationContext } from "@/lib/project-operation-context";

function field(data: FormData, name: string) {
  return String(data.get(name) ?? "").trim();
}

function draftFields(data: FormData) {
  const quantities = data.getAll("quantityDelta");
  const costs = data.getAll("estimatedUnitCost");
  return {
    description: field(data, "description"), currency: field(data, "currency"),
    sourceRfiId: field(data, "sourceRfiId") || undefined, contractId: field(data, "contractId") || undefined,
    requiresAddendum: field(data, "impact") === "contractual",
    lines: data.getAll("costItemId").map((key, index) => ({
      costItemId: String(key), quantityDelta: String(quantities[index] ?? ""), estimatedUnitCost: String(costs[index] ?? ""),
    })),
  };
}

async function save(projectId: string, write: () => Promise<{ id: string }>, data: FormData) {
  try {
    const result = await write();
    const project = `/proyectos/${projectId}`;
    revalidatePath(project + "/ordenes-cambio");
    revalidatePath(`${project}/ordenes-cambio/${result.id}`);
    for (const key of ["sourceRfiId", "previousRfiId"]) {
      const id = field(data, key);
      if (isUuid(id)) revalidatePath(`${project}/consultas-tecnicas/${id}`);
    }
    return { id: result.id };
  } catch (error) {
    if (error instanceof ServiceError) return { error: error.message, conflict: error.code === "CONFLICT" };
    throw error;
  }
}

export async function createChangeOrderAction(projectId: string, data: FormData) {
  const ctx = await projectOperationContext();
  const parsed = createProjectChangeOrderSchema.safeParse({ ...draftFields(data), id: field(data, "id"), projectId });
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };
  return save(projectId, () => createProjectChangeOrder(parsed.data, ctx), data);
}

export async function updateChangeOrderAction(projectId: string, orderId: string, data: FormData) {
  const ctx = await projectOperationContext();
  const parsed = updateProjectChangeOrderSchema.safeParse({ ...draftFields(data), expectedVersion: field(data, "version") });
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };
  return save(projectId, () => updateProjectChangeOrder(projectId, orderId, parsed.data, ctx), data);
}

export async function transitionChangeOrderAction(projectId: string, orderId: string, data: FormData) {
  const ctx = await projectOperationContext();
  const parsed = transitionProjectChangeOrderSchema.safeParse({
    action: field(data, "action"), expectedVersion: field(data, "version"), reason: field(data, "reason") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };
  return save(projectId, () => transitionProjectChangeOrder(projectId, orderId, parsed.data, ctx), data);
}
