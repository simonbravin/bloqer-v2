import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

// Existing seedDocsGuideDataset IDs. The fixture lives only in disposable CI Postgres.
const projectId = "a0000010-0000-4000-8000-000000000010";
const orderId = "a0000020-0000-4000-8000-000000000020";
const orderPath = `/proyectos/${projectId}/ordenes-compra/${orderId}`;
const pdfPath = `/api/reports/proyectos/${projectId}/ordenes-compra/${orderId}/export?format=pdf`;

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
});

test("an interrupted upload keeps its original payload and retries without another attempt", async ({ page }) => {
  const payloads: unknown[] = [];
  let puts = 0;
  let confirms = 0;
  const documentId = randomUUID();
  await page.route("**/api/documents/initiate-upload", async (route) => {
    payloads.push(route.request().postDataJSON());
    await route.fulfill({ json: { documentId, uploadUrl: "https://storage.example.test/pending", storageConfigured: true, status: "UPLOADING" } });
  });
  await page.route("https://storage.example.test/**", async (route) => {
    puts += 1;
    if (puts === 1) await route.abort("failed");
    else await route.fulfill({ status: 412 });
  });
  await page.route(`**/api/documents/${documentId}/confirm`, async (route) => {
    confirms += 1;
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto(`/proyectos/${projectId}/documentos`);
  await page.getByRole("button", { name: "Agregar documento", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Agregar documento", exact: true });
  await dialog.getByLabel("Descripción", { exact: true }).fill("Respaldo de prueba");
  await dialog.locator('input[type="file"]').first().setInputFiles({ name: "respaldo.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nfixture") });
  await dialog.getByRole("button", { name: "Subir documento", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByLabel("Descripción", { exact: true })).toBeDisabled();
  await expect(dialog.getByLabel("Categoría", { exact: true })).toBeDisabled();
  await expect(dialog.locator('input[type="file"]').first()).toBeDisabled();
  await dialog.getByRole("button", { name: "Reintentar carga", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(payloads).toHaveLength(2);
  expect(payloads[1]).toEqual(payloads[0]);
  expect(puts).toBe(2);
  expect(confirms).toBe(1);
});

test("a pending document can be confirmed after reopening its detail, retaining errors for retry", async ({ page }, testInfo) => {
  // Real metadata in disposable Postgres, synthetic signing, intercepted confirmation.
  // The SQL suite separately verifies stored bytes, authorization and the transition.
  const response = await page.request.post("/api/documents/initiate-upload", { data: {
    projectId, originalFileName: `pendiente-${testInfo.project.name}.pdf`, mimeType: "application/pdf",
    sizeBytes: 16, category: "OTHER", idempotencyKey: randomUUID(),
  } });
  expect(response.ok()).toBeTruthy();
  const { documentId } = await response.json() as { documentId: string };
  expect(documentId).toMatch(/^[0-9a-f-]{36}$/);
  let attempts = 0;
  await page.route(`**/api/documents/${documentId}/confirm`, async (route) => {
    expect(route.request().method()).toBe("POST");
    attempts += 1;
    await route.fulfill(attempts === 1
      ? { status: 400, json: { error: "Archivo todavía no disponible" } }
      : { json: { ok: true } });
  });
  await page.goto(`/proyectos/${projectId}/documentos/${documentId}`);
  await page.reload();
  await page.getByRole("button", { name: "Completar carga", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "¿Completar esta carga?", exact: true });
  await dialog.getByRole("button", { name: "Verificar y confirmar", exact: true }).click();
  await expect(page.getByText("Archivo todavía no disponible", { exact: true })).toBeVisible();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Verificar y confirmar", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(attempts).toBe(2);
});

test("authenticated manual invoice entry remains usable while extraction is disabled", async ({ page }, testInfo) => {
  const capability = await page.request.get("/api/ai/supplier-invoice-preview");
  expect(capability.status()).toBe(200);
  expect(await capability.json()).toEqual({ enabled: false });
  const disabled = await page.request.post("/api/ai/supplier-invoice-preview");
  expect(disabled.status()).toBe(503);

  await page.goto("/finanzas/facturas-proveedor");
  await page.getByRole("button", { name: "Nueva factura", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Nueva factura de gasto", exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancelar", exact: true })).toBeEnabled();
  const layout = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width + 1);
  await testInfo.attach("manual-invoice", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("manual company invoice persists as a draft after reload without issuing or paying", async ({ page }, testInfo) => {
  // Real server action and disposable Postgres; no AI, storage or production credentials.
  const description = `PRUEBA CI - borrador ${testInfo.project.name}`;
  await page.goto("/finanzas/facturas-proveedor");
  await page.getByRole("button", { name: "Nueva factura", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Nueva factura de gasto", exact: true });
  await dialog.getByLabel("Proveedor o empleado", { exact: true }).click();
  await page.getByRole("option", { name: /Proveedor Demo/i }).click();
  await dialog.getByLabel("Letra *", { exact: true }).click();
  await page.getByRole("option", { name: "Factura C", exact: true }).click();
  await dialog.getByLabel("Emisión", { exact: true }).fill("2026-11-20");
  await dialog.getByLabel("Vencimiento", { exact: true }).fill("2026-12-20");
  await dialog.getByLabel("Descripción", { exact: true }).fill(description);
  const quantity = dialog.getByLabel("Cantidad", { exact: true });
  await quantity.focus();
  await expect(quantity).toHaveValue("1,0000");
  await quantity.fill("2");
  const price = dialog.getByLabel("Precio unitario", { exact: true });
  await price.focus();
  await price.fill("100");
  await dialog.getByRole("button", { name: "Guardar borrador", exact: true }).click();
  await expect(page).toHaveURL(/\/finanzas\/facturas-proveedor\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const draftUrl = page.url();
  await expect(page.getByText(description, { exact: true })).toHaveCount(1);
  await expect(page.getByText(description, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Emitir factura", exact: true })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(draftUrl);
  // Wait for the reload's streamed markup to settle, without hiding duplicate rows.
  await expect(page.getByText(description, { exact: true })).toHaveCount(1);
  await expect(page.getByText(description, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Emitir factura", exact: true })).toBeVisible();
  await testInfo.attach("persisted-manual-draft", {
    body: await page.screenshot({ fullPage: true }), contentType: "image/png",
  });
});

test("a signed-in user can prepare and download the existing order PDF", async ({ page }, testInfo) => {
  await page.goto(orderPath);
  await page.getByRole("button", { name: "PDF para proveedor", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("status")).toHaveText("PDF listo para revisar", { timeout: 30_000 });
  const pendingDownload = page.waitForEvent("download");
  await dialog.getByRole("link", { name: "Descargar PDF", exact: true }).click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  const file = await download.path();
  expect(file).not.toBeNull();
  const bytes = await fs.readFile(file!);
  expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
  expect(bytes.length).toBeGreaterThan(1000);
  await testInfo.attach("purchase-order", { body: bytes, contentType: "application/pdf" });
  await testInfo.attach("purchase-order-dialog", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  // The footer button precedes DialogContent's icon button with the same accessible name.
  await dialog.getByRole("button", { name: "Cerrar", exact: true }).first().click();
  await expect(dialog).toHaveCount(0);
});

test("supplier message can be edited and shared with the PDF without recording a delivery", async ({ page }) => {
  await page.addInitScript(() => {
    const proof = { copied: "", text: "", signature: "", calls: 0, cancel: true };
    Object.assign(window, { supplierShareProof: proof });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { proof.copied = text; } } });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
    Object.defineProperty(navigator, "share", { configurable: true, value: async (data: ShareData) => {
      proof.calls += 1;
      proof.text = data.text ?? "";
      proof.signature = (await data.files![0]!.text()).slice(0, 4);
      if (proof.cancel) { proof.cancel = false; throw new DOMException("Cancelled", "AbortError"); }
    } });
  });
  await page.goto(orderPath);
  await page.getByRole("button", { name: "PDF para proveedor", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const message = dialog.getByLabel("Mensaje para el proveedor", { exact: true });
  await expect(message).toBeVisible({ timeout: 30_000 });
  expect(await message.inputValue()).not.toMatch(/https?:|storageKey|\/api\//);
  const edited = "Hola, revisá esta OC y confirmá recepción. PRUEBA SIN ENVÍO.";
  await message.fill(edited);
  await dialog.getByRole("button", { name: "Copiar mensaje", exact: true }).click();
  const proof = () => page.evaluate(() => (window as unknown as { supplierShareProof: { copied: string; text: string; signature: string; calls: number } }).supplierShareProof);
  expect((await proof()).copied).toBe(edited);
  const share = dialog.getByRole("button", { name: "Compartir archivo", exact: true });
  await share.click();
  await expect(share).toBeEnabled();
  await expect(message).toHaveValue(edited);
  await share.click();
  await expect(share).toBeEnabled();
  expect(await proof()).toMatchObject({ text: edited, signature: "%PDF", calls: 2 });
  await expect(page.getByText("Verificá el envío en la app elegida. El estado de la orden no cambió.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Descargar PDF", exact: true })).toBeVisible();
});

test("removing the session prevents access to a previously downloaded private PDF", async ({ page }) => {
  const authenticated = await page.request.get(pdfPath, { maxRedirects: 0 });
  expect(authenticated.status()).toBe(200);
  expect(authenticated.headers()["content-type"]).toContain("application/pdf");
  expect(authenticated.headers()["cache-control"]).toContain("no-store");
  await page.context().clearCookies();
  const anonymous = await page.request.get(pdfPath, { maxRedirects: 0 });
  expect(anonymous.status()).toBe(307);
  const target = new URL(anonymous.headers().location!, anonymous.url());
  expect(target.origin).toBe(new URL(anonymous.url()).origin);
  expect(target.pathname).toBe("/login");
  expect(anonymous.headers()["content-disposition"]).toBeUndefined();
});

test("history lookup for a missing document stays private and returns no events", async ({ page }) => {
  for (const suffix of ["history", "history/export", "integrity", "versions"]) {
  const response = await page.request.get(`/api/documents/00000000-0000-4000-8000-000000000001/${suffix}`, { maxRedirects: 0 });
  expect(response.status()).toBe(404);
  expect(response.headers()["cache-control"]).toContain("private");
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(await response.json()).toEqual({ error: "Documento no encontrado" });
  }
});
