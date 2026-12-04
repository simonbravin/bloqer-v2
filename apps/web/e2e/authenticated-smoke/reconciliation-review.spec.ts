import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
}

test("treasury reviews ambiguous matches and finance finds the same pair by its settlement reference", async ({ page, browser, baseURL }, testInfo) => {
  const offset = { desktop: 0, tablet: 100, phone: 200 }[testInfo.project.name];
  expect(offset).toBeDefined();
  const sessionId = `a00002f0-0000-4000-8000-${String(offset! + 2).padStart(12, "0")}`;
  await signIn(page, "treasurer-ci@example.invalid");
  await page.goto(`/tesoreria/conciliacion/${sessionId}`);
  await expect(page.getByLabel("Importar CSV de extracto", { exact: true })).toHaveAccessibleDescription(/Columnas: fecha, descripcion, monto, direccion/);
  await expect(page.getByLabel("Importar OFX / QFX", { exact: true })).toHaveAccessibleDescription(/OFX 1\.x \(SGML\)/);
  const lines = page.getByRole("region", { name: "Líneas del extracto", exact: true });
  const movements = page.getByRole("region", { name: "Revisar coincidencias", exact: true });
  await expect(lines.getByRole("button", { name: "Pendientes (12)", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(lines.locator("li")).toHaveCount(10);
  await lines.getByRole("button", { name: "Siguiente", exact: true }).click();
  await expect(lines.locator("li")).toHaveCount(2);
  await expect(lines.getByText("Página 2 de 2", { exact: false })).toBeVisible();
  await lines.getByLabel("Buscar en el extracto").fill("REV-ALFA");
  await expect(lines.locator("li")).toHaveCount(1);
  await lines.getByRole("button", { name: /Transferencia para revisar/ }).click();
  await expect(movements.getByRole("status")).toContainText("2 coincidencias posibles");
  await expect(movements.getByRole("button", { name: "Emparejar seleccionados" })).toHaveCount(0);
  await movements.getByRole("button", { name: /Cobranza revisión Alfa/ }).click();
  await expect(movements.getByRole("region", { name: "Par a confirmar" })).toContainText("Cobranza revisión Alfa");
  // A new search must clear the previous selection; a hidden candidate cannot be confirmed.
  await movements.getByLabel("Buscar movimiento").fill("Beta");
  await expect(movements.getByRole("region", { name: "Par a confirmar" })).toHaveCount(0);
  await expect(movements.getByRole("button", { name: /Cobranza revisión Alfa/ })).toHaveCount(0);
  await expect(movements.getByRole("status")).toContainText("2 coincidencias posibles");
  await movements.getByRole("button", { name: /Cobranza revisión Beta/ }).click();
  await expect(movements.getByRole("region", { name: "Par a confirmar" })).not.toContainText("Referencia del movimiento");
  await movements.getByLabel("Buscar movimiento").fill("trf-803");
  await expect(movements.getByRole("region", { name: "Par a confirmar" })).toHaveCount(0);
  await expect(movements.getByRole("button", { name: /Cobranza revisión Beta/ })).toHaveCount(0);
  await expect(movements.getByRole("status")).toContainText("2 coincidencias posibles");
  await movements.getByRole("button", { name: /Cobranza revisión Alfa/ }).click();
  const pair = movements.getByRole("region", { name: "Par a confirmar" });
  await expect(pair).toContainText("Referencia del extracto · REV-ALFA");
  await expect(pair).toContainText("Referencia del movimiento · TRF-80317");
  const layout = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, document: document.documentElement.scrollWidth }));
  expect(layout.document).toBeLessThanOrEqual(layout.viewport + 1);
  for (const button of await movements.getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await testInfo.attach("reconciliation-pair-review", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  await movements.getByRole("button", { name: "Emparejar seleccionados", exact: true }).click();
  await expect(lines.getByRole("button", { name: "Pendientes (11)", exact: true })).toBeVisible();
  await expect(lines.getByRole("button", { name: /Transferencia para revisar/ })).toHaveCount(0);
  await lines.getByRole("button", { name: "Todas (12)", exact: true }).click();
  await lines.getByLabel("Buscar en el extracto").fill("80317");
  await expect(lines.locator("li")).toHaveCount(1);
  await expect(lines.getByText(/Emparejado: Cobranza revisión Alfa/)).toBeVisible();
  await expect(lines.getByText("Referencia del movimiento · TRF-80317", { exact: true })).toBeVisible();
  const financeContext = await browser.newContext({
    baseURL, viewport: page.viewportSize(), isMobile: testInfo.project.use.isMobile, hasTouch: testInfo.project.use.hasTouch,
  });
  try {
    const finance = await financeContext.newPage();
    await signIn(finance, "finance-ci@example.invalid");
    await finance.goto(`/tesoreria/conciliacion/${sessionId}`);
    const statement = finance.getByRole("region", { name: "Líneas del extracto", exact: true });
    await statement.getByRole("button", { name: "Todas (12)", exact: true }).click();
    await statement.getByLabel("Buscar en el extracto").fill("80317");
    const match = statement.locator("li");
    await expect(match).toHaveCount(1);
    await expect(match).toContainText("REV-ALFA");
    await expect(match).toContainText("Emparejado: Cobranza revisión Alfa");
    await expect(match).toContainText("Referencia del movimiento · TRF-80317");
    await testInfo.attach("finance-reconciliation-match", { body: await finance.screenshot({ fullPage: true }), contentType: "image/png" });
  } finally {
    await financeContext.close();
  }
  await lines.getByRole("button", { name: "Desconciliar", exact: true }).click();
  await expect(lines.getByRole("button", { name: "Pendientes (12)", exact: true })).toBeVisible();
  await expect(lines.getByText("Sin líneas para este filtro.", { exact: false })).toBeVisible();
  await lines.getByLabel("Buscar en el extracto").fill("REV-ALFA");
  await lines.getByRole("button", { name: /Transferencia para revisar/ }).click();
  await expect(movements.getByRole("status")).toContainText("2 coincidencias posibles");
  await lines.getByLabel("Buscar en el extracto").fill("REV-11");
  await lines.getByRole("button", { name: /Línea de revisión 11/ }).click();
  await expect(movements.getByRole("status")).toContainText("No hay movimientos confirmados");
  await expect(movements.getByRole("button", { name: "Emparejar seleccionados" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cerrar conciliación", exact: true })).toBeDisabled();
});
