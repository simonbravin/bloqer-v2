import type { Prisma } from "@bloqer/database";

import { inventoryProductWhere } from "../inventory/inventory-scope";
import { assertProductUnitCompatible, lockProductsForUnitReferences } from "../inventory/product-unit";
import { getTenantModuleGate } from "../tenant-modules/tenant-module.service";
import { ServiceError, type ServiceContext } from "../types";
import { canUseProcurementInventory } from "./procurement-access";

/** A new request or order link must still be selectable after locking the
 * catalog. An unchanged historical reference must still belong to the company. */
export async function assertProcurementProducts<T extends { productId?: string | null; unit?: string | null }>(
  tx: Prisma.TransactionClient,
  ctx: ServiceContext,
  lines: readonly T[],
  options: { retained?: (line: T) => boolean; checkUnits?: boolean } = {},
): Promise<boolean> {
  const ids = [...new Set(lines.flatMap(line => line.productId ? [line.productId] : []))];
  if (!ids.length) return false;
  const newLinks = new Set(lines.flatMap(line => line.productId && !options.retained?.(line) ? [line.productId] : []));
  await lockProductsForUnitReferences(tx, ids, ctx.tenantId);
  if (newLinks.size && !canUseProcurementInventory(ctx.roles, await getTenantModuleGate(ctx, tx))) {
    throw new ServiceError("FORBIDDEN", "Revisá el acceso a Inventario para vincular productos.");
  }
  const products = await tx.product.findMany({
    where: { ...inventoryProductWhere(ctx), id: { in: ids } },
    select: { id: true, unit: true, status: true },
  });
  const byId = new Map(products.map(product => [product.id, product]));
  for (const line of lines) {
    if (!line.productId) continue;
    const product = byId.get(line.productId);
    if (!product || (newLinks.has(line.productId) && product.status !== "ACTIVE")) {
      throw new ServiceError("CONFLICT", "El producto no está disponible en el catálogo de esta empresa.");
    }
    if (options.checkUnits !== false) assertProductUnitCompatible(product.unit, line.unit ?? "");
  }
  return newLinks.size > 0;
}
