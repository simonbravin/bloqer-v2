import { expect, test, type Page } from "@playwright/test";
import type { SupplierInvoiceDocumentPreview } from "@bloqer/ai";

// Auth, form, server action and upload metadata use disposable CI SQL.
// AI responses are controlled fixtures; R2 PUTs are interrupted, never sent externally.
const original = Buffer.from("%PDF-1.7\nPRUEBA A2 SIN VALIDEZ FISCAL\nTOTAL ARS 200.00");
const preview: SupplierInvoiceDocumentPreview = {
  documentKind: "INVOICE", currency: "ARS", invoiceLetter: "A",
  supplierName: "Proveedor sintético A2", supplierTaxId: null, fiscalReference: "PRUEBA-A2",
  issueDate: "2026-11-28", dueDate: "2026-12-28", pricesIncludeTax: false,
  iibbPerceptionRate: null, iibbPerceptionAmount: null, subtotal: "200", taxTotal: null, total: "200",
  lines: [{ description: "PRUEBA A2", quantity: "2", unitPrice: "100", taxRate: null, discountPercent: null }],
  warnings: [], reviewReasons: ["Completá IVA, descuento e IIBB según el original."],
  blockingReasons: [], canApply: true,
};

async function openCapture(page: Page) {
  await page.goto("/finanzas/facturas-proveedor");
  await page.getByRole("button", { name: "Nueva factura", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Nueva factura de gasto", exact: true });
  await dialog.getByRole("button", { name: /^Desde un comprobante/ }).click();
  return dialog;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
});

test("assisted invoice needs explicit completion and fresh review, then retries only its saved draft attachment", async ({ page }, testInfo) => {
  let reads = 0, creates = 0, puts = 0;
  const uploads: Array<{ id: string; input: Record<string, unknown> }> = [];
  const description = `PRUEBA A2 - ${testInfo.project.name}`;
  await page.route("**/api/ai/supplier-invoice-preview", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true } });
    reads += 1;
    await route.fulfill({ json: { preview: { ...preview, lines: [{ ...preview.lines[0], description }] } } });
  });
  await page.route("**/finanzas/facturas-proveedor", async (route) => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) creates += 1;
    await route.continue();
  });
  await page.route("**/api/documents/initiate-upload", async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    const body = await response.json() as { documentId: string };
    uploads.push({ id: body.documentId, input: route.request().postDataJSON() as Record<string, unknown> });
    await route.fulfill({ response });
  });
  await page.route(/^https:\/\/[^/]+\.r2\.cloudflarestorage\.com\//, async (route) => {
    expect(route.request().method()).toBe("PUT");
    expect(route.request().postDataBuffer()).toEqual(original);
    puts += 1;
    await route.abort("failed");
  });
  const dialog = await openCapture(page);
  await dialog.locator('input[type="file"]').first().setInputFiles({ name: "prueba-a2.pdf", mimeType: "application/pdf", buffer: original });
  expect(reads).toBe(0);
  await dialog.getByRole("button", { name: "Leer comprobante", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Usar datos y completar", exact: true })).toBeDisabled();
  await dialog.getByRole("checkbox", { name: /^Revisé la lectura/ }).check();
  await dialog.getByRole("button", { name: "Usar datos y completar", exact: true }).click();
  await expect(dialog.getByLabel("IVA %", { exact: true })).toHaveText("Seleccionar");
  await expect(dialog.getByLabel("Desc. %", { exact: true })).toHaveValue("");
  await expect(dialog.locator("#document-iibb-rate")).toHaveValue("");
  const save = dialog.getByRole("button", { name: "Guardar borrador", exact: true });
  const review = dialog.getByRole("checkbox", { name: /^Verifiqué proveedor/ });
  await expect(save).toBeDisabled();
  await expect(review).toBeDisabled();
  await expect(dialog.getByRole("link", { name: "Volver a ver el original", exact: true })).toHaveAttribute("href", /^blob:/);
  await dialog.getByLabel("Proveedor o empleado", { exact: true }).click();
  await page.getByRole("option").first().click();
  await dialog.getByLabel("IVA %", { exact: true }).click();
  await page.getByRole("option", { name: "0% — sin IVA / exento", exact: true }).click();
  await dialog.getByLabel("Desc. %", { exact: true }).fill("0");
  await dialog.locator("#document-iibb-rate").fill("0");
  await review.check();
  await expect(save).toBeEnabled();
  await dialog.getByLabel("Vencimiento", { exact: true }).fill("2026-12-29");
  await expect(review).not.toBeChecked();
  await dialog.getByLabel("Vencimiento", { exact: true }).fill("2026-12-28");
  await expect(review).not.toBeChecked();
  await expect(save).toBeDisabled();
  await review.check();
  await save.click();
  const retry = dialog.getByRole("button", { name: "Reintentar adjunto", exact: true });
  await expect(retry).toBeEnabled({ timeout: 30_000 });
  await expect(dialog.getByLabel("Descripción", { exact: true })).toBeDisabled();
  await retry.click();
  await expect.poll(() => puts).toBe(2);
  await expect(retry).toBeEnabled();
  expect(uploads).toHaveLength(2);
  expect(uploads[1]).toEqual(uploads[0]);
  expect(uploads[0]!.input.linkedEntityType).toBe("SUPPLIER_INVOICE");
  expect(puts).toBe(2);
  expect(creates).toBe(1);
  expect(reads).toBe(1);
  await testInfo.attach("assisted-draft-attachment-recovery", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  page.once("dialog", prompt => prompt.accept());
  await dialog.getByRole("button", { name: "Abrir borrador", exact: true }).click();
  // Opening the detail renders authenticated server data; use the same navigation
  // budget as invoice-document-review, while still requiring this exact draft.
  await expect(page).toHaveURL(new RegExp(`/finanzas/facturas-proveedor/${uploads[0]!.input.linkedEntityId}$`), { timeout: 30_000 });
  await page.reload();
  await expect(page.getByText(description, { exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Emitir factura", exact: true })).toBeVisible();
});

test("oversized and incompatible documents preserve a manual exit without applying their data", async ({ page }) => {
  let reads = 0;
  await page.route("**/api/ai/supplier-invoice-preview", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true } });
    reads += 1;
    const incompatible = reads === 1
      ? { documentKind: "CREDIT_NOTE", currency: "ARS" }
      : { documentKind: "INVOICE", currency: null };
    await route.fulfill({ json: { preview: { ...preview, ...incompatible, canApply: false,
      blockingReasons: ["Este comprobante necesita revisión por carga manual."] } } });
  });
  const dialog = await openCapture(page);
  const picker = dialog.locator('input[type="file"]').first();
  await picker.setInputFiles({ name: "grande.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(3 * 1024 * 1024 + 1) });
  await expect(dialog.getByRole("button", { name: "Leer comprobante", exact: true })).toBeDisabled();
  expect(reads).toBe(0);
  await picker.setInputFiles({ name: "manual-a2.pdf", mimeType: "application/pdf", buffer: original });
  await dialog.getByRole("button", { name: "Leer comprobante", exact: true }).click();
  await expect(dialog.getByText("Este comprobante necesita carga manual", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Usar datos y completar", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Volver a leer", exact: true }).click();
  await expect(dialog.getByText("Este comprobante necesita carga manual", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Usar datos y completar", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Continuar con carga manual", exact: true }).click();
  await expect(dialog.getByLabel("Descripción", { exact: true })).toHaveValue("");
  await expect(dialog.getByText("manual-a2.pdf", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Guardar borrador", exact: true })).toBeVisible();
  expect(reads).toBe(2);
});

test("a disconnected phone keeps its selected photo, checks the workspace on reconnect and waits for explicit reading", async ({ page, context }) => {
  let reads = 0;
  await context.route("**/api/ai/supplier-invoice-preview", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true } });
    reads++;
    await route.fulfill({ json: { preview } });
  });
  const dialog = await openCapture(page);
  await expect(dialog.getByText(/Preparando este dispositivo/)).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Reintentar acceso" })).toHaveCount(0);
  const file = "foto-de-prueba.png";
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  try {
    await context.setOffline(true);
    await expect(dialog.getByText(/^Sin conexión/)).toBeVisible();
    await dialog.locator('input[capture="environment"]').setInputFiles({ name: file, mimeType: "image/png", buffer: pixel });
    await expect(dialog.getByText(/Original guardado en este dispositivo/)).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Descargar copia" })).toHaveAttribute("download", file);
    await expect(dialog.getByRole("button", { name: "Leer comprobante" })).toBeDisabled();
    expect(reads).toBe(0);
    await page.close();
  } finally {
    await context.setOffline(false);
  }
  const reopened = await context.newPage();
  await reopened.goto("/finanzas/facturas-proveedor");
  await reopened.getByRole("button", { name: "Nueva factura", exact: true }).click();
  const restored = reopened.getByRole("dialog", { name: "Nueva factura de gasto" });
  await restored.getByRole("button", { name: /foto-de-prueba.png.*Retomar/ }).click();
  const read = restored.getByRole("button", { name: "Leer comprobante" });
  await expect(read).toBeEnabled();
  await expect(restored.getByRole("button", { name: "Reemplazar " + file })).toBeVisible();
  expect(reads).toBe(0);
  await read.click();
  await expect(restored.getByRole("button", { name: "Usar datos y completar" })).toBeDisabled();
  expect(reads).toBe(1);
});
