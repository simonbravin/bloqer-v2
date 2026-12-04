import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
}

for (const role of [
  { name: "VIEWER", email: "docs-viewer@bloqer.demo", project: false },
  { name: "PROJECT_MANAGER", email: "docs-pm@bloqer.demo", project: true },
]) {
  test(`${role.name} reads the saved intake without edit controls or company treasury access`, async ({ page, browser, baseURL }, testInfo) => {
    const projectId = "a0000010-0000-4000-8000-000000000010";
    const description = `Consulta ${role.name} ${testInfo.project.name} ${randomUUID()}`;
    // Independent actors: an in-flight OWNER response must never renew cookies
    // in the reader's browser. Keep the reader on Playwright's traced viewport.
    const ownerContext = await browser.newContext({ baseURL });
    let intakeUrl: string;
    let supplierName: string;
    try {
      const ownerPage = await ownerContext.newPage();
      await signIn(ownerPage, process.env.E2E_USER_EMAIL!);
      await ownerPage.goto(role.project ? `/ingreso-documental?projectId=${projectId}` : "/ingreso-documental");
      await ownerPage.getByRole("button", { name: "Ingreso manual sin archivo", exact: true }).click();
      await expect(ownerPage).toHaveURL(/\/ingreso-documental\/[a-f0-9-]+$/, { timeout: 30_000 });
      intakeUrl = ownerPage.url();
      await ownerPage.getByRole("textbox", { name: "Descripción", exact: true }).fill(description);
      await ownerPage.getByLabel("Proveedor o empleado", { exact: true }).click();
      const supplier = ownerPage.getByRole("option").first();
      supplierName = (await supplier.innerText()).split(" · ")[0]!.split(" (")[0]!.trim();
      await supplier.click();
      await ownerPage.getByLabel("Fecha de emisión", { exact: true }).fill("2026-11-30");
      await ownerPage.getByLabel("Vencimiento", { exact: true }).fill("2026-12-30");
      await ownerPage.getByRole("textbox", { name: "Referencia literal", exact: true }).fill("ORIGINAL DE PRUEBA");
      await ownerPage.getByRole("textbox", { name: "Notas", exact: true }).fill("Revisión incompleta conservada");
      await ownerPage.getByRole("button", { name: "Guardar revisión", exact: true }).click();
      await expect(ownerPage.getByRole("status")).toContainText("Revisión guardada", { timeout: 30_000 });
    } finally { await ownerContext.close(); }

    await signIn(page, role.email);
    await page.goto(intakeUrl);
    const summary = page.getByRole("region", { name: "Revisión guardada (solo lectura)", exact: true });
    await expect(summary).toBeVisible();
    for (const value of [description, supplierName, "2026-11-30", "2026-12-30", "ORIGINAL DE PRUEBA", "Revisión incompleta conservada"]) {
      await expect(summary).toContainText(value);
    }
    for (const name of ["Guardar revisión", "Crear borrador", "Descartar ingreso", "Leer comprobante", "Reabrir ingreso"]) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    await expect(summary.getByRole("textbox")).toHaveCount(0);
    await page.getByRole("button", { name: "Recuperar última revisión guardada", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Se recuperó la última revisión guardada");
    await expect(summary).toContainText(description);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`intake-${role.name.toLowerCase()}-read-only.png`), fullPage: true });
    await page.goto("/tesoreria");
    await expect(page).toHaveURL(/\/dashboard(?:\?|$)/);
    if (role.project) {
      await page.goto("/finanzas");
      await expect(page).toHaveURL(/\/dashboard(?:\?|$)/);
      await page.goto(`/proyectos/${projectId}/ordenes-compra/a0000a40-0000-4000-8000-000000000010`);
      await expect(page.getByRole("heading", { name: "OC-951", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Revisar cierre de saldo", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Revisar reapertura", exact: true })).toHaveCount(0);
    }
  });
}


test("durable manual review survives another page, detects a stale save, and recovers one draft", async ({ page, context }, testInfo) => {
  await signIn(page, process.env.E2E_USER_EMAIL!);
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
  await expect(page.getByRole("region", { name: "Revisión guardada (solo lectura)", exact: true })).toHaveCount(0);
  await expect(page.getByText("El borrador ya fue creado. Consultá la factura existente para ver sus datos.", { exact: true })).toBeVisible();
  const invoiceHref = await result.getAttribute("href");
  await page.reload();
  await expect(page.getByRole("link", { name: "Abrir factura existente", exact: true })).toHaveAttribute("href", invoiceHref!);
  await expect(page.getByRole("button", { name: "Crear borrador", exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("intake-recovered.png"), fullPage: true });
});
