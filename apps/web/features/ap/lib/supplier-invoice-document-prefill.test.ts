import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupplierInvoiceDocumentPreview } from "@bloqer/ai";
import { invoiceSupplierChoice, mapSupplierInvoiceDocumentPrefill } from "./supplier-invoice-document-prefill";

const preview: SupplierInvoiceDocumentPreview = {
  documentKind: "INVOICE", currency: "ARS", supplierName: "Proveedor leído", supplierTaxId: "20123456789",
  fiscalReference: "0001-00000012", invoiceLetter: "A", issueDate: "2026-11-19", dueDate: null,
  pricesIncludeTax: false, iibbPerceptionRate: "0", iibbPerceptionAmount: "0", subtotal: "20", taxTotal: "4.20", total: "24.20",
  lines: [{ description: "Material", quantity: "2.0000", unitPrice: "10.0000", taxRate: "21", discountPercent: "0" }],
  warnings: [], reviewReasons: [], blockingReasons: [], canApply: true,
};

test("prefill retains decimal text, leaves missing due date blank and invents no master-data ids", () => {
  const value = mapSupplierInvoiceDocumentPrefill(preview)!;
  assert.equal(value.dueDate, "");
  assert.deepEqual(value.lines[0], {
    description: "Material", quantity: "2.0000", unitPrice: "10.0000", taxRate: "21", discountPct: "0",
    wbsNodeId: null, purchaseOrderLineId: null, costAnalysisLineId: null, costType: null,
  });
  assert.equal("supplierContactId" in value, false);
  assert.equal("number" in value, false);
  assert.equal("notes" in value, false);
});

test("unsupported type/currency or a blocked verdict never become an ordinary ARS invoice", () => {
  for (const patch of [
    { documentKind: "CREDIT_NOTE" as const }, { currency: "USD" }, { currency: null },
    { canApply: false }, { blockingReasons: ["Inconsistent amount"] }, { lines: [] },
  ]) assert.equal(mapSupplierInvoiceDocumentPrefill({ ...preview, ...patch }), null);
});

test("partial prefill keeps every missing financial input blank and preserves known text", () => {
  const result = mapSupplierInvoiceDocumentPrefill({ ...preview, issueDate: null, invoiceLetter: null,
    pricesIncludeTax: null, iibbPerceptionRate: null,
    lines: [{ ...preview.lines[0]!, description: null, quantity: null, taxRate: null, discountPercent: null }],
  })!;
  assert.equal(result.issueDate, "");
  assert.equal(result.invoiceLetter, null);
  assert.equal(result.pricesIncludeTax, null);
  assert.equal(result.iibbPerceptionRate, "");
  assert.deepEqual(result.lines[0], {
    description: "", quantity: "", unitPrice: "10.0000", taxRate: "", discountPct: "",
    wbsNodeId: null, purchaseOrderLineId: null, costAnalysisLineId: null, costType: null,
  });
});

test("a preselected supplier must still be eligible and cannot replace an explicit different choice", () => {
  const supplier = { id: "s", label: "Depósito Norte", supplierNames: { legalName: "Materiales Norte SA", fantasyName: "Depósito Norte" } };
  const employee = { id: "e", label: "Otro contacto" };
  const explicit = { ...preview, supplierMatch: { decision: "select" as const, candidates: [{ id: "s", basis: "tax" as const }] } };
  assert.equal(invoiceSupplierChoice(explicit, [supplier, employee]).automatic?.id, "s");
  assert.equal(invoiceSupplierChoice(explicit, [supplier, employee], "e").automatic, undefined);
  assert.equal(invoiceSupplierChoice(explicit, [employee]).automatic, undefined);
  assert.equal(invoiceSupplierChoice(explicit, [{ ...employee, id: "s" }]).automatic, undefined);
  assert.equal(invoiceSupplierChoice({ ...explicit, canApply: false }, [supplier]).automatic, undefined);
  assert.equal(invoiceSupplierChoice({ ...explicit, documentKind: "CREDIT_NOTE" }, [supplier]).automatic, undefined);
  for (const decision of ["confirm", "conflict"] as const) {
    const result = invoiceSupplierChoice({ ...explicit, supplierMatch: { ...explicit.supplierMatch, decision } }, [supplier]);
    assert.equal(result.automatic, undefined);
    assert.equal(result.candidates[0]?.label, supplier.label);
  }
});
