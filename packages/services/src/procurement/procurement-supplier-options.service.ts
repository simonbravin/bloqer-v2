import { prisma } from "@bloqer/database";
import { requireProjectAccess } from "../security/access";
import { assertTenantModuleEnabledWithGate, getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { canEditPurchaseOrders } from "./procurement-access";

/** Used only by order and quote selectors. Contacts and their roles belong to the tenant. */
export async function listProcurementSuppliers(projectId: string, ctx: ServiceContext) {
  if (!canEditPurchaseOrders(ctx.roles)) {
    throw new ServiceError("FORBIDDEN", "Sin permisos para seleccionar proveedores de compras");
  }
  const gate = await getTenantModuleGate(ctx);
  assertTenantModuleEnabledWithGate(gate, "PROCUREMENT");
  assertTenantModuleEnabledWithGate(gate, "PROJECTS");
  await requireProjectAccess(projectId, ctx);
  return prisma.contact.findMany({
    where: {
      tenantId: ctx.tenantId,
      status: "ACTIVE",
      roles: { some: { tenantId: ctx.tenantId, role: "SUPPLIER", status: "ACTIVE" } },
    },
    select: { id: true, legalName: true, fantasyName: true },
    orderBy: [{ legalName: "asc" }, { id: "asc" }],
  });
}
