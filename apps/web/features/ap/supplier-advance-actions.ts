"use server";

import { refundSupplierAdvance, registerSupplierAdvance, reverseSupplierAdvanceMovement, ServiceError } from "@bloqer/services";
import { refundSupplierAdvanceSchema, registerSupplierAdvanceSchema } from "@bloqer/validators";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { revalidateOperationalFinancePaths } from "@/lib/revalidate-project-paths";

type Operation = { kind: "register" } | { kind: "refund"; advanceId: string } |
  { kind: "reverse"; advanceId: string; movementId: string };

export async function saveSupplierAdvanceAction(projectId: string, operation: Operation, form: FormData) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) return { error: "Iniciá sesión para continuar." };
  const data = Object.fromEntries(form.entries());
  try {
    if (operation.kind === "register") {
      const result = registerSupplierAdvanceSchema.safeParse({ ...data, projectId });
      if (!result.success) return { error: result.error.issues[0]?.message ?? "Revisá los datos del anticipo." };
      await registerSupplierAdvance(result.data, ctx);
    } else if (operation.kind === "refund") {
      const result = refundSupplierAdvanceSchema.safeParse(data);
      if (!result.success) return { error: result.error.issues[0]?.message ?? "Revisá los datos de la devolución." };
      await refundSupplierAdvance(projectId, operation.advanceId, result.data, ctx);
    } else {
      await reverseSupplierAdvanceMovement(projectId, operation.advanceId, operation.movementId, String(data.reason ?? ""), ctx);
    }
    revalidateOperationalFinancePaths(projectId);
    return { success: true };
  } catch (error) {
    return { error: error instanceof ServiceError ? error.message : "No se pudo confirmar la operación. Revisá el estado antes de reintentar." };
  }
}
