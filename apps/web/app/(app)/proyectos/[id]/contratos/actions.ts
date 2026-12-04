"use server";

import { revalidatePath } from "next/cache";
import {
  ServiceError, activateProjectContract, createContractAddendum, createProjectContract,
  transitionContractAddendum, updateContractAddendum,
} from "@bloqer/services";
import { americasCurrencyCodeSchema, transitionContractAddendumSchema } from "@bloqer/validators";
import { isUuid } from "@bloqer/utils";
import { contractContext } from "@/features/contracts/lib/contract-view";

function field(data: FormData, name: string) {
  return String(data.get(name) ?? "").trim();
}

function addendumFields(data: FormData) {
  return {
    amountDelta: field(data, "amountDelta"),
    effectiveDate: field(data, "effectiveDate"),
    newEndDate: field(data, "newEndDate") || undefined,
    reason: field(data, "reason"),
  };
}

async function save(projectId: string, contractId: string | null, write: () => Promise<{ id: string }>, sourceChangeOrderId?: string | null) {
  try {
    const result = await write();
    const list = `/proyectos/${projectId}/contratos`;
    const detail = `${list}/${contractId ?? result.id}`;
    revalidatePath(list);
    revalidatePath(detail);
    if (sourceChangeOrderId && isUuid(sourceChangeOrderId)) revalidatePath(`/proyectos/${projectId}/ordenes-cambio/${sourceChangeOrderId}`);
    return { id: result.id };
  } catch (error) {
    if (error instanceof ServiceError) return { error: error.message, conflict: error.code === "CONFLICT" };
    throw error;
  }
}

export async function createContractAction(projectId: string, data: FormData) {
  const ctx = await contractContext();
  const currency = americasCurrencyCodeSchema.safeParse(field(data, "currency"));
  if (!currency.success) return { error: "Elegí una moneda habilitada." };
  return save(projectId, null, () => createProjectContract({
    projectId, id: field(data, "id"), baseAmount: field(data, "baseAmount"), currency: currency.data,
    startDate: field(data, "startDate"), endDate: field(data, "endDate"),
  }, ctx));
}

export async function activateContractAction(projectId: string, contractId: string, data: FormData) {
  const ctx = await contractContext();
  return save(projectId, contractId, () => activateProjectContract(projectId, contractId,
    { expectedVersion: field(data, "version"), documentId: field(data, "documentId") }, ctx));
}

export async function createAddendumAction(projectId: string, contractId: string, sourceChangeOrderId: string | null, data: FormData) {
  const ctx = await contractContext();
  return save(projectId, contractId, () => createContractAddendum(projectId, contractId,
    { id: field(data, "id"), ...addendumFields(data), sourceChangeOrderId: sourceChangeOrderId ?? undefined }, ctx), sourceChangeOrderId);
}

export async function editAddendumAction(projectId: string, contractId: string, addendumId: string, sourceChangeOrderId: string | null, data: FormData) {
  const ctx = await contractContext();
  return save(projectId, contractId, () => updateContractAddendum(projectId, contractId, addendumId,
    { ...addendumFields(data), expectedVersion: field(data, "version") }, ctx), sourceChangeOrderId);
}

export async function changeAddendumAction(projectId: string, contractId: string, addendumId: string, sourceChangeOrderId: string | null, data: FormData) {
  const ctx = await contractContext();
  const parsed = transitionContractAddendumSchema.safeParse({
    action: field(data, "action"), expectedVersion: field(data, "version"), documentId: field(data, "documentId"), reason: field(data, "reason"),
  });
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { error: first && first.path[0] !== "action" ? first.message : "Elegí una acción válida para la adenda." };
  }
  return save(projectId, contractId, () => transitionContractAddendum(projectId, contractId, addendumId, parsed.data, ctx), sourceChangeOrderId);
}
