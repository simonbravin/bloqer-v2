import * as XLSX from "xlsx";

export type XlsxSheetInput = {
  sheetName: string;
  headers: string[];
  rows: string[][];
  /** Optional rows prepended before headers (metadata). */
  preamble?: string[][];
  /** Excel character widths per column (0-based). */
  colWidths?: number[];
  /** Percentage inputs are expressed in points (25 = 25%) before conversion to Excel fractions. */
  numericFormats?: Readonly<Record<string, "0.0000%" | "0.0000">>;
  /** Freeze panes: split after this many columns / rows (1-based Excel semantics via SheetJS). */
  freeze?: { xSplit?: number; ySplit?: number };
};

export function buildXlsxWorkbook(sheets: XlsxSheetInput[]): Buffer {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const aoa: (string | XLSX.CellObject | null)[][] = [];
    if (sheet.preamble?.length) {
      aoa.push(...sheet.preamble);
      aoa.push([]);
    }
    aoa.push(sheet.headers);
    if (sheet.numericFormats) {
      const formats = sheet.headers.map((header) => sheet.numericFormats?.[header]);
      for (const row of sheet.rows) {
        aoa.push(
          row.map((value, index) => {
            const format = formats[index];
            if (!format) return value;
            if (value === "") return null;
            const number = Number(value);
            return { t: "n", v: format === "0.0000%" ? number / 100 : number, z: format };
          }),
        );
      }
    } else {
      aoa.push(...sheet.rows);
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    if (sheet.colWidths?.length) {
      ws["!cols"] = sheet.colWidths.map((wch) => ({ wch }));
    }
    if (sheet.freeze) {
      const xSplit = sheet.freeze.xSplit ?? 0;
      const ySplit = sheet.freeze.ySplit ?? 0;
      const topLeftCell = `${XLSX.utils.encode_col(xSplit)}${ySplit + 1}`;
      ws["!views"] = [
        {
          state: "frozen",
          xSplit,
          ySplit,
          topLeftCell,
          activeCell: topLeftCell,
        },
      ];
    }
    const safeName = sheet.sheetName.replace(/[\\/*?:[\]]/g, "_").slice(0, 31) || "Sheet1";
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  }
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

export function buildXlsxSheet(
  headers: string[],
  rows: string[][],
  options?: { sheetName?: string; preamble?: string[][] },
): Buffer {
  return buildXlsxWorkbook([
    {
      sheetName: options?.sheetName ?? "Presupuesto",
      headers,
      rows,
      preamble: options?.preamble,
    },
  ]);
}
