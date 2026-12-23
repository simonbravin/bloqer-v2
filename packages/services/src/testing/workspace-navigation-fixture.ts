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

/** Two synthetic inbox rows for D-111. Never issue a payment or dispatch email. */
export async function prepareWorkspaceNavigationPaymentNotices() {
  await verifyWorkspaceNavigationDatabase();
  const { tenantId, companyId, projectA1Id: projectId, supplierInvoiceId } = AI_ADV.tenantA;
  const notices = await prisma.$transaction(async tx => {
    const actor = await tx.userMembership.findFirstOrThrow({
      where: { tenantId, companyId, status: "ACTIVE", user: { email: AI_ADV.emails.viewerA, status: "ACTIVE" } },
      select: { userId: true, roles: true },
    });
    assert.deepEqual(actor.roles, ["PROCUREMENT"]);
    const invoice = await tx.supplierInvoice.findFirstOrThrow({
      where: { id: supplierInvoiceId, tenantId, companyId, projectId },
      select: { number: true },
    });
    const audience = { tenantId, companyId, recipientUserId: actor.userId, type: "PAYMENT_CONFIRMED" as const };
    const office = await tx.notification.create({
      data: {
        ...audience, projectId: null, severity: "SUCCESS", actionUrl: null,
        title: "Pago confirmado · FP-94321",
        body: [
          "Pago de 1.200,00 ARS a Ferretería de prueba · 17/12/2026",
          "FP-94321 · Total del comprobante 4.300,00 ARS · Sin obra",
          "Ítems facturados",
          "• Martillo · Cant. 2 un · 3.000,00 ARS",
          "• Clavos · Cant. 5 kg · 1.300,00 ARS",
        ].join("\n"),
      },
      select: { id: true, title: true },
    });
    const actionUrl = `/proyectos/${projectId}/facturas-proveedor/${supplierInvoiceId}`;
    const worksite = await tx.notification.create({
      data: {
        ...audience, projectId, actionUrl, severity: "SUCCESS",
        title: `Pago confirmado · FP-${String(invoice.number).padStart(5, "0")}`,
        linkedEntityType: "SUPPLIER_INVOICE", linkedEntityId: supplierInvoiceId,
        body: "Pago de 800,00 ARS a Proveedor A · Obra AI Adv A1",
      },
      select: { id: true },
    });
    return { office, worksite, actionUrl, audience };
  });
  return {
    ...notices,
    async remove() {
      await verifyWorkspaceNavigationDatabase();
      const removed = await prisma.notification.deleteMany({
        where: { ...notices.audience, id: { in: [notices.office.id, notices.worksite.id] } },
      });
      assert.equal(removed.count, 2);
    },
  };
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
