import { ServiceError, type ServiceContext } from "../types";

/** SC, OC and receipts always have a company, even on a shared project. */
export function procurementDocumentScope(projectId: string, ctx: ServiceContext, projectCompanyId: string | null) {
  const companyId = ctx.companyId ?? projectCompanyId;
  return {
    projectId, tenantId: ctx.tenantId, company: { tenantId: ctx.tenantId },
    ...(companyId ? { companyId } : {}),
  };
}

export const procurementCompany = { select: { tenantId: true, name: true, legalName: true } } as const;

/** Never forward an unverified company relation or a fiscal identifier to the UI. */
export function procurementCompanyName(
  company: { tenantId: string; name: string; legalName: string | null },
  ctx: ServiceContext,
) {
  if (ctx.companyId) return null;
  if (company.tenantId !== ctx.tenantId) throw new ServiceError("CONFLICT", "Empresa de compras fuera de la organización");
  return company.legalName?.trim() || company.name;
}
