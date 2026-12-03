import { ServiceError } from "@bloqer/services";
import { notFound, redirect } from "next/navigation";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export async function rfiContext() {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  return ctx;
}

export function handleRfiPageError(error: unknown): never {
  if (error instanceof ServiceError && (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")) notFound();
  throw error;
}

export const rfiStatusLabels: Record<string, string> = {
  DRAFT: "Borrador", SUBMITTED: "Enviada", ANSWERED: "Respondida", CLOSED: "Cerrada", CANCELLED: "Cancelada",
};
