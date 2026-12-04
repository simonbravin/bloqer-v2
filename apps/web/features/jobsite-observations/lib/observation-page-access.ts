import { ServiceError } from "@bloqer/services";
import { notFound, redirect } from "next/navigation";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export async function observationContext() {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  return ctx;
}

export function handleObservationPageError(error: unknown): never {
  if (error instanceof ServiceError && (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")) notFound();
  throw error;
}
