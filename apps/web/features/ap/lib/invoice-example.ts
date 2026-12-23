import { matchInvoiceSupplier } from "@bloqer/domain";
import type { InvoiceReadPreview } from "@bloqer/services";
import type { SupplierOption } from "../components/supplier-invoice-form";

/** A self-contained local pilot fixture. Never substitute these fields for a user-selected file. */
export function makeInvoiceExample(suppliers: SupplierOption[] = []): { file: File; preview: InvoiceReadPreview } {
  const sheet = document.createElement("canvas");
  sheet.width = 820;
  sheet.height = 840;
  const surface = sheet.getContext("2d");
  if (!surface) throw new Error("Vista de ejemplo no disponible");
  const ctx = surface;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 820, 840);
  function text(label: string, x: number, y: number, size = 24, bold = false, color = "#192b43") {
    ctx.font = (bold ? "bold " : "") + size + "px Arial";
    ctx.fillStyle = color;
    ctx.fillText(label, x, y);
  }
  function rule(y: number) {
    ctx.fillStyle = "#cbd5e1";
    ctx.fillRect(44, y, 732, 2);
  }
  text("PROVEEDOR DEMO SRL", 44, 78, 36, true);
  text("Materiales para la construcción", 44, 119, 23, false, "#526074");
  text("FACTURA A", 548, 76, 34, true);
  text("0001-00004568", 548, 118, 26);
  rule(155);
  text("Cliente", 44, 212, 21, false, "#526074");
  text("Bloqer Demo Construcciones", 44, 252, 27, true);
  text("Emisión   15/12/2026", 515, 211, 24);
  text("Vence     30/12/2026", 515, 251, 24);
  ctx.fillStyle = "#eff4fa";
  ctx.fillRect(44, 305, 732, 61);
  text("Descripción", 62, 344, 22, true);
  text("Cant.", 394, 344, 22, true);
  text("P. unitario", 507, 344, 22, true);
  text("Neto", 690, 344, 22, true);
  text("Cemento 50 kg", 62, 421);
  text("10", 410, 421);
  text("10.000", 523, 421);
  text("100.000", 660, 421);
  rule(465);
  text("Neto gravado", 390, 520);
  text("$ 100.000,00", 620, 520);
  text("IVA 21 %", 390, 568);
  text("$   21.000,00", 620, 568);
  text("IIBB 0 %", 390, 616);
  text("$           0,00", 620, 616);
  rule(657);
  text("TOTAL ARS", 325, 716, 30, true);
  text("$ 121.000,00", 577, 716, 32, true);
  text("EJEMPLO LOCAL   ·   SIN VALIDEZ FISCAL", 179, 796, 22, true, "#64748b");
  const bytes = Uint8Array.from(atob(sheet.toDataURL("image/png").split(",")[1]!), c => c.charCodeAt(0));
  return {
    file: new File([bytes], "factura-de-ejemplo.png", { type: "image/png" }),
    preview: {
      documentKind: "INVOICE", currency: "ARS", supplierName: "Proveedor Demo SRL", supplierTaxId: null,
      invoiceLetter: "A", issueDate: "2026-12-15", dueDate: "2026-12-30", fiscalReference: "0001-00004568",
      pricesIncludeTax: false, iibbPerceptionRate: "0", iibbPerceptionAmount: "0.00", subtotal: "100000.00",
      taxTotal: "21000.00", total: "121000.00", canApply: true, blockingReasons: [],
      lines: [{ description: "Cemento 50 kg", quantity: "10", unitPrice: "10000", discountPercent: "0", taxRate: "21" }],
      supplierMatch: matchInvoiceSupplier({ supplierName: "PROVEEDOR DEMO SRL", supplierTaxId: null },
        suppliers.flatMap(option => option.supplierNames ? [{ id: option.id, ...option.supplierNames }] : [])),
      reviewReasons: [],
      warnings: ["La referencia fiscal es informativa. Comprobá si ya existe la factura."],
    },
  };
}
