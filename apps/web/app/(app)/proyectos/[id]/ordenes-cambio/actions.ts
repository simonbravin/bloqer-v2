"use server";

import { revalidatePath } from "next/cache";
import { ServiceError, createProjectChangeOrder, transitionProjectChangeOrder, updateProjectChangeOrder } from "@bloqer/services";
import { createProjectChangeOrderSchema, transitionProjectChangeOrderSchema, updateProjectChangeOrderSchema } from "@bloqer/validators";
import { isUuid } from "@bloqer/utils";
import { projectOperationContext } from "@/lib/project-operation-context";

function field(data: FormData, name: string) {
  const values = data.getAll(name);
  return values.length === 1 && typeof values[0] === "string" ? values[0].trim() : "";
}

function draftFields(data: FormData) {
  const impact = field(data, "impact");
  if (impact !== "internal" && impact !== "contractual") return { error: "Elegí un único impacto del cambio." };
  for (const key of ["sourceRfiId", "contractId"]) {
    const values = data.getAll(key);
    if (values.length > 1 || values.some(value => typeof value !== "string")) {
      return { error: "Revisá la consulta y el contrato de la orden." };
    }
  }
  const items = data.getAll("costItemId");
  const quantities = data.getAll("quantityDelta");
  const costs = data.getAll("estimatedUnitCost");
  if (items.length !== quantities.length || items.length !== costs.length ||
      [items, quantities, costs].some(column => column.some(value => typeof value !== "string"))) {
    return { error: "Cada partida debe tener una cantidad y un costo unitario." };
  }
  return {
    description: field(data, "description"), currency: field(data, "currency"),
    sourceRfiId: field(data, "sourceRfiId") || undefined, contractId: field(data, "contractId") || undefined,
    requiresAddendum: impact === "contractual",
    lines: items.map((key, index) => ({
      costItemId: String(key), quantityDelta: String(quantities[index]), estimatedUnitCost: String(costs[index]),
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
  const draft = draftFields(data);
  if (draft.error) return { error: draft.error };
  if (!draft.sourceRfiId) return { error: "Elegí una consulta técnica de origen." };
  const parsed = createProjectChangeOrderSchema.safeParse({ ...draft, id: field(data, "id"), projectId });
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };
  return save(projectId, () => createProjectChangeOrder(parsed.data, ctx), data);
}

export async function updateChangeOrderAction(projectId: string, orderId: string, data: FormData) {
  const ctx = await projectOperationContext();
  const draft = draftFields(data);
  if (draft.error) return { error: draft.error };
  const parsed = updateProjectChangeOrderSchema.safeParse({ ...draft, expectedVersion: field(data, "version") });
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
