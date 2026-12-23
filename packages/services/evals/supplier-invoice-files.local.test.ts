import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { SUPPLIER_INVOICE_PREVIEW_MAX_BYTES } from "@bloqer/ai";
import { assertUploadContentMatchesDeclaredMime } from "../src/documents/sniff-upload-content";
import { extractPdfSearchPages } from "../src/documents/extract-pdf-pages";
import { invoiceSamples } from "./supplier-invoice-samples";

// Independent control for fixture legibility. Windows' built-in OCR runs entirely
// locally on the generated pixels. Never a substitute for the paid adapter test.
function recognizeLocalJpeg(bytes: Buffer) {
  const check = String.raw`
    $ErrorActionPreference = "Stop"
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
    $null = [Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
    function Wait-WindowsResult($operation, [type]$responseType) {
      $method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq "AsTask" -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1
      } | Select-Object -First 1
      $pending = $method.MakeGenericMethod($responseType).Invoke($null, @($operation))
      return $pending.GetAwaiter().GetResult()
    }
    $inputBytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
    $stream = [IO.MemoryStream]::new($inputBytes)
    $source = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($stream)
    $decoder = Wait-WindowsResult ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($source)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $map = Wait-WindowsResult ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new("es-MX"))
    if (!$engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
    if (!$engine) { throw "No local OCR language installed." }
    $result = Wait-WindowsResult ($engine.RecognizeAsync($map)) ([Windows.Media.Ocr.OcrResult])
    [Console]::WriteLine($result.Text)
  `;
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", check], {
    input: bytes.toString("base64"), encoding: "utf8", timeout: 25_000, windowsHide: true,
    env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP },
  });
}

const samples = invoiceSamples();
test("real invoice file types, sizes and PDF text agree with the reference", async t => {
  const files = await samples;
  for (const file of files) {
    await assertUploadContentMatchesDeclaredMime(file.bytes, file.mimeType);
    assert.ok(file.bytes.length > 0 && file.bytes.length <= SUPPLIER_INVOICE_PREVIEW_MAX_BYTES);
    t.diagnostic(file.name + " · " + file.bytes.length + " bytes");
  }
  const [text] = await extractPdfSearchPages(files[0].bytes);
  for (const token of ["FACTURA C 0001-00000042", "Proveedor Demo Piloto", "2026-11-20", "2026-12-20", "Insumo demo", "TOTAL ARS: 200.00"]) {
    assert.ok(text?.includes(token), "Missing " + token);
  }
  if (process.env.BLOQER_EXPORT_INVOICE_SAMPLES === "1") {
    const dir = join(process.cwd(), "../../apps/web/test-results/invoice-samples");
    await mkdir(dir, { recursive: true });
    for (const file of files) await writeFile(join(dir, file.name), file.bytes);
  }
});

test("Windows OCR reads the tilted JPEG without text metadata", { skip: process.platform !== "win32" }, async t => {
  const photo = (await samples)[1];
  assert.equal(photo.bytes.includes("Cantera Modelo"), false);
  const text = recognizeLocalJpeg(photo.bytes).replace(/\s+/g, " ").trim();
  t.diagnostic(text);
  for (const token of ["Cantera Modelo", "0002-00001234", "2026-12-16", "2026-12-30", "Arena lavada", "12.500,00", "37.500,00", "7.875,00", "45.375,00"]) {
    assert.ok(text.includes(token), "Missing " + token);
  }
});
