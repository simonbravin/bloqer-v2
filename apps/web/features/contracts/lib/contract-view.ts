import { notFound, redirect } from "next/navigation";
import { ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export async function contractContext() {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  return ctx;
}

export function handleContractPageError(error: unknown): never {
  if (error instanceof ServiceError && (error.code === "FORBIDDEN" || error.code === "NOT_FOUND")) notFound();
  throw error;
}

export function contractReference(id: string) {
  return id.slice(-8).toUpperCase();
}

export const contractStatusLabels: Record<string, string> = {
  DRAFT: "Borrador", ACTIVE: "Activo", EXPIRED: "Vencido", CANCELLED: "Cancelado",
};
export const addendumStatusLabels: Record<string, string> = {
  DRAFT: "Borrador", IN_REVIEW: "En revisión", APPROVED: "Aprobada", SIGNED: "Firmada", CANCELLED: "Cancelada",
};
