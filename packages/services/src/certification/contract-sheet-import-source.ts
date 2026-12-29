import { inflateRawSync } from "node:zlib";
import * as XLSX from "xlsx";
import {
  compareDecimal,
  multiplyDecimal,
  normalizeDecimalString,
  parseUserDecimal,
  roundToDecimals,
  tryParseMeasurementPercentage,
} from "@bloqer/utils";
import { DOCUMENT_INTAKE_MAX_BYTES, isBudgetDecimalWithinStorage } from "@bloqer/validators";
import { ServiceError } from "../types";

export function invalid(message: string): never {
  throw new ServiceError("VALIDATION", message);
}

export function boundedDocument(bytes: Uint8Array): Buffer {
  if (
    !(bytes instanceof Uint8Array) ||
    !bytes.length ||
    bytes.byteLength > DOCUMENT_INTAKE_MAX_BYTES
  ) {
    invalid("Usá un documento de hasta 3 MB con contenido legible.");
  }
  return Buffer.from(bytes);
}

// Bound ZIP expansion before SheetJS allocates workbook parts. Never evaluate macros or formulas.
function checkWorkbookArchive(file: Buffer) {
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > file.length || file.readUInt32LE(0) !== 0x04034b50) {
    invalid("Se requiere una planilla XLSX.");
  }
  const entries = file.readUInt16LE(end + 10);
  let pos = file.readUInt32LE(end + 16);
  let remaining = 24 * 1024 * 1024;
  let workbook = false;
  if (entries > 512) invalid("La planilla contiene demasiadas partes.");
  for (let i = 0; i < entries; i++) {
    if (file.readUInt32LE(pos) !== 0x02014b50) invalid("El archivo XLSX está dañado.");
    const method = file.readUInt16LE(pos + 10);
    const compressed = file.readUInt32LE(pos + 20);
    const size = file.readUInt32LE(pos + 24);
    const nameLength = file.readUInt16LE(pos + 28);
    const name = file.toString("utf8", pos + 46, pos + 46 + nameLength);
    const local = file.readUInt32LE(pos + 42);
    if (name === "xl/workbook.xml") workbook = true;
    if (/vbaProject\.bin|^xl\/(externalLinks|macrosheets)\//i.test(name)) {
      invalid("Exportá una copia XLSX sin macros ni vínculos a otros libros.");
    }
    if (size > remaining || file.readUInt32LE(local + 22) > remaining) {
      invalid("El contenido descomprimido de la planilla supera el límite permitido.");
    }
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    if (
      file.readUInt32LE(local) !== 0x04034b50 ||
      file.readUInt16LE(local + 8) !== method ||
      file.readUInt16LE(local + 6) & 1 ||
      start + compressed > end ||
      ![0, 8].includes(method)
    ) {
      invalid("La planilla está protegida o tiene un formato incompatible.");
    }
    const actualSize =
      method === 0
        ? compressed
        : inflateRawSync(file.subarray(start, start + compressed), {
            maxOutputLength: Math.max(1, size),
          }).byteLength;
    if (actualSize !== size) invalid("El contenido XLSX está incompleto.");
    remaining -= size;
    pos += 46 + nameLength + file.readUInt16LE(pos + 30) + file.readUInt16LE(pos + 32);
  }
  if (!workbook || pos !== end) invalid("Se requiere una planilla XLSX válida.");
}

export function readContractWorkbook(bytes: Uint8Array, requestedSheet?: string) {
  try {
    const file = boundedDocument(bytes);
    checkWorkbookArchive(file);
    const book = XLSX.read(file, {
      type: "buffer",
      cellHTML: false,
      cellNF: true,
      cellFormula: true,
      sheetStubs: true,
      sheets: requestedSheet ?? 0,
      sheetRows: 5001,
      WTF: false,
    });
    const sheetName = requestedSheet ?? book.SheetNames[0];
    if (
      !sheetName ||
      !book.SheetNames.includes(sheetName) ||
      (!requestedSheet && book.SheetNames.length > 1)
    ) {
      invalid("Elegí una hoja del libro para continuar.");
    }
    const sheet = book.Sheets[sheetName];
    if (!sheet?.["!ref"] || book.Workbook?.Sheets?.[book.SheetNames.indexOf(sheetName)]?.Hidden) {
      invalid("La hoja debe ser visible y tener datos.");
    }
    const end = XLSX.utils.decode_range(sheet["!fullref"] ?? sheet["!ref"]).e;
    if (end.r >= 5000 || end.c >= 256) invalid("La hoja supera las 5.000 filas o 256 columnas.");
    const cell = (row: number, column: number): XLSX.CellObject | undefined =>
      row < 1 || column < 0 ? undefined : sheet[address(row, column)];
    return { sheetName, cell, endRow: end.r + 1, endColumn: end.c };
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    invalid("No se pudo leer el archivo. Verificá que sea una planilla XLSX válida.");
  }
}

export type WorkbookSource = ReturnType<typeof readContractWorkbook>;
export const address = (row: number, column: number) => XLSX.utils.encode_col(column) + row;
export const label = (cell?: XLSX.CellObject) => String(cell?.v ?? "").trim();
export const normalized = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();

/** Excel numbers are converted once to decimal strings. Printed percentages may omit significant digits. */
export function decimalCell(cell?: XLSX.CellObject, percent = false): string | null {
  if (!cell || cell.f?.includes("[") || cell.t === "e" || cell.t === "z") return null;
  let value: string;
  if (cell.t === "n" && typeof cell.v === "number" && Number.isFinite(cell.v)) {
    value = normalizeDecimalString(cell.v);
    if (String(cell.z).includes("%")) {
      if (!percent) return null;
      // Only the positive section applies to a nonnegative measurement.
      // Quoted/escaped signs are labels, not Excel's percentage multiplier.
      const format = String(cell.z).replace(/"[^"]*"|\\.|[_*]./g, "");
      if (/\[[<>=]/.test(format)) return null; // A conditional section can change the scale.
      const signs = format.split(";", 1)[0]!.match(/%/g)?.length ?? 0;
      if (signs > 1) return null;
      if (signs === 1) value = multiplyDecimal(value, "100");
    }
  } else if (cell.t === "s") {
    const raw = label(cell);
    if (percent) {
      const parsed = tryParseMeasurementPercentage(raw);
      if (!parsed) return null;
      value = parsed;
    } else {
      if (raw.length > 48 || !/^(?:ARS\s*|\$\s*)?[\d.,]+$/i.test(raw)) return null;
      try {
        value = parseUserDecimal(raw.replace(/^(?:ARS|\$)/i, ""));
      } catch {
        return null;
      }
    }
  } else return null;
  if (compareDecimal(value, "0") < 0 || !isBudgetDecimalWithinStorage(value)) return null;
  // Ignore representation noise such as 0.28000000000000003. Keep the precision of weighted products.
  if (percent && compareDecimal(roundToDecimals(value, 10), "100") > 0) return null;
  return value;
}
