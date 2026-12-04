import assert from "node:assert/strict";
import { prisma } from "@bloqer/database";
import { AI_ADV } from "../ai/fixtures/adversarial-ids";
import { getStockBalance, lockStockBalanceKey } from "../inventory/stock-balance.service";
import { assertAuditDatabaseIdentity } from "./audit-fixture";

export async function verifyWorkspaceNavigationDatabase() {
  assert.equal(process.env.BLOQER_NAV_E2E, "1");
  for (const value of [process.env.E2E_BASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL]) {
    assert.ok(value && new URL(value).hostname === "127.0.0.1", "A loopback navigation fixture is required");
  }
  await assertAuditDatabaseIdentity(prisma);
}

/** Give the disposable A1 navigation warehouse the one kilogram consumed through the UI. */
export async function prepareWorkspaceNavigationStock() {
  await verifyWorkspaceNavigationDatabase();
  const { tenantId, companyId, projectA1Id: projectId, productId } = AI_ADV.tenantA;
  const name = "Depósito D-111 navegación A1";
  return prisma.$transaction(async (tx) => {
    await tx.project.findFirstOrThrow({ where: { id: projectId, tenantId, companyId, status: "ACTIVE" }, select: { id: true } });
    const product = await tx.product.findFirstOrThrow({
      where: { id: productId, tenantId, companyId, unit: "kg", status: "ACTIVE" },
      select: { sku: true, name: true, unit: true },
    });
    const warehouse = await tx.warehouse.upsert({
      where: { tenantId_companyId_name: { tenantId, companyId, name } },
      update: {},
      create: { tenantId, companyId, projectId, name, type: "PROJECT" },
    });
    assert.equal(warehouse.projectId, projectId);
    assert.equal(warehouse.type, "PROJECT");
    assert.equal(warehouse.status, "ACTIVE");
    await lockStockBalanceKey(tx, warehouse.id, productId);
    const balance = await getStockBalance({ tenantId, warehouseId: warehouse.id, productId }, tx);
    assert.ok(balance.gte(0), "Unexpected negative balance in the navigation warehouse");
    if (balance.lt(1)) {
      await tx.stockMovement.create({
        data: {
          tenantId, companyId, projectId, warehouseId: warehouse.id, productId,
          type: "IN", sourceType: "OPENING_BALANCE", quantity: balance.negated().plus(1),
          movementDate: new Date(), notes: "Saldo de apertura para la prueba de navegación D-111",
        },
      });
    }
    return { product, warehouseName: warehouse.name };
  });
}
