import { findActiveCompanyInTenant } from "../company/company.service";
import { assertProjectAllowsOperationalMutation } from "../project/project-operational-guard";
import { assertApTenantModule } from "../tenant-modules/tenant-module-enforcement";
import { ServiceError, type ServiceContext } from "../types";
import { canMutateApForScope } from "./ap-access";

/** Expected identity of the open form. None of these values grants access. */
export type SupplierInvoiceCaptureScope = {
  actorUserId: string;
  tenantId: string;
  activeCompanyId: string | null;
  companyId: string;
  projectId: string | null;
};

export const invoiceCaptureChanged = "Cambió la sesión, la empresa o la obra. Conservá el original y volvé a abrir Nueva factura en el contexto correcto.";

/** Recheck the original workspace after a disconnect or a session change in another tab.
 * Derive the company from the authorized workspace, never from the submitted identifiers. */
export async function supplierInvoiceCaptureContext(
  ctx: ServiceContext,
  expected: SupplierInvoiceCaptureScope | null | undefined,
  projectId: string | null,
): Promise<ServiceContext> {
  if (!expected || !ctx.actorUserId || !ctx.tenantId ||
      ctx.actorUserId !== expected.actorUserId || ctx.tenantId !== expected.tenantId ||
      (ctx.companyId ?? null) !== expected.activeCompanyId || projectId !== expected.projectId ||
      (projectId !== null && (typeof projectId !== "string" || !projectId))) {
    throw new ServiceError("CONFLICT", invoiceCaptureChanged);
  }
  if (!canMutateApForScope(ctx.roles, projectId)) {
    throw new ServiceError("FORBIDDEN", "Ya no tenés permiso para cargar facturas en este espacio.");
  }
  await assertApTenantModule(ctx);
  const project = projectId ? await assertProjectAllowsOperationalMutation(projectId, ctx) : null;
  const companyId = ctx.companyId ?? project?.companyId;
  if (!companyId || companyId !== expected.companyId || (project?.companyId && project.companyId !== companyId)) {
    throw new ServiceError("CONFLICT", invoiceCaptureChanged);
  }
  // A private worksite can supply the effective company even without an active selection.
  // Never release a capture for a company that was disabled while the user was offline.
  if (!await findActiveCompanyInTenant(companyId, ctx.tenantId)) {
    throw new ServiceError("CONFLICT", invoiceCaptureChanged);
  }
  return ctx.companyId ? ctx : { ...ctx, companyId };
}

export function readInvoiceCaptureScope(header: string | null): SupplierInvoiceCaptureScope | null {
  if (!header || header.length > 2048) return null;
  try {
    const value: unknown = JSON.parse(header);
    if (typeof value !== "object" || !value || !("projectId" in value) ||
        !(value.projectId === null || typeof value.projectId === "string")) return null;
    // The service checks every field for exact equality against independently resolved values.
    return value as SupplierInvoiceCaptureScope;
  } catch {
    return null;
  }
}
