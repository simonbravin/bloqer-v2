import { notFound, redirect } from "next/navigation";
import { ServiceError } from "@bloqer/services";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export async function projectOperationContext() {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  return ctx;
}

export function handleProjectOperationPageError(error: unknown): never {
  if (error instanceof ServiceError && (error.code === "FORBIDDEN" || error.code === "NOT_FOUND")) notFound();
  throw error;
}
