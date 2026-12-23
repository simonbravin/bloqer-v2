"use server";

import { revalidatePath } from "next/cache";
import { getMultiOrderPilot, saveMultiOrderPilot, postMultiOrderPilot, recordMultiOrderPilotCredit, recordMultiOrderPilotPriceDebit } from "@bloqer/services/multi-order-invoice-pilot";
import { PayableBalanceChangedError, ServiceError } from "@bloqer/services";
import { isPilotDatabase, type MultiOrderPilotCase } from "@bloqer/database/multi-order-pilot-fixture";
import { notFound, redirect } from "next/navigation";
import { previewMultiOrderInvoiceDemo } from "@bloqer/services/multi-order-invoice-demo";
import { getCurrentUser, getSession } from "@/lib/auth";
import { revalidateOperationalFinancePaths } from "@/lib/revalidate-project-paths";
import { isMultiOrderInvoiceDemoEnabled } from "./demo-environment";

export async function calculateDemoAllocation(
  input?: Parameters<typeof previewMultiOrderInvoiceDemo>[0],
) {
  if (!isMultiOrderInvoiceDemoEnabled()) notFound();
  if (!(await getSession())) redirect("/login");
  return previewMultiOrderInvoiceDemo(input);
}

async function pilotContext() {
  if (!isMultiOrderInvoiceDemoEnabled() || !isPilotDatabase(process.env)) notFound();
  const user = await getCurrentUser();
  if (!user?.tenantCtx) redirect("/login");
  return { actorUserId: user.session.user.id, tenantId: user.tenantCtx.tenantId, companyId: user.tenantCtx.companyId, roles: user.tenantCtx.roles };
}

export async function readPilot(key: MultiOrderPilotCase) {
  if (!isPilotDatabase(process.env)) return null;
  return getMultiOrderPilot(key, await pilotContext());
}

type PilotCommand = { action: "save"; input: NonNullable<Parameters<typeof previewMultiOrderInvoiceDemo>[0]>; version: string | null; afterCancellationId: string | null } |
  { action: "issue"; id: string; version: string } |
  { action: "pay"; id: string; version: string; reviewedBalance: string };

export async function recordPilot(key: MultiOrderPilotCase, command: PilotCommand) {
  const ctx = await pilotContext();
  return recordPilotChange(() => command.action === "save"
    ? saveMultiOrderPilot(key, command.input, command.version, ctx, command.afterCancellationId)
    : postMultiOrderPilot(key, command.id, command.version, command.action, ctx,
        command.action === "pay" ? command.reviewedBalance : undefined));
}

export async function recordPilotCredit(key: MultiOrderPilotCase, invoiceId: string,
  command: Parameters<typeof recordMultiOrderPilotCredit>[2]) {
  const ctx = await pilotContext();
  return recordPilotChange(() => recordMultiOrderPilotCredit(key, invoiceId, command, ctx));
}

export async function recordPilotPriceDebit(key: MultiOrderPilotCase, invoiceId: string,
  command: Parameters<typeof recordMultiOrderPilotPriceDebit>[2]) {
  const ctx = await pilotContext();
  return recordPilotChange(() => recordMultiOrderPilotPriceDebit(key, invoiceId, command, ctx));
}

async function recordPilotChange(work: () => Promise<{ projectId: string }>) {
  try {
    const { projectId } = await work();
    revalidateOperationalFinancePaths(projectId);
    revalidatePath("/ayuda/demo-factura-dos-ordenes");
    return { ok: true as const };
  } catch (error) {
    if (error instanceof PayableBalanceChangedError) revalidatePath("/ayuda/demo-factura-dos-ordenes");
    if (error instanceof ServiceError) return { ok: false as const, error: error.message };
    throw error;
  }
}
