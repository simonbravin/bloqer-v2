import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { invoice, syntheticPdf } from "../../ai/evals/supplier-invoice-fixture";

const photoLines = [
  "BLOQER DEMO - SIN VALIDEZ FISCAL",
  "FACTURA A    0002-00001234",
  "Emisor: Cantera Modelo SRL",
  "Receptor: Bloqer Demo Construcciones",
  "Fecha de emision: 2026-12-16",
  "Fecha de vencimiento: 2026-12-30",
  "Moneda: ARS   Precios unitarios sin IVA",
  "Descripcion: Arena lavada",
  "Cantidad: 3    Precio unitario: 12.500,00",
  "IVA: 21%    Descuento: 0%",
  "Subtotal neto: 37.500,00",
  "IVA total: 7.875,00",
  "Percepcion IIBB: 0%     Importe IIBB: 0,00",
  "Sin otros impuestos ni cargos",
  "TOTAL ARS: 45.375,00",
];

type Surface = {
  context: CanvasRenderingContext2D;
  canvas: { toBuffer(type: "image/jpeg", quality: number): Buffer };
};

/** PDF.js' own Node canvas renders a second, distinct document as pixels only.
 * A small angle, uneven illumination and JPEG compression mimic phone capture.
 * No filesystem input, document from a customer, metadata or reference text in the JPEG. */
export async function invoiceSamples() {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdfRoot = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const task = getDocument({
    data: Uint8Array.from(syntheticPdf(photoLines)),
    isEvalSupported: false, disableFontFace: true, useSystemFonts: false,
    standardFontDataUrl: join(pdfRoot, "standard_fonts") + sep,
  });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const surface = (doc.canvasFactory as { create(w: number, h: number): Surface }).create(1400, 1320);
    const { context } = surface;
    context.fillStyle = "#97897a";
    context.fillRect(0, 0, 1400, 1320);
    context.save();
    context.translate(65, 34);
    context.rotate(0.026);
    context.beginPath();
    context.rect(0, 0, 1300, 1220);
    context.clip();
    await page.render({ viewport: page.getViewport({ scale: 3 }), canvasContext: context }).promise;
    context.restore();
    const shade = context.createLinearGradient(0, 0, 1300, 1200);
    shade.addColorStop(0, "rgba(65,54,41,0.23)");
    shade.addColorStop(1, "rgba(95,64,45,0.03)");
    context.fillStyle = shade;
    context.fillRect(0, 0, 1400, 1320);
    return [
      { mimeType: "application/pdf", bytes: syntheticPdf(invoice), name: "factura-c-demo.pdf" },
      { mimeType: "image/jpeg", bytes: surface.canvas.toBuffer("image/jpeg", 78), name: "factura-a-demo.jpg" },
    ] as const;
  } finally {
    await task.destroy();
  }
}
