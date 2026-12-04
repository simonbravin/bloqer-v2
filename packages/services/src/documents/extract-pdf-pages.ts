import { existsSync } from "node:fs";
import { join, sep } from "node:path";
import { ServiceError } from "../types";

const maxPages = 1000;
const maxPageCharacters = 150_000;
const maxDocumentCharacters = 4_000_000;

export async function extractPdfSearchPages(bytes: Uint8Array): Promise<string[]> {
  // Load the original Node module so PDF.js can resolve its worker relative to itself.
  const { getDocument, VerbosityLevel } = await import(/* webpackIgnore: true */ "pdfjs-dist/legacy/build/pdf.mjs");
  // pnpm links the assets in the consuming app (or service in a standalone process).
  const pdfRoot = [".", "apps/web", "packages/services"]
    .map(workspace => join(process.cwd(), workspace, "node_modules/pdfjs-dist"))
    .find(root => existsSync(join(root, "package.json")));
  if (!pdfRoot) throw new Error("PDF.js assets are unavailable.");
  const loading = getDocument({
    data: Uint8Array.from(bytes),
    isEvalSupported: false, useSystemFonts: false, disableFontFace: true, useWorkerFetch: false,
    cMapUrl: join(pdfRoot, "cmaps") + sep, cMapPacked: true,
    standardFontDataUrl: join(pdfRoot, "standard_fonts") + sep,
    stopAtErrors: true, verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const pdf = await loading.promise;
    if (pdf.numPages > maxPages) throw new ServiceError("VALIDATION", "El PDF supera las 1.000 páginas admitidas para búsqueda.");
    const pages: string[] = [];
    let totalCharacters = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const reader = page.streamTextContent().getReader();
      const parts: string[] = [];
      let pageCharacters = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          for (const item of chunk.value.items) {
            if (!("str" in item)) continue;
            const part = item.str + (item.hasEOL ? "\n" : " ");
            pageCharacters += part.length;
            if (pageCharacters > maxPageCharacters || totalCharacters + pageCharacters > maxDocumentCharacters) {
              throw new ServiceError("VALIDATION", "El texto del PDF supera el tamaño admitido para búsqueda.");
            }
            parts.push(part);
          }
        }
      } finally {
        reader.releaseLock();
        page.cleanup();
      }
      totalCharacters += pageCharacters;
      pages.push(parts.join("").replaceAll("\0", " ").replace(/[^\S\n]+/g, " ").replace(/ *\n */g, "\n").trim());
    }
    if (!pages.some(Boolean)) throw new ServiceError("VALIDATION", "El PDF no contiene texto legible para buscar. Usá una versión con texto seleccionable.");
    return pages;
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    if (error instanceof Error && error.name === "PasswordException") {
      throw new ServiceError("VALIDATION", "El PDF está protegido con contraseña. Usá una versión que se pueda abrir.");
    }
    throw new ServiceError("VALIDATION", "No se pudo leer el PDF para búsqueda. Revisá que el original se abra correctamente.");
  } finally {
    await loading.destroy();
  }
}
