import { expect, test } from "./fixtures";

test("closes and reopens the complete remainder with financial review and responsive history", async ({ page }, testInfo) => {
  const index = ["desktop", "tablet", "phone"].indexOf(testInfo.project.name);
  expect(index).toBeGreaterThanOrEqual(0);
  const projectId = "a0000010-0000-4000-8000-000000000010";
  const orderId = `a0000a40-0000-4000-8000-${String(10 + index).padStart(12, "0")}`;
  const path = `/proyectos/${projectId}/ordenes-compra/${orderId}`;
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30000 });
  await page.goto(path);
  // Scope to the accessible panel: Next's streamed HTML can retain an inert
  // copy of the section after a reload, which is not an interactive control.
  const panel = page.getByRole("region", { name: "Saldo de la orden de compra", exact: true });
  await expect(panel).toHaveCount(1);
  await panel.getByRole("button", { name: "Revisar cierre de saldo", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "Revisá el cierre completo" })).toBeVisible();
  await expect(panel.getByText("ARS 600,00", { exact: true })).toBeVisible();
  const close = panel.getByRole("button", { name: "Cerrar todo el saldo", exact: true });
  await expect(close).toBeDisabled();
  await panel.getByLabel("Motivo de cierre", { exact: true }).fill("SYNTHETIC: proveedor no entrega el remanente");
  await panel.getByRole("checkbox").check();
  // Lose the response only after the server has committed; recovery must reuse the stored key.
  if (testInfo.project.name === "phone") {
    let interrupted = false;
    await page.route(`**${path}`, async route => {
      if (!interrupted && route.request().method() === "POST" && route.request().headers()["next-action"]) {
        interrupted = true;
        await route.fetch();
        await route.abort("failed");
      } else await route.continue();
    });
  }
  await close.click();
  if (testInfo.project.name === "phone") {
    await expect(panel.getByText("No pudimos confirmar la respuesta. Recuperá el resultado para comprobar qué quedó registrado.", { exact: true })).toBeVisible({ timeout: 30000 });
    await page.reload();
    await panel.getByRole("button", { name: "Recuperar resultado", exact: true }).click();
    await expect(panel.getByText("Resultado recuperado. El saldo está cerrado.", { exact: true })).toBeVisible({ timeout: 30000 });
  }
  await expect(panel.getByRole("heading", { name: "Saldo cerrado", exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("link", { name: "Registrar recepción", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Revisar reapertura", exact: true })).toBeEnabled();
  await page.reload();
  await expect(panel.getByRole("heading", { name: "Saldo cerrado", exact: true })).toBeVisible();
  await panel.getByText("Historial de cierres y reaperturas (1)", { exact: true }).click();
  await expect(panel.getByText("SYNTHETIC: proveedor no entrega el remanente", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await panel.getByRole("button", { name: "Revisar reapertura", exact: true }).click();
  await panel.getByLabel("Motivo de reapertura", { exact: true }).fill("SYNTHETIC: se autoriza recibir la entrega tardía");
  await panel.getByRole("checkbox").check();
  await panel.getByRole("button", { name: "Reabrir todo el saldo", exact: true }).click();
  // Verify that the action updates the existing page, before any manual reload.
  await expect(panel.getByRole("heading", { name: "Saldo de la orden", exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("link", { name: "Registrar recepción", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Revisar cierre de saldo", exact: true })).toBeEnabled();
  await page.reload();
  await panel.getByText("Historial de cierres y reaperturas (1)", { exact: true }).click();
  await expect(panel.getByText("SYNTHETIC: se autoriza recibir la entrega tardía", { exact: true })).toBeVisible();
});
