ALTER TABLE "supplier_invoices"
  ADD COLUMN "replacesSupplierInvoiceId" TEXT,
  ADD COLUMN "replacementReason" VARCHAR(1000),
  ADD COLUMN "replacementEvidence" VARCHAR(500);

CREATE UNIQUE INDEX "supplier_invoices_one_historical_replacement"
  ON "supplier_invoices" ("tenantId", "replacesSupplierInvoiceId");

ALTER TABLE "supplier_invoices"
  ADD CONSTRAINT "supplier_invoices_tenantId_replacesSupplierInvoiceId_fkey"
    FOREIGN KEY ("tenantId", "replacesSupplierInvoiceId")
    REFERENCES "supplier_invoices" ("tenantId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION,
  ADD CONSTRAINT "supplier_invoice_replacement_evidence"
    CHECK (
      ("replacesSupplierInvoiceId" IS NULL AND "replacementReason" IS NULL AND "replacementEvidence" IS NULL) OR
      ("replacesSupplierInvoiceId" IS NOT NULL AND "replacesSupplierInvoiceId" <> "id" AND "documentKind" = 'INVOICE'
        AND "replacementReason" IS NOT NULL AND length(btrim("replacementReason")) > 0
        AND "replacementEvidence" IS NOT NULL AND length(btrim("replacementEvidence")) > 0)
    );
