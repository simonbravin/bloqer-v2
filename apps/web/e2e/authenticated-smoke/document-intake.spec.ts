import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
});

test("durable manual review survives another page, detects a stale save, and recovers one draft", async ({ page, context }, testInfo) => {
  const description = `Ingreso CI ${testInfo.project.name} ${randomUUID()}`;
  await page.goto("/finanzas/facturas-proveedor");
  await page.getByRole("link", { name: "Ingreso documental", exact: true }).click();
  await page.getByRole("button", { name: "Ingreso manual sin archivo", exact: true }).click();
  await expect(page).toHaveURL(/\/ingreso-documental\/[a-f0-9-]+$/, { timeout: 30_000 });
  const intakeUrl = page.url();
  await page.getByRole("textbox", { name: "Descripción", exact: true }).fill(description);
  await page.getByRole("button", { name: "Guardar revisión", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Revisión guardada", { timeout: 30_000 });
  const other = await context.newPage();
  try {
    await other.goto(intakeUrl);
    // Role queries target the accessible form, excluding a hidden render tree.
    // Strict matching still fails if two editable descriptions are exposed.
    await expect(other.getByRole("textbox", { name: "Descripción", exact: true })).toHaveValue(description);
    await page.getByRole("textbox", { name: "Notas", exact: true }).fill("Guardado por la primera sesión");
    await page.getByRole("button", { name: "Guardar revisión", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Revisión guardada");
    await other.getByRole("textbox", { name: "Notas", exact: true }).fill("Versión atrasada");
    await other.getByRole("button", { name: "Guardar revisión", exact: true }).click();
    await expect(other.getByRole("alert").filter({ hasText: "La revisión cambió en otra sesión" })).toContainText("cambió en otra sesión", { timeout: 30_000 });
    await other.getByRole("button", { name: "Recuperar última revisión guardada", exact: true }).click();
    await expect(other.getByRole("textbox", { name: "Notas", exact: true })).toHaveValue("Guardado por la primera sesión");
  } finally { await other.close(); }
  await page.getByLabel("Proveedor o empleado", { exact: true }).click();
  await page.getByRole("option").first().click();
  await page.getByLabel("Fecha de emisión", { exact: true }).fill("2026-11-30");
  await page.getByLabel("Vencimiento", { exact: true }).fill("2026-12-30");
  await page.getByLabel("Letra del comprobante", { exact: true }).click();
  await page.getByRole("option", { name: "Factura C", exact: true }).click();
  const price = page.getByRole("textbox", { name: "P. unit.", exact: true });
  await price.fill("100"); await price.blur();
  await page.getByRole("button", { name: "Guardar revisión", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Revisión guardada");
  await page.getByRole("checkbox", { name: "Revisé los datos guardados y quiero crear el borrador", exact: true }).check();
  await page.getByRole("button", { name: "Crear borrador", exact: true }).click();
  const result = page.getByRole("link", { name: "Abrir factura existente", exact: true });
  await expect(result).toBeVisible({ timeout: 30_000 });
  const invoiceHref = await result.getAttribute("href");
  await page.reload();
  await expect(page.getByRole("link", { name: "Abrir factura existente", exact: true })).toHaveAttribute("href", invoiceHref!);
  await expect(page.getByRole("button", { name: "Crear borrador", exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("intake-recovered.png"), fullPage: true });
});
