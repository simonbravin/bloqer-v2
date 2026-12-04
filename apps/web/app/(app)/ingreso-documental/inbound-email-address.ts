import { getInboundEmailEnv } from "@bloqer/config";
import { canMutateApForScope, type ServiceContext } from "@bloqer/services";

export function inboundEmailAddressForInbox(
  ctx: Pick<ServiceContext, "roles" | "tenantId" | "companyId">,
  projectId: string | null,
  readConfig = getInboundEmailEnv,
): string | null {
  // Mail enters the company inbox without a project. A project-only operator cannot review it.
  if (projectId !== null || !ctx.companyId || !canMutateApForScope(ctx.roles, null)) return null;
  const route = readConfig()?.routes.find(entry => entry.companyId === ctx.companyId && entry.tenantId === ctx.tenantId);
  return route?.address ?? null;
}
