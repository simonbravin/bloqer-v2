import assert from "node:assert/strict";
import { test } from "node:test";
import { startsInvoiceCapture } from "./invoice-intent";

test("explicit invoice entry requests open the form, never approval or help queries", () => {
  for (const phrase of ["Quiero cargar una factura", "Cargame esta factura en Obra Norte", "¿Podés cargar la factura?",
    "Nueva factura", "Registrá una factura", "Leer factura de proveedor", "Subí la factura"]) {
    assert.equal(startsInvoiceCapture(phrase), true, phrase);
  }
  for (const phrase of ["sí", "Confirmar y crear borrador", "¿Cómo cargo una factura?", "No quiero cargar la factura",
    "¿Dónde subo el PDF?", "Cargar factura de venta", "cargar una factura de cliente", "pagar una factura",
    "Mi teléfono es el del administrador", "¿Qué facturas están pendientes?", "Nueva factura emitida"]) {
    assert.equal(startsInvoiceCapture(phrase), false, phrase);
  }
});
