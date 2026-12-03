import { randomUUID } from "node:crypto";
import { logbook, signInAs } from "../fixtures/jobsite-log-draft";
import { expect, test } from "./fixtures";

test("the foreman recovers the same tab offline, retries one creation and reconciles the manager's edit", async ({ page, context, browser, baseURL }) => {
  test.setTimeout(120_000);
  const title = "Parte recuperado " + randomUUID().slice(0, 8);
  const newPath = logbook + "/nuevo";
  await signInAs(page, "foreman-ci@example.invalid");
  await page.route("**/api/ai/jobsite-log-preview", route => route.fulfill({ json: { enabled: true } }));
  await page.goto(newPath);
  const narrative = page.getByRole("textbox", { name: /^Relato del día/ });
  await narrative.fill("Se excavó el frente norte.");
  await page.unroute("**/api/ai/jobsite-log-preview");
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state)).toBe("activated");
  await page.reload();
  const recover = page.getByRole("button", { name: "Recuperar borrador" });
  await recover.click();
  await expect(narrative).toHaveValue("Se excavó el frente norte.");
  await page.getByRole("button", { name: "Continuar manualmente" }).click();
  await page.getByLabel("Título", { exact: true }).fill(title);
  await page.getByLabel("Fecha *", { exact: true }).fill("2026-11-27");
  const progress = page.locator("section").filter({ has: page.getByRole("heading", { name: "Avance de obra", exact: true }) });
  await progress.getByRole("button", { name: "+ Agregar fila" }).click();
  await progress.getByRole("combobox", { name: "Partida EDT *" }).click();
  await page.getByRole("option").filter({ hasText: "01.01 — Excavación y movimiento de suelos" }).click();
  const description = progress.getByRole("textbox", { name: "Descripción", exact: true });
  await progress.getByRole("textbox", { name: /^Cantidad \*/ }).fill("3");
  await context.setOffline(true);
  await description.fill("Excavación junto al cerco");
  await page.getByRole("button", { name: "Crear parte", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Estás sin conexión" })).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Parte diario sin conexión" })).toBeVisible();
  await expect(page.locator("dd")).toContainText(["2026-11-27", title, "Se excavó el frente norte.", "Excavación junto al cerco"]);
  await context.setOffline(false);
  await expect(async () => {
    const reconnect = page.getByRole("button", { name: "Reintentar conexión" });
    if (await reconnect.isVisible()) await reconnect.click({ timeout: 1000 });
    await expect(recover).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
  await recover.click();
  await expect(description).toHaveValue("Excavación junto al cerco");
  await expect(page.getByRole("textbox", { name: "Notas generales" })).toHaveText("Se excavó el frente norte.");

  // The action commits normally, but the first response never reaches the calling tab.
  let dropped = false;
  await page.route(url => url.pathname === newPath, async route => {
    if (route.request().method() !== "POST" || !route.request().headers()["next-action"] || dropped) return route.continue();
    dropped = true;
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    await route.abort("failed");
  });
  await page.getByRole("button", { name: "Crear parte", exact: true }).click();
  const retry = page.getByRole("button", { name: "Reintentar guardado" });
  await expect(retry).toBeVisible();
  await page.unrouteAll();
  await page.reload();
  await recover.click();
  await retry.click();
  await expect(page).toHaveURL(new RegExp(logbook + "/[0-9a-f-]{36}$"), { timeout: 60_000 });
  const detail = page.url();
  const edit = detail + "/editar";
  await page.goto(edit);
  await page.getByLabel("Título", { exact: true }).fill(title + " corregido");

  const manager = await browser.newContext({ baseURL });
  try {
    const other = await manager.newPage();
    await signInAs(other, "docs-pm@bloqer.demo");
    await other.goto(logbook + "?dateFrom=2026-11-27&dateTo=2026-11-27&status=DRAFT");
    await expect(other.getByRole("link").filter({ hasText: title })).toHaveCount(1);
    await other.goto(edit);
    await other.getByLabel("Frente de trabajo").fill("Frente confirmado por el jefe");
    await other.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(other).toHaveURL(detail, { timeout: 30_000 });
  } finally { await manager.close(); }

  await page.reload();
  await expect(page.getByRole("heading", { name: "El parte cambió en la obra" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Usar mi copia de título" }).check();
  await page.getByRole("button", { name: "Continuar con los campos elegidos" }).click();
  await expect(page.getByLabel("Título", { exact: true })).toHaveValue(title + " corregido");
  await expect(page.getByLabel("Frente de trabajo")).toHaveValue("Frente confirmado por el jefe");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page).toHaveURL(detail, { timeout: 30_000 });
  await expect(page.getByText(title + " corregido", { exact: true }).first()).toBeVisible();

  const scratch = await context.newPage();
  await scratch.route("**/api/ai/jobsite-log-preview", route => route.fulfill({ json: { enabled: false } }));
  await scratch.goto(newPath);
  await scratch.getByLabel("Título", { exact: true }).fill("Copia exclusiva de la pestaña");
  const popup = scratch.waitForEvent("popup");
  await scratch.evaluate(url => { window.open(url, "_blank"); }, newPath);
  const child = await popup;
  await expect(child.getByLabel("Título", { exact: true })).toHaveValue("");
  await child.close();
  await scratch.close();
  const fresh = await context.newPage();
  await fresh.route("**/api/ai/jobsite-log-preview", route => route.fulfill({ json: { enabled: false } }));
  await fresh.goto(newPath);
  await expect(fresh.getByLabel("Título", { exact: true })).toHaveValue("");
  await expect(fresh.getByRole("button", { name: "Recuperar borrador" })).toHaveCount(0);
  await fresh.close();
});
