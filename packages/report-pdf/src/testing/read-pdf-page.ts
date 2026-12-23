import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

/** Check the generated page, including wrapping and truncation, with the PDF.js
 * version already used by the document service. */
export async function readPdfPage(buffer: Buffer) {
  const services = createRequire(createRequire(import.meta.url).resolve("@bloqer/services"));
  const moduleUrl = pathToFileURL(services.resolve("pdfjs-dist/legacy/build/pdf.mjs"));
  const { getDocument, VerbosityLevel } = await import(moduleUrl.href);
  const task = getDocument({
    data: Uint8Array.from(buffer), isEvalSupported: false, disableFontFace: true,
    useSystemFonts: false, verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(1);
    const { items } = await page.getTextContent();
    const parts: string[] = [];
    for (const item of items) if ("str" in item) parts.push(item.str);
    return parts.join("").replace(/\s/g, "");
  } finally {
    await task.destroy();
  }
}
