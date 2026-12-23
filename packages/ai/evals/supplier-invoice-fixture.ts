/** Synthetic, single-page PDF kept in memory. No database, storage or customer inputs. */
export function syntheticPdf(lines: string[]): Buffer {
  const text = lines.map((line, index) => {
    const escaped = line.replace(/([\\()])/g, "\\$1");
    return `${index ? "0 -24 Td " : ""}(${escaped}) Tj`;
  }).join("\n");
  const stream = `BT /F1 12 Tf 40 800 Td\n${text}\nET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

export const invoice = [
  "PRUEBA SINTETICA BLOQER DEMO - SIN VALIDEZ FISCAL",
  "FACTURA C 0001-00000042",
  "Emisor: Proveedor Demo Piloto",
  "Receptor: Bloqer Demo Construcciones",
  "Fecha de emision: 2026-11-20",
  "Fecha de vencimiento: 2026-12-20",
  "Moneda: ARS - pesos argentinos",
  "Precios unitarios sin IVA. Sin otros impuestos ni cargos.",
  "Descripcion: Insumo demo",
  "Cantidad: 2 | Precio unitario: 100.00 | IVA: 0% | Descuento: 0%",
  "Subtotal neto: 200.00 | IVA total: 0.00",
  "Percepcion IIBB: 0% | Importe IIBB: 0.00",
  "TOTAL ARS: 200.00",
];
