"use server";

import {
  createPayment,
  PayableBalanceChangedError,
  canRegisterApPayment,
  getTenantModuleGate,
  getCompanyPayableById,
  listPaymentsByPayable,
  getCompanyPaymentById,
  cancelPayment,
  ServiceError,
} from "@bloqer/services";
import {
  createPaymentSchema,
  idempotencyKeySchema,
  type CreatePaymentInput,
} from "@bloqer/validators";
import { getCurrentUser } from "@/lib/auth";
import { matchesPaymentScope, paymentScopeChanged, type PaymentAttemptScope } from "@/features/ap/lib/payment-attempt";
import {
  revalidateProjectCostAndFinancePaths,
  revalidateOperationalFinancePaths,
  revalidateTreasuryPaths,
} from "@/lib/revalidate-project-paths";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

async function getCtx() {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");
  return {
    actorUserId: current.session.user.id!,
    tenantId:    current.tenantCtx.tenantId,
    companyId:   current.tenantCtx.companyId,
    roles:       current.tenantCtx.roles,
  };
}

function handle(err: unknown): { error: string } {
  if (err instanceof ServiceError) return { error: err.message };
  return { error: "Error inesperado" };
}

const FIN_AP = "/finanzas/cuentas-por-pagar";

export async function createCompanyPaymentAction(
  data: CreatePaymentInput,
  expected: PaymentAttemptScope,
): Promise<{ id: string } | { error: string; verify?: boolean; currentBalance?: string }> {
  const ctx = await getCtx();
  const parsed = createPaymentSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  if (!matchesPaymentScope(ctx, expected, parsed.data.payableId, null)) return { error: paymentScopeChanged };
  try {
    const payable = await getCompanyPayableById(parsed.data.payableId, ctx);
    if (payable.companyId !== expected.companyId) return { error: paymentScopeChanged };
    const payment = await createPayment(parsed.data, { ...ctx, companyId: expected.companyId });
    revalidateOperationalFinancePaths(payment.projectId);
    revalidatePath(FIN_AP);
    revalidatePath(`${FIN_AP}/${data.payableId}`);
    revalidatePath("/finanzas/transacciones");
    revalidateTreasuryPaths();
    if (payment.projectId) revalidateProjectCostAndFinancePaths(payment.projectId);
    return { id: payment.id };
  } catch (err) {
    if (err instanceof PayableBalanceChangedError) {
      return { error: err.message, currentBalance: err.currentBalance };
    }
    return { ...handle(err), verify: !(err instanceof ServiceError) || err.code === "CONFLICT" };
  }
}

/** Only a confirmed payment matching the current actor and the exact debt may be recovered. */
export async function verifyPaymentAttemptAction(key: string, expected: PaymentAttemptScope): Promise<string | null> {
  const ctx = await getCtx();
  const parsed = idempotencyKeySchema.safeParse(key);
  if (!parsed.success || !expected || !matchesPaymentScope(ctx, expected, expected.payableId, expected.projectId) ||
      !canRegisterApPayment(ctx.roles) || !(await getTenantModuleGate(ctx)).isEnabled("TREASURY")) return null;
  try {
    const payments = await listPaymentsByPayable(expected.payableId, ctx, expected.projectId ?? undefined);
    const found = payments.find(payment => payment.tenantId === ctx.tenantId && payment.createdBy === ctx.actorUserId &&
      payment.companyId === expected.companyId && payment.projectId === expected.projectId && payment.payableId === expected.payableId &&
      payment.idempotencyKey === parsed.data.toLowerCase() && payment.status === "CONFIRMED");
    return found?.id ?? null;
  } catch (err) {
    if (err instanceof ServiceError) return null;
    throw err;
  }
}

export async function cancelCompanyPaymentAction(
  paymentId: string,
  reason?: string,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getCtx();
  try {
    await getCompanyPaymentById(paymentId, ctx);
    const payment = await cancelPayment(paymentId, ctx, undefined, reason);
    revalidateOperationalFinancePaths(payment.projectId);
    revalidatePath(FIN_AP);
    revalidatePath(`/finanzas/pagos-proveedor/${paymentId}`);
    revalidatePath("/finanzas/transacciones");
    revalidateTreasuryPaths();
    if (payment.projectId) revalidateProjectCostAndFinancePaths(payment.projectId);
    return { ok: true };
  } catch (err) {
    return handle(err);
  }
}
