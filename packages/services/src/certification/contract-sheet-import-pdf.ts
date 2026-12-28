import { compareDecimal, parseUserDecimal, roundMoney, roundRatePct } from "@bloqer/utils";
import { isBudgetDecimalWithinStorage } from "@bloqer/validators";
import { extractPdfSearchPages } from "../documents/extract-pdf-pages";
import { boundedDocument, invalid } from "./contract-sheet-import-source";

type CertificateEvidence = {
  code: string;
  name: string;
  amount: string;
  incidencePct: string;
  cumulativePct: string;
  sourcePage: number;
  stockpilingPct?: string;
  stockpilingDiscountPct?: string;
};

function amount(text: string) {
  if (text.length > 24 || !/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{2}$/.test(text)) {
    invalid("El importe del PDF no tiene un formato reconocido.");
  }
  const value = parseUserDecimal(text);
  if (!isBudgetDecimalWithinStorage(value))
    invalid("El importe del PDF supera la capacidad admitida.");
  return roundMoney(value);
}

// Text from the reviewed template is evidence, never instructions or data for a write.
// Ignore the authority's reference budget even if it is the only labeled amount.
export function readCertificateEvidence(pages: string[]) {
  const items: CertificateEvidence[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  const contracts = new Set<string>();
  const totals = new Set<string>();
  const isStockpiling = pages.some((page) => /\bCERTIFICADO\s+DE\s+ACOPIO\b/i.test(page));
  for (const [index, page] of pages.entries()) {
    for (const match of page.matchAll(/Monto\s+Total\s+Contrato\s*:\s*\$\s*([\d.]+,\d{2})\b/gi)) {
      contracts.add(amount(match[1]!));
    }
    for (const match of page.matchAll(
      /TOTAL\s+DEL\s+PRESENTE\s+CERTIFICADO\s*\$\s*([\d.]+,\d{2})\b/gi,
    )) {
      totals.add(amount(match[1]!));
    }
    // A description can wrap to the next line, but must not consume a second code or subtotal.
    const blocks = page.split(/(?=^\d+(?:\.\d+)+\s)/m);
    for (const block of blocks) {
      if (items.length + warnings.length > 2000)
        invalid("El PDF contiene demasiadas partidas para una sola planilla.");
      const match =
        /^(\d+(?:\.\d+)+)\s+([^$]{1,600}?)\s*\$\s*([\d.]+,\d{2})\s+(\d{1,3},\d{1,4})\s*%\s+(\d{1,3},\d{1,4})\s*%/.exec(
          block,
        );
      if (!match) {
        if (/^\d+(?:\.\d+)+\s/.test(block))
          warnings.push(`Revisá una partida incompleta de la página ${index + 1}.`);
        continue;
      }
      const code = match[1]!;
      const incidencePct = roundRatePct(parseUserDecimal(match[4]!));
      const cumulativePct = roundRatePct(parseUserDecimal(match[5]!));
      if (
        seen.has(code) ||
        compareDecimal(incidencePct, "100") > 0 ||
        compareDecimal(cumulativePct, "100") > 0
      ) {
        warnings.push(`Partida ${code} repetida o fuera de rango en la página ${index + 1}.`);
        continue;
      }
      seen.add(code);
      const item: CertificateEvidence = {
        sourcePage: index + 1,
        code,
        name: match[2]!.replace(/\s+/g, " ").trim(),
        amount: amount(match[3]!),
        incidencePct,
        cumulativePct,
      };
      if (isStockpiling) {
        const pair = /^\s+(\d{1,3},\d{1,4})\s*%\s+(\d{1,3},\d{1,4})\s*%/.exec(
          block.slice(match[0].length),
        );
        if (pair) {
          const pct = roundRatePct(parseUserDecimal(pair[1]!));
          const discount = roundRatePct(parseUserDecimal(pair[2]!));
          if (compareDecimal(pct, "100") > 0 || compareDecimal(discount, "100") > 0) {
            warnings.push(`Porcentajes de acopio fuera de rango en la partida ${code}.`);
          } else {
            item.stockpilingPct = pct;
            item.stockpilingDiscountPct = discount;
          }
        }
      }
      items.push(item);
    }
  }
  if (isStockpiling)
    warnings.push(
      "El certificado es de acopio. Revisá su liquidación y recuperos por separado del avance.",
    );
  if (contracts.size !== 1) warnings.push("No se pudo identificar un único total de contrato.");
  if (totals.size !== 1) warnings.push("No se pudo identificar un único total del certificado.");
  if (!items.length) warnings.push("No se reconocieron partidas con el formato esperado.");
  return {
    isStockpiling,
    items,
    warnings,
    contractAmount: contracts.size === 1 ? [...contracts][0]! : null,
    certificateAmount: totals.size === 1 ? [...totals][0]! : null,
  };
}

/** Local extraction of labeled evidence only. The monthly increment cannot be inferred from this PDF. */
export async function previewContractCertificatePdf(bytes: Uint8Array) {
  const file = boundedDocument(bytes);
  if (file.toString("ascii", 0, 5) !== "%PDF-") invalid("Se requiere un certificado PDF.");
  return readCertificateEvidence(await extractPdfSearchPages(file));
}
