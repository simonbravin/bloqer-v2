import { getCompanyById, listPurchaseRequestWbsOptions, type ServiceContext } from "@bloqer/services";

/** A shared project must use the company selected when the request is opened. */
export async function getNewRequestOptions(projectId: string, ctx: ServiceContext & { companyId: string }) {
  const [company, wbsOptions] = await Promise.all([
    getCompanyById(ctx.companyId, ctx),
    listPurchaseRequestWbsOptions(projectId, ctx),
  ]);
  return {
    draftActor: { tenantId: ctx.tenantId, actorUserId: ctx.actorUserId },
    companyId: ctx.companyId, companyName: company.legalName?.trim() || company.name, wbsOptions,
  };
}
