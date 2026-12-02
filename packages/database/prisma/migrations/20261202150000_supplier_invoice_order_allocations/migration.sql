CREATE UNIQUE INDEX "purchase_orders_tenantId_id_key" ON "purchase_orders"("tenantId", "id");

CREATE TABLE "supplier_invoice_order_allocations" (
    "tenantId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "perceptionAmount" DECIMAL(18,2) NOT NULL CHECK ("perceptionAmount" >= 0),
    CONSTRAINT "supplier_invoice_order_allocations_pkey" PRIMARY KEY ("tenantId", "invoiceId", "purchaseOrderId"),
    FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("tenantId", "invoiceId") REFERENCES "supplier_invoices"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("tenantId", "purchaseOrderId") REFERENCES "purchase_orders"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "supplier_invoice_order_allocations_tenantId_purchaseOrderId_idx"
    ON "supplier_invoice_order_allocations"("tenantId", "purchaseOrderId");
