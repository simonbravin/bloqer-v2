import { can } from "@bloqer/domain";
import {
  canEditPurchaseRequests,
  getCompanyById,
  getCompanyProcurementSettingsForProject,
  type TenantModuleGate,
  listProcurementSuppliers,
  listProcurementWbsOptions,
  listProducts,
  type ServiceContext,
} from "@bloqer/services";
import { toContactPickerOption } from "@/lib/searchable-options";

/** Both entry points resolve the same company before reading budgets, products and policy. */
export async function getNewOrderOptions(projectId: string, ctx: ServiceContext & { companyId: string }, gate: TenantModuleGate) {
  const [suppliers, wbsOptions, products, settings, company] = await Promise.all([
    listProcurementSuppliers(projectId, ctx),
    listProcurementWbsOptions(projectId, ctx),
    gate.isEnabled("INVENTORY") && can(ctx.roles, "VIEW", "INVENTORY")
      ? listProducts({ status: "ACTIVE" }, ctx)
      : { data: [] },
    getCompanyProcurementSettingsForProject(projectId, ctx),
    getCompanyById(ctx.companyId, ctx),
  ]);
  return {
    draftActor: { tenantId: ctx.tenantId, actorUserId: ctx.actorUserId },
    companyId: ctx.companyId,
    canCreateRequest: canEditPurchaseRequests(ctx.roles),
    companyName: company.legalName?.trim() || company.name,
    allowDirectPo: settings.allowDirectPo,
    purchaseRequestRequiredAboveArs: settings.purchaseRequestRequiredAboveArs,
    suppliers: suppliers.map(toContactPickerOption),
    wbsOptions,
    productOptions: products.data
      .filter((p) => p.companyId == null || p.companyId === ctx.companyId)
      .map(({ id, sku, name, unit }) => ({ id, sku, name, unit })),
    allowEmergencyDirectPo: settings.allowEmergencyDirectPo &&
      ctx.roles.some((role) => role === "OWNER" || role === "ADMIN"),
    varianceSettings: {
      varianceSoftAlertPct: settings.varianceSoftAlertPct,
      varianceExtraApprovalPct: settings.varianceExtraApprovalPct,
    },
  };
}
