"use server";

import { refundSupplierAdvance, registerSupplierAdvance, reverseSupplierAdvanceMovement, ServiceError, verifySupplierAdvanceAttempt } from "@bloqer/services";
import { refundSupplierAdvanceSchema, registerSupplierAdvanceSchema } from "@bloqer/validators";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { revalidateOperationalFinancePaths } from "@/lib/revalidate-project-paths";
import { advanceContext, type AdvanceDestination, type AdvanceOperation } from "./lib/supplier-advance-attempt";

const changed = "Cambió la cuenta, la empresa o la obra. Volvé a abrir Anticipos a proveedores.";

export async function verifySupplierAdvanceAction(expected: AdvanceDestination, operation: Exclude<AdvanceOperation, { kind: "reverse" }>, key: string) {
  const ctx = advanceContext(await buildTenantServiceContext(), expected);
  if (!ctx) return { error: changed };
  try {
    const saved = await verifySupplierAdvanceAttempt(expected.projectId, operation, key, ctx);
    if (!saved) return { error: "Todavía no encontramos ese movimiento. Revisá el estado y reintentá con los mismos datos." };
    revalidateOperationalFinancePaths(expected.projectId);
    return { id: saved.id, reversed: saved.reversed };
  } catch (error) {
    return { error: error instanceof ServiceError ? error.message : "No se pudo verificar el movimiento. Volvé a consultar." };
  }
}

export async function saveSupplierAdvanceAction(expected: AdvanceDestination, operation: AdvanceOperation, form: FormData) {
  const ctx = advanceContext(await buildTenantServiceContext(), expected);
  if (!ctx) return { error: changed };
  const { projectId } = expected;
  const data = Object.fromEntries(form.entries());
  try {
    if (operation.kind === "register") {
      const result = registerSupplierAdvanceSchema.safeParse({ ...data, projectId });
      if (!result.success) return { error: result.error.issues[0]?.message ?? "Revisá los datos del anticipo." };
      if (result.data.purchaseOrderId !== operation.purchaseOrderId) return { error: changed };
      await registerSupplierAdvance(result.data, ctx);
    } else if (operation.kind === "refund") {
      const result = refundSupplierAdvanceSchema.safeParse(data);
      if (!result.success) return { error: result.error.issues[0]?.message ?? "Revisá los datos de la devolución." };
      await refundSupplierAdvance(projectId, operation.advanceId, result.data, ctx);
    } else if (operation.kind === "reverse") {
      await reverseSupplierAdvanceMovement(projectId, operation.advanceId, operation.movementId, String(data.reason ?? ""), ctx);
    } else return { error: changed };
    revalidateOperationalFinancePaths(projectId);
    return { success: true as const };
  } catch (error) {
    return { error: error instanceof ServiceError ? error.message : "No se pudo confirmar la operación. Revisá el estado antes de reintentar.",
      verify: !(error instanceof ServiceError) || error.code === "CONFLICT" };
  }
}
